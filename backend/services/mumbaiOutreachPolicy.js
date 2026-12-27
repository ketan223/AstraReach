const MUMBAI_SHARE = 0.5;
const MMR_LOCATION = /\b(?:mumbai|bombay|mmr|thane|navi mumbai|andheri|goregaon|malad|powai|bkc|bandra|dadar|kurla|ghatkopar|lower parel|worli|chembur|vikhroli|kanjurmarg|mulund|borivali|kandivali|santacruz|marol|sakinaka|vashi|airoli|mahape|belapur|panvel|nerul|kharghar|kalyan|dombivli|mira road|bhayandar|vasai|virar)\b/i;

function isMumbaiMmrLead(lead) {
  if (!lead || lead.region === 'foreign') return false;
  if (typeof lead.mumbaiMmr === 'boolean') return lead.mumbaiMmr;
  const catalogLocation = /^Autonomous Discovery\s*\([^)]* - ([^)]+)\)$/i.exec(lead.sourceDoc || '')?.[1];
  return [lead.location, lead.city, lead.type, catalogLocation].some(value => MMR_LOCATION.test(String(value || '')));
}

function requiresMumbai(indiaSent, mumbaiSent) {
  return mumbaiSent < Math.ceil((indiaSent + 1) * MUMBAI_SHARE);
}

function findIndianLead(queue, isIndian, mustUseMumbai) {
  if (mustUseMumbai) {
    const mumbai = queue.findIndex(lead => isIndian(lead) && isMumbaiMmrLead(lead));
    return mumbai >= 0 ? mumbai : queue.findIndex(isIndian);
  }
  const other = queue.findIndex(lead => isIndian(lead) && !isMumbaiMmrLead(lead));
  return other >= 0 ? other : queue.findIndex(isIndian);
}

const FREE_QUEUE_TARGETS = Object.freeze({ mumbai: 417, india: 416, foreign: 167 });
const FREE_QUEUE_TARGET = Object.values(FREE_QUEUE_TARGETS).reduce((sum, count) => sum + count, 0);

function freeQueueBucket(lead, isIndian) {
  return !isIndian(lead) ? 'foreign' : isMumbaiMmrLead(lead) ? 'mumbai' : 'india';
}

function countFreeQueue(queue, isIndian) {
  const counts = { mumbai: 0, india: 0, foreign: 0 };
  for (const lead of queue) counts[freeQueueBucket(lead, isIndian)]++;
  return counts;
}

module.exports = { MUMBAI_SHARE, isMumbaiMmrLead, requiresMumbai, findIndianLead, FREE_QUEUE_TARGETS, FREE_QUEUE_TARGET, freeQueueBucket, countFreeQueue };
