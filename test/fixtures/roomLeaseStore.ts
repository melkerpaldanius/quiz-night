import type { DatabaseSync } from "node:sqlite";

// Test-only reference for opaque report bodies. Owner, holder and the clock
// are trusted inputs; it does not establish a distributed lease. Expiry is
// checked after the transaction takes its write lock, at the fence check,
// not at the wall-clock time when SQLite commits.
type Lease = { owner: string; room: string; holder: string; epoch: number };
type Commit =
  | { status: "committed"; id: string }
  | { status: "stale" | "expired" | "conflict" };

class RoomLeaseStore {
  private db: DatabaseSync;
  private clock: () => number;
  constructor(db: DatabaseSync, clock: () => number) {
    this.db = db;
    this.clock = clock;
    this.db.exec(`CREATE TABLE IF NOT EXISTS room_lease_reference (
    owner TEXT NOT NULL, room TEXT NOT NULL, holder TEXT NOT NULL,
    epoch INTEGER NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(owner, room)
  ); CREATE TABLE IF NOT EXISTS room_report_reference (
    owner TEXT NOT NULL, room TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(owner,room,id)
  )`);
  }
  private transaction<T>(action: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = action();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    }
  }
  claim(
    owner: string,
    room: string,
    holder: string,
    ttl: number,
  ): { status: "busy" } | { status: "claimed"; lease: Lease } {
    if (!owner || !room || !holder || !Number.isSafeInteger(ttl) || ttl <= 0)
      throw Error("Invalid lease");
    return this.transaction(() => {
      const now = this.clock();
      if (!Number.isSafeInteger(now) || !Number.isSafeInteger(now + ttl))
        throw Error("Invalid clock");
      const previous = this.db
        .prepare(
          "SELECT holder,epoch,expires FROM room_lease_reference WHERE owner=? AND room=?",
        )
        .get(owner, room);
      if (previous && Number(previous.expires) > now) return { status: "busy" };
      const epoch = previous ? Number(previous.epoch) + 1 : 1;
      if (!Number.isSafeInteger(epoch)) throw Error("Epoch exhausted");
      this.db
        .prepare(
          `INSERT INTO room_lease_reference VALUES (?,?,?,?,?) ON CONFLICT(owner,room)
        DO UPDATE SET holder=excluded.holder, epoch=excluded.epoch, expires=excluded.expires`,
        )
        .run(owner, room, holder, epoch, now + ttl);
      return { status: "claimed", lease: { owner, room, holder, epoch } };
    });
  }
  commit(lease: Lease, id: string, body: string): Commit {
    if (!id || typeof body !== "string") throw Error("Invalid report");
    return this.transaction(() => {
      const now = this.clock();
      if (!Number.isSafeInteger(now)) throw Error("Invalid clock");
      const current = this.db
        .prepare(
          "SELECT holder,epoch,expires FROM room_lease_reference WHERE owner=? AND room=?",
        )
        .get(lease.owner, lease.room);
      if (
        !current ||
        current.holder !== lease.holder ||
        Number(current.epoch) !== lease.epoch
      )
        return { status: "stale" };
      if (Number(current.expires) <= now) return { status: "expired" };
      const previous = this.db
        .prepare(
          "SELECT body FROM room_report_reference WHERE owner=? AND room=? AND id=?",
        )
        .get(lease.owner, lease.room, id);
      if (previous && previous.body !== body) return { status: "conflict" };
      if (!previous)
        this.db
          .prepare("INSERT INTO room_report_reference VALUES (?,?,?,?)")
          .run(lease.owner, lease.room, id, body);
      return { status: "committed", id };
    });
  }
  read(owner: string, room: string, id: string) {
    const row = this.db
      .prepare(
        "SELECT body FROM room_report_reference WHERE owner=? AND room=? AND id=?",
      )
      .get(owner, room, id);
    return row ? String(row.body) : undefined;
  }
}

export function roomLeaseStore(db: DatabaseSync, clock: () => number) {
  return new RoomLeaseStore(db, clock);
}
