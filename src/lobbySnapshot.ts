import * as z from "zod";
import { animals } from "./animals.ts";
import {
  questionBoxFromSnapshot,
  type QuestionBoxSnapshot,
} from "./questionBox.ts";
import { validTeamCount, teamNames } from "./teams.ts";
import { seenAs } from "./text.ts";

const uuid = z.uuidv4();
const joinKey = z.string().regex(/^[a-f0-9]{32}$/);
const lobby = z.strictObject({
  version: z.literal(1),
  phase: z.literal("lobby"),
  pin: z.string().regex(/^[1-9][0-9]{5}$/),
  reportKey: uuid,
  quiz: z.unknown(),
  untimed: z.literal(true).optional(),
  closed: z.boolean().optional(),
  cheersOff: z.boolean().optional(),
  auto: z.int().min(5).max(60).optional(),
  paused: z.literal(true).optional(),
  problem: z.literal("Cannot load question photos or sound.").optional(),
  teamCount: z.int().refine(validTeamCount),
  players: z.array(
    z.strictObject({
      id: uuid,
      token: z.string().regex(/^[a-f0-9]{48}$/),
      joinKey: joinKey.optional(),
      name: z
        .string()
        .min(1)
        .max(24)
        .refine((name) => name === name.trim() && !!seenAs(name)),
      animal: z.enum(animals).optional(),
      lostAt: z.number(),
      team: z.string().optional(),
    }),
  ),
  removed: z.array(joinKey),
  orphanIds: z.array(uuid),
  questionBox: z.strictObject({
    version: z.unknown(),
    open: z.unknown(),
    featured: z.unknown().optional(),
    entries: z.array(
      z.strictObject({
        id: z.unknown(),
        text: z.unknown(),
        author: z.unknown(),
        support: z.unknown(),
        status: z.unknown(),
      }),
    ),
  }),
});

export function boxOrphans(
  box: QuestionBoxSnapshot<string>,
  roster: ReadonlySet<string>,
) {
  const ids = box.entries.flatMap(({ author, support }) => [
    author,
    ...support,
  ]);
  return [...new Set(ids.filter((id) => !roster.has(id)))];
}

function unique<T>(items: T[]) {
  return items.length === new Set(items).size;
}

export function readLobby(input: unknown) {
  const invalid = () => Error("Invalid lobby snapshot");
  const parsed = lobby.safeParse(input);
  if (!parsed.success) throw invalid();
  const { players, removed, orphanIds, teamCount } = parsed.data;
  const ids = players.map(({ id }) => id);
  const roster = new Set(ids);
  const teams = teamNames.slice(0, teamCount);
  if (
    !unique([...ids, ...orphanIds]) ||
    !unique(players.map(({ token }) => token)) ||
    !unique(players.map(({ name }) => seenAs(name))) ||
    !unique([...removed, ...players.flatMap(({ joinKey }) => joinKey ?? [])]) ||
    players.some(({ team }) => team !== undefined && !teams.includes(team))
  )
    throw invalid();
  const box = questionBoxFromSnapshot(
    parsed.data.questionBox,
    new Set([...ids, ...orphanIds]),
  );
  if (boxOrphans(box.snapshot(), roster).length !== orphanIds.length)
    throw invalid();
  return { ...parsed.data, box, teams: teamCount ? teams : undefined };
}
