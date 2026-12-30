// The caller chooses the trusted credential source and applies a changed token.
export async function renewCredentials(
  current: () => string,
  refresh: () => Promise<string | undefined>,
  apply: (token: string) => void,
  valid: () => boolean = () => true,
) {
  const previous = current();
  const fresh = await refresh();
  if (!fresh || !valid() || current() !== previous || fresh === previous)
    return false;
  apply(fresh);
  return true;
}

// Share only requests for the same current credential. A changed credential
// starts a new generation without waiting for an obsolete refresh.
export function createCredentialRenewer(
  current: () => string,
  refresh: () => Promise<string | undefined>,
  apply: (token: string) => void,
) {
  let pending: { credential: string; promise: Promise<boolean> } | undefined;
  let generation = 0;
  return () => {
    const credential = current();
    if (pending?.credential === credential) return pending.promise;
    const started = generation;
    const promise = renewCredentials(
      current,
      refresh,
      (fresh) => {
        generation++;
        apply(fresh);
      },
      () => generation === started,
    ).finally(() => {
      if (pending?.promise === promise) pending = undefined;
    });
    pending = { credential, promise };
    return promise;
  };
}
