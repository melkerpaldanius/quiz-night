export async function acquireLocalCredentials({
  hash,
  pin,
  clearHash,
  redeem,
  bootstrap,
  readStored,
  saveStored,
  setToken,
}: {
  hash: string;
  pin: string | null;
  clearHash: () => void;
  redeem: (key: string) => Promise<string>;
  bootstrap: () => Promise<string>;
  readStored: () => string | undefined;
  saveStored: (value: string) => void;
  setToken: (value: string) => void;
}) {
  if (hash.startsWith("#pair=")) {
    const key = hash.slice(6);
    clearHash();
    const paired = await redeem(key);
    saveStored(paired);
    setToken(paired);
  }
  if (pin === null) setToken((await bootstrap()) || readStored() || "");
}
