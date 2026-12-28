const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const dns = require('node:dns').promises
const { sanitizeApexDomain } = require('../backend/services/leadDeduplicator')
const { crawlCompanyCareers, fetchWithRedirect, parseCompanyPage } = require('../backend/services/directWebCrawler')
const { extractPublishedHiringEmail } = require('../backend/services/leadExtractor')
const { createOutreachGuard } = require('../backend/services/outreachDeduplication')
const {promisify}=require('node:util')
const execFile=promisify(require('node:child_process').execFile)
async function hasMx(domain) {
  if(!/^[a-z0-9.-]+$/i.test(domain)) return false
  try { return (await dns.resolveMx(domain)).some(record=>record.exchange) }
  catch(error){
    if(process.platform!=='win32'||!['ECONNREFUSED','ETIMEOUT','ESERVFAIL'].includes(error.code))throw error
    const {stdout}=await execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',"(Resolve-DnsName -Name '"+domain+"' -Type MX -DnsOnly -ErrorAction Stop).NameExchange"],{timeout:12000,windowsHide:true})
    return stdout.trim().length>1
  }
}
const file = path.join(__dirname, '../backend/data/finder-results.json')
let state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : { status:'Ready', rows:[], logs:[] }
if (state.status === 'Searching') state.status = 'Interrupted'
const interval = 6 * 60 * 60 * 1000
state.auto ??= true
state.nextRun ??= Date.now()
function log(message) {
  state.logs.unshift(new Date().toLocaleTimeString('en-IN') + '  ' + message)
  state.logs.length=Math.min(state.logs.length,300)
  fs.writeFileSync(file+'.tmp',JSON.stringify(state))
  fs.renameSync(file+'.tmp',file)
}
const {isMumbaiMmrLead}=require('../backend/services/mumbaiOutreachPolicy')
const {canApply}=require('./application.cjs')
async function verifyForQueue(row,body,duplicate){
  const email=row.email.toLowerCase()
  const index=body.toLowerCase().indexOf(email)
  if(index<0 || !canApply(body,email))return 'Review instructions'
  if(duplicate(row))return 'Already contacted'
  const location=body.match(/\b(?:Navi Mumbai|Mumbai|Thane|Andheri|Goregaon|Powai|Pune|Bengaluru|Hyderabad|Chennai|Noida|Delhi|Gurugram|Ahmedabad|Kolkata|India)\b/i)?.[0]
  if(!location)return 'Review location'
  if(!await hasMx(email.split('@')[1]))return 'MX unavailable'
  return {company:row.domain.split('.')[0],domain:row.domain,email,sourceUrl:row.url,location,region:'india',
    mumbaiMmr:isMumbaiMmrLead({location}),sourceDoc:'Local hiring finder',discoveredAt:new Date().toISOString(),
    verificationStatus:'published_hiring_address_dns_validated'}
}
async function syncSaved(){
  const {duplicate}=createOutreachGuard(path.join(__dirname,'../backend/data'))
  for(const row of state.rows){
    if(row.lead && canApply(row.evidence,row.email) && Date.now()-Date.parse(row.lead.discoveredAt)<7*86400000)continue
    row.lead=null
    try{
      const page=await fetchWithRedirect(row.url,row.domain)
      if(!page) throw Error('Source unavailable')
      const body=parseCompanyPage(page.html,page.url,row.domain).text.replace(/\s+/g,' ')
      const result=await verifyForQueue(row,body,duplicate)
      row.lead=typeof result==='object'?result:null
      row.review=row.lead?'Eligible for queue':result
    }catch{row.review='Recheck pending'}
    log(row.domain+' · '+row.review)
  }
}
const review=require('./review.cjs')
let reviewChain=Promise.resolve()
function enqueueReview(domain,pages,baseline,source){
  if(!pages.length)return
  const batch=state.startedAt
  state.aiPending++
  reviewChain=reviewChain.then(async()=>{
    if(state.startedAt!==batch)return
    try{
      const entry=await review(domain,pages,baseline)
      if(entry && state.startedAt===batch)state.aiRows.push({...entry,source})
    }catch(error){if(state.startedAt===batch){state.aiErrors++;log(domain+' · AI failed: '+error.message)}console.error(domain,error.message)}
    finally{if(state.startedAt===batch){state.aiPending--;log('Local AI review · '+domain)}}
  })
}
async function run(place, role, pilot, automatic=false) {
  const radarQueries=new Map()
  if(pilot){
    const {stillActionable}=require('../backend/services/hiringDriveRadar')
    for(const scope of ['mumbai','outside_mumbai','remote']){
      const radarFile=path.join(__dirname,'../backend/data/hiring_radar_'+scope+'.json')
      if(!fs.existsSync(radarFile))continue
      const records=JSON.parse(fs.readFileSync(radarFile,'utf8')).items
      for(const kind of ['internship','job']){
        const eligible=records.filter(item=>item.kind===kind && stillActionable(item) && item.company && !state.rows.some(row=>row.company===item.company))
        if(!eligible.length)continue
        const item=eligible[Math.floor(Date.now()/interval)%eligible.length]
        const q=item.company+' '+item.title+' careers hiring India'
        radarQueries.set(q,item)
      }
    }
  }
  const queries = pilot ? [...radarQueries.keys(),...require('./queries.json'), ...['banks insurance','pharma healthcare','logistics manufacturing','retail ecommerce','education consulting','construction real estate','media advertising','hospitality travel'].flatMap(sector=>['Mumbai MMR','India'].map(city=>city+' '+sector+' AI automation hiring resume'))] : [place+' '+role+' careers "send your resume" hiring email']
  state = {...state,status:'Searching',googleResults:0,aiPending:0,aiErrors:0,aiRows:[],automatic,startedAt:Date.now(),initialCount:state.rows.length,engineIssues:[],filtered:0,contacted:0,total:queries.length,done:0,checked:0,errors:0}
  const {duplicate}=createOutreachGuard(path.join(__dirname,'../backend/data'))
  state.modelQueries=0
  const generated=new Set()
  if(pilot){
    state.currentQuery='Ministral 3 8B is preparing Mumbai searches'
    log(state.currentQuery)
    try{
      const cacheFile=path.join(__dirname,'../backend/data/plan.log')
      const cached=fs.existsSync(cacheFile)?JSON.parse(fs.readFileSync(cacheFile,'utf8')):null
      const localQueries=cached && Date.now()-cached.created<600000?cached.queries:await require('./plan.cjs')()
      for(const query of localQueries)generated.add(query)
      state.modelQueries=generated.size
      state.total+=generated.size
      log('Local Ministral generated '+generated.size+' additional queries')
    }catch(error){log('Local query planning unavailable: '+error.message)}
  }
  await syncSaved()
  const seen = new Set(state.rows.map(row=>row.domain))
  const engines=new Set(['bing','yahoo','duckduckgo','google'])
  for (const q of [...generated,...queries]) {
    if(state.stopRequested) break
    state.currentQuery=q
    if(state.done) await new Promise(resolve=>setTimeout(resolve,5000))
    if(state.stopRequested) break
    log(q)
    try {
      const params = new URLSearchParams({q:generated.has(q)||radarQueries.has(q)?q:q.split(' careers ')[0]+' careers hiring',format:'json',engines:[...engines].join(',')})
      const response = await fetch('http://search:8080/search?'+params,{signal:AbortSignal.timeout(35000)})
      if (!response.ok) throw Error('Search HTTP '+response.status)
      const data = await response.json()
      for(const [name,reason] of data.unresponsive_engines||[]){
        if(engines.delete(name)) state.engineIssues.push(name+' - '+reason)
      }
      if(!engines.size){state.errors++;log('All engines unavailable');break}
      if(!data.results.length && data.unresponsive_engines?.length) state.errors++
      log(data.results.length+' results. '+(data.unresponsive_engines||[]).map(e=>e.join(' - ')).join(', ')+' unavailable engines')
      const candidates=[]
      const googleHit=hit=>(hit.engines||[hit.engine]).includes('google')
      state.googleResults=(state.googleResults||0)+data.results.filter(googleHit).length
      for (const hit of data.results.sort((a,b)=>Number(googleHit(b))-Number(googleHit(a)))) {
        const domain=sanitizeApexDomain(hit.url)
        if (!domain.includes('.') || seen.has(domain) || /^(wikipedia|britannica|simplyhired|jobaaj|linkedin|indeed|naukri|glassdoor|internshala|youtube|facebook|instagram|reddit|foundit|google|bing|wikipedia|quora|jobs|shine|apna|x|twitter)\./.test(domain)) continue
        const description=[hit.title,hit.content,hit.url].join(' ')
        const vacancy=radarQueries.get(q)
        if(vacancy){
          const brand=vacancy.company.toLowerCase().replace(/\b(?:private|limited|pvt|ltd|inc|llp)\b/g,'').replace(/[^a-z0-9]/g,'')
          if(brand.length<3 || !domain.split('.')[0].replaceAll('-','').includes(brand) || duplicate({company:vacancy.company,domain}))continue
        }
        if(/^(?:wikihow|tripadvisor|windowscentral|jumbleanswers|dailygameanswers|jooble|magicbricks|dwello|ccm|commentcamarche)\./i.test(domain) ||
          !/\b(?:careers?|jobs?|hiring|vacancies|openings?|internships?|interns?|recruitment|join[- ]us|apply)\b/i.test(description) ||
          !/\b(?:software|developer|engineering|data|AI|ML|MERN|full[- ]?stack|technology|IT|web|programmer|coding|technical|automation|digital|analytics|artificial intelligence)\b/i.test(description)){
          state.filtered++
          continue
        }
        seen.add(domain)
        candidates.push({domain,sourceUrl:hit.url,source:(hit.engines||[hit.engine]).join(', ')})
        if(candidates.length===8) break
      }
      async function check() {
        while(candidates.length && !state.stopRequested){
          const {domain,sourceUrl,source}=candidates.shift()

          try {
            if(duplicate({domain})){state.contacted++;log(domain+' · contacted earlier');continue}
            state.checked++
            log('Checking '+domain+' via '+source)
            const pages=await crawlCompanyCareers(domain,domain,{sourceUrl})
            const hit=extractPublishedHiringEmail(domain,domain,pages)
            enqueueReview(domain,pages,hit.found?hit.email:null,source)
            if(!hit.found || duplicate({domain,email:hit.email})) continue
            const page=pages.find(p=>p.url===hit.sourceUrl)
            const body=page.raw_content.replace(/\s+/g,' ')
            const i=body.toLowerCase().indexOf(hit.email)
            if(i<0 || /^(?:fraud|scam|report|complaint|grievance|whistleblower)/i.test(hit.email)) continue
            const mx=await hasMx(hit.email.split('@')[1])
            if(!mx) continue
            const row={domain,email:hit.email,url:hit.sourceUrl,evidence:body.slice(Math.max(0,i-100),i+hit.email.length+130),query:q}
            const result=await verifyForQueue(row,body,duplicate)
            row.lead=typeof result==='object'?result:null
            row.review=row.lead?'Eligible for queue':result
            state.rows.push(row)
            log('Published contact found at '+domain)
          }catch(error){log(domain+' · '+(error.code||'Check failed'))}
        }
      }
      await Promise.all([check(),check(),check()])
    }catch(error){state.errors++; log(error.message)}
    state.done++
    log('Completed '+state.done+'/'+state.total)
  }
  state.status=state.stopRequested?'Stopped':engines.size?'Finished':'Engines unavailable'
  state.stopRequested=false
  state.currentQuery=''
  state.finishedAt=Date.now()
  state.nextRun=state.finishedAt+interval
  log('Review the role and location on each source page before applying.')
}
function launch(place,role,pilot,automatic=false){
  state.stopRequested=false
  run(place,role,pilot,automatic).catch(error=>{
    state.status='Failed'
    state.nextRun=Date.now()+interval
    log('Search failed: '+error.message)
  })
}
function schedule(){
  if(state.auto && state.status!=='Searching' && Date.now()>=state.nextRun) launch('Mumbai','Software developer intern',true,true)
}
http.createServer((req,res)=>{
  const send=(status,type,value)=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(value)}
  if(req.headers.host!==('127.0.0.1:'+(process.env.FINDER_PUBLIC_PORT||'15061')))return send(403,'text/plain','Local access only')
  if(req.url==='/status')return send(200,'application/json',JSON.stringify({service:'hr-local-finder',...state}))
  if(req.url==='/')return send(200,'text/html',fs.readFileSync(path.join(__dirname,'finder.html')))
  if(req.url==='/contacts.csv'){
    const fields=['domain','email','url','evidence','query']
    const quote=v=>'"'+String(v).replace(/^[\s]*[=+@-]/,"'$&").replaceAll('"','""')+'"'
    res.setHeader('Content-Disposition','attachment; filename=contacts.csv')
    return send(200,'text/csv','\uFEFF'+[fields,...state.rows.map(r=>fields.map(k=>r[k]))].map(row=>row.map(quote).join(',')).join('\r\n'))
  }
  if(req.method==='POST' && req.url==='/auto' && req.headers.origin===('http://127.0.0.1:'+(process.env.FINDER_PUBLIC_PORT||'15061'))){
    state.auto=req.headers['x-auto']==='on'
    state.stopRequested=!state.auto && state.status==='Searching' && state.automatic
    if(state.auto)state.nextRun=Date.now()
    log(state.auto?'Auto search enabled':'Auto search paused')
    schedule()
    return send(200,'text/plain','Saved')
  }
  if(req.method==='POST' && req.url==='/run' && req.headers.origin===('http://127.0.0.1:'+(process.env.FINDER_PUBLIC_PORT||'15061'))){
    if(state.status==='Searching')return send(409,'text/plain','Already running')
    const params=new URLSearchParams(req.headers['x-finder-query']||'')
    const place=params.get('place')?.trim(),role=params.get('role')?.trim()
    if(!place||!role||place.length>80||role.length>100)return send(400,'text/plain','Check location and role')
    launch(place,role,params.get('pilot')==='true')
    return send(202,'text/plain','Started')
  }
  send(404,'text/plain','Unknown route')
}).listen(15061,'0.0.0.0',()=>{if(state.status!=='Searching')syncSaved().catch(console.error).finally(schedule);setInterval(schedule,15000)})
