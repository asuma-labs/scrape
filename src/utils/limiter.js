export function createLimiter(minInterval) {
  let last = 0;
  let queue = Promise.resolve();
  return function schedule(task) {
    const run = queue.then(async () => {
      const wait = last + minInterval - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      last = Date.now();
    });
    queue = run.catch(() => {});
    return run.then(task);
  };
}

export async function mapLimit(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}
