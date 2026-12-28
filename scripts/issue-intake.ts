import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";

const repository = { slug: "melkerpaldanius/quiz-night", id: 1510673766 };
const owner = { login: "melkerpaldanius", id: 21539798 };

const repositoryIdentity = z.object({
  slug: z.string(),
  id: z.number().int().positive(),
});
const issueMetadata = z.object({
  repository: repositoryIdentity,
  number: z.number().int().positive(),
  kind: z.string(),
  state: z.string(),
  author: z
    .object({ login: z.unknown().optional(), id: z.unknown().optional() })
    .optional(),
});
const requestSchema = z.object({
  mode: z.enum(["discover", "read", "handoff", "write"]),
  ticket: issueMetadata,
  revision: z.unknown().optional(),
  intent: z.unknown().optional(),
  expectedScope: z.unknown().optional(),
  attribution: z.unknown().optional(),
});
const revisionId = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const writeIntent = z.strictObject({
  operation: z.enum([
    "issue-assign",
    "issue-comment",
    "issue-label",
    "issue-close",
    "branch-push",
    "branch-delete",
    "pr-open",
    "pr-edit",
    "pr-comment",
    "pr-merge",
  ]),
  target: z
    .string()
    .min(1)
    .max(512)
    .regex(/^[^\s*]+$/u),
});
const approvalSchema = z.strictObject({
  repository: repositoryIdentity,
  number: issueMetadata.shape.number,
  revision: revisionId,
  writes: z.array(writeIntent),
});

const editorIdentity = z.strictObject({ login: z.string(), id: z.number() });
const editAttribution = z.strictObject({
  complete: z.literal(true),
  editors: z.array(editorIdentity),
});

// A trusted broker supplies this record, never the ticket or the agent.
const ownerScopeSchema = z.strictObject({
  kind: z.literal("ordinary-project-work"),
  repository: repositoryIdentity,
  number: issueMetadata.shape.number,
  revision: revisionId,
  editHistoryComplete: z.literal(true),
  editors: z.array(editorIdentity),
  writes: z.array(writeIntent),
});

export function scopeRevision(scope: unknown) {
  const parsed = ownerScopeSchema.parse(scope);
  return (
    "sha256:" +
    createHash("sha256").update(JSON.stringify(parsed), "utf8").digest("hex")
  );
}

function isOrdinaryWrite({ operation, target }: z.infer<typeof writeIntent>) {
  const [head, base, extra] = target.split(":");
  if (
    extra !== undefined ||
    (operation !== "branch-push" && operation !== "pr-open") ||
    base !== (operation === "pr-open" ? "refs/heads/main" : undefined)
  )
    return false;
  return (
    /^refs\/heads\/codex\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(head) &&
    !head.includes("..") &&
    !head.endsWith(".") &&
    head
      .split("/")
      .every((part) => part && !part.startsWith(".") && !part.endsWith(".lock"))
  );
}

function ownerScopeDecision(
  request: z.infer<typeof requestSchema>,
  record: unknown,
  attribution: z.infer<typeof editAttribution>,
) {
  const scope = ownerScopeSchema.safeParse(record);
  if (!scope.success) return deny("invalid-scope");
  const data = scope.data;
  if (!sameRepository(data.repository) || data.number !== request.ticket.number)
    return deny("scope-mismatch");
  if (data.revision !== request.revision) return deny("revision-changed");
  if (
    data.editors.some(
      (editor) => editor.login !== owner.login || editor.id !== owner.id,
    )
  )
    return deny("wrong-editor");
  // Every entry on both sides already matches the same pinned identity.
  if (data.editors.length !== attribution.editors.length)
    return deny("attribution-changed");
  if (request.expectedScope !== scopeRevision(data))
    return deny("scope-changed");
  if (!data.writes.every(isOrdinaryWrite)) return deny("invalid-scope");
  if (request.mode !== "write") return allow("owner-project-revision");
  const intent = writeIntent.safeParse(request.intent);
  if (!intent.success) return deny("invalid-intent");
  return data.writes.some(
    (grant) =>
      grant.operation === intent.data.operation &&
      grant.target === intent.data.target,
  )
    ? allow("authorized-project-write")
    : deny("out-of-scope");
}

export function contentRevision(
  title: string,
  body: string | null,
  editVersion: string,
) {
  if (!editVersion.trim()) throw new Error("Missing provider edit version");
  const digest = createHash("sha256")
    .update(JSON.stringify([editVersion, title, body]), "utf8")
    .digest("hex");
  return "sha256:" + digest;
}

const deny = (reason: string) => ({ allowed: false, reason });
const allow = (reason: string) => ({ allowed: true, reason });
const sameRepository = (other: z.infer<typeof repositoryIdentity>) =>
  other.id === repository.id && other.slug === repository.slug;

function metadataRejection(ticket: z.infer<typeof issueMetadata>) {
  if (!sameRepository(ticket.repository)) return "wrong-repository";
  if (ticket.kind !== "issue") return "not-issue";
  if (ticket.state !== "open") return "not-open";
  if (ticket.author?.id !== owner.id || ticket.author?.login !== owner.login)
    return "wrong-author";
}

// The broker supplies provider metadata and a separately sourced owner record.
// This function never loads a ticket body, credentials or a provider tool.
export function decideIntake(input: unknown, ownerApproval?: unknown) {
  const request = requestSchema.safeParse(input);
  if (!request.success) return deny("invalid-request");

  const { ticket, mode, revision, intent } = request.data;
  const rejected = metadataRejection(ticket);
  if (rejected) return deny(rejected);
  if (mode === "discover") return allow("eligible-metadata");

  if (!revisionId.safeParse(revision).success) return deny("invalid-revision");
  const attribution = editAttribution.safeParse(request.data.attribution);
  if (!attribution.success) return deny("invalid-attribution");
  if (
    attribution.data.editors.some(
      (editor) => editor.login !== owner.login || editor.id !== owner.id,
    )
  )
    return deny("wrong-editor");
  if (ownerApproval === undefined) return deny("missing-approval");
  if (
    typeof ownerApproval === "object" &&
    ownerApproval !== null &&
    "kind" in ownerApproval
  )
    return ownerScopeDecision(request.data, ownerApproval, attribution.data);
  const approval = approvalSchema.safeParse(ownerApproval);
  if (!approval.success) return deny("invalid-approval");

  const { data } = approval;
  if (!sameRepository(data.repository) || data.number !== ticket.number)
    return deny("approval-mismatch");
  if (data.revision !== revision) return deny("revision-changed");
  if (mode !== "write") return allow("approved-revision");

  const requested = writeIntent.safeParse(intent);
  if (!requested.success) return deny("invalid-intent");
  const { operation, target } = requested.data;
  const inScope = data.writes.some(
    (grant) => grant.operation === operation && grant.target === target,
  );
  return inScope ? allow("authorized-write") : deny("out-of-scope");
}

function checkFiles(paths: string[]) {
  const [request, approval] = paths;
  if (!request || paths.length > 2) return deny("invalid-input");
  try {
    const input = JSON.parse(readFileSync(request, "utf8"));
    const record = approval
      ? JSON.parse(readFileSync(approval, "utf8"))
      : undefined;
    return decideIntake(input, record);
  } catch {
    // Parsing and file errors can include private text or paths.
    return deny("invalid-input");
  }
}

if (import.meta.main) {
  const decision = checkFiles(process.argv.slice(2));
  console.log(JSON.stringify(decision));
  process.exitCode = decision.allowed
    ? 0
    : decision.reason === "invalid-input"
      ? 2
      : 1;
}
