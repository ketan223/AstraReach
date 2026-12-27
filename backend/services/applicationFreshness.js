const {requestText}=require('./publicHiringBoards')
const day=86400000
function fresh(item, now=Date.now()){
  const posted=Date.parse(item.postedAt)
  return Number.isFinite(posted)&&posted<=now&&now-posted<=30*day&&Date.parse(item.applicationCheckedAt)>now-day&&(!item.applyUntil||Date.parse(item.applyUntil)>now)
}
async function checkListings(items,read=requestText){
 const results=[]
 const pending=[]
 const {isIntern,evidence,verify}=require('./paidRadar')
 const work=items.slice()
 async function worker(){
  while(work.length){
   const item=work.shift()
   if(!['job','internship'].includes(item.kind)){results.push(item);continue}
   try{
    const url=new URL(item.applyUrl)
    if(url.protocol!=='https:'||url.username||url.password||url.port||!/(^|\.)(internshala\.com|greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|myworkdayjobs\.com)$/.test(url.hostname))continue
    const html=await read(url.href,AbortSignal.timeout(8500))
    const job=Array.from(html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)).flatMap(m=>{
      try{const d=JSON.parse(m[1]);return [].concat(d['@graph']||d)}catch{return []}
    }).find(d=>d?.['@type']==='JobPosting')
    const body=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ')
    if(/applications? (?:are )?(?:closed|no longer accepted)|no longer accepting|position (?:has been )?filled|job (?:has )?expired|registration closed|apply by\s+expired/i.test(body))continue
    if(!/<(?:button|a)\b(?![^>]*(?:disabled|aria-disabled="true"))[^>]*>\s*(?:<[^>]+>\s*)*apply\b/i.test(html)&&!/<form[^>]*application/i.test(html))continue
    const date=job?.datePosted||item.postedAt
    if(!date)continue
    const end=job?.validThrough||item.applyUntil
    const deadline=end&&(/^\d{4}-\d\d-\d\d$/.test(end)?end+'T23:59:59+05:30':end.replace(' ','T').replace(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)$/,'$1+05:30'))
    const row={...item,postedAt:date,applyUntil:deadline||null,applicationCheckedAt:new Date().toISOString()}
    if(!fresh(row))continue
    if(isIntern(row)){
      const stipendEvidence=evidence(body)
      if(stipendEvidence)pending.push({...row,stipendEvidence})
    }else results.push(row)
   }catch{}
  }
 }
 await Promise.all(Array.from({length:5},worker))
 return results.concat(await verify(pending))
}
module.exports={fresh,checkListings}
