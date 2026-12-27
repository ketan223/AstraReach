function canApply(body,email){
  const i=body.toLowerCase().indexOf(email.toLowerCase())
  if(i<0 || !/^(?:careers?|jobs?|hr|talent|hiring|recruitment)(?:[._+-][a-z0-9]+)*@/i.test(email))return false
  const before=body.slice(Math.max(0,i-130),i).split('@').pop()
  const after=body.slice(i+email.length,i+email.length+130).split('@')[0]
  if(/\b(?:do not|don't|never|no applications|portal only|fraud|scam|complaints?)\b/i.test(before+' '+after))return false
  return /\b(?:send|share|submit|email|mail|forward)\b.{0,55}\b(?:resume|cv|application)s?\b.{0,30}$|\bapply (?:at|to|via|by email)\s*[: -]*$/i.test(before) ||
    /^[\s:|–—-]*(?:please )?(?:send|share|submit|email|mail|forward)\b.{0,45}\b(?:resume|cv|application)s?\b.{0,20}\b(?:here|to this address|to this email)\b/i.test(after)
}
module.exports={canApply}
