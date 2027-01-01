import { neonAuthAdapter } from "./neonAuth.ts";
import { hostedNodePostgres } from "./hostedNodePostgres.ts";
import { composeIdentity, type AccountId } from "./identity.ts";

// The startup owner only checks adapter shape; multi-room authority always comes
// from the verified server session, never this reserved validation identifier.
const validationOwner = "hosted-adapter-validation" as AccountId;

export function createHostedWiring() {
  const origin = process.env.QUIZ_HOSTED_ORIGIN;
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  const cookieSecret = process.env.NEON_AUTH_COOKIE_SECRET;
  const databaseUrl = process.env.DATABASE_URL;
  if (!origin || !baseUrl || !cookieSecret || !databaseUrl)
    throw new Error("Complete hosted configuration is required");
  const cookie = neonAuthAdapter({ origin, baseUrl, cookieSecret });
  const identity = composeIdentity({
    profile: "hosted",
    origins: [origin],
    now: Date.now,
    resolve: async () => undefined,
  });
  return hostedNodePostgres({
    owner: validationOwner,
    databaseUrl,
    cookie,
    identity,
    now: Date.now,
  });
}
