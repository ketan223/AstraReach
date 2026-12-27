const isIntern = item=>item.kind==='internship'||/\b(?:interns?|internships?|trainee|apprentice)\b/i.test([item.title,item.role,item.category,item.employmentType].join(' '))
function evidence(text){
 const body=text.replace(/&(?:#8377|#x20b9|rupee);/gi,'₹').replace(/&nbsp;/g,' ').replace(/\s+/g,' ')
 if(/\b(?:unpaid|unremunerated|no stipend|without (?:a )?stipend|incentives? only|commission only|pay to apply|unpaid internship|performance[- ]based only)\b/i.test(body))return ''
 return body.match(/\bstipend\s*[:–-]?\s*(?:₹|INR|Rs\.?)\s*[1-9][0-9,]*(?:\s*[-–]\s*(?:₹|INR|Rs\.?)?\s*[1-9][0-9,]*)?\s*(?:\/|per\s+)(?:month|week|day|hour|annum)\b/i)?.[0]||''
}
async function verify(rows){
 const paid=[]
 const cached=new Map()
 for(const mode of ['mumbai','outside_mumbai','remote']){
   try{
     const entries=JSON.parse(require('fs').readFileSync(require('path').join(__dirname,'../data/hiring_radar_'+mode+'.json'),'utf8')).items
     for(const row of entries)if(eligible(row))cached.set(row.applyUrl,row)
   }catch{}
 }
 rows=rows.filter(row=>{
   const old=cached.get(row.applyUrl)
   if(old && old.stipendEvidence===row.stipendEvidence && old.company===row.company && old.title===row.title){
     paid.push({...row,paidVerified:true,paidModel:old.paidModel,paidCheckedAt:old.paidCheckedAt})
     return false
   }
   return true
 })
 for(let i=0;i<rows.length;i+=12){
  const batch=rows.slice(i,i+12)
   const keys=batch.map((_,n)=>'role'+n)
   const schema={type:'object',properties:Object.fromEntries(keys.map(key=>[key,{type:'boolean'}])),required:keys,additionalProperties:false}
  try{
   const r=await fetch('http://ollama:11434/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(160000),body:JSON.stringify({model:'ministral-3:8b',stream:false,options:{temperature:0,num_ctx:2048,num_predict:160},format:schema,messages:[{role:'system',content:'Check EVERY stipend independently. True for any published positive fixed stipend, including below INR 10000, and ranges with a positive minimum. False for zero, unpaid, optional or incentives only. No minimum threshold.'},{role:'user',content:JSON.stringify(Object.fromEntries(batch.map((x,id)=>[keys[id],x.stipendEvidence])))}]})})
   if(!r.ok)throw Error('Ollama HTTP '+r.status)
   const decisions=JSON.parse((await r.json()).message.content)
   batch.forEach((row,id)=>{if(decisions[keys[id]]===true)paid.push({...row,paidVerified:true,paidModel:'ministral-3:8b',paidCheckedAt:new Date().toISOString()})})
  }catch(e){console.warn('[Radar] Local stipend check unavailable:',e.message)}
 }
 return paid
}
function eligible(item){return !isIntern(item)||Boolean(item.paidVerified&&item.paidModel==='ministral-3:8b'&&item.applyUrl&&Date.parse(item.paidCheckedAt)>Date.now()-86400000&&evidence(item.stipendEvidence||''))}
module.exports={isIntern,evidence,verify,eligible}
