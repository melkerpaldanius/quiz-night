import { hostedPostgresWiring } from "./hostedPostgresWiring.ts";
import { openConfiguredPostgres } from "./postgresPool.ts";

type Options = Omit<
  Parameters<typeof hostedPostgresWiring>[0],
  "openDatabase"
> & {
  databaseUrl: string;
};

// Caller supplies a trusted managed-auth boundary; no provider is selected here.
export function hostedNodePostgres(options: Options) {
  if (!options.databaseUrl)
    throw Error("Hosted database configuration is invalid");
  return hostedPostgresWiring({
    ...options,
    openDatabase: () =>
      openConfiguredPostgres({ DATABASE_URL: options.databaseUrl }),
  });
}
