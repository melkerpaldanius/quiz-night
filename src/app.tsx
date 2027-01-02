import { hostedCredentials } from "./hostedCredentials.ts";
import { HostEnrollment } from "./HostEnrollment.tsx";
import { HostRecovery } from "./HostRecovery.tsx";
import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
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
import { acquireLocalCredentials } from "./localCredentials.ts";
import { createCredentialRenewer } from "./credentialRenewal.ts";
import { ClipButton } from "./Clip.tsx";
import { Picture } from "./Picture.tsx";
import { EndsBoard } from "./Ends.tsx";
import { SpotPhoto } from "./Spot.tsx";
import { Live, Vote } from "./Live.tsx";
import { TeamReport } from "./Teams.tsx";
import { Editor } from "./Editor.tsx";
import { Assignments } from "./Assignments.tsx";
import { dateText, type Assignment } from "./assignment.ts";
import { CsvDownload } from "./CsvDownload.tsx";
import { downloadFile } from "./download.ts";
import {
  answersCsv,
  combinedStandings,
  combinedStandingsCsv,
  standingsCsv,
} from "./standings.ts";
import { duplicateQuiz } from "./draft.ts";
import { blank } from "./quizDraft.ts";
import { mixOrderings } from "./mix.ts";
import { practiceFeedback, practiceScore } from "./practice.ts";
import { isScored, place } from "./scoring.ts";
import { asked, onlyCards } from "./cards.ts";
import { describeRound } from "./report.ts";
import { answerText, letterOf, optionName } from "./answers.ts";
import type { Answer, Question, Quiz, QuizSummary, Report } from "./types.ts";
import { LibraryCover } from "./Cover.tsx";
import { Critter } from "./Critter.tsx";
import { Mark, Nightscape } from "./Owl.tsx";
import "./home.css";

type Library = {
  // Without photos. Ask for a whole quiz when it is needed.
  quizzes: QuizSummary[];
  reports: (Omit<Report, "rounds"> & { id: string })[];
  warnings: string[];
  tasks: Assignment[];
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
const hosted = document.querySelector('meta[name="quiz-hosted"][content="reference"]') !== null;
const cookieSession = hosted && document.querySelector('meta[name="quiz-hosted-session"][content="cookie"]') !== null;
let cookieOwner = false;
let token = "";
const socket = io({
  autoConnect: false,
  transports: ["websocket", "polling"],
  tryAllTransports: true,
  timeout: 4000,
});
// Some networks close the WebSocket before the handshake without a transport
// error. Start the next connection with HTTP in that case.
socket.on("connect_error", (error) => {
  socket.io.opts.transports = ["polling", "websocket"];
  if (cookieOwner && error.message === "Host session temporarily unavailable.")
    showSessionRetry();
  else if (cookieOwner && error.message === "Host admission failed.") {
    cookieOwner = false;
    showSignIn();
  }
});
const post = (action: string, body: object) =>
  fetch("/api/" + action, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(!cookieSession && token && { Authorization: "Bearer " + token }),
    },
    body: JSON.stringify(body),
  });
// The local policy uses loopback bootstrap and refreshes its network addresses.
// A hosted composition can provide its own trusted source and reconnect action.
const credentialPolicy = {
  async refresh() {
    if (hosted) return hostedCredentials();
    const res = await post("bootstrap", {});
    return res.ok ? (await res.json()).token : undefined;
  },
  reconnected: () => { if (!hosted) void api("network").catch(() => {}); },
};

const renewAccess = createCredentialRenewer(
  () => token,
  credentialPolicy.refresh,
  (fresh) => {
    token = fresh;
    socket.auth = { token };
    socket.disconnect().connect();
  },
);
// A server-side revocation disconnects Socket.IO without automatic retry.
// Reconnect only when the trusted hosted source supplies a different credential.
socket.on("disconnect", (reason) => {
  if (cookieOwner && reason === "io server disconnect") {
    // A lost connection does not prove that the browser session was revoked.
    showSessionRetry();
  }
  if (hosted && token && reason === "io server disconnect")
    void renewAccess().catch(() => {
      // A failed identity refresh leaves the host disconnected.
    });
});
async function api(action: string, body: object = {}) {
  let res = await post(action, body);
  if (res.status === 403 && token && (await renewAccess()))
    res = await post(action, body);
  if (cookieOwner && res.status === 403) {
    cookieOwner = false;
    socket.disconnect();
    socket.auth = { intent: "guest" };
    showSignIn();
  }
  // A failed download doesn't revoke a paired device. Only clear a rejected token.
  if (action === "library" && res.status === 403)
    sessionStorage.removeItem("host");
  if (!res.headers.get("content-type")?.includes("json"))
    throw Error("Server error. Try again.");
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
const explain = (e: unknown) =>
  e instanceof TypeError
    ? "Could not reach Quiz Night. Check your Wi-Fi and try again."
    : (e as Error).message;
// Phones never show a QR code, so what draws it is a file of its own.
async function drawCode(url: string) {
  const { qr } = await import("./qr.ts");
  return qr(url);
}
function useNetwork(path: string) {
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
    drawCode(url)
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
  return {
    network,
    error,
    qrImage: code?.url === url ? code.src : undefined,
    address,
    choose,
    link: path.startsWith("/?pin") ? base : url,
    refreshAddresses,
  };
}

function Network({ path }: { path: string }) {
  const { network, error, qrImage, address, choose, link, refreshAddresses } =
    useNetwork(path);
  const addresses = network?.addresses ?? [];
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
          {qrImage && <img src={qrImage} alt="Scan QR code" />}
          <div>{link}</div>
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

function HostedShare({ pin }: { pin: string }) {
  const url = new URL("/", window.location.href);
  url.protocol = "https:";
  url.searchParams.set("pin", pin);
  const link = url.href;
  const [qrImage, setQrImage] = useState("");
  const [copyMessage, setCopyMessage] = useState("");
  const [showCopyFallback, setShowCopyFallback] = useState(false);
  const linkInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let current = true;
    drawCode(link)
      .then((src) => { if (current) setQrImage(src); })
      .catch(() => { if (current) setCopyMessage("QR code unavailable. Use the join link below."); });
    return () => { current = false; };
  }, [link]);

  useEffect(() => {
    if (!showCopyFallback) return;
    linkInput.current?.focus();
    linkInput.current?.select();
  }, [showCopyFallback]);

  async function copyLink() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(link);
      setShowCopyFallback(false);
      setCopyMessage("Join link copied.");
    } catch {
      setShowCopyFallback(true);
      setCopyMessage("Copy unavailable. Select the join link below to copy it.");
    }
  }

  return (
    <div className="hosted-share">
      {qrImage && <img src={qrImage} alt="QR code for the hosted quiz join link" />}
      <a href={link} target="_blank" rel="noreferrer">{link}</a>
      {showCopyFallback && <label>
        Join link
        <input ref={linkInput} readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
      </label>}
      <button className="secondary" onClick={() => void copyLink()}>
        <Copy size={16} /> Copy join link
      </button>
      {copyMessage && <p role="status">{copyMessage}</p>}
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
      <CsvDownload
        name={"answers-" + id}
        label="Download answers (CSV)"
        csv={() => answersCsv(report.rounds)}
      />
      {report.rounds.map((round, index) => (
        <ReportRound key={index} round={round} number={index + 1} />
      ))}
    </>
  );
}

function ReportRound({
  round,
  number,
}: {
  round: Report["rounds"][number];
  number: number;
}) {
  const { question } = round;
  const spot = question.type === "spot";
  const { summary, label, answer, responses } = describeRound(round);
  return (
    <details>
      <summary>
        {number}. {question.prompt}
        <span className="stats">{summary}</span>
      </summary>
      {question.image && !spot && (
        <Picture className="sample" src={question.image} alt="Question" />
      )}
      {question.clip && <ClipButton src={question.clip} />}
      {spot && (
        <SpotPhoto
          src={question.image}
          area={question.correct}
          marks={round.results.map(({ answer }) => answer)}
        />
      )}
      {question.type === "ends" && round.results.length > 0 && (
        <EndsBoard q={question} results={round.results} />
      )}
      {question.options.map(
        (option, index) =>
          option.image && (
            <figure key={index}>
              <Picture
                className="sample"
                src={option.image}
                alt={option.text}
              />
              <figcaption>Picture {letterOf(index)}</figcaption>
            </figure>
          ),
      )}
      {answer !== undefined && (
        <p>
          {label} · {answer}
        </p>
      )}
      {responses.map(({ text, fastest }, index) => (
        <div key={index} className="round-response">
          {text}
          {fastest && (
            <strong className="fastest-correct"> Fastest correct</strong>
          )}
        </div>
      ))}
    </details>
  );
}

function CombinedTable({ reports }: { reports: Library["reports"] }) {
  const ranks = combinedStandings(reports);
  return (
    <section className="sheet" aria-label="Combined standings">
      <div
        className="combined-table"
        tabIndex={0}
        role="region"
        aria-label="Scores by game"
      >
        <table>
          <caption>Combined standings</caption>
          <thead>
            <tr>
              <th scope="col">Place</th>
              <th scope="col">Player</th>
              {reports.map((r) => (
                <th scope="col" key={r.id}>
                  {r.title} · {new Date(r.date).toLocaleString()}
                </th>
              ))}
              <th scope="col">Games</th>
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            {ranks.map((rank) => (
              <tr key={rank.name}>
                <td>{place(ranks, rank.score)}</td>
                <th scope="row">{rank.name}</th>
                {rank.scores.map((score, i) => (
                  <td key={reports[i].id}>{score ?? "—"}</td>
                ))}
                <td>{rank.games}</td>
                <td>{rank.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <CsvDownload
        name="combined-standings"
        label="Download combined standings (CSV)"
        csv={() => combinedStandingsCsv(reports, ranks)}
      />
    </section>
  );
}

function CombineReports({ reports }: { reports: Library["reports"] }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [showAssignments, setShowAssignments] = useState(false);
  const [combined, setCombined] = useState<string[]>([]);
  const visible = reports.filter(
    (r) => showAssignments || !r.title.startsWith("Assignment · "),
  );
  const selected = visible.filter((r) => picked.includes(r.id));
  const displayed = visible.filter((r) => combined.includes(r.id));
  return (
    <details className="sheet">
      <summary>Compare reports</summary>
      <p>
        Use the same player name each time. Capitals do not matter. Longer games
        can award more points.
      </p>
      <label>
        <input
          type="checkbox"
          checked={showAssignments}
          onChange={(e) => setShowAssignments(e.target.checked)}
        />
        Include assignments
      </label>
      <fieldset>
        <legend>Choose two or more reports</legend>
        {visible.map((r) => (
          <label className="report-choice" key={r.id}>
            <input
              type="checkbox"
              checked={picked.includes(r.id)}
              onChange={(e) => {
                const checked = e.target.checked;
                setPicked((ids) =>
                  checked ? [...ids, r.id] : ids.filter((id) => id !== r.id),
                );
              }}
            />
            {r.title} · {new Date(r.date).toLocaleString()}
          </label>
        ))}
      </fieldset>
      <button
        className="secondary"
        disabled={selected.length < 2}
        onClick={() => setCombined(selected.map((r) => r.id))}
      >
        Combine standings
      </button>
      {displayed.length >= 2 && <CombinedTable reports={displayed} />}
    </details>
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
      {reports.length >= 2 && <CombineReports reports={reports} />}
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
              {r.teams && <TeamReport teams={r.teams} />}
              <ol>
                {r.ranks.map((p) => (
                  <li key={p.name} value={place(r.ranks, p.score)}>
                    <Critter animal={p.animal} />
                    {p.name} · {p.score} pts
                  </li>
                ))}
              </ol>
              <CsvDownload
                name={"standings-" + r.id}
                label="Download standings (CSV)"
                csv={() => standingsCsv(r.ranks, r.teams)}
              />
              <ReportDetails id={r.id} />
            </>
          )}
        </details>
      ))}
    </>
  );
}
function StudyAnswer({
  question: q,
  answer,
  cards,
  earned,
  streak,
}: {
  question: Question;
  answer: Answer;
  cards: boolean;
  earned?: number;
  streak: number;
}) {
  const heading = !q.correct.length
    ? "Open vote"
    : cards
      ? "Answer"
      : earned
        ? "Correct!"
        : "Correct answer";
  return (
    <>
      <h2>{heading}</h2>
      <p>{answerText(q, q.correct)}</p>
      {earned !== undefined && (
        <p role="status">
          {earned > 0 ? (
            <strong className="practice-reward">
              +{earned} pts
              {streak > 1 && " · " + streak + " correct in a row"}
            </strong>
          ) : (
            <>Your answer · {answerText(q, answer)}</>
          )}
        </p>
      )}
      {Array.isArray(q.correct) &&
        q.correct.map(
          (i) =>
            q.options[i]?.image && (
              <Picture
                key={i}
                className="sample"
                src={q.options[i].image}
                alt={optionName(q, i)}
              />
            ),
        )}
    </>
  );
}

function useStudy(source: Quiz, mode: string) {
  // An assignment was mixed when it was created. Flashcards show no choices.
  // Title cards are for a room that plays together.
  const [quiz] = useState(() => {
    const own = { ...source, questions: asked(source.questions) };
    return mode === "Practice" ? mixOrderings(own) : own;
  });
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
  const { earned, streak } =
    mode === "Practice"
      ? practiceFeedback(quiz.questions, answers, index)
      : { earned: undefined, streak: 0 };
  async function advance() {
    if (index + 1 < quiz.questions.length) return next(index + 1);
    if (!assigned) return done(practiceScore(quiz.questions, answers));
    wait(true);
    try {
      done((await api("submit", { id: task, name, answers, attemptId })).score);
    } catch (e) {
      fail(explain(e));
    } finally {
      wait(false);
    }
  }
  return {
    q,
    answered,
    assigned,
    cards,
    name,
    rename,
    index,
    total: quiz.questions.length,
    answer: answers[index],
    record: (a: Answer) => set([...answers, a]),
    busy,
    advance,
    earned,
    streak,
    score,
    error,
  };
}

type StudySession = ReturnType<typeof useStudy>;

function StudyFeedback({ session }: { session: StudySession }) {
  const {
    q,
    answer,
    assigned,
    cards,
    earned,
    streak,
    busy,
    name,
    advance,
    index,
    total,
  } = session;
  return (
    <>
      {assigned ? (
        <p>Answer saved for submission · {answerText(q, answer)}</p>
      ) : (
        <StudyAnswer
          question={q}
          answer={answer}
          cards={cards}
          earned={earned}
          streak={streak}
        />
      )}
      <button disabled={busy || (assigned && !name.trim())} onClick={advance}>
        {index + 1 < total ? "Next" : assigned ? "Submit assignment" : "Finish"}
      </button>
      {assigned && !name.trim() && <p>Enter your name to continue.</p>}
    </>
  );
}

function StudyRound({ session }: { session: StudySession }) {
  const {
    q,
    index,
    total,
    assigned,
    name,
    rename,
    answer,
    answered,
    cards,
    record,
    error,
  } = session;
  const spot = q.type === "spot";
  return (
    <>
      <p>
        {index + 1} / {total}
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
      {q.golden && isScored(q) && (
        <p className="vote-rule" data-golden>
          Golden question · <span>Worth twice as much</span>
        </p>
      )}
      <h1>{q.prompt}</h1>
      {q.image && !spot && (
        <Picture className="sample" src={q.image} alt="Question" />
      )}
      {spot && (cards || answered) && (
        <SpotPhoto
          src={q.image}
          area={answered ? q.correct : undefined}
          mine={answer}
        />
      )}
      {q.clip && <ClipButton key={"clip" + index} src={q.clip} />}
      {!answered &&
        (cards ? (
          <button onClick={() => record([])}>Show answer</button>
        ) : (
          <Vote key={index} question={q} onVote={record} />
        ))}

      {answered && <StudyFeedback session={session} />}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function Study({
  quiz,
  mode,
  exit,
}: {
  // An assignment can have a last date.
  quiz: Quiz & Pick<Assignment, "until">;
  mode: string;
  exit: () => void;
}) {
  const session = useStudy(quiz, mode);
  const { assigned, cards, score } = session;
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
        {quiz.until !== undefined && score === undefined && (
          <p>Open until {dateText(quiz.until)}.</p>
        )}
        {score !== undefined ? (
          <>
            <h1>{assigned ? "Submitted" : "Complete"}</h1>
            {!cards && <h2>{score} points</h2>}
          </>
        ) : (
          <StudyRound session={session} />
        )}
      </div>
    </main>
  );
}

const loadLibrary = (): Promise<Library> => api("library", { summaries: true });

function useLibrary(initial: Library) {
  const [l, update] = useState(initial);
  const revision = useRef(0);
  const [active, resume] = useState("");
  const [error, fail] = useState("");
  function checkActive(request: number) {
    socket.emit("active", {}, ({ pin }: { pin?: string }) => {
      if (request === revision.current) resume(pin || "");
    });
  }
  async function refresh(request: number) {
    const data = await loadLibrary();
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
  return { l, update, revision, active, resume, error, fail, refresh, run };
}

type EditSession = {
  quiz: Quiz;
  version?: string;
  creationId?: string;
  paste?: boolean;
};

// How to play a quiz this time. Off for every new choice of quiz, because some
// answers need their place.
const noChoices = { id: "", mix: false, untimed: false };

type WholeQuiz = { quiz: Quiz; version: string };
const loadQuiz = (id: string): Promise<WholeQuiz> => api("quiz", { id });
const loadCover = async (id: string) => (await api("cover", { id })).image;

// Fetches a quiz with its photos for what the host wants to do with it. Another
// choice in the meantime wins, so that no old one opens by surprise.
function useWholeQuiz({
  run,
  revision,
}: Pick<ReturnType<typeof useLibrary>, "run" | "revision">) {
  const latest = useRef(0);
  const [loading, wait] = useState(false);
  function forget() {
    latest.current++;
    wait(false);
  }
  function withQuiz(
    id: string,
    use: (whole: WholeQuiz, wanted: () => boolean) => void | Promise<void>,
  ) {
    return run(async (request) => {
      const turn = ++latest.current;
      const wanted = () =>
        turn === latest.current && request === revision.current;
      wait(true);
      try {
        const whole = await loadQuiz(id);
        if (wanted()) await use(whole, wanted);
      } catch (e) {
        if (wanted()) throw e;
      } finally {
        if (turn === latest.current) wait(false);
      }
    });
  }
  return { loading, forget, withQuiz };
}

function useHome(initial: Library) {
  const library = useLibrary(initial);
  const { l, run, refresh } = library;
  const { loading, forget, withQuiz } = useWholeQuiz(library);
  const [study, learn] = useState<{ mode: string; quiz: Quiz }>();
  const [id, select] = useState("");
  const [screen, show] = useState("Library");
  const [edit, editor] = useState<EditSession>();
  const [path, share] = useState("");
  const [live, play] = useState("");
  // Outlives the "Starting" screen, so that a failed start changes nothing.
  const [choices, choose] = useState(noChoices);
  const q = l.quizzes.find((q) => q.id === id) || l.quizzes[0];
  function nav(page: string) {
    show(page);
    share("");
    void run(refresh);
  }
  return {
    ...library,
    q,
    loading,
    withQuiz,
    study,
    learn,
    select(id: string) {
      forget();
      select(id);
      choose(noChoices);
    },
    screen,
    show,
    edit,
    editor,
    path,
    share,
    live,
    play,
    nav,
    choices,
    choose,
  };
}

type HomeState = ReturnType<typeof useHome>;

function LibraryEditor({
  state,
  edit,
}: {
  state: HomeState;
  edit: EditSession;
}) {
  const { editor, nav, select, refresh, revision, l, update, fail } = state;
  return (
    <Editor
      quiz={edit.quiz}
      library={l.quizzes}
      load={async (id) => (await loadQuiz(id)).quiz}
      initialPaste={edit.paste}
      onCancel={() => {
        editor(undefined);
        nav("Library");
      }}
      onSave={async (quiz) => {
        const { id, stamp } = await api("save", {
          quiz,
          version: edit.version,
          creationId: edit.creationId,
        });
        select(id);
        try {
          await refresh(++revision.current);
        } catch {
          // The write succeeded, so list what it saved.
          const { title, theme, questions, image } = quiz;
          const saved = {
            id,
            title,
            theme,
            stamp,
            questions: questions.length,
            ...(image && { cover: true as const }),
          };
          update({
            ...l,
            quizzes: [saved, ...l.quizzes.filter((q) => q.id !== id)],
          });
          fail(
            "Quiz saved. Refresh the library to see changes from other hosts.",
          );
        }
        editor(undefined);
      }}
      generate={async (settings) =>
        (await api("generate", { settings })).questions
      }
    />
  );
}

function Navigation({ screen, nav }: Pick<HomeState, "screen" | "nav">) {
  return (
    <header className="top">
      <div className="bar row">
        <div className="brand">
          <Mark /> Quiz Night
        </div>
        {cookieSession && (
          <button onClick={() => void signOutHosted()}>Sign out</button>
        )}
        {(hosted ? ["Library", "Reports"] : ["Library", "Reports", "Connect"]).map((page, i) => {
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
  );
}

function Home({ initial }: { initial: Library }) {
  const state = useHome(initial);
  const { screen, live, play, nav, edit, study, error, l, active, run } = state;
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
        reviewQuestions={!l.laptop}
        initialPin={live}
        onExit={() => {
          play("");
          nav("Library");
        }}
        network={(code) => hosted ? <HostedShare pin={code} /> : <Network path={"/?pin=" + code} />}
      />
    );
  if (edit) return <LibraryEditor state={state} edit={edit} />;
  if (study)
    return (
      <Study
        {...study}
        exit={() => {
          state.learn(undefined);
          nav("Library");
        }}
      />
    );
  return (
    <>
      <Navigation screen={screen} nav={nav} />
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
          <ConnectDevices state={state} />
        ) : (
          <QuizLibrary state={state} />
        )}
      </main>
    </>
  );
}

function ConnectDevices({ state }: { state: HomeState }) {
  const { path, l, run, share } = state;
  return (
    <>
      <h1>Connect devices</h1>
      <div className="layout">
        <div className="sheet">
          <h2>Test your Wi-Fi</h2>
          <p>
            Scan with a phone on the same network. Look for “Connected to Quiz
            Night”. If it fails, choose a different address, allow incoming
            connections for Node, or switch from guest Wi-Fi to a hotspot that
            allows devices to talk.
          </p>
          <button onClick={() => run(() => share("/api/check"))}>
            <Wifi />
            Test connection
          </button>
          {l.laptop && <PairDevice state={state} />}
        </div>
        <div>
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
          <div className="sheet">
            <AssignmentControls state={state} />
          </div>
        </div>
      </div>
    </>
  );
}

function PairDevice({
  state,
}: {
  state: Pick<HomeState, "run" | "share" | "revision">;
}) {
  const { run, share, revision } = state;
  return (
    <>
      <h2>Invite a co-host</h2>
      <p>
        Give a trusted device full access to quizzes, reports and game controls
        until the server stops. This single-use link expires in two minutes.
        Keep it off the TV.
      </p>
      <button
        onClick={() =>
          run(async (request) => {
            share("");
            const { key } = await api("pair");
            if (request === revision.current) share("/#pair=" + key);
          })
        }
      >
        <Users />
        Pair device
      </button>
    </>
  );
}

function AssignmentControls({
  state,
}: {
  state: Pick<HomeState, "l" | "run" | "share" | "revision" | "refresh">;
}) {
  const { l, run, share, revision, refresh } = state;
  return (
    <Assignments
      tasks={l.tasks}
      refresh={() => run(refresh)}
      share={(id) => run(() => share("/?task=" + id))}
      close={(id) =>
        run(async (request) => {
          await api("stop", { id });
          if (request !== revision.current) return;
          share("");
          await refresh(request);
        })
      }
      changeLastDate={(id, until) =>
        run(async (request) => {
          await api("lastDate", { id, until });
          await refresh(request);
        })
      }
    />
  );
}

function QuizLibrary({ state }: { state: HomeState }) {
  const { editor, nav, run, q } = state;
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
  return (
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
        <button className="secondary" onClick={() => run(() => create(true))}>
          Import or paste
        </button>
        <button onClick={() => run(() => create())}>
          <Plus />
          Create quiz
        </button>
      </div>
      {q ? (
        <div className="layout">
          <QuizShelf state={state} />
          <FeaturedQuiz state={state} />
        </div>
      ) : (
        <p>Create or import your first quiz.</p>
      )}
    </>
  );
}

function QuizShelf({
  state,
}: {
  state: Pick<HomeState, "l" | "q" | "select">;
}) {
  const { l, q, select } = state;
  return (
    <div className="shelf">
      {l.quizzes.map((pack) => {
        const Icon =
          [Globe2, PawPrint, ChefHat, Orbit, Music, Snowflake, Dices][
            Number(pack.id.split("pack-")[1])
          ] || Star;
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
              <small>{count(pack.questions, "question")}</small>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function StartGame({ state }: { state: HomeState }) {
  const { q, show, resume, play, run, choose } = state;
  const { mix, untimed } =
    state.choices.id === q.id ? state.choices : noChoices;
  async function startGame() {
    show("Starting");
    try {
      const result = await socket
        .timeout(5000)
        .emitWithAck("start", { id: q.id, mix, untimed });
      if (result.error) {
        resume(result.pin || "");
        throw Error(result.error);
      }
      play(result.pin);
      choose(noChoices);
    } finally {
      show("Library");
    }
  }
  const choices = [
    ["Mix the questions and answers", "mix", mix],
    ["No time limit", "untimed", untimed],
  ] as const;
  return (
    <>
      <button onClick={() => run(startGame)}>
        <Play fill="currentColor" size={20} />
        Start game
      </button>
      {choices.map(([label, name, checked]) => (
        <label className="start-choice" key={label}>
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) =>
              choose({ id: q.id, mix, untimed, [name]: e.target.checked })
            }
          />
          {label}
        </label>
      ))}
    </>
  );
}

function FeaturedQuiz({ state }: { state: HomeState }) {
  const { q } = state;
  return (
    <section className="feature">
      <div
        className="cover"
        style={{ "--stage": q.theme } as React.CSSProperties}
      >
        <Nightscape />
        {q.cover && <LibraryCover quiz={q} load={loadCover} />}
        <div className="copy">
          <b>{count(q.questions, "question")}</b>
          <h2>{q.title}</h2>
          <StartGame state={state} />
        </div>
      </div>
      <div className="controls">
        <StudyActions state={state} />
        <QuizActions state={state} />
        {state.loading && <p role="status">Loading the quiz…</p>}
      </div>
    </section>
  );
}

function StudyActions({
  state,
}: {
  state: Pick<
    HomeState,
    | "run"
    | "show"
    | "share"
    | "revision"
    | "refresh"
    | "q"
    | "withQuiz"
    | "learn"
  >;
}) {
  const { run, show, share, revision, refresh, q, withQuiz, learn } = state;
  const study = (mode: string) =>
    withQuiz(q.id, ({ quiz }) => {
      if (!asked(quiz.questions).length) throw Error(onlyCards);
      learn({ mode, quiz });
    });
  return (
    <div className="row">
      <button className="secondary" onClick={() => study("Practice")}>
        <BookOpen />
        Practice
      </button>
      <button className="secondary" onClick={() => study("Flashcards")}>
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
  );
}

function QuizActions({
  state,
}: {
  state: Pick<HomeState, "run" | "editor" | "q" | "refresh" | "withQuiz">;
}) {
  const { run, editor, q, refresh, withQuiz } = state;
  return (
    <div className="row">
      <button onClick={() => withQuiz(q.id, (whole) => editor(whole))}>
        <Pencil />
        Edit quiz
      </button>
      <button
        onClick={() =>
          withQuiz(q.id, ({ quiz }) =>
            editor({
              quiz: duplicateQuiz(quiz),
              creationId: operationId(),
            }),
          )
        }
      >
        <Copy />
        Duplicate quiz
      </button>
      <button
        onClick={() =>
          withQuiz(q.id, async ({ quiz }, wanted) => {
            const { quizFile } = await import("./quiz.ts");
            if (wanted()) downloadFile(quiz.title + ".json", quizFile(quiz));
          })
        }
      >
        <Download />
        Export
      </button>
      <button
        aria-label="Delete quiz"
        onClick={() => {
          if (confirm("Delete “" + q.title + "”?"))
            void run(async (request) => {
              await api("delete", { id: q.id, stamp: q.stamp });
              await refresh(request);
            });
        }}
      >
        <Trash2 />
      </button>
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
function HostedSignIn({ notice = "" }: { notice?: string }) {
  const [error, setError] = useState(notice);
  const [pending, setPending] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const enrollment = document.querySelector<HTMLMetaElement>('meta[name="quiz-enrollment"]')?.content;
  const recovery = document.querySelector<HTMLMetaElement>('meta[name="quiz-recovery"]')?.content;
  if (enrolling && enrollment) return <HostEnrollment baseUrl={enrollment} back={() => setEnrolling(false)} />;
  if (recovering && recovery) return <HostRecovery baseUrl={recovery} back={() => setRecovering(false)} />;
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "");
    const password = String(data.get("password") ?? "");
    const field = form.elements.namedItem("password");
    if (field instanceof HTMLInputElement) field.value = "";
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!response.ok) throw Error("Sign-in failed");
      location.reload();
    } catch {
      setError("Could not sign in. Check your details and try again.");
      setPending(false);
    }
  }
  return (
    <main className="study auth-card">
      <h1>Host sign in</h1>
      {error && <p role="alert">{error}</p>}
      <form className="host-sign-in" onSubmit={(event) => void submit(event)}>
        <label>
          Email{" "}
          <input name="email" type="email" autoComplete="username" required />
        </label>
        <label>
          Password{" "}
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </label>
        <button type="submit" disabled={pending}>
          Sign in
        </button>
      </form>
      {enrollment && <button className="secondary" onClick={() => setEnrolling(true)}>Create account</button>}
      {recovery && <button className="secondary" onClick={() => setRecovering(true)}>Set or reset password</button>}
      <p><a href="/?pin=">Join a game as a guest</a></p>
    </main>
  );
}
function showSignIn(notice = "") {
  root.render(
    cookieSession ? (
      <HostedSignIn notice={notice} />
    ) : (
      <main className="study">
        <p role="status">Host sign-in is not available yet.</p>
      </main>
    ),
  );
}
function showSessionRetry() {
  root.render(<main className="study"><p role="status">Host access could not be confirmed. Try again.</p><button onClick={() => location.reload()}>Try again</button></main>);
}
async function signOutHosted() {
  cookieOwner = false;
  socket.disconnect();
  socket.auth = { intent: "guest" };
  root.render(
    <main className="study" role="status">
      Signing out…
    </main>,
  );
  try {
    const response = await fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!response.ok) throw Error("Sign-out failed");
    showSignIn();
  } catch {
    showSignIn(
      "Sign out could not be confirmed. This device may still be signed in.",
    );
  }
}
async function cookieLibrary() {
  try {
    return await loadLibrary();
  } catch (error) {
    if (error instanceof Error && error.message === "Session temporarily unavailable.")
      showSessionRetry();
    else showSignIn();
  }
}
async function start() {
  if (task)
    return root.render(
      <Study
        quiz={await api("task", { id: task })}
        mode="Assignment"
        exit={() => {}}
      />,
    );
  if (hosted && location.hash.startsWith("#pair="))
    history.replaceState({}, "", location.pathname + location.search);
  let initial: Library | undefined;
  if (cookieSession && pin === null) {
    initial = await cookieLibrary();
    if (!initial) return;
    cookieOwner = true;
  }
  if (hosted && !cookieSession && pin === null) {
    token = (await hostedCredentials()) || "";
    if (!token) return showSignIn();
  }
  if (!hosted) await acquireLocalCredentials({
    hash: location.hash,
    pin,
    clearHash: () => history.replaceState({}, "", "/"),
    redeem: async (key) => (await api("redeem", { key })).token,
    bootstrap: async () => (await api("bootstrap")).token,
    readStored: () => sessionStorage.host,
    saveStored: (value) => {
      sessionStorage.host = value;
    },
    setToken: (value) => {
      token = value;
    },
  });
  socket.auth = cookieSession ? { intent: cookieOwner ? "host" : "guest" } : { token };
  socket.connect();
  if (token || cookieOwner) {
    // Back after a dropout, or after a restart that needs new access.
    socket.io.on("reconnect", credentialPolicy.reconnected);
    root.render(<Home initial={initial ?? await loadLibrary()} />);
  } else {
    // Pasting a pairing link on the PIN page changes only the URL fragment.
    if (!hosted) window.addEventListener("hashchange", () => {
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
      <p role="alert">{explain(e)}</p> <a href="/">Home</a>
    </main>,
  ),
);
