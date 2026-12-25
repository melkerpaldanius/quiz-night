import React, { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  Volume2,
  VolumeX,
  Users,
  Timer,
  Send,
  ArrowRight,
} from "lucide-react";
import type { Socket } from "socket.io-client";
import type { Answer, Question, Rank, State } from "./types.ts";
import { breakdown, isScored, validNumber, place } from "./scoring.ts";
import "./live.css";
import { Mark } from "./Owl.tsx";
import { Board } from "./Board.tsx";
import { Reveal, Receipt, PersonalBadges } from "./Reveal.tsx";
import { loadPhoto } from "./pictureLoad.ts";
import { answerText } from "./answers.ts";
import { readAs } from "./text.ts";

function tiles(q: Question) {
  return q.type === "rating"
    ? [1, 2, 3, 4, 5].map((i) => ({
        text: String(i),
        image: undefined,
        index: i,
      }))
    : q.options.map((o, index) => ({ ...o, index }));
}
const label = (index: number) => "ABCD"[index];

export function Vote({
  question: q,
  onVote,
}: {
  question: Question;
  onVote?: (answer: Answer) => void;
}) {
  const [choice, select] = useState<number[]>([]);
  const [text, write] = useState("");
  const order = q.type === "order",
    many = q.type === "multi" || order,
    rating = q.type === "rating";
  const instructions = {
    order: "Tap in order. Tap again to remove.",
    multi: "Choose all that apply.",
    anonymous: "Anonymous poll",
    poll: "Poll",
    cloud: "Add to the word cloud",
    text: "Type your answer",
    number: "Use a decimal point or comma. No thousands separators.",
    rating: "Rate from 1 to 5",
    picture: "Pick one picture",
    boolean: "True or false?",
    single: "Choose one answer",
  };
  const options = tiles(q);
  const numeric = q.type === "number";
  const answer = numeric
    ? text.trim().replace(",", ".").replace("−", "-")
    : text.trim();
  const ready = answer.length > 0 && (!numeric || validNumber(answer));
  return (
    <div
      className={
        "vote" + (options.some((o) => o.text.length > 75) ? " wordy" : "")
      }
    >
      <p>{instructions[q.type]}</p>
      {options.length ? (
        <div
          className={rating ? "vote-stars" : "vote-grid"}
          data-photos={options.some((o) => o.image) || undefined}
        >
          {options.map(({ index, text, image }) => {
            const chosen = choice.indexOf(index);
            const contents = (
              <>
                {!rating && (
                  <b>{order && chosen >= 0 ? chosen + 1 : label(index)}</b>
                )}
                {image && (
                  <img
                    src={image}
                    alt={text ? "" : "Picture " + label(index)}
                  />
                )}
                <span>{text}</span>
                {chosen >= 0 && <Check aria-hidden />}
              </>
            );
            return onVote ? (
              <button
                className="vote-tile"
                key={index}
                aria-pressed={many ? chosen >= 0 : undefined}
                onClick={() => {
                  if (!many) onVote([index]);
                  else
                    select(
                      chosen < 0
                        ? [...choice, index]
                        : choice.filter((v) => v !== index),
                    );
                }}
              >
                {contents}
              </button>
            ) : (
              <div className="vote-tile" key={index}>
                {contents}
              </div>
            );
          })}
        </div>
      ) : (
        onVote && (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (ready) onVote(answer);
            }}
          >
            <input
              aria-label="Your answer"
              placeholder="Your answer"
              inputMode={numeric ? "decimal" : "text"}
              aria-invalid={!!answer && !ready}
              maxLength={q.type === "cloud" ? 40 : 180}
              value={text}
              onChange={(e) => write(e.target.value)}
            />
            <button disabled={!ready}>
              <Send size={18} />
              Submit
            </button>
            {answer && !ready && (
              <p role="alert">Enter a number such as 7 or −3.5.</p>
            )}
          </form>
        )
      )}
      {many && onVote && (
        <button
          className="vote-submit"
          disabled={order ? choice.length !== options.length : !choice.length}
          onClick={() => onVote(choice)}
        >
          Submit
        </button>
      )}
    </div>
  );
}

function Results({ s, q }: { s: State; q: Question }) {
  const responses = s.results ?? [];
  const words = new Map<string, number>();
  for (const { answer } of responses)
    if (typeof answer === "string") {
      const word = answer.trim().toLowerCase();
      words.set(word, (words.get(word) ?? 0) + 1);
    }
  const correct = q.correct;
  const mine = responses.find((r) => r.name === s.me?.name);
  const scored = isScored(q);
  const {
    correct: right,
    wrong,
    skipped,
  } = breakdown(q, responses, s.participants ?? s.ranks.length);
  const options = tiles(q);
  if (q.type === "order" && Array.isArray(correct))
    options.sort((a, b) => correct.indexOf(a.index) - correct.indexOf(b.index));
  return (
    <>
      <div className="live-summary" role="status">
        {s.me && scored && (
          <strong>
            {mine?.points
              ? "Correct · +" + mine.points + " points"
              : mine
                ? "Wrong · 0 points"
                : s.participants !== undefined &&
                    s.participants < s.ranks.length
                  ? "No answer · 0 points"
                  : "Skipped · 0 points"}
          </strong>
        )}
        {s.me && scored && (
          <>
            <PersonalBadges me={s.me} mine={mine} />
            {mine && (
              <div className="your-choice">
                Your pick · {answerText(q, mine.answer)}
              </div>
            )}
          </>
        )}
        <p>
          {scored
            ? right + " correct · " + wrong + " wrong"
            : responses.length +
              (responses.length === 1 ? " response" : " responses")}{" "}
          · {skipped} skipped
        </p>
      </div>
      <div
        className={
          "live-results" +
          (options.some((o) => o.text.length > 75) ? " wordy" : "")
        }
      >
        <div>
          {typeof correct === "string" && correct && (
            <h2>Answer · {correct}</h2>
          )}
          {options.map(({ index, image, text }) => {
            const count = responses.filter(
              ({ answer }) => Array.isArray(answer) && answer.includes(index),
            ).length;
            const place = Array.isArray(correct) ? correct.indexOf(index) : -1;
            return (
              <div
                key={index}
                className={"live-bar" + (place >= 0 ? " right" : "")}
              >
                {q.type !== "order" && (
                  <i
                    style={{
                      width: (count / (responses.length || 1)) * 100 + "%",
                    }}
                  />
                )}
                {place >= 0 &&
                  (q.type === "order" ? (
                    <b>#{place + 1}</b>
                  ) : (
                    <Check aria-label="Correct" />
                  ))}
                {image && <img src={image} alt={"Picture " + label(index)} />}
                <span>{text}</span>
                {q.type !== "order" && <b>{count}</b>}
              </div>
            );
          })}
          <div className="live-cloud">
            {[...words]
              .sort((a, b) => b[1] - a[1])
              .map(([word, n]) => (
                <span
                  key={word}
                  style={{ fontSize: 1 + Math.min(n - 1, 8) * 0.16 + "em" }}
                >
                  {word} ×{n}
                </span>
              ))}
          </div>
        </div>
        <div>
          <h2>Leaderboard</h2>
          <Board
            ranks={s.ranks}
            finished={false}
            me={s.me}
            previousOrder={s.previousOrder}
          />
        </div>
      </div>
    </>
  );
}

function Clock({
  state,
  onExpired,
}: {
  state: State;
  onExpired: (expired: boolean) => void;
}) {
  const [left, set] = useState(0);
  useEffect(() => {
    const end =
      performance.now() + (state.deadline - (state.serverTime ?? Date.now()));
    const update = () => {
      const seconds = Math.max(0, Math.ceil((end - performance.now()) / 1000));
      set(seconds);
      onExpired(seconds === 0);
    };
    update();
    const id = setInterval(update, 200);
    return () => clearInterval(id);
  }, [state.deadline, state.serverTime, onExpired]);
  return (
    <strong className="live-clock">
      <Timer /> {left}s
    </strong>
  );
}

type Identity = { name: string; token?: string; joinKey?: string };
function identityFor(pin: string): Identity | undefined {
  try {
    return (
      JSON.parse(localStorage.getItem("player-" + pin) ?? "null") ?? undefined
    );
  } catch {
    return undefined;
  }
}

type Ack = {
  myCorrect?: boolean;
  pin?: string;
  error?: string;
  token?: string;
};
type Props = {
  socket: Socket;
  host: boolean;
  initialPin: string;
  onExit: () => void;
  network: (pin: string) => ReactNode;
};
export function Live({ socket, host, initialPin, onExit, network }: Props) {
  const [state, update] = useState<State>();
  const [pin, setPin] = useState(initialPin);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [online, connect] = useState(socket.connected);
  const [busy, wait] = useState(false);
  const [expired, setExpired] = useState(false);
  const identity = useRef<Identity | undefined>(undefined);
  const [muted, mute] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const activeCode = useRef(initialPin);
  const pending = useRef(0);
  const exit = useRef(onExit);
  exit.current = onExit;
  function request(event: string, data: object, done?: (ack: Ack) => void) {
    if (!socket.connected) return;
    const id = ++pending.current;
    wait(true);
    setError("");
    socket.timeout(8000).emit(event, data, (err: Error | null, ack: Ack) => {
      if (id !== pending.current) return;
      wait(false);
      if (err || ack?.error) {
        if (event === "resume") update(undefined);
        if (ack?.error && event === "join") {
          const attempted = identity.current;
          identity.current = undefined;
          try {
            const stored = identityFor(activeCode.current);
            if (
              stored &&
              (stored.token
                ? stored.token === attempted?.token &&
                  ack.error === "Please join again"
                : stored.joinKey === attempted?.joinKey)
            )
              localStorage.removeItem("player-" + activeCode.current);
            sessionStorage.removeItem("current-game");
          } catch {}
          activeCode.current = "";
          update(undefined);
        }
        setError(ack?.error || "No response. Check Wi-Fi and try again.");
      } else done?.(ack);
    });
  }
  function join(code: string, nickname: string) {
    const saved =
      activeCode.current === code ? identity.current : identityFor(code);
    const player =
      saved?.name && readAs(saved.name) === readAs(nickname)
        ? saved
        : {
            name: nickname,
            joinKey: Array.from(
              crypto.getRandomValues(new Uint8Array(16)),
              (n) => n.toString(16).padStart(2, "0"),
            ).join(""),
          };
    activeCode.current = code;
    function remember(value: Identity) {
      identity.current = value;
      try {
        // Never replace an acknowledged identity with a tentative nickname.
        if (value.token || !identityFor(code)?.token)
          localStorage.setItem("player-" + code, JSON.stringify(value));
        sessionStorage.setItem("current-game", code);
      } catch {
        /* Reconnect in memory when private browsing blocks storage. */
      }
    }
    remember(player);
    request("join", { pin: code, ...player }, (ack) => {
      if (ack.token) remember({ name: player.name, token: ack.token });
    });
  }
  useEffect(() => {
    function resume() {
      connect(true);
      if (host) request("resume", { pin: initialPin });
      else {
        try {
          activeCode.current ||= sessionStorage.getItem("current-game") || "";
        } catch {}
        const code = activeCode.current;
        if (!code) return;
        identity.current ??= identityFor(code);
        if (identity.current?.name) {
          setPin(code);
          setName(identity.current.name);
          join(code, identity.current.name);
        }
      }
    }
    let loading: AbortController | undefined;
    const photos = new Map<string, string>();
    async function prepare(
      pin: string,
      index: number,
      urls: string[],
      signal: AbortSignal,
    ) {
      try {
        await Promise.all(
          urls.map(async (url) => {
            const data = await loadPhoto(url, signal);
            if (!signal.aborted) photos.set(url, data);
          }),
        );
      } catch {
        if (!signal.aborted)
          setError(
            "A picture failed to load. Check Wi-Fi and reload the page.",
          );
        return;
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        if (signal.aborted || !socket.connected) return;
        try {
          await socket
            .timeout(2000)
            .emitWithAck("picturesReady", { pin, index });
          return;
        } catch {
          /* A second, identical signal is safe for this round. */
        }
      }
      if (!signal.aborted)
        setError("No reply from the host. Check Wi-Fi and reload the page.");
    }
    function offline() {
      loading?.abort();
      pending.current++;
      wait(false);
      connect(false);
    }
    function closed() {
      loading?.abort();
      pending.current++;
      wait(false);
      if (!host) {
        try {
          sessionStorage.removeItem("current-game");
          localStorage.removeItem("player-" + activeCode.current);
        } catch {}
        identity.current = undefined;
        activeCode.current = "";
      }
      update(undefined);
      if (host) exit.current();
      else {
        setError("The host closed this game.");
        setPin("");
      }
    }
    function progress(
      data: Pick<State, "count" | "voted" | "myCorrect" | "waiting"> & {
        ranks?: Rank[];
      },
    ) {
      update((s) => (s ? { ...s, ...data } : s));
    }
    function receive(s: State) {
      loading?.abort();
      if (s.phase === "loading" && s.pictures) {
        photos.clear();
        loading = new AbortController();
        void prepare(s.pin, s.index, s.pictures, loading.signal);
      } else if (s.question && photos.size) {
        // Display the bytes we actually decoded, including a successful retry.
        const local = (src?: string) =>
          src ? (photos.get(src) ?? src) : undefined;
        s = {
          ...s,
          question: {
            ...s.question,
            image: local(s.question.image),
            options: s.question.options.map((o) => ({
              ...o,
              image: local(o.image),
            })),
          },
        };
      } else if (!s.question) photos.clear();
      update(s);
      setExpired(false);
      setError("");
      window.scrollTo(0, 0);
    }
    socket
      .on("connect", resume)
      .on("disconnect", offline)
      .on("connect_error", offline)
      .on("closed", closed)
      .on("progress", progress)
      .on("state", receive);
    if (socket.connected) resume();
    return () => {
      loading?.abort();
      socket
        .off("connect", resume)
        .off("disconnect", offline)
        .off("connect_error", offline)
        .off("closed", closed)
        .off("progress", progress)
        .off("state", receive);
    };
  }, [socket, initialPin, host]);
  useEffect(
    () => () => {
      void audio.current?.close();
    },
    [],
  );
  useEffect(() => {
    const context = audio.current;
    if (
      !context ||
      muted ||
      expired ||
      !online ||
      !state?.music ||
      state.phase === "loading" ||
      state.phase === "results" ||
      state.phase === "lobby"
    )
      return;
    const notes =
      state.phase === "question"
        ? [262, 330, 392, 523, 494, 392, 330, 294]
        : state.phase === "locked"
          ? [165, 165, 185, 185, 196, 220, 247, 277, 294, 330, 349, 392]
          : state.phase === "finished"
            ? [392, 494, 587, 784, 659, 784, 988, 1175]
            : [392, 494, 587, 784];
    let step = 0;
    function play() {
      if (!context) return;
      const osc = context.createOscillator(),
        gain = context.createGain();
      osc.frequency.value = notes[step++ % notes.length];
      osc.connect(gain).connect(context.destination);
      gain.gain.value = state?.phase === "locked" ? 0.035 : 0.08;
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        context.currentTime + 0.36,
      );
      osc.start();
      osc.stop(context.currentTime + 0.38);
    }
    play();
    const id = setInterval(
      () => {
        if (state.phase === "question" || step < notes.length) play();
      },
      state.phase === "question" ? 440 : state.phase === "locked" ? 109 : 150,
    );
    return () => clearInterval(id);
  }, [state?.phase, state?.music, muted, expired, online]);
  const notice = !online ? "Reconnecting… Check your Wi-Fi." : error;
  const s = state;
  if (!s)
    return (
      <main className="live live-join">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            join(pin, name.trim());
          }}
        >
          <h1>
            <Mark /> Quiz Night
          </h1>
          {!host && (
            <>
              <label>
                Game PIN
                <input
                  inputMode="numeric"
                  required
                  pattern="[0-9]{6}"
                  value={pin}
                  onChange={(e) => {
                    setPin(e.target.value.replace(/\D/g, "").slice(0, 6));
                    setError("");
                  }}
                />
              </label>
              <label>
                Nickname
                <input
                  required
                  maxLength={24}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setError("");
                  }}
                />
              </label>
              <button
                disabled={!online || busy || !name.trim() || pin.length !== 6}
              >
                Join game <ArrowRight />
              </button>
            </>
          )}
          {notice && <p role="alert">{notice}</p>}
          {host &&
            (error ? (
              <button type="button" onClick={onExit}>
                Back to library
              </button>
            ) : (
              <p>Opening game…</p>
            ))}
        </form>
      </main>
    );
  const q = s.question;
  const lobby = s.phase === "lobby",
    finished = s.phase === "finished",
    asking = s.phase === "question";
  const revealing = s.phase === "locked" || s.phase === "spotlight";
  const expected = { pin: s.pin, index: s.index, phase: s.phase };
  function next() {
    if (s?.music && window.AudioContext) {
      audio.current ??= new AudioContext();
      void audio.current.resume();
    }
    request("next", expected);
  }
  function end() {
    if (finished || confirm("Close the game for everyone?"))
      request("end", expected);
  }
  return (
    <main
      className={"live " + (host ? "live-tv" : "live-phone")}
      data-phase={s.phase}
      style={{ "--stage": s.theme } as React.CSSProperties}
    >
      <header className="row">
        <strong>
          {host ? (
            <>
              <Mark /> Quiz Night
            </>
          ) : (
            s.me?.name
          )}
        </strong>
        {!lobby && !finished && (
          <span>
            {s.index + 1} / {s.total}
          </span>
        )}
        {s.me && !revealing && (
          <strong>
            {s.me.score.toLocaleString()} pts
            {!lobby && !asking && (
              <small className="my-place">
                #{place(s.ranks, s.me.score)} of {s.ranks.length}
              </small>
            )}
          </strong>
        )}
        {host && s.music && (
          <button
            className="secondary"
            aria-label={muted ? "Enable music" : "Mute music"}
            onClick={() => mute(!muted)}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
        )}
        {host && !finished && (
          <button
            className="secondary"
            onClick={end}
            disabled={busy || !online}
          >
            End game
          </button>
        )}
      </header>
      {notice && <p role="alert">{notice}</p>}
      {revealing && q ? (
        <Reveal s={s} q={q} key={s.phase} />
      ) : lobby ? (
        <div className="live-lobby">
          {host && (
            <div className="live-ticket">
              <h2>Scan to join</h2>
              {network(s.pin)}
              <div>
                Game PIN
                <strong>
                  {s.pin.slice(0, 3)} {s.pin.slice(3)}
                </strong>
              </div>
            </div>
          )}
          <div>
            <h1>{s.title}</h1>
            {!host && <p>You're in! Waiting for the host to start.</p>}
            <h2 className="row">
              <Users /> {s.ranks.length} joined
            </h2>
            <div className="live-roster">
              {s.ranks.map((p) => (
                <span key={p.name}>{p.name}</span>
              ))}
            </div>
            {host && (
              <button
                disabled={busy || !online || !s.ranks.length}
                onClick={next}
              >
                Start quiz <ArrowRight />
              </button>
            )}
          </div>
        </div>
      ) : s.phase === "loading" ? (
        <div className="live-final" role="status">
          <h1>Loading pictures…</h1>
          <p>The timer starts when the pictures are ready.</p>
          {host && (
            <p>
              Waiting for {s.waiting} {s.waiting === 1 ? "screen" : "screens"}.
              You can start anyway if a phone is asleep.
            </p>
          )}
        </div>
      ) : finished ? (
        <div className="live-final">
          <h1>Final scores</h1>
          <Board ranks={s.ranks} finished me={s.me} />
        </div>
      ) : (
        q && (
          <>
            {asking && (
              <div className="row live-progress">
                <Clock state={s} onExpired={setExpired} />
                {s.count} / {s.ranks.length} answered
              </div>
            )}
            {(!asking || !s.voted || !isScored(q)) && (
              <div
                className="live-prompt"
                data-long={q.prompt.length > 80 || undefined}
              >
                {q.image && <img src={q.image} alt="Question" />}
                <h1>{q.prompt}</h1>
              </div>
            )}
            {asking ? (
              s.voted ? (
                <Receipt s={s} q={q} />
              ) : expired ? (
                <p role="status">Time’s up. Waiting for results…</p>
              ) : (
                <fieldset disabled={busy || !online}>
                  <Vote
                    key={s.index}
                    question={q}
                    onVote={
                      host
                        ? undefined
                        : (answer) =>
                            request("vote", { index: s.index, answer }, (ack) =>
                              update((prev) =>
                                prev?.phase === "question" &&
                                prev.index === s.index
                                  ? {
                                      ...prev,
                                      voted: true,
                                      myCorrect: ack.myCorrect,
                                    }
                                  : prev,
                              ),
                            )
                    }
                  />
                </fieldset>
              )
            ) : (
              <Results s={s} q={q} />
            )}
          </>
        )
      )}
      {host && !lobby && !revealing && (
        <footer className="row">
          <span>PIN {s.pin}</span>
          <button disabled={busy || !online} onClick={finished ? end : next}>
            {finished
              ? "Finish"
              : s.phase === "loading"
                ? "Start anyway"
                : asking
                  ? "Reveal answers"
                  : s.index + 1 === s.total
                    ? "Show podium"
                    : "Next question"}
            <ArrowRight />
          </button>
        </footer>
      )}
    </main>
  );
}
