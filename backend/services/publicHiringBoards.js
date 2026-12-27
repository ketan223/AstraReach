const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');

// Company board identifiers are discovery seeds. Listings are fetched from the
// official public ATS feeds on every scan.
const seeds = [
  ['greenhouse','scaleai','Scale AI'], ['greenhouse','sambanovasystems','SambaNova'], ['greenhouse','gleanwork','Glean'],
  ['ashby','sarvam','Sarvam AI'], ['ashby','perplexity','Perplexity'], ['lever','suki','Suki AI'],
  ['greenhouse','postman','Postman'], ['greenhouse','atlan','Atlan'], ['lever','highlevel','HighLevel'],
  ['lever', 'clevertap', 'CleverTap'], ['lever', 'zeta', 'Zeta'],
  ['lever', 'dreamsports', 'Dream Sports'], ['lever', 'upstox', 'Upstox'],
  ['lever', 'nielsen', 'Nielsen'], ['lever', 'gupshup', 'Gupshup'],
  ['lever', 'browserstack', 'BrowserStack'], ['greenhouse', 'browserstack', 'BrowserStack'],
  ['greenhouse', 'razorpay', 'Razorpay'], ['greenhouse', 'databricks', 'Databricks'],
  ['greenhouse', 'stripe', 'Stripe'], ['greenhouse', 'cloudflare', 'Cloudflare'],
  ['greenhouse', 'speechify', 'Speechify'], ['greenhouse', 'rubrik', 'Rubrik'],
  ['greenhouse', 'mongodb', 'MongoDB'], ['greenhouse', 'meesho', 'Meesho'],
  ['greenhouse', 'zeta', 'Zeta'], ['ashby', 'groww', 'Groww'],
  ['smartrecruiters', 'NielsenIQ', 'NielsenIQ'], ['smartrecruiters', 'PublicisGroupe', 'Publicis Groupe'],
  ['smartrecruiters', 'Believe', 'Believe'], ['smartrecruiters', 'Visa', 'Visa'],
  ['smartrecruiters', 'Experian', 'Experian'], ['smartrecruiters', 'Jellyfish', 'Jellyfish'],
  ['smartrecruiters', 'WNSGlobalServices', 'WNS'], ['smartrecruiters', 'AECOM', 'AECOM'],
  ['lever', 'fynd', 'Fynd'], ['lever', 'haptik', 'Haptik'], ['greenhouse', 'clevertap', 'CleverTap'],
  ['lever', 'bookmyshow', 'BookMyShow'],
  ['internshala', 'mumbai', 'Internshala Mumbai'],
  ['internshala', 'remote', 'Internshala Remote']
];

function boardSeeds(mode = 'mumbai') {
  const boards = new Map(seeds.map(board => [board[0] + ':' + board[1], board]));
  if (mode === 'outside_mumbai') {
    boards.set('internshala:outside_mumbai', ['internshala', 'outside_mumbai', 'Internshala Rest of India']);
  }
  try {
    const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/opportunities.json'), 'utf8'));
    for (const item of Array.isArray(catalog) ? catalog : []) {
      for (const value of [item.directApplyUrl, item.sourceUrl]) {
        if (!value) continue;
        let url;
        try { url = new URL(value); } catch { continue; }
        const host = url.hostname;
        const provider = host === 'jobs.lever.co' ? 'lever'
          : ['boards.greenhouse.io', 'job-boards.greenhouse.io'].includes(host) ? 'greenhouse'
            : host === 'jobs.ashbyhq.com' ? 'ashby' : '';
        const token = url.pathname.split('/').filter(Boolean)[0];
        if (provider && token && /^[\w-]+$/.test(token)) {
          const key = provider + ':' + token;
          if (!boards.has(key)) boards.set(key, [provider, token, item.company || token]);
        }
      }
    }
  } catch {}
  return [['ai-feed',mode,'AI internships'], ...[...boards.values()].filter(b=>b[0]!=='internshala'||b[1]===mode).slice(0,42)];
}

function requestText(url, signal) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36'
      }
    }, response => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error('Board unavailable'));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 3000000) request.destroy(new Error('Board too large'));
        else chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      response.on('error', reject);
    });
    request.setTimeout(8000, () => request.destroy(new Error('Board timeout')));
    request.on('error', reject);
  });
}

function stripTags(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#8377;|&rsquo;|&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseInternshalaHtml(html, fallbackLoc, isFresherJob = false) {
  const blocks = String(html || '').split(/class="[^"]*\bindividual_internship\b[^"]*"/).slice(1);
  const items = [];
  for (const block of blocks) {
    const titleMatch = block.match(/class="job-title-href"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
      || block.match(/href="(\/(?:internship|job)\/detail\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!titleMatch) continue;
    const relUrl = titleMatch[1].trim();
    const title = stripTags(titleMatch[2]);
    const compMatch = block.match(/class="company-name"[^>]*>([\s\S]*?)<\/p>/i);
    const company = stripTags(compMatch?.[1] || '') || 'Tech Company';
    const locMatch = block.match(/class="row-1-item locations"[\s\S]{0,600}?<span>([\s\S]*?)<\/span>/i);
    const location = stripTags(locMatch?.[1] || '') || fallbackLoc;
    const stipMatch = block.match(/class="stipend"[^>]*>([\s\S]*?)<\/span>/i);
    const stipend = stripTags(stipMatch?.[1] || '');
    const fullUrl = relUrl.startsWith('http') ? relUrl : `https://internshala.com${relUrl}`;
    const isRemote = /work from home|remote/i.test(location + ' ' + fallbackLoc);
    items.push({
      company,
      title,
      location: isRemote && !/mumbai/i.test(location) ? 'Remote (Work From Home, India)' : location,
      workMode: isRemote ? 'Remote' : 'On-site / Hybrid',
      employmentType: isFresherJob ? 'Fresher Full-Time' : 'Internship',
      requirements: stipend ? `Stipend / CTC: ${stipend}` : '',
      roleEvidence: `${title} ${stipend} ${location}`,
      url: fullUrl,
      applyUrl: fullUrl
    });
  }
  return items;
}

const aiFeeds = ['artificial-intelligence-ai','machine-learning','data-science','computer-vision','natural-language-processing-nlp','deep-learning','python-django']
let feedCache
async function scanAiFeeds(){
  const jobs=new Map()
  const tasks=aiFeeds.map(slug=>'https://internshala.com/internships/'+slug+'-internship/')
  async function crawl(){
    while(tasks.length){
      const root=tasks.shift()
      for(let page=1;page<=3;page++){
        try{
          const html=await requestText(root+(page===1?'':'page-'+page+'/'),AbortSignal.timeout(8500))
          for(const row of parseInternshalaHtml(html,'India'))jobs.set(row.url,row)
          if(!html.includes('/page-'+(page+1)+'/'))break
        }catch{break}
      }
    }
  }
  await Promise.all([crawl(),crawl(),crawl()])
  return [...jobs.values()]
}
function aiFeed(){
  if(!feedCache||Date.now()-feedCache.at>600000)feedCache={at:Date.now(),promise:scanAiFeeds()}
  return feedCache.promise
}

async function readInternshalaFeed(scope, signal) {
  const feeds = scope === 'mumbai'
    ? [
        ['https://internshala.com/internships/artificial-intelligence-ai,full-stack-development,machine-learning,node-js,python-django,react-js,web-development-internship-in-mumbai/', 'Mumbai, India', false],
        ['https://internshala.com/fresher-jobs/fresher-jobs-in-mumbai/', 'Mumbai, India', true]
      ]
    : scope === 'remote'
      ? [
          ['https://internshala.com/internships/work-from-home-artificial-intelligence-ai,full-stack-development,machine-learning,node-js,react-js,web-development-internships/', 'Remote (Work From Home, India)', false]
        ]
      : [
          ['https://internshala.com/internships/artificial-intelligence-ai,full-stack-development,machine-learning,node-js,python-django,react-js,web-development-internship-in-bangalore,pune,hyderabad,delhi/', 'Rest of India', false],
          ['https://internshala.com/fresher-jobs/software-development,web-development,data-science-fresher-jobs/', 'Rest of India', true]
        ];
  const results = await Promise.allSettled(feeds.map(async ([url, fallbackLoc, isJob]) => {
    const html = await requestText(url, signal);
    return parseInternshalaHtml(html, fallbackLoc, isJob);
  }));
  return results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
}

function requestJson(url, signal) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { signal, headers: { Accept: 'application/json', 'User-Agent': 'MumbaiOpportunityRadar/1.0' } }, response => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error('Board unavailable'));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 5000000) request.destroy(new Error('Board too large'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (error) { reject(error); }
      });
      response.on('error', reject);
    });
    request.setTimeout(8000, () => request.destroy(new Error('Board timeout')));
    request.on('error', reject);
  });
}

async function readBoard([provider, token, company], signal) {
  if(provider==='ai-feed')return aiFeed();
  if (provider === 'internshala') {
    return readInternshalaFeed(token, signal);
  }
  if (provider === 'smartrecruiters') {
    const base = `https://api.smartrecruiters.com/v1/companies/${token}/postings`;
    const data = await requestJson(base + '?country=in&limit=100', signal);
    if (!Array.isArray(data.content)) throw new Error('Invalid company board');
    const candidates = data.content.filter(job => /\b(?:tech|software|developer|engineering|engineer|data|analytics|AI|IT|QA|intern|cloud|security|testing)\b/i.test(job.name || ''))
      .sort((a, b) => Number(/\bintern\b/i.test(b.name)) - Number(/\bintern\b/i.test(a.name))).slice(0, 12);
    const details = await Promise.allSettled(candidates.map(job => requestJson(base + '/' + encodeURIComponent(job.id), signal)));
    return details.flatMap(result => {
      if (result.status !== 'fulfilled') return [];
      const job = result.value;
      if (!job.applyUrl) return [];
      return [{
        company: job.company?.name || company, title: job.name,
        location: [job.location?.city, job.location?.region, job.location?.country].filter(Boolean).join(', '),
        roleEvidence: [job.department?.label, job.function?.label, job.jobAd?.sections?.jobDescription?.text].filter(Boolean).join(' ').slice(0, 1000),
        employmentType: job.typeOfEmployment?.label,
        workMode: job.location?.remote ? 'Remote' : '',
        postedAt:job.releasedDate, url: job.postingUrl || job.applyUrl, applyUrl: job.applyUrl
      }];
    });
  }
  const urls = {
    lever: `https://api.lever.co/v0/postings/${token}?mode=json`,
    greenhouse: `https://boards-api.greenhouse.io/v1/boards/${token}/jobs`,
    ashby: `https://api.ashbyhq.com/posting-api/job-board/${token}`
  };
  const data = await requestJson(urls[provider], signal);
  const jobs = provider === 'lever' ? data : data.jobs;
  if (!Array.isArray(jobs)) throw new Error('Invalid job board');
  const items = jobs.flatMap(job => {
    if (job.isListed === false || job.internal_job_id === null) return [];
    if (provider === 'lever') return [{
      company, title: job.text, location: job.categories?.location, workMode: job.workplaceType,
      roleEvidence: [job.categories?.team, job.categories?.department, job.descriptionPlain].filter(Boolean).join(' ').slice(0, 1000),
      employmentType: job.categories?.commitment,
      postedAt:job.createdAt ? new Date(job.createdAt).toISOString() : null, url: job.hostedUrl, applyUrl: job.applyUrl
    }];
    if (provider === 'ashby') return [{
      company, title: job.title, location: [job.location, ...(job.secondaryLocations || []).map(item => item.location)].filter(Boolean).join(' / '),
      roleEvidence: [job.department, job.team].filter(Boolean).join(' '), employmentType: job.employmentType,
      workMode: job.workplaceType, postedAt:job.publishedAt, url: job.jobUrl, applyUrl: job.applyUrl
    }];
    return [{ company, title: job.title, location: job.location?.name, url: job.absolute_url, applyUrl: job.absolute_url }];
  });
  return items;
}

module.exports = { requestText, boardSeeds, readBoard, parseInternshalaHtml };
