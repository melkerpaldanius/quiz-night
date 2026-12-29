// The caller chooses the trusted credential source and applies a changed token.
export async function renewCredentials(
  current: () => string,
  refresh: () => Promise<string | undefined>,
  apply: (token: string) => void,
) {
  const fresh = await refresh();
  if (!fresh || fresh === current()) return false;
  apply(fresh);
  return true;
}
