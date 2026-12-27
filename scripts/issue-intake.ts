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
  if (ownerApproval === undefined) return deny("missing-approval");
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
