// These identifiers are supplied by the trusted adapters for identity, storage
// and rooms. Client identifiers can select a lookup, but do not prove ownership.
// A failed session lookup is not evidence of revocation.
export class SessionUnavailable extends Error {
  constructor() { super("Session temporarily unavailable."); }
}

declare const accountId: unique symbol;
declare const roomId: unique symbol;
declare const participantId: unique symbol;
export type AccountId = string & { readonly [accountId]: true };
export type RoomId = string & { readonly [roomId]: true };
export type ParticipantId = string & { readonly [participantId]: true };

export type LocalPrincipal = { profile: "local"; role: "host" | "guest" };
type HostedPrincipal =
  | { role: "host"; account: AccountId }
  | { role: "player"; room: RoomId; participant: ParticipantId }
  | { role: "display"; room: RoomId };
export type HostedSession = {
  principal: HostedPrincipal;
  expiresAt: number;
  revoked: boolean;
};
type OwnedRoom = { id: RoomId; owner: AccountId };
export type HostedAccess =
  | { capability: "library"; owner: AccountId | undefined }
  | { capability: "control"; room: OwnedRoom }
  | { capability: "display"; room: OwnedRoom }
  | {
      capability: "play" | "rejoin";
      room: OwnedRoom;
      participant: ParticipantId;
    };

type LocalProfile = { profile: "local"; hosts: ReadonlySet<string> };
type HostedProfile = {
  profile: "hosted";
  origins: readonly string[];
  now: () => number;
  // Validate the credential with the authority and resolve its current session.
  // Callers cannot pass a session, account, device role or expiry directly.
  resolve: (credential: string) => Promise<HostedSession | undefined>;
};

export type LocalIdentity = {
  profile: "local";
  allowsOrigin: (origin?: string, authority?: string) => boolean;
  identify: (credential: unknown) => LocalPrincipal;
};
export type HostedRequest = { origin?: string; credential?: unknown };
export type HostedIdentity = {
  profile: "hosted";
  allowsOrigin: (origin?: string) => boolean;
  identifyHost: (request: HostedRequest) => Promise<AccountId | undefined>;
  authorize: (
    request: HostedRequest,
    access: HostedAccess,
  ) => Promise<HostedPrincipal | undefined>;
};

export function localPrincipal(host: boolean): LocalPrincipal {
  return { profile: "local", role: host ? "host" : "guest" };
}

export function isLocalHost(principal?: LocalPrincipal): boolean {
  return principal?.profile === "local" && principal.role === "host";
}

function allowsHosted(
  principal: HostedPrincipal,
  access: HostedAccess,
): boolean {
  if (access.capability === "library")
    return (
      access.owner !== undefined &&
      principal.role === "host" &&
      principal.account === access.owner
    );
  if (access.capability === "control")
    return principal.role === "host" && principal.account === access.room.owner;
  if (access.capability === "display")
    return principal.role === "display" && principal.room === access.room.id;
  return (
    (access.capability === "play" || access.capability === "rejoin") &&
    principal.role === "player" &&
    principal.room === access.room.id &&
    principal.participant === access.participant
  );
}

function hostedIdentity({
  origins,
  resolve,
  now,
}: HostedProfile): HostedIdentity {
  if (
    !origins.length ||
    origins.some((origin) => {
      const url = URL.parse(origin);
      return url?.protocol !== "https:" || url.origin !== origin;
    })
  )
    throw new Error("Hosted identity requires explicit HTTPS origins.");
  const trustedOrigins = new Set(origins);
  const allowsOrigin = (origin?: string) =>
    !!origin && trustedOrigins.has(origin);

  async function identify({ origin, credential }: HostedRequest) {
    if (!allowsOrigin(origin) || typeof credential !== "string" || !credential)
      return;
    let session;
    try {
      session = await resolve(credential);
    } catch {
      // An unavailable identity authority supplies no evidence of a session.
      return;
    }
    const time = now();
    if (
      session?.revoked !== false ||
      !Number.isFinite(time) ||
      !Number.isFinite(session.expiresAt) ||
      time >= session.expiresAt
    )
      return;
    return session.principal;
  }

  return {
    profile: "hosted",
    allowsOrigin,
    async identifyHost(request) {
      const principal = await identify(request);
      if (
        principal?.role === "host" &&
        typeof principal.account === "string" &&
        principal.account
      )
        return principal.account;
    },
    async authorize(request, access) {
      const principal = await identify(request);
      if (principal && allowsHosted(principal, access)) return principal;
    },
  };
}

export function composeIdentity(profile: LocalProfile): LocalIdentity;
export function composeIdentity(profile: HostedProfile): HostedIdentity;
export function composeIdentity(
  profile: LocalProfile | HostedProfile,
): LocalIdentity | HostedIdentity {
  if (profile.profile === "hosted") return hostedIdentity(profile);
  if (profile.profile !== "local") throw new Error("Unknown identity profile.");
  return {
    profile: "local",
    allowsOrigin: (origin, authority) =>
      !origin || origin === "http://" + authority,
    identify: (credential) =>
      localPrincipal(
        typeof credential === "string" && profile.hosts.has(credential),
      ),
  };
}
