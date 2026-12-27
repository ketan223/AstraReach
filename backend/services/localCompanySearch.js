const sectors=['software startups','AI startups','SaaS startups','web development agency','seed stage startups','fintech startups','logistics tech','edtech startups','healthtech startups','digital marketing agency','robotics engineering','cloud DevOps consultancies','small IT companies','automation startups','B2B startups','data analytics companies']
const areas={mumbai:['Mumbai','Navi Mumbai','Thane','Andheri','Powai','Goregaon','Malad','Bandra','Vashi','Airoli','Lower Parel','Worli','Vikhroli'],india:['Pune','Hyderabad','Bengaluru','Chennai','Noida','Ahmedabad','Delhi','Kolkata','Gurugram','Jaipur','Kochi','Indore'],foreign:['London','Singapore','Berlin','Toronto','Sydney','Austin','New York']}
async function searchCompanies(cache,bucket,normalize,progress){
 const now=Date.now()
 cache.localSearch ||= {cursor:{},next:0}
 const state=cache.localSearch
 if(now<state.next)return []
 state.next=now+30000
 const cities=areas[bucket]
 const n=state.cursor[bucket]||0
 const city=cities[n%cities.length]
 const sector=sectors[(Math.floor(n/cities.length)+n%cities.length)%sectors.length]
 state.cursor[bucket]=(n+1)%(cities.length*sectors.length)
 const suffix = n%3===0 ? 'careers hr email' : n%3===1 ? 'team founders email contact' : 'about contact email'
 const q=city+' '+sector+' '+suffix
 try{
  const response=await fetch('http://search:8080/search?'+new URLSearchParams({q,format:'json',engines:'google,bing,yahoo'}),{signal:AbortSignal.timeout(22000)})
  if(!response.ok)throw Error('HTTP '+response.status)
  const data=await response.json()
  const rows=[]
  for(const hit of data.results||[]){
   const evidence=[hit.title,hit.content].join(' ')
   if(!evidence.toLowerCase().includes(city.toLowerCase()))continue
   const row=normalize({company:hit.title.split(/ [|–—-] /).find(part=>!/^careers?$|^jobs?$|^team$|^about$/i.test(part))||hit.title,website:hit.url,location:city,region:bucket==='foreign'?'foreign':'india',source:'Local search '+(hit.engines||[hit.engine]).join(', '),sourceUrl:hit.url})
   if(!row||/^(?:startup|wellfound|cutshort|ycombinator|justdial|ambitionbox|indeed|glassdoor|internshala|linkedin|naukri|foundit|jooble|quikr|jobhai|simplyhired|shine|reddit|facebook|instagram|youtube|wikipedia|google|bing|yahoo|apna|workindia|unstop|timesjobs|clutch|goodfirms|tracxn|crunchbase|zaubacorp|tofler|indiamart|tradeindia|sulekha)\./i.test(row.domain))continue
   row.company=row.domain.split('.')[0]
   rows.push(row)
  }
  progress?.('DISCOVER',city+' · '+sector+' · '+rows.length+' candidate pages from local search. '+(data.unresponsive_engines||[]).map(x=>x.join(' ')).join(', '),'info')
  return rows
 }catch(error){progress?.('DISCOVER','Local search unavailable: '+error.message,'warning');return []}
}
module.exports={searchCompanies}

