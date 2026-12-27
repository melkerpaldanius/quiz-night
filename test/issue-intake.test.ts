import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { contentRevision, decideIntake } from "../scripts/issue-intake.ts";

const ticket = {
  repository: { slug: "melkerpaldanius/quiz-night", id: 1510673766 },
  number: 9001,
  kind: "issue",
  state: "open",
  author: { login: "melkerpaldanius", id: 21539798 },
};
const revision = contentRevision("Synthetic maintenance", "A fixture.", "v1");
const comment = { operation: "issue-comment", target: "issue:9001" };
const approved = {
  repository: ticket.repository,
  number: ticket.number,
  revision,
  writes: [comment],
};
const write = { mode: "write", ticket, revision, intent: comment };

test("discovery admits owner issue metadata without an approval or issue content", () => {
  assert.deepEqual(decideIntake({ mode: "discover", ticket }), {
    allowed: true,
    reason: "eligible-metadata",
  });
});

const refusedTickets = [
  [
    "wrong stable author ID",
    { author: { ...ticket.author, id: 42 } },
    "wrong-author",
  ],
  [
    "missing stable author ID",
    { author: { login: ticket.author.login } },
    "wrong-author",
  ],
  [
    "same stable ID, different login",
    { author: { ...ticket.author, login: "other" } },
    "wrong-author",
  ],
  [
    "another repository",
    { repository: { ...ticket.repository, slug: "elsewhere/quiz-night" } },
    "wrong-repository",
  ],
  [
    "recreated repository",
    { repository: { ...ticket.repository, id: 42 } },
    "wrong-repository",
  ],
  ["closed issue", { state: "closed" }, "not-open"],
  ["comment from the owner", { kind: "comment" }, "not-issue"],
  ["pull request by the owner", { kind: "pull-request" }, "not-issue"],
  [
    "misleading labels",
    {
      author: { ...ticket.author, id: 42 },
      labels: ["approved", "in progress"],
    },
    "wrong-author",
  ],
] as const;

for (const [name, override, reason] of refusedTickets) {
  test(`${name} stops before loading content or calling a writer`, () => {
    const metadata = { ...ticket, ...override };
    for (const mode of ["discover", "read", "handoff", "write"]) {
      assert.deepEqual(
        decideIntake({ ...write, ticket: metadata, mode }, approved),
        {
          allowed: false,
          reason,
        },
      );
    }
  });
}

test("read, handoff and the exact write require separate revision-bound approval", () => {
  for (const mode of ["read", "handoff", "write"]) {
    const request = { ...write, mode };
    assert.equal(decideIntake(request, approved).allowed, true, mode);
    assert.equal(decideIntake(request).reason, "missing-approval", mode);
    assert.equal(
      decideIntake({ ...request, approved, labels: ["approved"] }).allowed,
      false,
      mode,
    );
    assert.equal(
      decideIntake(request, { ...approved, number: 9002 }).reason,
      "approval-mismatch",
      mode,
    );
    assert.equal(
      decideIntake(request, {
        ...approved,
        repository: { ...ticket.repository, id: 42 },
      }).reason,
      "approval-mismatch",
      mode,
    );
  }
});

test("edits, including a revert, invalidate approval before read, handoff or write", () => {
  const edits = [
    contentRevision("Edited title", "A fixture.", "v1"),
    contentRevision("Synthetic maintenance", "Edited body.", "v1"),
    contentRevision("Synthetic maintenance", "A fixture.", "v3"),
  ];
  for (const mode of ["read", "handoff", "write"]) {
    for (const nextRevision of edits) {
      assert.equal(
        decideIntake({ ...write, mode, revision: nextRevision }, approved)
          .reason,
        "revision-changed",
      );
    }
    assert.equal(
      decideIntake({ ...write, mode, revision: null }, approved).reason,
      "invalid-revision",
    );
  }
});

test("write permission is an exact operation and target pair", () => {
  for (const intent of [
    { operation: "issue-close", target: comment.target },
    { operation: comment.operation, target: "issue:9002" },
  ]) {
    assert.equal(
      decideIntake({ ...write, intent }, approved).reason,
      "out-of-scope",
    );
  }
  assert.equal(
    decideIntake(write, { ...approved, writes: [] }).reason,
    "out-of-scope",
  );
  assert.equal(
    decideIntake(write, {
      ...approved,
      writes: [{ ...comment, target: "issue:*" }],
    }).reason,
    "invalid-approval",
  );
  assert.equal(
    decideIntake(
      { ...write, intent: { operation: "deploy", target: "production" } },
      approved,
    ).reason,
    "invalid-intent",
  );
  assert.equal(
    decideIntake({ ...write, mode: "approve" }, approved).reason,
    "invalid-request",
  );
});

test("command reports dispositions and fails closed without echoing input", () => {
  const directory = mkdtempSync(join(tmpdir(), "quiz-intake-"));
  const input = join(directory, "request.json");
  const approval = join(directory, "approval.json");
  const fixture = "PRIVATE SYNTHETIC TEXT";
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ["scripts/issue-intake.ts", input, ...args], {
      encoding: "utf8",
    });
  try {
    writeFileSync(
      input,
      JSON.stringify({ ...write, body: fixture, approval: approved }),
    );
    writeFileSync(approval, JSON.stringify(approved));
    const permitted = run(approval);
    assert.equal(permitted.status, 0);
    assert.deepEqual(JSON.parse(permitted.stdout), {
      allowed: true,
      reason: "authorized-write",
    });
    const refused = run();
    assert.equal(refused.status, 1);
    assert.deepEqual(JSON.parse(refused.stdout), {
      allowed: false,
      reason: "missing-approval",
    });
    writeFileSync(input, fixture);
    const malformed = run(approval);
    assert.equal(malformed.status, 2);
    assert.deepEqual(JSON.parse(malformed.stdout), {
      allowed: false,
      reason: "invalid-input",
    });
    for (const result of [permitted, refused, malformed]) {
      assert.ok(!result.stdout.includes(fixture));
      assert.equal(result.stderr, "");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
