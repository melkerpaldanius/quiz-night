import { hostedReadiness } from "./hostedReadiness.ts";
import { postgresQuizPrototype } from "./postgresQuizPrototype.ts";
import { postgresLiveReports } from "./postgresLiveReports.ts";
import { postgresAssignmentSessions } from "./postgresAssignmentSessions.ts";
import { checkPostgresSchema } from "./postgresMigrations.ts";
import { canonicalHostedUrl } from "./hostedAuthContext.ts";
import type { AccountId, HostedIdentity } from "./identity.ts";
import type { openPostgresRuntime } from "./postgresRuntime.ts";
import type { hostedNode } from "./hostedNode.ts";

type Database = Awaited<ReturnType<typeof openPostgresRuntime>>;
type Cookie = NonNullable<Parameters<typeof hostedNode>[0]["cookieHttp"]>;
type Options = {
  owner: AccountId;
  identity: HostedIdentity;
  cookie: Cookie;
  now: () => number;
  openDatabase: () => Promise<Database>;
};

// Local/reference composition. The caller owns identity and pool configuration.
export async function hostedPostgresWiring(options: Options) {
  if (
    !options.owner ||
    !options.cookie ||
    options.identity?.profile !== "hosted" ||
    !options.identity.allowsOrigin(options.cookie?.origin) ||
    typeof options.cookie.readSession !== "function" ||
    typeof options.openDatabase !== "function" ||
    typeof options.now !== "function"
  )
    throw Error("Complete hosted wiring is required");
  canonicalHostedUrl(options.cookie.origin, "/");
  const opened = await options.openDatabase();
  try {
    await checkPostgresSchema(opened.database);
    const sessions = postgresAssignmentSessions(opened.database);
    const readiness = hostedReadiness(() =>
      opened.database.query("SELECT 1 AS body, NULL AS version", []),
    );
    return {
      processHealth: true,
      checkDatabase: readiness.check,
      owner: options.owner,
      identity: options.identity,
      cookieHttp: options.cookie,
      now: options.now,
      multiRoom: true,
      guestSessions: sessions.guest,
      async ownerData(owner: AccountId) {
        return {
          store: postgresQuizPrototype(opened.database, owner),
          hostSessions: sessions.host(owner),
        };
      },
      bindRoom(owner: AccountId) {
        return {
          quizzes: postgresQuizPrototype(opened.database, owner),
          saveReport: postgresLiveReports(opened.database, owner).save,
        };
      },
      closeDependencies: () => {
        readiness.close();
        return opened.close();
      },
    };
  } catch (error) {
    await opened.close();
    throw error;
  }
}
