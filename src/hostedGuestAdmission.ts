type Limits = {
  connections: number;
  perConnection: number;
  global: number;
  windowMs: number;
};

const defaults: Limits = {
  connections: 256,
  perConnection: 5,
  global: 60,
  windowMs: 30_000,
};

function failureWindow(limit: number, duration: number) {
  let failures = 0;
  let expires = 0;
  return {
    limited(now: number) {
      if (now >= expires) failures = 0;
      return failures >= limit;
    },
    fail(now: number) {
      if (!failures) expires = now + duration;
      failures++;
    },
  };
}

type Attempt<T> =
  { status: "closed" | "limited" } | { status: "checked"; value: T };

export function hostedGuestAdmission(
  now: () => number = () => performance.now(),
  limits: Readonly<Limits> = defaults,
) {
  const { connections, perConnection, global, windowMs } = limits;
  if (
    [connections, perConnection, global, windowMs].some(
      (value) => !Number.isSafeInteger(value) || value < 1,
    )
  )
    throw Error("Invalid hosted guest admission limits.");

  const shared = failureWindow(global, windowMs);
  let occupied = 0;

  function open() {
    if (occupied >= connections) return;
    occupied++;
    const own = failureWindow(perConnection, windowMs);
    let closed = false;
    function release() {
      if (closed) return;
      closed = true;
      occupied--;
    }
    // The router supplies a synchronous join operation that does not reenter admission.
    function attempt<T>(
      join: () => { joined: boolean; value: T; badPin?: boolean },
      mode: "fresh" | "reconnect" = "fresh",
    ): Attempt<T> {
      if (closed) return { status: "closed" };
      const time = now();
      const localLimit = own.limited(time);
      const globalLimit = mode === "fresh" && shared.limited(time);
      if (localLimit || globalLimit) return { status: "limited" };
      const { joined, value, badPin } = join();
      if (joined) release();
      else {
        own.fail(time);
        if (mode === "fresh" && badPin !== false) shared.fail(time);
      }
      return { status: "checked", value };
    }
    return { attempt, release };
  }
  return { open };
}
