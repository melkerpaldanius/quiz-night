// One outstanding probe at most, even when a timed-out database query is still running.
export function hostedReadiness(query: () => Promise<unknown>) {
  let closed = false;
  let pending = false;
  async function check() {
    if (closed || pending) return false;
    pending = true;
    const work = Promise.resolve()
      .then(query)
      .then(
        () => true,
        () => false,
      )
      .finally(() => {
        pending = false;
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ok = await Promise.race([
        work,
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), 1000);
        }),
      ]);
      return ok && !closed;
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    check,
    close() {
      closed = true;
    },
  };
}
