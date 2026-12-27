const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function createUsageLedger(file) {
  function append(event) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(event) + '\n', 'utf8');
  }

  function start({ feature, endpoint, keyNumber, payload }) {
    const id = randomUUID();
    append({ id, event: 'request', timestamp: new Date().toISOString(), feature, endpoint, keyNumber,
      depth: payload.search_depth || payload.extract_depth || 'basic', query: String(payload.query || '').slice(0, 300),
      urls: Array.isArray(payload.urls) ? payload.urls.length : 0 });
    return id;
  }

  function finish(id, { httpStatus = null, credits = null, error = null } = {}) {
    append({ id, event: 'result', httpStatus, credits: Number.isFinite(credits) && credits >= 0 ? credits : null,
      error, completedAt: new Date().toISOString() });
  }

  function summary(now = new Date()) {
    const records = new Map();
    if (fs.existsSync(file)) {
      for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const entry = JSON.parse(line);
          if (entry.event === 'request') records.set(entry.id, entry);
          else if (records.has(entry.id)) Object.assign(records.get(entry.id), { httpStatus: entry.httpStatus, credits: entry.credits, error: entry.error, completedAt: entry.completedAt });
        } catch (error) { console.warn('[TAVILY-AUDIT] Unreadable log entry:', error.message); }
      }
    }
    const month = now.toISOString().slice(0, 7);
    const all = [...records.values()];
    const monthly = all.filter(row => row.timestamp.startsWith(month));
    const byFeature = {};
    for (const row of monthly) {
      const item = byFeature[row.feature] ||= { calls: 0, credits: 0, unknownCredits: 0, errors: 0 };
      item.calls++;
      if (row.credits == null) item.unknownCredits++;
      else item.credits += row.credits;
      if (row.error) item.errors++;
    }
    return { month, recordedSince: all[0]?.timestamp || null, calls: monthly.length,
      credits: monthly.reduce((sum, row) => sum + (row.credits || 0), 0),
      unknownCredits: monthly.filter(row => row.credits == null).length,
      errors: monthly.filter(row => row.error).length, byFeature, recent: all.slice(-25).reverse() };
  }

  return { start, finish, summary };
}

module.exports = { createUsageLedger };
