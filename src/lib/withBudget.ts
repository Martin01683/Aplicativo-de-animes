/** The promise, or the fallback when it fails or takes longer than the budget (0: no limit). */
export function withBudget<T>(promise: Promise<T>, budgetMs: number, fallback: T): Promise<T> {
  if (budgetMs <= 0) return promise;
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, budgetMs);

    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}
