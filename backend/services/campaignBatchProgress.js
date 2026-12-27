// Daily successful sends are the durable source of autonomous batch progress.
function batchProgressForTotal(totalSent, batchSize) {
  const size = Math.max(1, Number(batchSize) || 60);
  const total = Math.max(0, Number(totalSent) || 0);
  return {
    currentBatchNumber: Math.floor(total / size) + 1,
    sentInCurrentBatch: total % size
  };
}

module.exports = { batchProgressForTotal };
