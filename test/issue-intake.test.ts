import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  contentRevision,
  decideIntake,
  scopeRevision,
} from "../scripts/issue-intake.ts";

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
const attribution = { complete: true, editors: [] };
const write = { mode: "write", ticket, revision, intent: comment, attribution };

test("discovery admits owner issue metadata without an approval or issue content", () => {
  assert.deepEqual(decideIntake({ mode: "discover", ticket }), {
    allowed: true,
    reason: "eligible-metadata",
  });
});

const refusedTickets = [
  ["missing author object", { author: undefined }, "wrong-author"],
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

test("read and handoff can admit an explicitly read-only ticket", () => {
  for (const mode of ["read", "handoff"]) {
    assert.deepEqual(
      decideIntake(
        { mode, ticket, revision, attribution },
        { ...approved, writes: [] },
      ),
      { allowed: true, reason: "approved-revision" },
    );
  }
});

test("revision checks reject missing edit versions and refuse partial digests", () => {
  for (const version of ["", " "]) {
    assert.throws(
      () => contentRevision("Synthetic title", null, version),
      /Missing provider edit version/,
    );
  }
  for (const invalid of ["prefix-" + revision, revision + "-suffix"]) {
    assert.equal(
      decideIntake(
        { ...write, revision: invalid },
        { ...approved, revision: invalid },
      ).reason,
      "invalid-revision",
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

test("the supported operations can be granted only for explicit targets", () => {
  const targets = {
    "issue-assign": "issue:9001",
    "issue-comment": "issue:9001",
    "issue-label": "issue:9001",
    "issue-close": "issue:9001",
    "branch-push": "refs/heads/synthetic",
    "branch-delete": "refs/heads/synthetic",
    "pr-open": "refs/heads/synthetic",
    "pr-edit": "pull:9002",
    "pr-comment": "pull:9002",
    "pr-merge": "pull:9002@" + "a".repeat(40),
  };
  for (const [operation, target] of Object.entries(targets)) {
    const intent = { operation, target };
    assert.equal(
      decideIntake({ ...write, intent }, { ...approved, writes: [intent] })
        .reason,
      "authorized-write",
    );
  }
  const bad = { ...comment, target: "issue:9001 issue:9002" };
  assert.equal(
    decideIntake({ ...write, intent: bad }, approved).reason,
    "invalid-intent",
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
    const extra = run(approval, fixture);
    assert.equal(extra.status, 2);
    assert.deepEqual(JSON.parse(extra.stdout), {
      allowed: false,
      reason: "invalid-input",
    });
    writeFileSync(input, fixture);
    const malformed = run(approval);
    assert.equal(malformed.status, 2);
    assert.deepEqual(JSON.parse(malformed.stdout), {
      allowed: false,
      reason: "invalid-input",
    });
    for (const result of [permitted, refused, extra, malformed]) {
      assert.ok(!result.stdout.includes(fixture));
      assert.equal(result.stderr, "");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

const projectIntent = {
  operation: "branch-push",
  target: "refs/heads/codex/synthetic",
};
const projectScope = {
  kind: "ordinary-project-work",
  repository: ticket.repository,
  number: ticket.number,
  revision,
  editHistoryComplete: true,
  editors: [],
  writes: [projectIntent],
};
const projectRequest = {
  ...write,
  intent: projectIntent,
  expectedScope: scopeRevision(projectScope),
};

test("owner project intake rejects uncertain or non-owner edit attribution", () => {
  for (const mode of ["read", "handoff", "write"]) {
    assert.equal(
      decideIntake({ ...projectRequest, mode }, projectScope).allowed,
      true,
    );
    assert.equal(
      decideIntake(
        { ...projectRequest, mode, attribution: undefined },
        projectScope,
      ).reason,
      "invalid-attribution",
    );
    const other = [{ login: "other", id: 42 }];
    assert.equal(
      decideIntake(
        {
          ...projectRequest,
          mode,
          attribution: { complete: true, editors: other },
        },
        projectScope,
      ).reason,
      "wrong-editor",
    );
    assert.equal(
      decideIntake(
        { ...projectRequest, mode },
        { ...projectScope, editHistoryComplete: false },
      ).reason,
      "invalid-scope",
    );
    assert.equal(
      decideIntake(
        { ...projectRequest, mode },
        { ...projectScope, editors: other },
      ).reason,
      "wrong-editor",
    );
  }
});

test("owner project intake binds revision, scope and exact permitted writes", () => {
  for (const mode of ["read", "handoff", "write"]) {
    assert.equal(
      decideIntake(
        {
          ...projectRequest,
          mode,
          revision: contentRevision("changed", null, "v2"),
        },
        projectScope,
      ).reason,
      "revision-changed",
    );
    assert.equal(
      decideIntake(
        { ...projectRequest, mode, expectedScope: revision },
        projectScope,
      ).reason,
      "scope-changed",
    );
  }
  assert.equal(
    decideIntake(
      {
        ...projectRequest,
        intent: { ...projectIntent, target: "refs/heads/codex/other" },
      },
      projectScope,
    ).reason,
    "out-of-scope",
  );
  const unsafe = {
    ...projectScope,
    writes: [{ operation: "pr-merge", target: "pull:1@abc" }],
  };
  assert.equal(
    decideIntake(
      { ...projectRequest, expectedScope: scopeRevision(unsafe) },
      unsafe,
    ).reason,
    "invalid-scope",
  );
});

test("owner project intake rejects changed attribution at every recheck", () => {
  const updatedAttribution = { complete: true, editors: [ticket.author] };
  for (const mode of ["read", "handoff", "write"]) {
    assert.deepEqual(
      decideIntake(
        { ...projectRequest, mode, attribution: updatedAttribution },
        projectScope,
      ),
      { allowed: false, reason: "attribution-changed" },
    );
    const updatedScope = {
      ...projectScope,
      editors: updatedAttribution.editors,
    };
    assert.equal(
      decideIntake(
        {
          ...projectRequest,
          mode,
          attribution: updatedAttribution,
          expectedScope: scopeRevision(updatedScope),
        },
        updatedScope,
      ).allowed,
      true,
    );
  }
});

test("ordinary writes use canonical refs and bind the PR destination", () => {
  const mainPR = {
    operation: "pr-open",
    target: "refs/heads/codex/synthetic:refs/heads/main",
  };
  const check = (intent: typeof mainPR, grant = intent) => {
    const scope = { ...projectScope, writes: [grant] };
    return decideIntake(
      { ...projectRequest, intent, expectedScope: scopeRevision(scope) },
      scope,
    );
  };
  assert.equal(check(mainPR).reason, "authorized-project-write");
  assert.equal(
    check({ ...mainPR, target: projectIntent.target }).reason,
    "invalid-scope",
  );
  const otherBase = {
    ...mainPR,
    target: mainPR.target.replace(/main$/, "other"),
  };
  assert.equal(check(otherBase).reason, "invalid-scope");
  assert.equal(check(otherBase, mainPR).reason, "out-of-scope");
  for (const name of ["bad//ref", "bad/.hidden", "bad.lock/ref", "bad."]) {
    assert.equal(
      check({ ...projectIntent, target: `refs/heads/codex/${name}` }).reason,
      "invalid-scope",
    );
  }
});

test("command enforces the ordinary scope at its file boundary", () => {
  const directory = mkdtempSync(join(tmpdir(), "quiz-scope-"));
  const input = join(directory, "request.json");
  const record = join(directory, "scope.json");
  const intent = {
    operation: "pr-open",
    target: "refs/heads/codex/synthetic:refs/heads/main",
  };
  const scope = {
    kind: "ordinary-project-work",
    repository: ticket.repository,
    number: ticket.number,
    revision,
    editHistoryComplete: true,
    editors: [],
    writes: [intent],
  };
  const request = { ...write, intent, expectedScope: scopeRevision(scope) };
  const run = () =>
    spawnSync(process.execPath, ["scripts/issue-intake.ts", input, record], {
      encoding: "utf8",
    });
  try {
    writeFileSync(input, JSON.stringify(request));
    writeFileSync(record, JSON.stringify(scope));
    assert.deepEqual(JSON.parse(run().stdout), {
      allowed: true,
      reason: "authorized-project-write",
    });
    writeFileSync(
      input,
      JSON.stringify({
        ...request,
        intent: { ...intent, target: intent.target.replace(/main$/, "other") },
      }),
    );
    const wrongBase = run();
    assert.equal(wrongBase.status, 1);
    assert.deepEqual(JSON.parse(wrongBase.stdout), {
      allowed: false,
      reason: "out-of-scope",
    });
    writeFileSync(input, JSON.stringify(request));
    writeFileSync(record, JSON.stringify({ ...scope, writes: [] }));
    const denied = run();
    assert.equal(denied.status, 1);
    assert.deepEqual(JSON.parse(denied.stdout), {
      allowed: false,
      reason: "scope-changed",
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
