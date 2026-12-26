import type { FormEvent } from "react";
import { RefreshCw } from "lucide-react";
import {
  dateText,
  localFields,
  momentOf,
  type Assignment,
} from "./assignment.ts";
import { CsvDownload } from "./CsvDownload.tsx";
import { place } from "./scoring.ts";
import { standingsCsv } from "./standings.ts";
import "./assignments.css";

type Actions = {
  share: (id: string) => void;
  close: (id: string) => void;
  // Without a moment, the assignment has no last date.
  changeLastDate: (id: string, until: number | null) => void;
};

function LastDate({
  until,
  change,
}: Pick<Assignment, "until"> & { change: (until: number | null) => void }) {
  const { date, time } =
    until === undefined ? { date: "", time: "23:59" } : localFields(until);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const moment = momentOf(
      String(fields.get("date")),
      String(fields.get("time")),
    );
    if (moment !== undefined) change(moment);
  }
  // New keys show a saved date. The buttons stay, so the keyboard does as well.
  return (
    <form className="last-date" onSubmit={submit}>
      <label>
        Last date
        <input
          key={date}
          name="date"
          type="date"
          max="9999-12-31"
          defaultValue={date}
          required
        />
      </label>
      <label>
        Time
        <input
          key={time}
          name="time"
          type="time"
          defaultValue={time}
          required
        />
      </label>
      <button className="secondary">Save date</button>
      {until !== undefined && (
        <button
          className="secondary"
          type="button"
          onClick={() => change(null)}
        >
          Remove date
        </button>
      )}
      <p>
        The host’s computer has to be on, with Quiz Night running, for anyone to
        answer.
      </p>
    </form>
  );
}

function Table({ table }: Pick<Assignment, "table">) {
  const people =
    table.length === 1 ? "1 person has" : table.length + " people have";
  return (
    <details open>
      <summary>{people} answered.</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">Place</th>
            <th scope="col">Name</th>
            <th scope="col">Points</th>
          </tr>
        </thead>
        <tbody>
          {table.map(({ name, score, attempts }) => (
            <tr key={name}>
              <td>{place(table, score)}</td>
              <th scope="row">
                {name}
                {attempts > 1 && <small>{attempts} attempts</small>}
              </th>
              <td>{score}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>The first attempt counts. Every attempt is in Reports.</p>
      <CsvDownload
        name="assignment"
        label="Download standings (CSV)"
        csv={() => standingsCsv(table)}
      />
    </details>
  );
}

function statusOf({ until, closed }: Assignment) {
  if (until === undefined) return "No last date.";
  return (closed ? "Closed since " : "Open until ") + dateText(until) + ".";
}

function AssignmentCard({
  task,
  actions,
}: {
  task: Assignment;
  actions: Actions;
}) {
  const { id, title, until, older, table } = task;
  function close() {
    if (
      confirm(
        "Close “" +
          title +
          "”? Its link stops working and its table goes away. Every attempt stays in Reports.",
      )
    )
      actions.close(id);
  }
  return (
    <section className="assignment" aria-label={title}>
      <div className="row">
        <button onClick={() => actions.share(id)}>{title}</button>
        <button className="secondary" onClick={close}>
          Close assignment
        </button>
      </div>
      <p role="status">{statusOf(task)}</p>
      <LastDate
        until={until}
        change={(moment) => actions.changeLastDate(id, moment)}
      />
      {older && (
        <p>
          Made with an earlier version of Quiz Night. Earlier answers are only
          in Reports.
        </p>
      )}
      {table.length ? (
        <Table table={table} />
      ) : (
        !older && <p>Nobody has answered yet.</p>
      )}
    </section>
  );
}

export function Assignments({
  tasks,
  refresh,
  ...actions
}: Actions & { tasks: Assignment[]; refresh: () => void }) {
  return (
    <>
      <div className="row assignments">
        <h2>Assignments</h2>
        {tasks.length > 0 && (
          <button
            className="secondary"
            title="Refresh assignments"
            aria-label="Refresh assignments"
            onClick={refresh}
          >
            <RefreshCw size={18} />
          </button>
        )}
      </div>
      {!tasks.length && <p>Choose Assign in your library to share a quiz.</p>}
      {tasks.map((task) => (
        <AssignmentCard key={task.id} task={task} actions={actions} />
      ))}
    </>
  );
}
