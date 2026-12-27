const https = require('https');
const http = require('http');
const dns = require('dns');
const net = require('net');
const { Parser } = require('htmlparser2');
const { extractPublishedHiringEmail } = require('./leadExtractor');

const CAREER_LINK = /(?:career|jobs?|hiring|recruit|join[-_ ]?us|work[-_ ]?with[-_ ]?us|contact|about|team|founder|leadership|people)/i;
const MAX_PAGE_BYTES = 400000;

function companyUrl(value, domain) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.port &&
      !net.isIP(host) && (host === domain || host.endsWith(`.${domain}`)) ? url : null;
  } catch { return null; }
}

function publicAddress(address) {
  if (net.isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return a > 0 && a < 224 && a !== 10 && a !== 127 &&
      !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) &&
      !(a === 192 && b === 168) && !(a === 100 && b >= 64 && b <= 127);
  }
  return net.isIP(address) === 6 && /^[23][0-9a-f]{3}:/i.test(address);
}

function publicLookup(host, options, callback) {
  dns.lookup(host, { all: true, family: options.family || 0 }, (error, records) => {
    if (error) return callback(error);
    const safe = records.filter(record => publicAddress(record.address));
    if (!safe.length) return callback(new Error('No public IP address'));
    safe.sort((a, b) => a.family - b.family);
    if (options.all) return callback(null, safe);
    callback(null, safe[0].address, safe[0].family);
  });
}

function fetchWithRedirect(value, domain, maxRedirects = 3) {
  return new Promise(resolve => {
    const url = companyUrl(value, domain);
    if (!url || maxRedirects < 0) return resolve(null);
    const client = url.protocol === 'https:' ? https : http;
    const req = client.get(url, {
      lookup: publicLookup,
      headers: { 'User-Agent': 'ResumeBlaster/1.0 (public careers discovery)', Accept: 'text/html,application/xhtml+xml' },
      timeout: 6000
    }, response => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        let next;
        try { next = new URL(response.headers.location, url).href; } catch { return resolve(null); }
        return fetchWithRedirect(next, domain, maxRedirects - 1).then(resolve);
      }
      if (response.statusCode !== 200 || !/html|text/i.test(response.headers['content-type'] || '')) {
        response.resume();
        return resolve(null);
      }
      let data = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        data += chunk;
        if (data.length > MAX_PAGE_BYTES) {
          resolve({ html: data.slice(0, MAX_PAGE_BYTES), url: url.href });
          req.destroy();
        }
      });
      response.on('end', () => resolve({ html: data, url: url.href }));
      response.on('error', () => resolve(null));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

function parseCompanyPage(html, pageUrl, domain) {
  const text = [];
  const links = new Set();
  let skip = 0;
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === 'script' || name === 'style') skip++;
      if (!skip && name === 'meta' && attributes.content &&
          /description|email|contact/i.test(`${attributes.name || ''} ${attributes.property || ''}`)) {
        text.push(attributes.content.trim());
      }
      if (skip || name !== 'a' || !attributes.href) return;
      const href = attributes.href;
      if (href.toLowerCase().startsWith('mailto:')) {
        try { text.push(decodeURIComponent(href.slice(7).split('?')[0])); } catch {}
      } else {
        try {
          const link = new URL(href, pageUrl);
          link.hash = '';
          if (companyUrl(link.href, domain) && CAREER_LINK.test(link.pathname)) links.add(link.href);
        } catch {}
      }
    },
    ontext(value) { if (!skip && value.trim()) text.push(value.trim()); },
    onclosetag(name) { if (name === 'script' || name === 'style') skip = Math.max(0, skip - 1); }
  }, { decodeEntities: true });
  parser.end(String(html || ''));
  return { text: text.join('\n'), links: [...links] };
}

async function crawlCompanyCareers(domain, companyName, { fetchPage = fetchWithRedirect, sourceUrl } = {}) {
  const host = String(domain || '').trim().toLowerCase().replace(/^www\./, '');
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) || net.isIP(host)) return [];
  const pending = [`https://${host}/`, `https://${host}/careers`, `https://${host}/jobs`, `https://${host}/contact-us`, `https://${host}/contact`, `https://${host}/team`, `https://${host}/about-us`, `https://www.${host}/careers`, `https://www.${host}/`];
  if (sourceUrl && companyUrl(sourceUrl, host)) pending.unshift(sourceUrl);
  const seen = new Set();
  const results = [];
  async function checkPage(url) {
    const page = await fetchPage(url, host);
    if (!page) return false;
    const { text, links } = parseCompanyPage(page.html, page.url, host);
    if (text) results.push({ url: page.url, title: `${companyName} website`, content: text.slice(0, 5000), raw_content: text.slice(0, 120000) });
    pending.unshift(...links.filter(link => !seen.has(link)));
    return extractPublishedHiringEmail(companyName, host, results).found;
  }

  // Check the homepage and its first discovered career link promptly. Then check
  // fallback paths in small parallel groups, with at most eight pages per domain.
  while (pending.length && seen.size < 8) {
    const batch = [];
    const width = seen.size < 2 ? 1 : 3;
    while (pending.length && batch.length < width && seen.size < 8) {
      const url = pending.shift();
      if (seen.has(url)) continue;
      seen.add(url);
      batch.push(url);
    }
    const outcomes = await Promise.all(batch.map(checkPage));
    if (outcomes.some(Boolean)) break;
  }
  return results;
}

module.exports = { crawlCompanyCareers, parseCompanyPage, fetchWithRedirect };
