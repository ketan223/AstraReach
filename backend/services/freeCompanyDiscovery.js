const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { sanitizeApexDomain, normalizeCompanyName, reservationRegistry } = require('./leadDeduplicator');
const { isMumbaiMmrLead } = require('./mumbaiOutreachPolicy');
const { crawlCompanyCareers } = require('./directWebCrawler');
const { extractPublishedHiringEmail, extractStartupOrTeamEmail } = require('./leadExtractor');
const { validateRecipient, LocalDnsOnlyProvider } = require('./emailValidator');
const { boardSeeds, readBoard } = require('./publicHiringBoards');
const outreach = require('./outreachDeduplication');

const DATA_DIR = path.join(__dirname, '../data');
const CACHE_FILE = path.join(DATA_DIR, 'free-company-discovery.json');
const IMPORT_DIR = path.join(DATA_DIR, 'open-company-sources');
const STPI_SOURCE = 'https://chennai.stpi.in/sites/default/files/inline-files/STP_Member_list_Unique_20200803.pdf';
const WIKI_SOURCE = 'https://query-next.wikidata.org/sparql';
const OSM_SOURCE = 'https://overpass-api.de/api/interpreter';
const OSM_FALLBACK = 'https://overpass.private.coffee/api/interpreter';
const DAY = 86400000;
const TAVILY_DAILY_SEARCH_LIMIT = 12;
const TAVILY_FALLBACK_INTERVAL = 3 * 60 * 1000;
const TAVILY_MUMBAI_QUERIES = ['Mumbai', 'Andheri Goregaon', 'Navi Mumbai Thane', 'Powai BKC', 'Dadar Kurla Ghatkopar', 'Malad Borivali'];
const TAVILY_INDIA_QUERIES = ['Bengaluru Bangalore', 'Pune', 'Hyderabad', 'Delhi Noida Gurugram', 'Ahmedabad Surat', 'Chennai', 'Kolkata Kochi', 'Jaipur Indore'];
const TAVILY_INDIA_CITY = /\b(?:Bengaluru|Bangalore|Pune|Hyderabad|Delhi|Noida|Gurugram|Gurgaon|Ahmedabad|Surat|Chennai|Kolkata|Kochi|Jaipur|Indore|Coimbatore|Nagpur|India)\b/i;

const INDIAN_LOCATION = /\b(?:India|Mumbai|Navi Mumbai|Thane|Pune|Bengaluru|Bangalore|Hyderabad|Chennai|Delhi|Gurgaon|Gurugram|Noida|Ahmedabad|Kolkata|Maharashtra)\b/i;
const MUMBAI_BOX = [18.85, 72.72, 19.52, 73.25];
const INDIA_BOXES = [
  ['Bengaluru', [12.80, 77.42, 13.18, 77.80]], ['Pune', [18.40, 73.70, 18.70, 74.05]],
  ['Hyderabad', [17.24, 78.27, 17.60, 78.65]], ['Ahmedabad', [22.89, 72.43, 23.18, 72.74]],
  ['Delhi NCR', [28.35, 76.80, 28.83, 77.48]], ['Chennai', [12.83, 80.04, 13.23, 80.32]]
];
const WIKIDATA_CITY_GROUPS = {
  mumbai: [
    ['Andheri', 'Goregaon', 'Powai', 'Bandra', 'Dadar', 'Kurla', 'Ghatkopar', 'Malad', 'Borivali'],
    ['Kalyan', 'Dombivli', 'Panvel', 'Vashi', 'Airoli', 'Thane', 'Navi Mumbai', 'Mira Road', 'Vasai', 'Virar'],
    ['Mumbai', 'Navi Mumbai', 'Thane']
  ],
  india: [
    ['Bengaluru', 'Bangalore', 'Hyderabad', 'Pune', 'Chennai'],
    ['Delhi', 'New Delhi', 'Gurugram', 'Gurgaon', 'Noida', 'Faridabad'],
    ['Ahmedabad', 'Surat', 'Vadodara', 'Gandhinagar', 'Rajkot'],
    ['Kolkata', 'Kochi', 'Coimbatore', 'Indore', 'Jaipur', 'Nagpur', 'Bhubaneswar', 'Lucknow']
  ],
  foreign: [
    ['New York City', 'Boston', 'Seattle', 'Austin', 'Chicago', 'Los Angeles', 'San Jose'],
    ['Paris', 'Amsterdam', 'Munich', 'Stockholm', 'Dublin', 'Barcelona', 'Zurich'],
    ['Vancouver', 'Montreal', 'Ottawa', 'Melbourne', 'Brisbane', 'Auckland'],
    ['Dubai', 'Abu Dhabi', 'Hong Kong', 'Tokyo', 'Seoul', 'Taipei'],
    ['London', 'Toronto', 'Singapore', 'Sydney', 'San Francisco', 'Berlin']
  ]
};

function nextWikidataPage(cache, bucket) {
  const groups = WIKIDATA_CITY_GROUPS[bucket];
  const cursor = Number(cache.wikiRegionCursors?.[bucket]) || 0;
  return { cities: groups[cursor % groups.length], group: cursor % groups.length, page: Math.floor(cursor / groups.length) % 6,
    next: (cursor + 1) % (groups.length * 6) };
}
const INVALID_SEED_DOMAINS = new Set(['linkedin.com', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'google.com', 'wikipedia.org', 'wikidata.org', 'greenhouse.io', 'lever.co', 'ashbyhq.com', 'naukri.com', 'example.com', 'gmail.com', 'yahoo.com', 'outlook.com', 'wordpress.com', 'wixsite.com', 'github.io']);

function normalizeCompany(row) {
  const company = String(row.company || row.name || '').trim();
  const domain = sanitizeApexDomain(String(row.website || row.domain || ''));
  const location = String(row.location || row.type || '').trim();
  if (!company || company.length > 180 || !domain.includes('.') || INVALID_SEED_DOMAINS.has(domain)) return null;
  const mumbaiMmr = row.mumbaiMmr === true || isMumbaiMmrLead({ location });
  const region = row.region === 'foreign' ? 'foreign' : row.region === 'india' || mumbaiMmr || INDIAN_LOCATION.test(location) || /\.in$/i.test(domain) ? 'india' : 'foreign';
  return { company, domain, location, region, mumbaiMmr: region === 'india' && mumbaiMmr, source: row.source || 'Company directory', sourceUrl: row.sourceUrl || `https://${domain}` };
}

function loadCache() {
  try {
    const cache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    return { sources: {}, checked: {}, cursor: 0, ...cache };
  } catch { return { sources: {}, checked: {}, cursor: 0 }; }
}

function saveCache(cache) {
  const temp = `${CACHE_FILE}.${randomUUID()}.tmp`;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    fs.writeFileSync(temp, JSON.stringify(cache, null, 2), 'utf8');
    fs.renameSync(temp, CACHE_FILE);
  } finally { fs.rmSync(temp, { force: true }); }
}

async function request(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(25000), headers: { 'User-Agent': 'ResumeBlaster/1.0 (https://github.com/applicant/mail; public company discovery)', ...options.headers } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

async function cachedSource(cache, key, loader, onProgress, ttl = DAY) {
  const previous = cache.sources[key];
  if (previous && Date.now() - previous.checkedAt < (previous.error ? 60 * 60 * 1000 : ttl)) return previous.rows || [];
  try {
    const rows = (await loader()).map(normalizeCompany).filter(Boolean);
    cache.sources[key] = { checkedAt: Date.now(), rows };
    onProgress?.('FREE-DISCOVER', `${key} returned ${rows.length} company websites.`, 'info');
    return rows;
  } catch (error) {
    cache.sources[key] = { checkedAt: Date.now(), error: true, rows: previous?.rows || [] };
    onProgress?.('FREE-DISCOVER', `${key} temporarily unavailable (${error.message}); using other free sources.`, 'warning');
    return previous?.rows || [];
  }
}

async function readOsmCompanies(location, box) {
  const bounds = box.join(',');
  const query = `[out:json][timeout:20];(nwr["office"~"^(company|it|software|consulting|financial|research|engineering|insurance|logistics|advertising_agency|educational_institution|construction_company)$"]["website"]["name"](${bounds});nwr["office"~"^(company|it|software|consulting|financial|research|engineering|insurance|logistics|advertising_agency|educational_institution|construction_company)$"]["contact:website"]["name"](${bounds}););out tags;`;
  const options = { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ data: query }) };
  let data;
  try { data = await (await request(OSM_SOURCE, options)).json(); }
  catch (error) {
    if (/HTTP 40[13]|HTTP 429/.test(error.message)) throw error;
    data = await (await request(OSM_FALLBACK, options)).json();
  }
  if (!Array.isArray(data.elements)) throw new Error('Invalid map response');
  return data.elements.flatMap(item => {
    const tags = item.tags || {};
    return [{ company: tags.name, website: tags.website || tags['contact:website'], location: `${tags['addr:city'] || location}, India`, region: 'india', mumbaiMmr: location === 'Mumbai MMR', source: 'OpenStreetMap mapped office', sourceUrl: `https://www.openstreetmap.org/${item.type}/${item.id}` }];
  });
}

async function readWikidataCompanies(cities, region, offset = 0) {
  const names = cities.map(city => `${JSON.stringify(city)}@en`).join(' ');
  const query = `SELECT DISTINCT ?company ?companyLabel ?website ?cityLabel WHERE { VALUES ?cityLabel { ${names} } ?city rdfs:label ?cityLabel. ?company wdt:P159 ?city; wdt:P856 ?website; rdfs:label ?companyLabel. FILTER(LANG(?companyLabel)="en") } ORDER BY ?company LIMIT 350 OFFSET ${offset}`;
  const url = `${WIKI_SOURCE}?${new URLSearchParams({ query, format: 'json' })}`;
  const response = await request(url, { headers: { Accept: 'application/sparql-results+json' } });
  const data = await response.json();
  if (!Array.isArray(data.results?.bindings)) throw new Error('Invalid Wikidata response');
  return data.results.bindings.map(row => ({ company: row.companyLabel?.value, website: row.website?.value, location: row.cityLabel?.value, region, source: 'Wikidata headquarters', sourceUrl: row.company?.value }));
}

function parseStpiMemberText(text) {
  const byLine = String(text || '').split(/\r?\n/);
  const rows = [];
  const pattern = /^\s*\d+\s*(Mumbai|Pune|Nagpur|Nashik|Aurangabad|Kolhapur|Goa)\s*(.*?)\s+((?:https?:\/\/|www\.)?[a-z0-9.-]+\.[a-z]{2,}(?:\/\S*)?)\s*$/i;
  for (const line of byLine) {
    const match = pattern.exec(line);
    if (match) rows.push({ company: match[2].trim(), website: match[3], location: `${match[1]}, India`, region: 'india', source: 'STPI member directory (2020)', sourceUrl: STPI_SOURCE });
  }
  return rows;
}

async function readStpiCompanies() {
  const pdfParse = require('pdf-parse');
  const response = await request(STPI_SOURCE);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 5000000) throw new Error('Directory PDF too large');
  const parsed = await pdfParse(bytes);
  return parseStpiMemberText(parsed.text);
}

function readLocalCatalog() {
  const { MASTER_COMPANIES } = require('../data/company_directory');
  const { FOREIGN_MASTER_COMPANIES } = require('../data/foreign_company_directory');
  return [...MASTER_COMPANIES.map(row => ({ ...row, region: 'india' })), ...FOREIGN_MASTER_COMPANIES.map(row => ({ ...row, region: 'foreign' }))]
    .map(row => normalizeCompany({ ...row, source: 'Local company directory' })).filter(Boolean);
}

function readOpenCompanyImports(catalog) {
  if (!fs.existsSync(IMPORT_DIR)) return [];
  const known = new Map(catalog.map(row => [normalizeCompanyName(row.company), row]));
  const result = [];
  for (const filename of fs.readdirSync(IMPORT_DIR).filter(name => /\.(?:json|csv)$/i.test(name))) {
    try {
      const raw = fs.readFileSync(path.join(IMPORT_DIR, filename), 'utf8').replace(/^\uFEFF/, '');
      const content = filename.toLowerCase().endsWith('.csv') ? parseCompanyCsv(raw) : JSON.parse(raw);
      const records = Array.isArray(content) ? content : content.records || content.data || [];
      for (const record of records) {
        const fields = Object.fromEntries(Object.entries(record).map(([key, value]) => [key.toLowerCase().replace(/[^a-z0-9]/g, ''), value]));
        const name = fields.company || fields.companyname || fields.name;
        const match = known.get(normalizeCompanyName(name));
        const row = normalizeCompany({ company: name, website: fields.website || fields.domain || fields.companywebsite || match?.domain,
          location: fields.location || fields.city || fields.registeredofficeaddress || match?.location,
          source: `Open directory import (${filename})`, sourceUrl: fields.sourceurl || match?.sourceUrl, region: fields.region || match?.region });
        if (row) result.push(row);
      }
    } catch {}
  }
  return result;
}

function parseCompanyCsv(text) {
  const rows = [];
  let row = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (character === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && character === ',') {
      row.push(value); value = '';
    } else if (!quoted && character === '\n') {
      row.push(value.replace(/\r$/, '')); rows.push(row); row = []; value = '';
    } else value += character;
  }
  if (value || row.length) { row.push(value); rows.push(row); }
  const headers = rows.shift() || [];
  return rows.filter(record => record.some(Boolean)).map(record => Object.fromEntries(headers.map((key, index) => [key.trim(), record[index] || ''])));
}

async function readHiringBoardCompanies(catalog, cursor) {
  const lookup = new Map(catalog.map(row => [normalizeCompanyName(row.company), row]));
  const boards = boardSeeds();
  const selected = Array.from({ length: Math.min(6, boards.length) }, (_, index) => boards[(cursor + index) % boards.length]);
  const outcomes = await Promise.allSettled(selected.map(board => readBoard(board, AbortSignal.timeout(12000))));
  if (!outcomes.some(result => result.status === 'fulfilled')) throw new Error('No public board responded');
  return outcomes.flatMap(result => result.status === 'fulfilled' ? result.value : []).flatMap(job => {
    if (!/\b(?:software|engineer|developer|AI|ML|data|analytics|cloud|QA|test|intern|security|automation|digital|artificial intelligence)\b/i.test(`${job.title} ${job.roleEvidence || ''}`)) return [];
    const company = lookup.get(normalizeCompanyName(job.company));
    if (!company || !job.location) return [];
    return [{ ...company, location: job.location, region: INDIAN_LOCATION.test(job.location) ? 'india' : 'foreign', mumbaiMmr: isMumbaiMmrLead({location:job.location}), source: 'Public company hiring board', sourceUrl: job.applyUrl || job.url }];
  });
}

function prioritizeCandidates(rows, { region, focusMumbai, excludeMumbai = false, excludedDomains = [], checked = {}, limit = 100, isDuplicate = () => false, includeTeamEmails = false }) {
  const excluded = new Set(excludedDomains);
  const seen = new Set();
  const result = [];
  for (const row of rows) {
    if (result.length >= limit) break;
    const entry = checked[row?.domain];
    const blockedByCheck = entry && entry.retryAt > Date.now() && !(includeTeamEmails && entry.status === 'no_public_hiring_email');
    if (!row || !row.domain || seen.has(row.domain) || excluded.has(row.domain) || blockedByCheck) continue;
    if (region !== 'all' && row.region !== region) continue;
    if (focusMumbai && row.region === 'india' && !row.mumbaiMmr) continue;
    if (excludeMumbai && row.mumbaiMmr) continue;
    seen.add(row.domain);
    if (!isDuplicate(row)) result.push(row);
  }
  return result;
}

function tavilyHiringCandidates(results, { focusMumbai, excludeMumbai, catalog }) {
  const known = new Map(catalog.map(company => [company.domain, company]));
  const candidates = [];
  for (const result of results || []) {
    const domain = sanitizeApexDomain(result.url);
    if (!domain || INVALID_SEED_DOMAINS.has(domain)) continue;
    const company = known.get(domain);
    const evidence = `${result.title || ''} ${result.content || ''} ${result.raw_content || ''}`;
    const mumbai = company?.mumbaiMmr || isMumbaiMmrLead({ location: evidence });
    const indiaLocation = evidence.match(TAVILY_INDIA_CITY)?.[0];
    if (focusMumbai && !mumbai || excludeMumbai && mumbai || !mumbai && !indiaLocation && company?.region !== 'india') continue;
    const name = company?.company || domain.split('.')[0];
    const published = extractPublishedHiringEmail(name, domain, [result]);
    if (!published.found) continue;
    const candidate = normalizeCompany({ company: name, domain, location: mumbai ? 'Mumbai MMR' : company?.location || `${indiaLocation}, India`, region: 'india',
      mumbaiMmr: Boolean(mumbai), source: 'Tavily official hiring page', sourceUrl: result.url });
    if (candidate) candidates.push({ ...candidate, published });
  }
  return candidates;
}

async function getTavilyFallback(cache, { focusMumbai, excludeMumbai, catalog, onProgress, persist, search }) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const now = Date.now();
  const usage = cache.tavilyFallback || {};
  const used = usage.day === today ? usage.used || 0 : 0;
  if (used >= TAVILY_DAILY_SEARCH_LIMIT || now - (usage.lastAt || 0) < TAVILY_FALLBACK_INTERVAL) return [];
  const service = search ? null : require('./tavilySearchService');
  if (service && !service.hasActiveKeys()) {
    onProgress?.('DISCOVER', 'Tavily fallback unavailable: no active search key or quota.', 'warning');
    return [];
  }
  const places = focusMumbai ? TAVILY_MUMBAI_QUERIES : TAVILY_INDIA_QUERIES;
  const location = places[(usage.cursor || 0) % places.length];
  cache.tavilyFallback = { day: today, used: used + 1, lastAt: now, cursor: (usage.cursor || 0) + 1 };
  persist(cache);
  onProgress?.('DISCOVER', `Tavily fallback: locating published software hiring addresses in ${location} (${used + 1}/${TAVILY_DAILY_SEARCH_LIMIT} daily searches).`, 'info');
  try {
    const results = await (search || service.search.bind(service))(`software IT technology company careers jobs internship HR email contact ${location} India "apply" "email"`, {
      searchDepth: 'basic', maxResults: 12, timeoutMs: 15000, feature: 'Company discovery fallback',
      excludeDomains: ['linkedin.com', 'indeed.com', 'naukri.com', 'glassdoor.com', 'internshala.com', 'facebook.com', 'instagram.com']
    });
    return tavilyHiringCandidates(results, { focusMumbai, excludeMumbai, catalog });
  } catch (error) {
    onProgress?.('DISCOVER', `Tavily fallback unavailable (${error.statusCode ? `HTTP ${error.statusCode}` : 'search failed or quota unavailable'}). Free sources remain active.`, 'warning');
    return [];
  }
}

async function discoverFreeCompanyLeads({ countNeeded = 50, region = 'all', focusMumbai = false, excludeMumbai = false, excludedDomains = [], onProgress, onLeadFound } = {}, dependencies = {}) {
  const count = Math.max(1, Math.min(100, Number(countNeeded) || 50));
  const cache = dependencies.cache || loadCache();
  const persist = dependencies.persist || saveCache;
  const catalog = dependencies.catalog || readLocalCatalog();
  const cursor = cache.cursor || 0;
  const city = INDIA_BOXES[Math.floor(cursor / 6) % INDIA_BOXES.length];
  const buckets = [];
  if (region !== 'foreign' && !excludeMumbai) buckets.push('mumbai');
  if (region !== 'foreign' && !focusMumbai) buckets.push('india');
  if (region !== 'india') buckets.push('foreign');
  const wikiPages = buckets.map(bucket => ({ bucket, ...nextWikidataPage(cache, bucket) }));
  const sources = dependencies.sourceRows ? Promise.resolve(dependencies.sourceRows) : Promise.all([
    cachedSource(cache, `Public hiring boards ${cursor % 42}`, () => readHiringBoardCompanies(catalog, cursor % 42), onProgress, 6 * 60 * 60 * 1000),
    ...wikiPages.map(({ bucket, cities, group, page }) => cachedSource(cache,
      `Wikidata ${bucket} expanded group ${group + 1} page ${page + 1}`,
      () => readWikidataCompanies(cities, bucket === 'foreign' ? 'foreign' : 'india', page * 350), onProgress)),
    ...(region !== 'foreign' && !excludeMumbai ? [cachedSource(cache, 'OpenStreetMap Mumbai MMR', () => readOsmCompanies('Mumbai MMR', MUMBAI_BOX), onProgress),
      cachedSource(cache, 'STPI company directory', readStpiCompanies, onProgress, 30 * DAY)] : []),
    ...(region !== 'foreign' && !focusMumbai ? [cachedSource(cache, `OpenStreetMap ${city[0]}`, () => readOsmCompanies(city[0], city[1]), onProgress)] : [])
  ]);
  onProgress?.('FREE-DISCOVER', 'Searching public company data and official websites using local extraction. No paid search or AI requests.', 'info');
  const isDuplicate = dependencies.isDuplicate || (company => outreach.duplicate({ domain: company.domain, company: company.company }));
  const candidateLimit = Math.min(180, Math.max(60, count * 4));
  const filters = { focusMumbai, excludeMumbai, excludedDomains, checked: cache.checked, isDuplicate, includeTeamEmails: Boolean(dependencies.includeTeamEmails) };
  function selectCandidates(rows, limit) {
    if (region !== 'all') return prioritizeCandidates(rows, { ...filters, region, limit });
    const india = prioritizeCandidates(rows, { ...filters, region: 'india', limit });
    const foreign = prioritizeCandidates(rows, { ...filters, region: 'foreign', limit });
    const selected = [];
    let i = 0, j = 0;
    while (selected.length < limit && (i < india.length || j < foreign.length)) {
      if (i < india.length) selected.push(india[i++]);
      if (j < foreign.length && selected.length < limit) selected.push(foreign[j++]);
    }
    return selected;
  }
  const crawl = dependencies.crawl || crawlCompanyCareers;
  const validate = dependencies.validate || (email => validateRecipient(email, { customProvider: new LocalDnsOnlyProvider() }));
  const verified = [];
  async function verifyCandidates(candidates) {
    let index = 0;
    async function worker() {
      while (index < candidates.length && verified.length < count) {
        const company = candidates[index++];
        if (!reservationRegistry.tryReserve(company.domain)) continue;
        try {
          const pages = company.published ? [] : await crawl(company.domain, company.company, {sourceUrl:company.sourceUrl});
          if (!company.published && !pages?.length) {
            cache.checked[company.domain] = { retryAt: Date.now() + 60 * 60 * 1000, status: 'website_unavailable' };
            continue;
          }
          const published = company.published || (dependencies.includeTeamEmails
            ? extractStartupOrTeamEmail(company.company, company.domain, pages)
            : extractPublishedHiringEmail(company.company, company.domain, pages));
          if (!published.found) {
            cache.checked[company.domain] = { retryAt: Date.now() + 2 * DAY, status: dependencies.includeTeamEmails ? 'no_public_team_email' : 'no_public_hiring_email' };
            continue;
          }
          if (company.region === 'india' && !company.mumbaiMmr && focusMumbai) continue;
          const validation = await validate(published.email);
          if (!validation?.canSend || isDuplicate(company)) {
            cache.checked[company.domain] = { retryAt: Date.now() + DAY, status: 'validation_rejected' };
            continue;
          }
          if (verified.length >= count) return;
          const { published: evidence, ...companyRecord } = company;
          const lead = { ...companyRecord, ...published, type: company.location, region: company.region, mumbaiMmr: company.mumbaiMmr,
            verificationStatus: 'published_hiring_address_dns_validated', sourceDoc: `Free discovery (${company.source})`, companySourceUrl: company.sourceUrl, discoveredAt: new Date().toISOString() };
          verified.push(lead);
          cache.checked[company.domain] = { retryAt: Date.now() + 7 * DAY, status: 'verified' };
          onLeadFound?.(lead);
          onProgress?.('FREE-DISCOVER', `Verified ${company.company} (${verified.length}/${count}) from its website.`, 'success');
        } catch (error) {
          cache.checked[company.domain] = { retryAt: Date.now() + 60 * 60 * 1000, status: 'retry' };
        } finally { reservationRegistry.release(company.domain); }
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, candidates.length) }, worker));
  }

  // Begin checking cached and local websites while fresh public sources load.
  const cachedRows = Object.values(cache.sources).flatMap(source => source.rows || []);
  const localRows = [...cachedRows, ...catalog];
  const initial = selectCandidates(localRows, Math.min(40, candidateLimit));
  await verifyCandidates(initial);
  const publicCompanies = (await sources).flat();
  if(!dependencies.sourceRows && !dependencies.catalog){
    const bucket=region==='foreign'?'foreign':focusMumbai?'mumbai':'india'
    const extra=await require('./localCompanySearch').searchCompanies(cache,bucket,normalizeCompany,onProgress)
    publicCompanies.unshift(...extra)
  }
  const imported = dependencies.imported || readOpenCompanyImports([...catalog, ...publicCompanies]);
  cache.cursor = (cursor + 6) % 420;
  cache.wikiRegionCursors ||= {};
  for (const { bucket, next } of wikiPages) cache.wikiRegionCursors[bucket] = next;
  persist(cache);
  const remaining = selectCandidates([...publicCompanies, ...imported, ...localRows], candidateLimit - initial.length);
  onProgress?.('FREE-DISCOVER', `Checking ${remaining.length} additional company websites for published hiring addresses.`, 'info');
  await verifyCandidates(remaining);
  if (verified.length === 0 && region !== 'foreign' && (!dependencies.sourceRows || dependencies.searchFallback)) {
    const fallback = await getTavilyFallback(cache, { focusMumbai, excludeMumbai, catalog: [...catalog, ...publicCompanies], onProgress, persist, search: dependencies.searchFallback });
    const candidates = prioritizeCandidates(fallback, { ...filters, region: 'india', checked: {}, limit: 12 });
    await verifyCandidates(candidates);
  }
  persist(cache);
  return verified;
}

module.exports = { discoverFreeCompanyLeads, normalizeCompany, prioritizeCandidates, parseStpiMemberText, parseCompanyCsv, nextWikidataPage, tavilyHiringCandidates };
