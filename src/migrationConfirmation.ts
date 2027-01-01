// Pure guard: no database URL is inspected until explicit intent is confirmed.
export function migrationConfirmation(args: string[]) {
  if (
    args.length !== 3 ||
    args[0] !== "--apply" ||
    args[1] !== "--target" ||
    !/^[A-Za-z0-9.-]+(?::[0-9]+)?\/[A-Za-z0-9_-]+$/.test(args[2])
  )
    throw Error("Explicit migration confirmation is required");
  return args[2];
}

export function matchMigrationTarget(url: string, target: string) {
  const parsed = URL.parse(url);
  if (
    !parsed ||
    !["postgres:", "postgresql:"].includes(parsed.protocol) ||
    parsed.search ||
    parsed.hash ||
    parsed.hostname.split(".")[0].endsWith("-pooler") ||
    parsed.host + parsed.pathname !== target
  )
    throw Error("Migration target does not match confirmation");
}
