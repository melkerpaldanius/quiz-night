import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import { qr } from "./qr.ts";
import {
  ChartColumn,
  Wifi,
  Plus,
  Play,
  BookOpen,
  Layers,
  Send,
  Copy,
  Download,
  Pencil,
  Trash2,
  Users,
  Globe2,
  PawPrint,
  ChefHat,
  Orbit,
  Music,
  Snowflake,
  Dices,
  Star,
  ArrowLeft,
  RefreshCw,
} from "lucide-react";
import { Live, Vote } from "./Live.tsx";
import { Editor } from "./Editor.tsx";
import { downloadFile } from "./download.ts";
import { standingsCsv } from "./standings.ts";
import { duplicateQuiz } from "./draft.ts";
import { blank, exportQuiz } from "./quiz.ts";
import {
  points,
  breakdown,
  isScored,
  place,
  fastestMs,
  formatTime,
} from "./scoring.ts";
import { answerText } from "./answers.ts";
import type { Answer, Quiz, Report } from "./types.ts";
import { Mark, Nightscape } from "./Owl.tsx";
import "./home.css";

type Library = {
  quizzes: Quiz[];
  versions: Record<string, string>;
  reports: (Omit<Report, "rounds"> & { id: string })[];
  warnings: string[];
  tasks: { id: string; title: string }[];
  addresses: string[];
  port: number;
  laptop: boolean;
};
// LAN clients use plain HTTP, where crypto.randomUUID may be unavailable.
function operationId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

const search = new URLSearchParams(location.search);
const pin = search.get("pin");
const task = search.get("task");
let token = "";
const socket = io({
  autoConnect: false,
  transports: ["websocket", "polling"],
  tryAllTransports: true,
  timeout: 4000,
});
// Some networks close the WebSocket before the handshake without a transport
// error. Start the next connection with HTTP in that case.
socket.on("connect_error", () => {
  socket.io.opts.transports = ["polling", "websocket"];
});
async function api(action: string, body: object = {}) {
  const res = await fetch("/api/" + action, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify(body),
  });
  // A failed download doesn't revoke a paired device. Only clear a rejected token.
  if (action === "library" && res.status === 403)
    sessionStorage.removeItem("host");
  if (!res.headers.get("content-type")?.includes("json"))
    throw Error("Server error. Try again.");
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
function Network({ path }: { path: string }) {
  const [network, setNetwork] = useState<Pick<Library, "addresses" | "port">>();
  const [preferred, choose] = useState<string>(
    () => localStorage.address || "",
  );
  const [error, fail] = useState("");
  const [refresh, reload] = useState(0);
  const [code, setCode] = useState<{ url: string; src: string }>();
  const addresses = network?.addresses ?? [];
  const address = addresses.includes(preferred) ? preferred : addresses[0];
  const base = address ? "http://" + address + ":" + network?.port : "";
  const url = base ? base + path : "";

  function refreshAddresses() {
    setNetwork(undefined);
    fail("");
    reload((n) => n + 1);
  }
  useEffect(() => {
    let current = true;
    api("network")
      .then((data) => {
        if (current) setNetwork(data);
      })
      .catch((e) => {
        if (current) fail(String(e));
      });
    window.addEventListener("online", refreshAddresses);
    window.addEventListener("focus", refreshAddresses);
    return () => {
      current = false;
      window.removeEventListener("online", refreshAddresses);
      window.removeEventListener("focus", refreshAddresses);
    };
  }, [refresh]);
  useEffect(() => {
    if (!url) return;
    let current = true;
    qr(url)
      .then((src) => {
        if (current) setCode({ url, src });
      })
      .catch(() => {
        if (current) fail("Could not create QR code.");
      });
    return () => {
      current = false;
    };
  }, [url]);
  return (
    <div className="network">
      {error ? (
        <p role="alert">{error}</p>
      ) : !network ? (
        <p>Checking network…</p>
      ) : !address ? (
        <p>No LAN address found. Connect to Wi-Fi and refresh.</p>
      ) : (
        <>
          {code?.url === url && <img src={code.src} alt="Scan QR code" />}
          <div>{path.startsWith("/?pin") ? base : url}</div>
          {addresses.length > 1 && (
            <select
              aria-label="Network address"
              value={address}
              onChange={(e) => {
                localStorage.address = e.target.value;
                choose(e.target.value);
              }}
            >
              {addresses.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          )}
        </>
      )}
      <button className="secondary" onClick={refreshAddresses}>
        <RefreshCw size={15} />
        Refresh addresses
      </button>
    </div>
  );
}
function count(n: number, word: string) {
  return n + " " + word + (n === 1 ? "" : "s");
}

function ReportDetails({ id }: { id: string }) {
  const [report, setReport] = useState<Report>();
  const [error, fail] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    api("report", { id })
      .then((data) => {
        if (current) setReport(data);
      })
      .catch((e) => {
        if (current) fail(String(e));
      });
    return () => {
      current = false;
    };
  }, [id, attempt]);
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button
          className="secondary"
          onClick={() => {
            fail("");
            retry(attempt + 1);
          }}
        >
          Retry
        </button>
      </p>
    );
  if (!report) return <p>Loading rounds…</p>;
  return (
    <>
      {report.rounds.map(({ question: q, results, participants }, j) => {
        const scored = isScored(q);
        const fastest = scored ? fastestMs(results) : undefined;
        const stats = breakdown(q, results, participants ?? results.length);
        return (
          <details key={j}>
            <summary>
              {j + 1}. {q.prompt}
              <span className="stats">
                {count(results.length, "vote")}
                {scored && ` · ${stats.correct} correct · ${stats.wrong} wrong`}
                {participants !== undefined && ` · ${stats.skipped} skipped`}
              </span>
            </summary>
            {q.image && <img className="sample" src={q.image} alt="Question" />}
            {q.options.map(
              (o, k) =>
                o.image && (
                  <figure key={k}>
                    <img className="sample" src={o.image} alt={o.text} />
                    <figcaption>Picture {"ABCD"[k]}</figcaption>
                  </figure>
                ),
            )}
            {scored && <p>Answer · {answerText(q, q.correct)}</p>}
            {results.map((v, k) => (
              <div key={k} className="round-response">
                {q.type === "anonymous" ? "Anonymous" : (v.name ?? "Anonymous")}{" "}
                · {answerText(q, v.answer)}
                {scored && ` · ${v.points} pts`}
                {scored &&
                  v.elapsedMs !== undefined &&
                  ` · ${formatTime(v.elapsedMs)}`}
                {fastest !== undefined &&
                  v.points > 0 &&
                  v.elapsedMs === fastest && (
                    <strong className="fastest-correct">
                      {" "}
                      Fastest correct
                    </strong>
                  )}
              </div>
            ))}
          </details>
        );
      })}
    </>
  );
}
function Reports({ reports }: { reports: Library["reports"] }) {
  const [expanded, setExpanded] = useState<string | null>();
  const open = expanded === undefined ? reports[0]?.id : expanded;
  return (
    <>
      <h1>Reports</h1>
      {!reports.length && (
        <p>Finish a live quiz or an assignment to see results here.</p>
      )}
      {reports.map((r) => (
        <details className="sheet" key={r.id} open={open === r.id}>
          <summary
            onClick={(e) => {
              e.preventDefault();
              setExpanded(open === r.id ? null : r.id);
            }}
          >
            {r.title} · {new Date(r.date).toLocaleString()}
          </summary>
          {open === r.id && (
            <>
              <ol>
                {r.ranks.map((p) => (
                  <li key={p.name} value={place(r.ranks, p.score)}>
                    {p.name} · {p.score} pts
                  </li>
                ))}
              </ol>
              <button
                className="secondary standings-download"
                onClick={() =>
                  downloadFile(
                    "quiz-night-standings-" + r.id + ".csv",
                    new Blob([standingsCsv(r.ranks)], {
                      type: "text/csv;charset=utf-8",
                    }),
                  )
                }
              >
                <Download size={18} aria-hidden="true" />
                Download standings (CSV)
              </button>
              <ReportDetails id={r.id} />
            </>
          )}
        </details>
      ))}
    </>
  );
}
function Study({
  quiz,
  mode,
  exit,
}: {
  quiz: Quiz;
  mode: string;
  exit: () => void;
}) {
  const [answers, set] = useState<Answer[]>([]);
  const [attemptId] = useState(operationId);
  const [name, rename] = useState("");
  const [index, next] = useState(0);
  const [score, done] = useState<number>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const q = quiz.questions[index];
  const assigned = mode === "Assignment",
    cards = mode === "Flashcards";
  const answered = answers.length > index;
  const earned =
    mode === "Practice" && answered && isScored(q)
      ? points(q, answers[index], 1)
      : undefined;
  let streak = 0;
  if (earned) {
    streak = 1;
    for (let i = index - 1; i >= 0; i--) {
      if (!isScored(quiz.questions[i])) continue;
      if (!points(quiz.questions[i], answers[i], 1)) break;
      streak++;
    }
  }
  async function advance() {
    if (index + 1 < quiz.questions.length) return next(index + 1);
    if (!assigned)
      return done(
        answers.reduce((sum, a, i) => sum + points(quiz.questions[i], a, 1), 0),
      );
    wait(true);
    try {
      done((await api("submit", { id: task, name, answers, attemptId })).score);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <main className="study">
      {!assigned && (
        <button className="secondary" onClick={exit}>
          <ArrowLeft /> Library
        </button>
      )}
      <div className="sheet">
        <b>
          {mode} · {quiz.title}
        </b>
        {score !== undefined ? (
          <>
            <h1>{assigned ? "Submitted" : "Complete"}</h1>
            {!cards && <h2>{score} points</h2>}
          </>
        ) : (
          <>
            <p>
              {index + 1} / {quiz.questions.length}
            </p>
            {assigned && (
              <input
                placeholder="Your name"
                aria-label="Your name"
                maxLength={30}
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
            )}
            <h1>{q.prompt}</h1>
            {q.image && <img className="sample" src={q.image} />}
            {!answered &&
              (cards ? (
                <button onClick={() => set([...answers, []])}>
                  Show answer
                </button>
              ) : (
                <Vote
                  key={index}
                  question={q}
                  onVote={(a) => set([...answers, a])}
                />
              ))}
            {answered && (
              <>
                {assigned ? (
                  <p>
                    Answer saved for submission ·{" "}
                    {answerText(q, answers[index])}
                  </p>
                ) : (
                  <>
                    <h2>
                      {!q.correct.length
                        ? "Open vote"
                        : cards
                          ? "Answer"
                          : earned
                            ? "Correct!"
                            : "Correct answer"}
                    </h2>
                    <p>{answerText(q, q.correct)}</p>
                    {earned !== undefined && (
                      <p role="status">
                        {earned > 0 ? (
                          <strong className="practice-reward">
                            +{earned} pts
                            {streak > 1 && " · " + streak + " correct in a row"}
                          </strong>
                        ) : (
                          <>Your answer · {answerText(q, answers[index])}</>
                        )}
                      </p>
                    )}
                    {Array.isArray(q.correct) &&
                      q.correct.map(
                        (i) =>
                          q.options[i].image && (
                            <img
                              key={i}
                              className="sample"
                              src={q.options[i].image}
                            />
                          ),
                      )}
                  </>
                )}
                <button
                  disabled={busy || (assigned && !name.trim())}
                  onClick={advance}
                >
                  {index + 1 < quiz.questions.length
                    ? "Next"
                    : assigned
                      ? "Submit assignment"
                      : "Finish"}
                </button>
                {assigned && !name.trim() && (
                  <p>Enter your name to continue.</p>
                )}
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </div>
    </main>
  );
}

function Home({ initial }: { initial: Library }) {
  const [l, update] = useState(initial);
  const [id, select] = useState("");
  const [screen, show] = useState("Library");
  const [edit, editor] = useState<{
    quiz: Quiz;
    version?: string;
    creationId?: string;
    paste?: boolean;
  }>();
  const revision = useRef(0);
  function create(paste = false) {
    editor({
      creationId: operationId(),
      quiz: {
        title: "",
        id: "",
        questions: [blank()],
        theme: "#00655f",
        music: false,
      },
      paste,
    });
  }
  const [path, share] = useState("");
  const [live, play] = useState("");
  const [active, resume] = useState("");
  const [error, fail] = useState("");
  const q = l.quizzes.find((q) => q.id === id) || l.quizzes[0];
  function checkActive(request: number) {
    socket.emit("active", {}, ({ pin }: { pin?: string }) => {
      if (request === revision.current) resume(pin || "");
    });
  }
  async function refresh(request: number) {
    const data = await api("library");
    if (request !== revision.current) return;
    update(data);
    checkActive(request);
  }
  useEffect(() => checkActive(revision.current), []);
  // Only the newest action can replace the screen or expose a sharing link.
  async function run(fn: (request: number) => Promise<void> | void) {
    const request = ++revision.current;
    fail("");
    try {
      await fn(request);
    } catch (e) {
      if (request === revision.current) fail(String(e));
    }
  }
  function nav(page: string) {
    show(page);
    share("");
    run(refresh);
  }
  async function startGame() {
    show("Starting");
    try {
      const result = await socket
        .timeout(5000)
        .emitWithAck("start", { id: q.id });
      if (result.error) {
        resume(result.pin || "");
        throw Error(result.error);
      }
      play(result.pin);
    } finally {
      show("Library");
    }
  }
  if (screen === "Starting")
    return (
      <main className="study" role="status">
        Starting game…
      </main>
    );
  if (live)
    return (
      <Live
        socket={socket}
        host
        initialPin={live}
        onExit={() => {
          play("");
          nav("Library");
        }}
        network={(code) => <Network path={"/?pin=" + code} />}
      />
    );
  if (edit)
    return (
      <Editor
        quiz={edit.quiz}
        initialPaste={edit.paste}
        onCancel={() => {
          editor(undefined);
          nav("Library");
        }}
        onSave={async (quiz) => {
          const { id, version } = await api("save", {
            quiz,
            version: edit.version,
            creationId: edit.creationId,
          });
          select(id);
          try {
            await refresh(++revision.current);
          } catch {
            // The write succeeded. Use its exact version for the next edit.
            update({
              ...l,
              quizzes: [
                { ...quiz, id },
                ...l.quizzes.filter((q) => q.id !== id),
              ],
              versions: { ...l.versions, [id]: version },
            });
            fail(
              "Quiz saved. Refresh the library to see changes from other hosts.",
            );
          }
          editor(undefined);
        }}
        generate={async (topic) => (await api("generate", { topic })).text}
      />
    );
  if (screen === "Practice" || screen === "Flashcards")
    return <Study quiz={q} mode={screen} exit={() => nav("Library")} />;
  return (
    <>
      <header className="top">
        <div className="bar row">
          <div className="brand">
            <Mark /> Quiz Night
          </div>
          {["Library", "Reports", "Connect"].map((page, i) => {
            const Icon = [Layers, ChartColumn, Wifi][i];
            return (
              <button
                key={page}
                aria-current={screen === page}
                onClick={() => nav(page)}
              >
                <Icon size={19} />
                {page}
              </button>
            );
          })}
        </div>
      </header>
      <main className="home">
        {error && <p role="alert">{error}</p>}
        {l.warnings?.map((message, i) => (
          <p role="alert" key={i}>
            {message}
          </p>
        ))}
        {active && (
          <button onClick={() => run(() => play(active))}>
            Resume game {active}
          </button>
        )}
        {screen === "Reports" ? (
          <Reports reports={l.reports} />
        ) : screen === "Connect" ? (
          <>
            <h1>Connect devices</h1>
            <div className="layout">
              <div className="sheet">
                <h2>Test your Wi-Fi</h2>
                <p>
                  Scan with a phone on the same network. Look for “Connected to
                  Quiz Night”. If it fails, choose a different address, allow
                  incoming connections for Node, or switch from guest Wi-Fi to a
                  hotspot that allows devices to talk.
                </p>
                <button onClick={() => run(() => share("/api/check"))}>
                  <Wifi />
                  Test connection
                </button>
                {l.laptop && (
                  <>
                    <h2>Invite a co-host</h2>
                    <p>
                      Give a trusted device full access to quizzes, reports and
                      game controls until the server stops. This single-use link
                      expires in two minutes. Keep it off the TV.
                    </p>
                    <button
                      onClick={() =>
                        run(async (request) => {
                          share("");
                          const { key } = await api("pair");
                          if (request === revision.current)
                            share("/#pair=" + key);
                        })
                      }
                    >
                      <Users />
                      Pair device
                    </button>
                  </>
                )}
                <h2>Assignments</h2>
                {!l.tasks.length && (
                  <p>Choose Assign in your library to share a quiz.</p>
                )}
                {l.tasks.map((t) => (
                  <div className="row" key={t.id}>
                    <button onClick={() => run(() => share("/?task=" + t.id))}>
                      {t.title}
                    </button>
                    <button
                      className="secondary"
                      onClick={() =>
                        run(async (request) => {
                          await api("stop", { id: t.id });
                          if (request !== revision.current) return;
                          share("");
                          await refresh(request);
                        })
                      }
                    >
                      Close assignment
                    </button>
                  </div>
                ))}
              </div>
              <div className="sheet share">
                <h2>
                  {path.includes("pair")
                    ? "Pair a trusted device"
                    : path.includes("task")
                      ? "Scan for assignment"
                      : "Scan to test"}
                </h2>
                <Network
                  key={JSON.stringify([l.addresses, l.port, path])}
                  path={path || "/api/check"}
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="row heading">
              <h1>My quizzes</h1>
              <button
                className="secondary"
                title="Refresh library"
                aria-label="Refresh library"
                onClick={() => nav("Library")}
              >
                <RefreshCw size={18} />
              </button>
              <button
                className="secondary"
                onClick={() => run(() => create(true))}
              >
                Import or paste
              </button>
              <button onClick={() => run(() => create())}>
                <Plus />
                Create quiz
              </button>
            </div>
            {q ? (
              <div className="layout">
                <div className="shelf">
                  {l.quizzes.map((pack) => {
                    const Icon =
                      [
                        Globe2,
                        PawPrint,
                        ChefHat,
                        Orbit,
                        Music,
                        Snowflake,
                        Dices,
                      ][Number(pack.id.split("pack-")[1])] || Star;
                    return (
                      <button
                        className="pack"
                        key={pack.id}
                        aria-pressed={pack === q}
                        onClick={() => select(pack.id)}
                      >
                        <span style={{ backgroundColor: pack.theme }}>
                          <Icon size={24} />
                        </span>
                        <div>
                          {pack.title}
                          <small>
                            {count(pack.questions.length, "question")}
                          </small>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <section className="feature">
                  <div
                    className="cover"
                    style={{ "--stage": q.theme } as React.CSSProperties}
                  >
                    <Nightscape />
                    <div className="copy">
                      <b>{count(q.questions.length, "question")}</b>
                      <h2>{q.title}</h2>
                      <button onClick={() => run(startGame)}>
                        <Play fill="currentColor" size={20} />
                        Start game
                      </button>
                    </div>
                  </div>
                  <div className="controls">
                    <div className="row">
                      <button
                        className="secondary"
                        onClick={() => run(() => show("Practice"))}
                      >
                        <BookOpen />
                        Practice
                      </button>
                      <button
                        className="secondary"
                        onClick={() => run(() => show("Flashcards"))}
                      >
                        <Layers />
                        Flashcards
                      </button>
                      <button
                        className="secondary"
                        onClick={() =>
                          run(async (request) => {
                            const task = await api("assign", { id: q.id });
                            await refresh(request);
                            if (request !== revision.current) return;
                            share("/?task=" + task.id);
                            show("Connect");
                          })
                        }
                      >
                        <Send />
                        Assign
                      </button>
                    </div>
                    <div className="row">
                      <button
                        onClick={() =>
                          run(() =>
                            editor({ quiz: q, version: l.versions[q.id] }),
                          )
                        }
                      >
                        <Pencil />
                        Edit quiz
                      </button>
                      <button
                        onClick={() =>
                          run(() =>
                            editor({
                              quiz: duplicateQuiz(q),
                              creationId: operationId(),
                            }),
                          )
                        }
                      >
                        <Copy />
                        Duplicate quiz
                      </button>
                      <button onClick={() => exportQuiz(q)}>
                        <Download />
                        Export
                      </button>
                      <button
                        aria-label="Delete quiz"
                        onClick={() => {
                          if (confirm("Delete “" + q.title + "”?"))
                            run(async (request) => {
                              await api("delete", {
                                id: q.id,
                                version: l.versions[q.id],
                              });
                              await refresh(request);
                            });
                        }}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            ) : (
              <p>Create or import your first quiz.</p>
            )}
          </>
        )}
      </main>
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
async function start() {
  if (task)
    return root.render(
      <Study
        quiz={await api("task", { id: task })}
        mode="Assignment"
        exit={() => {}}
      />,
    );
  if (location.hash.startsWith("#pair=")) {
    const key = location.hash.slice(6);
    history.replaceState({}, "", "/");
    sessionStorage.host = (await api("redeem", { key })).token;
  }
  if (pin === null)
    token = (await api("bootstrap")).token || sessionStorage.host || "";
  socket.auth = { token };
  socket.connect();
  if (token) {
    root.render(<Home initial={await api("library")} />);
  } else {
    // Pasting a pairing link on the PIN page changes only the URL fragment.
    window.addEventListener("hashchange", () => {
      if (location.hash.startsWith("#pair=")) location.reload();
    });
    root.render(
      <Live
        socket={socket}
        host={false}
        initialPin={pin || ""}
        onExit={() => location.reload()}
        network={() => null}
      />,
    );
  }
}
start().catch((e) =>
  root.render(
    <main className="study">
      <p role="alert">
        {e instanceof TypeError
          ? "Could not reach Quiz Night. Check your Wi-Fi and try again."
          : String(e)}
      </p>{" "}
      <a href="/">Home</a>
    </main>,
  ),
);
