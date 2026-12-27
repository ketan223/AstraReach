const fs=require('node:fs')
const path=require('node:path')
async function plan(){
 const response=await require('./localChat.cjs')('http://ollama:11434/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
 model:'ministral-3:8b',stream:false,options:{num_ctx:2048,num_predict:400,temperature:0.6},
 format:{type:'object',properties:{queries:{type:'array',items:{type:'string'},minItems:10,maxItems:10}},required:['queries']},
 messages:[{role:'user',content:'Create 10 varied short English search queries for official IT employer careers pages in Mumbai MMR. Target software developer internships, data science, AI and full stack freshers. Include Mumbai or Thane in each query. Vary suburbs and sectors. Include careers or hiring and a resume submission phrase. No email addresses, no invented companies, no job portals. Return JSON queries.'}]})})
 if(!response.ok)throw Error('Local Ollama HTTP '+response.status)
 const result=JSON.parse((await response.json()).message.content)
 const queries=[...new Set(result.queries.filter(q=>typeof q==='string'&&q.length<=160&&/Mumbai|Thane/i.test(q)&&!/@|https?:|[\r\n]/.test(q)))]
 if(!queries.length)throw Error('No valid local queries')
 return queries
}
module.exports=plan
if(require.main===module)plan().then(q=>{fs.writeFileSync(path.join(__dirname,'../backend/data/plan.log'),JSON.stringify({created:Date.now(),queries:q}));console.log(q.length,q[0])}).catch(e=>{console.error(e.message);process.exitCode=1})
