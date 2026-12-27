async function localChat(url,options){
  const payload=JSON.parse(options.body)
  payload.keep_alive='15m'
  for(let attempt=0;attempt<2;attempt++){
    const signal=AbortSignal.timeout(attempt===0?300000:420000)
    try{
      const response=await fetch(url,{...options,body:JSON.stringify(payload),signal})
      if(!response.ok && [429,502,503,504].includes(response.status)){
        await response.body?.cancel()
        throw Object.assign(new Error('Ollama busy'),{retry:true})
      }
      const data=await response.json()
      return {ok:response.ok,status:response.status,json:async()=>data}
    }catch(error){
      if(attempt||(!signal.aborted&&!error.retry&&error.name!=='TimeoutError'))throw error
      console.warn('Local Ollama busy or timed out. Retrying once with a longer deadline.')
      await new Promise(resolve=>setTimeout(resolve,3000))
    }
  }
}
module.exports=localChat
