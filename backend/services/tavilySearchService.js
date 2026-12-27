const https = require('https');
const path = require('path');
const { createUsageLedger } = require('./tavilyUsage');
const usageLedger = createUsageLedger(path.join(__dirname, '../data/tavily_usage.jsonl'));
try {
  require('dotenv').config({ path: path.join(__dirname, '../.env') });
  require('dotenv').config({ path: path.join(__dirname, '../../.env') });
} catch (e) {}

/**
 * Tavily Search Service with Multi-Key Pool & Health Tracking
 * Safely queries https://api.tavily.com/search using standard Node.js https.
 * Features rate-limit detection (429), backoff, and transparent circuit breaker.
 */
class TavilySearchService {
  constructor() {
    this.keys = this._loadKeys();
    this.keyStates = this.keys.map((k, idx) => ({
      id: idx + 1,
      key: k,
      exhausted: false,
      rateLimitedUntil: 0,
      consecutiveErrors: 0
    }));
    this.cursor = 0;
  }

  _loadKeys() {
    const numbered = Object.keys(process.env)
      .filter(name => /^TAVILY_API_KEY_\d+$/.test(name))
      .sort((a, b) => Number(a.split('_').at(-1)) - Number(b.split('_').at(-1)))
      .map(name => process.env[name]);
    return [...new Set([process.env.TAVILY_API_KEY, ...numbered].map(key => (key || '').trim()).filter(Boolean))];
  }

  reloadKeys() {
    this.keys = this._loadKeys();
    this.keyStates = this.keys.map((k, idx) => ({
      id: idx + 1,
      key: k,
      exhausted: false,
      rateLimitedUntil: 0,
      consecutiveErrors: 0
    }));
  }

  hasActiveKeys() {
    if (!this.keyStates || this.keyStates.length === 0) {
      this.reloadKeys();
    }
    return this.keyStates.some(s => !s.exhausted);
  }

  _getNextKey() {
    const now = Date.now();
    const available = this.keyStates.filter(s => !s.exhausted && s.rateLimitedUntil <= now);
    if (available.length === 0) {
      const cooling = this.keyStates.filter(s => !s.exhausted && s.rateLimitedUntil > now);
      if (cooling.length > 0) {
        cooling.sort((a, b) => a.rateLimitedUntil - b.rateLimitedUntil);
        const waitMs = cooling[0].rateLimitedUntil - now;
        return { keyState: null, waitMs };
      }
      return { keyState: null, waitMs: null }; // All exhausted
    }

    // Prefer the primary key, then fall back to numbered keys that have quota.
    const state = available[0];
    return { keyState: state, waitMs: 0 };
  }

  /**
   * Search query with key rotation and backoff
   * @param {string} query Search terms (e.g., site:domain.com careers email contact)
   * @param {object} options Additional Tavily options
   */
  async search(query, { maxResults = 5, searchDepth = 'advanced', includeDomains, excludeDomains, timeoutMs = 15000, signal, feature = 'unclassified search' } = {}) {
    return this._requestWithKey('/search', {
      query, search_depth: searchDepth, include_answer: false, include_images: false,
      include_raw_content: true, max_results: maxResults, include_usage: true,
      ...(includeDomains?.length ? { include_domains: includeDomains } : {}),
      ...(excludeDomains?.length ? { exclude_domains: excludeDomains } : {})
    }, timeoutMs, signal, feature);
  }

  async extractPages(urls, { timeoutMs = 18000, signal, feature = 'unclassified extract' } = {}) {
    if (!urls.length) return [];
    return this._requestWithKey('/extract', { urls, format: 'text', include_usage: true, timeout: Math.max(1, Math.min(15, Math.floor(timeoutMs / 1000))) }, timeoutMs, signal, feature);
  }

  getUsageSummary() { return usageLedger.summary(); }

  async _requestWithKey(endpoint, payload, timeoutMs, signal, feature) {
    if (this.keys.length === 0) {
      throw new Error('No Tavily API keys configured in environment.');
    }

    const maxAttempts = this.keyStates.length;
    let attempt = 0;

    while (attempt < maxAttempts) {
      signal?.throwIfAborted();
      attempt++;
      const { keyState, waitMs } = this._getNextKey();

      if (!keyState) {
        if (!signal && waitMs && waitMs > 0 && waitMs < 10000) {
          await new Promise(r => setTimeout(r, waitMs));
          continue;
        }
        throw new Error('All Tavily API keys are currently rate-limited or quota-exhausted.');
      }

      const requestId = usageLedger.start({ feature, endpoint, keyNumber: keyState.id, payload });
      try {
        const result = await this._executeRequest(keyState.key, endpoint, payload, timeoutMs, signal);
        keyState.consecutiveErrors = 0;
        try { usageLedger.finish(requestId, { httpStatus: result.httpStatus, credits: result.credits }); }
        catch (error) { console.warn('[TAVILY-AUDIT] Could not record response:', error.message); }
        return result.results;
      } catch (err) {
        const reason = err.statusCode === 432 ? 'Quota or usage limit' : err.statusCode === 429 ? 'Rate limited' : [401, 403].includes(err.statusCode) ? 'Authentication or access denied' : err.statusCode ? `HTTP ${err.statusCode}` : signal?.aborted ? 'Cancelled' : 'Network, timeout or invalid response';
        try { usageLedger.finish(requestId, { httpStatus: err.statusCode || null, credits: err.credits ?? null, error: reason }); }
        catch (error) { console.warn('[TAVILY-AUDIT] Could not record failure:', error.message); }
        if (signal?.aborted) throw err;
        if (err.statusCode === 429) {
          // Rate limit: back off key for 60 seconds
          const retryAfter = err.retryAfter || 60;
          keyState.rateLimitedUntil = Date.now() + (retryAfter * 1000);
          console.warn(`[TAVILY] Key #${keyState.id} hit rate limit (429). Pausing key for ${retryAfter}s...`);
          continue;
        } else if (err.statusCode === 401 || err.statusCode === 403 || err.statusCode === 432) {
          // Auth or monthly quota/plan usage limit exhausted
          keyState.exhausted = true;
          console.warn(`[TAVILY] Key #${keyState.id} returned status ${err.statusCode} (plan usage limit or quota exhausted). Switching to next key in waterfall...`);
          continue;
        } else {
          keyState.consecutiveErrors++;
          if (keyState.consecutiveErrors >= 3) {
            keyState.rateLimitedUntil = Date.now() + 30000;
          }
          throw err;
        }
      }
    }

    throw new Error('Tavily search failed across all available keys.');
  }

  _executeRequest(apiKey, endpoint, params, timeoutMs, signal) {
    return new Promise((resolve, reject) => {
      const payload = JSON.stringify(params);

      const req = https.request({
        hostname: 'api.tavily.com',
        path: endpoint,
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: timeoutMs, signal
      }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const parsed = JSON.parse(data);
              resolve({ results: parsed.results || [], credits: parsed.usage?.credits ?? null, httpStatus: res.statusCode });
            } catch (e) {
              reject(new Error('Invalid JSON from Tavily API: ' + e.message));
            }
          } else {
            const err = new Error(`Tavily HTTP ${res.statusCode}: ${data}`);
            err.statusCode = res.statusCode;
          try { err.credits = JSON.parse(data).usage?.credits ?? null; } catch {}
            const retryHeader = res.headers['retry-after'];
            if (retryHeader) {
              err.retryAfter = parseInt(retryHeader, 10) || 60;
            }
            reject(err);
          }
        });
      });

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Tavily API request timed out'));
      });

      req.write(payload);
      req.end();
    });
  }
}

module.exports = new TavilySearchService();
