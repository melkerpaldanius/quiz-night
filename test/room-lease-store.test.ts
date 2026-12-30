import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { roomLeaseStore } from "./fixtures/roomLeaseStore.ts";

test("room report commits fence expired and superseded writers while isolating owners", () => {
  const db = new DatabaseSync(":memory:");
  try {
    let now = 100;
    const store = roomLeaseStore(db, () => now);
    const first = store.claim("alice", "room", "worker-a", 10);
    assert.equal(first.status, "claimed");
    if (first.status !== "claimed") throw Error("claim failed");
    assert.equal(store.claim("alice", "room", "worker-b", 10).status, "busy");
    const lease = first.lease;
    assert.deepEqual(store.commit(lease, "report", "one"), {
      status: "committed",
      id: "report",
    });
    assert.deepEqual(store.commit(lease, "report", "one"), {
      status: "committed",
      id: "report",
    });
    assert.equal(store.commit(lease, "report", "other").status, "conflict");
    now = 110;
    assert.equal(store.commit(lease, "late", "old").status, "expired");
    const second = store.claim("alice", "room", "worker-b", 10);
    assert.equal(second.status, "claimed");
    if (second.status !== "claimed") throw Error("claim failed");
    assert.ok(second.lease.epoch > lease.epoch);
    assert.equal(store.commit(lease, "late", "old").status, "stale");
    assert.equal(store.commit(second.lease, "late", "new").status, "committed");
    const bob = store.claim("bob", "room", "worker-a", 10);
    if (bob.status !== "claimed") throw Error("claim failed");
    assert.equal(store.commit(bob.lease, "report", "bob").status, "committed");
    assert.equal(store.read("alice", "room", "report"), "one");
    assert.equal(store.read("alice", "room", "late"), "new");
    assert.equal(store.read("bob", "room", "report"), "bob");
    const another = store.claim("alice", "other-room", "worker-a", 10);
    if (another.status !== "claimed") throw Error("claim failed");
    assert.equal(
      store.commit(another.lease, "report", "other room").status,
      "committed",
    );
    assert.equal(store.read("alice", "other-room", "report"), "other room");
    now = 120;
    const sameHolder = store.claim("alice", "room", "worker-b", 10);
    if (sameHolder.status !== "claimed") throw Error("claim failed");
    assert.equal(
      store.commit(second.lease, "late-epoch", "old").status,
      "stale",
    );
    assert.equal(
      store.commit(sameHolder.lease, "late-epoch", "new").status,
      "committed",
    );
  } finally {
    db.close();
  }
});

test("fences and receipts survive ordinary SQLite close and reopen", async (t) => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "room-lease-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "store.sqlite");
  let now = 10;
  const db = new DatabaseSync(path);
  let old: { owner: string; room: string; holder: string; epoch: number };
  try {
    const store = roomLeaseStore(db, () => now);
    const claim = store.claim("owner", "room", "first", 5);
    if (claim.status !== "claimed") throw Error("claim failed");
    old = claim.lease;
    assert.equal(store.commit(old, "id", "body").status, "committed");
  } finally {
    db.close();
  }
  now = 15;
  const reopened = new DatabaseSync(path);
  try {
    const store = roomLeaseStore(reopened, () => now);
    assert.equal(store.commit(old, "id", "body").status, "expired");
    const next = store.claim("owner", "room", "second", 5);
    if (next.status !== "claimed") throw Error("claim failed");
    assert.equal(store.commit(old, "id", "body").status, "stale");
    assert.equal(store.commit(next.lease, "id", "body").status, "committed");
    assert.equal(store.read("owner", "room", "id"), "body");
  } finally {
    reopened.close();
  }
});

test("independent SQLite connections observe the same fence", async (t) => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "room-fence-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = new DatabaseSync(join(dir, "store.sqlite"));
  const second = new DatabaseSync(join(dir, "store.sqlite"));
  try {
    let now = 100;
    const a = roomLeaseStore(first, () => now);
    const b = roomLeaseStore(second, () => now);
    const one = a.claim("owner", "room", "worker", 5);
    if (one.status !== "claimed") throw Error("claim failed");
    assert.equal(b.claim("owner", "room", "other", 5).status, "busy");
    now = 105;
    const two = b.claim("owner", "room", "other", 5);
    if (two.status !== "claimed") throw Error("claim failed");
    assert.equal(a.commit(one.lease, "report", "old").status, "stale");
    assert.equal(b.commit(two.lease, "report", "new").status, "committed");
    assert.equal(a.read("owner", "room", "report"), "new");
  } finally {
    first.close();
    second.close();
  }
});
