import { useState, type ReactNode } from "react";
import { Check, Trophy } from "lucide-react";
import type { Animal } from "./animals.ts";
import { Movement, Podium } from "./Board.tsx";
import { Critter } from "./Critter.tsx";
import { Mark } from "./Owl.tsx";
import { place } from "./scoring.ts";
import { SteadyButton } from "./SteadyButton.tsx";
import { crewOf, teamNames, teamOf, teamPoints } from "./teams.ts";
import type { Rank, State, Team } from "./types.ts";
import "./teams.css";

// Everything that people see of teams. A game without them shows none of it,
// apart from the choice in the lobby. src/teams.ts has the rules.

const animals: Record<string, Animal> = {
  Foxes: "fox",
  Bats: "bat",
  Badgers: "badger",
  Moths: "moth",
  Hedgehogs: "hedgehog",
};

// Stands beside the name of the team, which says the same without color.
function TeamMark({ team }: { team: string }) {
  return (
    <i className="team-mark" data-mark={team} aria-hidden>
      {team === teamNames[0] ? <Mark /> : <Critter animal={animals[team]} />}
    </i>
  );
}

const sizeOf = ({ members: { length } }: Team) =>
  length ? length + (length === 1 ? " player" : " players") : "Nobody yet";

// Chosen in the lobby. Zero is a game without teams.
export function TeamCount({
  count = 0,
  disabled,
  change,
}: {
  count?: number;
  disabled: boolean;
  change: (count: number) => void;
}) {
  return (
    <label className="team-count">
      Teams
      <select
        value={count}
        disabled={disabled}
        onChange={(e) => change(Number(e.target.value))}
      >
        <option value={0}>No teams</option>
        {teamNames.slice(1).map((name, i) => (
          <option key={name} value={i + 2}>
            {i + 2} teams
          </option>
        ))}
      </select>
    </label>
  );
}

// The teams in the shared lobby. The caller draws the names, because a host can
// remove players there.
export function TeamRoster({
  teams,
  ranks,
  names,
}: {
  teams: Team[];
  ranks: Rank[];
  names: (ranks: Rank[]) => ReactNode;
}) {
  const waiting = ranks.filter(({ name }) => !teamOf(teams, name));
  return (
    <>
      <p>Choose a team on your phone. The average of its players counts.</p>
      <ul className="team-roster" aria-label="Teams" data-count={teams.length}>
        {teams.map((team) => (
          <li key={team.name} data-team={team.name}>
            <h3>
              <TeamMark team={team.name} />
              {team.name}
            </h3>
            <small>{sizeOf(team)}</small>
            {!!team.members.length && (
              <div className="live-roster">
                {names(ranks.filter(({ name }) => team.members.includes(name)))}
              </div>
            )}
          </li>
        ))}
      </ul>
      {!!waiting.length && (
        <section className="team-waiting" aria-label="No team yet">
          <h3>No team yet</h3>
          <div className="live-roster">{names(waiting)}</div>
        </section>
      )}
    </>
  );
}

// The same lobby on the phone of a player, who chooses here.
export function TeamPicker({
  teams,
  me,
  waiting,
  choose,
}: {
  teams: Team[];
  me?: string;
  waiting: boolean;
  choose: (team: string) => void;
}) {
  const mine = teamOf(teams, me);
  return (
    <fieldset className="team-picker">
      <legend>Choose your team</legend>
      {teams.map((team) => {
        const { name, members } = team;
        const crew = crewOf(members);
        return (
          <SteadyButton
            key={name}
            className="secondary"
            aria-label={
              members.length
                ? `${name}, ${sizeOf(team)}, ${crew}`
                : name + ", nobody yet"
            }
            aria-pressed={team === mine}
            waiting={waiting}
            onClick={() => choose(name)}
          >
            <TeamMark team={name} />
            <strong>{name}</strong>
            {team === mine && <Check aria-hidden />}
            <small>{sizeOf(team)}</small>
            <small>{crew}</small>
          </SteadyButton>
        );
      })}
      <p role="status">
        {mine
          ? `You are in the ${mine.name}. You can change until the quiz starts.`
          : "If you do not choose, you get the smallest team at the start."}
      </p>
    </fieldset>
  );
}

// Below the player's own name and points on a phone. Hidden standings leave the
// name of the team, which also tells latecomers where they are.
export function MyTeam({ s, hidden }: { s: State; hidden: boolean }) {
  const team = teamOf(s.teams, s.me?.name);
  if (!s.teams || !team || s.phase === "lobby") return null;
  return (
    <p className="my-team">
      <TeamMark team={team.name} />
      <span className="visually-hidden">Your team:</span>
      <b>{team.name}</b>
      {!hidden && !s.secret && (
        <span>
          {teamPoints(team.score, s.teams)} pts{" "}
          {s.phase !== "question" && (
            <small>
              #{place(s.teams, team.score)} of {s.teams.length}
            </small>
          )}
        </span>
      )}
    </p>
  );
}

function TeamRow({
  team,
  teams,
  note,
  mine,
  winner,
}: {
  team: Team;
  teams: Team[];
  note: string;
  mine: boolean;
  winner: boolean;
}) {
  return (
    <li value={place(teams, team.score)} className={mine ? "mine" : undefined}>
      {winner && (
        <Trophy className="co-winner" size="1em" aria-label="Joint winner" />
      )}
      <TeamMark team={team.name} />
      <span>
        {team.name} <small>{note}</small>
      </span>
      <Movement change={team.movement} />
      <strong>{teamPoints(team.score, teams)}</strong>
    </li>
  );
}

function TeamBoard({
  teams,
  me,
  finished,
}: {
  teams: Team[];
  me?: string;
  finished: boolean;
}) {
  const rows = finished ? teams.slice(3) : teams;
  const mine = teamOf(teams, me);
  return (
    <div className="live-board team-board">
      {finished && (
        <Podium
          ranks={teams}
          show={({ name, score, members }) => ({
            mark: <TeamMark team={name} />,
            points: teamPoints(score, teams),
            note: <small>{crewOf(members)}</small>,
          })}
        />
      )}
      {!!rows.length && (
        <ol>
          {rows.map((team) => (
            <TeamRow
              key={team.name}
              team={team}
              teams={teams}
              note={finished ? crewOf(team.members) : sizeOf(team)}
              mine={team === mine}
              winner={finished && team.score === teams[0].score}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

const views = ["Teams", "Players"] as const;

// The teams first, and the standings of the players behind a button. Without
// teams, there is nothing but those of the players.
export function Standings({
  teams,
  me,
  finished = false,
  children: players,
}: {
  teams?: Team[];
  me?: string;
  finished?: boolean;
  children: ReactNode;
}) {
  const [view, show] = useState<(typeof views)[number]>("Teams");
  if (!teams) return players;
  return (
    <>
      <div className="standings-view" role="group" aria-label="Standings">
        {views.map((name) => (
          <button
            key={name}
            className="secondary"
            aria-pressed={name === view}
            onClick={() => show(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {view === "Teams" ? (
        <TeamBoard teams={teams} me={me} finished={finished} />
      ) : (
        players
      )}
    </>
  );
}

// In a saved report, where every name has room.
export function TeamReport({ teams }: { teams: Team[] }) {
  return (
    <>
      <h3>Teams</h3>
      <ol aria-label="Teams">
        {teams.map(({ name, score, members }) => (
          <li key={name} value={place(teams, score)}>
            <TeamMark team={name} />
            {name} · {teamPoints(score, teams, false)} pts
            <small>{members.join(", ")}</small>
          </li>
        ))}
      </ol>
      <h3>Players</h3>
    </>
  );
}
