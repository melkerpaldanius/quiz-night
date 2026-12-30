// A trusted hosted build may supply a credential source. The reference has none.
export async function hostedCredentials(): Promise<string | undefined> {
  return undefined;
}
