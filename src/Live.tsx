import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Check,
  Volume2,
  VolumeX,
  Users,
  MessageSquare,
  Timer,
  Send,
  ArrowRight,
  Dices,
} from "lucide-react";
import type { LiveConnection } from "./liveConnection.ts";
import type { Answer, Question, Rank, Result, State } from "./types.ts";
import {
  answerLimit,
  awardsPoints,
  breakdown,
  isRanked,
  isScored,
  numberFromInput,
  valid,
  place,
  wordCounts,
} from "./scoring.ts";
import "./live.css";
import { CheerButtons, CheerDisplay } from "./Cheers.tsx";
import { Reader, useReader } from "./Reader.tsx";
import { photoSharpness } from "./animation.ts";
import { Picture } from "./Picture.tsx";
import { animals, pickAnimal, type Animal } from "./animals.ts";
import {
  inRightOrder,
  isComplete,
  markedChoices,
  tapChoice,
  votesFor,
} from "./choices.ts";
import { Cover } from "./Cover.tsx";
import { Critter } from "./Critter.tsx";
import { SpotResult, SpotVote } from "./Spot.tsx";
import { Mark } from "./Owl.tsx";
import { Board } from "./Board.tsx";
import {
  MyTeam,
  Standings,
  TeamCount,
  TeamPicker,
  TeamRoster,
} from "./Teams.tsx";
import {
  Door,
  EndGame,
  FullScreen,
  HighContrast,
  useContrast,
  Pace,
  PauseGame,
  RemovableNames,
  TypedAnswers,
} from "./HostTools.tsx";
import { ClipControls, ClipNotice, loadingText, useClip } from "./Clip.tsx";
import { EndsBoard, EndsTask } from "./Ends.tsx";
import { Favorites } from "./Favorites.tsx";
import { LiveMeme } from "./Meme.tsx";
import { Notes } from "./Notes.tsx";
import { TitleCard } from "./TitleCard.tsx";
import {
  GoldenAnnouncement,
  Reveal,
  Receipt,
  PersonalBadges,
} from "./Reveal.tsx";
import { loadPhoto, loadSound } from "./pictureLoad.ts";
import { scoreFor } from "./music.ts";
import { playMusic } from "./playMusic.ts";
import { QuestionBox } from "./QuestionBox.tsx";
import { RateEach, Ratings } from "./Ratings.tsx";
import { answerText, letterOf } from "./answers.ts";
import { isLastStep, questionNumber } from "./cards.ts";
import { isClosest } from "./closest.ts";
import { lobbyRules, secretRule, voteRule } from "./verdicts.ts";
import { SteadyButton } from "./SteadyButton.tsx";
import { suggestNickname } from "./nicknames.ts";
import { readAs } from "./text.ts";
import { cloudTask, wordLimit } from "./words.ts";
import { SeveralWords } from "./Words.tsx";
import { connectionFailureMessage, connectionNotice } from "./connectionMessage.ts";

function tiles(q: Question) {
  return q.type === "rating"
    ? [1, 2, 3, 4, 5].map((i) => ({
        text: String(i),
        image: undefined,
        index: i,
      }))
    : q.options.map((o, index) => ({ ...o, index }));
}

const instructions = {
  order: "Tap in order. Tap again to remove.",
  multi: "Choose all that apply.",
  anonymous: "Anonymous poll",
  popular: "Vote for the answer you think most people will pick.",
  favorites: "Tap your favorite first, then the next. Tap again to remove.",
  ends: "Place each one between the two ends.",
  poll: "Poll",
  text: "Type your answer",
  number: "Use a decimal point or comma. No thousands separators.",
  rating: "Rate from 1 to 5",
  ratings: "Give 1 to 5. Leave out what you did not try. Tap again to undo.",
  picture: "Pick one picture",
  boolean: "True or false?",
  single: "Choose one answer",
  open: "Write what you think. Nobody sees who wrote what.",
  spot: "Tap the spot. Drag your mark to adjust.",
  title: "",
};
function instructionFor(q: Question) {
  if (q.type === "cloud") return cloudTask(wordLimit(q));
  return q.type === "open" && q.named
    ? "Write what you think. Your name stands beside it."
    : instructions[q.type];
}

type CastVote = (answer: Answer) => void;

// The number keyboard of an iPhone has no minus sign.
function ChangeSign({
  text,
  write,
}: {
  text: string;
  write: (text: string) => void;
}) {
  return (
    <button
      type="button"
      className="secondary change-sign"
      aria-label="Change the sign"
      onClick={(e) => {
        write(/^\s*[-−]/.test(text) ? text.replace(/[-−]/, "") : "-" + text);
        // Keep the keyboard open.
        e.currentTarget.form?.querySelector("input")?.focus();
      }}
    >
      ±
    </button>
  );
}

function TypedAnswer({
  q,
  text,
  write,
  onVote,
}: {
  q: Question;
  text: string;
  write: (text: string) => void;
  onVote: CastVote;
}) {
  const numeric = q.type === "number";
  const answer = numeric
    ? numberFromInput(text)
    : text.trim().replace(/\s+/g, " ");
  const ready = valid(q, answer);
  const wrong = !!answer && answer !== "-" && !ready;
  const field = {
    "aria-label": "Your answer",
    placeholder: "Your answer",
    maxLength: answerLimit(q),
    value: text,
  };
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onVote(answer);
      }}
    >
      {q.type === "open" ? (
        <textarea {...field} rows={4} onChange={(e) => write(e.target.value)} />
      ) : (
        <input
          {...field}
          inputMode={numeric ? "decimal" : "text"}
          aria-invalid={wrong}
          onChange={(e) => write(e.target.value)}
        />
      )}
      {numeric && <ChangeSign text={text} write={write} />}
      <button disabled={!ready}>
        <Send size={18} />
        Submit
      </button>
      {wrong && <p role="alert">Enter a number such as 7 or −3.5.</p>}
    </form>
  );
}
function ChoiceGrid({
  options,
  choice,
  choose,
  order,
  many,
  rating,
}: {
  options: ReturnType<typeof tiles>;
  choice: number[];
  choose?: (index: number) => void;
  order: boolean;
  many: boolean;
  rating: boolean;
}) {
  return (
    <div
      className={rating ? "vote-stars" : "vote-grid"}
      data-photos={options.some((o) => o.image) || undefined}
      data-many={options.length > 4 || undefined}
    >
      {options.map(({ index, text, image }) => {
        const chosen = choice.indexOf(index);
        const contents = (
          <>
            {!rating && (
              <b>{order && chosen >= 0 ? chosen + 1 : letterOf(index)}</b>
            )}
            {image && (
              <Picture
                src={image}
                alt={text ? "" : "Picture " + letterOf(index)}
              />
            )}
            <span>{text}</span>
            {chosen >= 0 && <Check aria-hidden />}
          </>
        );
        return choose ? (
          <button
            className="vote-tile"
            key={index}
            aria-pressed={many ? chosen >= 0 : undefined}
            onClick={() => choose(index)}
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
  );
}
export function Vote({
  question: q,
  timeLeft,
  onVote,
}: {
  question: Question;
  timeLeft?: number;
  onVote?: (answer: Answer) => void;
}) {
  const [choice, select] = useState<number[]>([]);
  const [text, write] = useState("");
  const order = isRanked(q),
    many = q.type === "multi" || order;
  const options = tiles(q);
  function choose(index: number) {
    if (!onVote) return;
    if (!many) onVote([index]);
    else select(tapChoice(choice, index));
  }

  return (
    <div
      className={
        "vote" + (options.some((o) => o.text.length > 75) ? " wordy" : "")
      }
    >
      <p>{instructionFor(q)}</p>
      {q.type === "ratings" && onVote ? (
        <RateEach q={q} onVote={onVote} />
      ) : q.type === "ends" ? (
        <EndsTask q={q} onVote={onVote} />
      ) : options.length ? (
        <ChoiceGrid
          options={options}
          choice={choice}
          choose={onVote ? choose : undefined}
          order={order}
          many={many}
          rating={q.type === "rating"}
        />
      ) : q.type === "spot" ? (
        onVote && <SpotVote src={q.image} onVote={onVote} />
      ) : !onVote ? null : wordLimit(q) > 1 ? (
        <SeveralWords q={q} timeLeft={timeLeft} onVote={onVote} />
      ) : (
        <TypedAnswer q={q} text={text} write={write} onVote={onVote} />
      )}
      {many && onVote && (
        <button
          className="vote-submit"
          disabled={!isComplete(q, choice)}
          onClick={() => onVote(choice)}
        >
          Submit
        </button>
      )}
    </div>
  );
}

function outcomeOf(q: Question, mine: Result) {
  const [won, lost] =
    q.type === "popular"
      ? ["Most votes", "Outvoted"]
      : isClosest(q)
        ? ["Closest", "Not closest"]
        : ["Correct", "Wrong"];
  return mine.points
    ? won + " · +" + mine.points + " points"
    : lost + " · 0 points";
}

// The player's own outcome, then how many were right, wrong or missing.
function Summary({ s, q }: { s: State; q: Question }) {
  const responses = s.results ?? [];
  const mine = responses.find((r) => r.name === s.me?.name);
  const scored = isScored(q);
  const { correct, wrong, skipped } = breakdown(
    q,
    responses,
    s.participants ?? s.ranks.length,
    s.count,
  );
  // Late arrivals were not in the round, so they did not skip it.
  const missed =
    s.participants !== undefined && s.participants < s.ranks.length
      ? "No answer · 0 points"
      : "Skipped · 0 points";
  const outcome = mine ? outcomeOf(q, mine) : missed;
  const votes = s.count + (s.count === 1 ? " response" : " responses");
  return (
    <div className="live-summary" role="status">
      {s.me && awardsPoints(q) && (
        <>
          <strong>{outcome}</strong>
          <PersonalBadges me={s.me} mine={mine} streaks={scored} />
          {mine && q.type !== "spot" && (
            <div className="your-choice">
              Your pick · {answerText(q, mine.answer)}
            </div>
          )}
        </>
      )}
      <p>
        {scored ? correct + " correct · " + wrong + " wrong" : votes} ·{" "}
        {skipped} skipped
      </p>
    </div>
  );
}

function Bar({
  q,
  option: { index, image, text },
  responses,
}: {
  q: Question;
  option: ReturnType<typeof tiles>[number];
  responses: Result[];
}) {
  const count = votesFor(responses, index);
  const position = markedChoices(q).indexOf(index);
  const order = q.type === "order";
  return (
    <div className={"live-bar" + (position >= 0 ? " right" : "")}>
      {!order && (
        <i style={{ width: (count / (responses.length || 1)) * 100 + "%" }} />
      )}
      {position >= 0 &&
        (order ? (
          <b>#{position + 1}</b>
        ) : (
          <Check aria-label={q.type === "popular" ? "Most votes" : "Correct"} />
        ))}
      {image && <Picture src={image} alt={"Picture " + letterOf(index)} />}
      <span>{text}</span>
      {!order && <b>{count}</b>}
    </div>
  );
}

// Hidden words and notes are gone from the results, so all return at once.
function ShowAll({ session, s }: StageProps) {
  return (
    session.host &&
    s.hasHiddenWords && (
      <button
        disabled={!session.online}
        onClick={() =>
          session.request("moderate", { ...expected(s), word: null })
        }
      >
        Show all
      </button>
    )
  );
}

// What people wrote, as buttons where the host has a say.
function Words({ session, s, q }: StageProps & { q: Question }) {
  const { host, online } = session;
  const results = s.results ?? [];
  if (host && q.type === "text")
    return (
      <TypedAnswers
        results={results}
        approved={s.approved}
        // Asking twice does no harm, so there is no need to wait for a reply.
        disabled={!online}
        approve={(answer, approved) =>
          session.request("approve", { ...expected(s), answer, approved })
        }
      />
    );
  return (
    <div className="live-cloud">
      <ShowAll session={session} s={s} />
      {wordCounts(results).map(([word, n]) => (
        <span
          key={word}
          style={{ fontSize: 1 + Math.min(n - 1, 8) * 0.16 + "em" }}
        >
          {host && q.type === "cloud" ? (
            <button
              className="secondary"
              disabled={!online}
              aria-label={`Hide ${word} ×${n}`}
              onClick={() =>
                session.request("moderate", { ...expected(s), word })
              }
            >
              {word} ×{n}
            </button>
          ) : (
            <>
              {word} ×{n}
            </>
          )}
        </span>
      ))}
    </div>
  );
}

// No points, so the notes take the place of the leaderboard as well.
function OpenAnswers({ session, s }: StageProps) {
  return (
    <>
      <Notes
        key={s.index}
        results={s.results ?? []}
        disabled={!session.online}
        hide={
          session.host
            ? (text) =>
                session.request("moderate", {
                  ...expected(s),
                  word: readAs(text),
                })
            : undefined
        }
      >
        <Summary s={s} q={s.question!} />
        <ShowAll session={session} s={s} />
      </Notes>
      {!s.count && <p className="no-notes">Nobody wrote anything this time.</p>}
    </>
  );
}

// No points either, so the lines get the width of the leaderboard.
function EndsResults({ s, q }: { s: State; q: Question }) {
  const results = s.results ?? [];
  return (
    <>
      <Summary s={s} q={q} />
      <EndsBoard
        q={q}
        results={results}
        mine={s.me && results.find(({ name }) => name === s.me?.name)}
      />
    </>
  );
}

function Results({ session, s, q }: StageProps & { q: Question }) {
  const responses = s.results ?? [];
  const mine = s.me && responses.find((r) => r.name === s.me?.name);
  const { correct } = q;
  const options = inRightOrder(q, tiles(q));
  const wordy = options.some((o) => o.text.length > 75);
  return (
    <>
      <Summary s={s} q={q} />
      <div
        className={"live-results" + (wordy ? " wordy" : "")}
        data-secret={s.secret}
        data-many={q.options.length > 4 || undefined}
      >
        <div>
          {typeof correct === "string" && correct && (
            <h2>Answer · {correct}</h2>
          )}
          {q.type === "spot" && <SpotResult s={s} q={q} />}
          {q.type === "favorites" ? (
            <Favorites q={q} results={responses} mine={mine} />
          ) : q.type === "ratings" ? (
            <Ratings q={q} results={responses} mine={mine} />
          ) : (
            options.map((option) => (
              <Bar
                key={option.index}
                q={q}
                option={option}
                responses={responses}
              />
            ))
          )}
          <Words session={session} s={s} q={q} />
        </div>
        {s.secret ? (
          <p className="live-secret">{secretRule}</p>
        ) : (
          <div>
            <h2>Leaderboard</h2>
            <Standings teams={s.teams} me={s.me?.name}>
              <Board
                ranks={s.ranks}
                finished={false}
                me={s.me}
                previousOrder={s.previousOrder}
              />
            </Standings>
          </div>
        )}
      </div>
    </>
  );
}

// Seconds until the deadline, whatever the clock of this device says.
function useSecondsLeft(
  { deadline, serverTime }: State,
  onTick?: (seconds: number) => void,
) {
  const time = deadline - (serverTime ?? Date.now());
  const [left, set] = useState(() => Math.max(0, Math.ceil(time / 1000)));
  useEffect(() => {
    const end = performance.now() + (deadline - (serverTime ?? Date.now()));
    const update = () => {
      const seconds = Math.max(0, Math.ceil((end - performance.now()) / 1000));
      set(seconds);
      onTick?.(seconds);
    };
    update();
    const id = setInterval(update, 200);
    return () => clearInterval(id);
  }, [deadline, serverTime, onTick]);
  return left;
}

function Clock({
  state,
  onExpired,
}: {
  state: State;
  onExpired: (expired: boolean) => void;
}) {
  const onTick = useCallback(
    (seconds: number) => onExpired(seconds === 0),
    [onExpired],
  );
  const left = useSecondsLeft(state, onTick);
  return (
    <strong className="live-clock">
      <Timer /> {left}s
    </strong>
  );
}

// What a game that moves on by itself does next, and when.
function Countdown({ s, step }: { s: State; step: string }) {
  return `${step} in ${useSecondsLeft(s)} s`;
}

function UpNext({ s, session }: StageProps) {
  const { busy, online } = session;
  if (s.phase === "card") return <span>Stays up until you go on</span>;
  const loading = s.phase === "loading";
  const step = loading
    ? "Starts anyway"
    : isLastStep(s)
      ? "Podium"
      : s.cardNext
        ? "Title card"
        : "Next question";
  return (
    <div className="row up-next">
      <span>
        {s.deadline ? (
          <Countdown key={s.deadline} s={s} step={step} />
        ) : s.paused ? (
          "Paused"
        ) : null}
      </span>
      {!loading && (
        <PauseGame
          paused={s.paused}
          disabled={busy || !online}
          change={(paused) =>
            session.request("pause", { ...expected(s), paused })
          }
        />
      )}
    </div>
  );
}

type Identity = {
  name: string;
  animal?: Animal;
  token?: string;
  joinKey?: string;
};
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
  socket: LiveConnection;
  host: boolean;
  reviewQuestions?: boolean;
  initialPin: string;
  onExit: () => void;
  network: (pin: string) => ReactNode;
};

// What a player fills in to join.
function useJoinForm(initialPin: string) {
  const [pin, setPin] = useState(initialPin);
  const [name, setName] = useState("");
  const [animal, setAnimal] = useState(() => pickAnimal());
  return { pin, setPin, name, setName, animal, setAnimal };
}

function useConnectionState(initialPin: string, onExit: () => void) {
  const [manualReconnect, setManualReconnect] = useState(false);
  const retrying = useRef(false);
  const identity = useRef<Identity | undefined>(undefined);
  const activeCode = useRef(initialPin);
  const pending = useRef(0);
  const exit = useRef(onExit);
  exit.current = onExit;
  return {
    manualReconnect,
    setManualReconnect,
    retrying,
    identity,
    activeCode,
    pending,
    exit,
  };
}

function useSession({ socket, host, initialPin, onExit }: Props) {
  const [state, update] = useState<State>();
  const form = useJoinForm(initialPin);
  const { setPin, setName } = form;
  const [error, setError] = useState("");
  const [online, connect] = useState(socket.connected);
  const connectionState = useConnectionState(initialPin, onExit);
  const { manualReconnect } = connectionState;
  const [busy, wait] = useState(false);
  const [expired, setExpired] = useState(false);
  const [muted, mute] = useState(false);

  const sounds = useSounds({ host, state, muted, expired, online });
  // Socket listeners keep only stable refs and setters between renders.
  const connection = {
    playsIn: sounds.clip.playsIn,
    socket,
    host,
    initialPin,
    update,
    setPin,
    setName,
    setError,
    connect,
    wait,
    setExpired,
    ...connectionState,
  };
  useEffect(() => listen(connection), [socket, initialPin, host]);
  return {
    host,
    contrast: useContrast(host),
    state,
    update,
    ...form,
    error,
    setError,
    online,
    manualReconnect,
    busy,
    expired,
    setExpired,
    ...sounds,
    muted,
    mute,
    join: (pin: string, name: string) =>
      join(connection, pin, name, form.animal),
    reconnect: () => reconnect(connection),
    request: (event: string, data: object, done?: (ack: Ack) => void) =>
      request(connection, event, data, done),
  };
}

type Session = ReturnType<typeof useSession>;
type Sounds = Pick<Session, "host" | "state" | "muted" | "expired" | "online">;

// One thing is heard at a time. The sound of the question goes first, then the
// voice that reads it, and the music fills the rest. Music plays on every host
// screen, so it also makes way for a sound that comes from another one.
function useSounds({ host, state, muted, expired, online }: Sounds) {
  const clip = useClip(state, muted);
  const silent = muted || expired || !online;
  const reader = useReader(host, state, silent, clip.playing);
  const taken = clip.playing || clip.elsewhere || reader.reading;
  useMusic(host, state, silent || taken);
  return { clip, reader };
}

// Browsers play nothing before a click on the page. The host has clicked Start
// game, but not after a reload. Then the first click anywhere starts the music.
function useAudio(wanted: boolean) {
  const [audio, open] = useState<AudioContext>();
  const [sounding, sound] = useState(false);
  useEffect(() => {
    if (!wanted || !window.AudioContext) return;
    const context = new AudioContext();
    const follow = () => sound(context.state === "running");
    const wake = () => void context.resume();
    follow();
    open(context);
    context.addEventListener("statechange", follow);
    addEventListener("pointerdown", wake);
    addEventListener("keydown", wake);
    return () => {
      context.removeEventListener("statechange", follow);
      removeEventListener("pointerdown", wake);
      removeEventListener("keydown", wake);
      void context.close();
    };
  }, [wanted]);
  return sounding ? audio : undefined;
}

function useMusic(host: boolean, state: State | undefined, silent: boolean) {
  const audio = useAudio(host && !!state?.music);
  const { phase, tune } = state ?? {};
  useEffect(() => {
    const score = phase && scoreFor(phase, tune);
    if (audio && score && !silent) return playMusic(audio, score);
  }, [audio, phase, tune, silent]);
}

type Connection = Pick<Props, "socket" | "host" | "initialPin"> & {
  // Whether this screen makes the sound of that game.
  playsIn: (pin: string) => boolean;
  update: React.Dispatch<React.SetStateAction<State | undefined>>;
  setPin: (pin: string) => void;
  setName: (name: string) => void;
  setError: (message: string) => void;
  connect: (online: boolean) => void;
  setManualReconnect: (manual: boolean) => void;
  wait: (busy: boolean) => void;
  setExpired: (expired: boolean) => void;
  identity: React.RefObject<Identity | undefined>;
  activeCode: React.RefObject<string>;
  pending: React.RefObject<number>;
  retrying: React.RefObject<boolean>;
  exit: React.RefObject<() => void>;
};
function request(
  session: Connection,
  event: string,
  data: object,
  done?: (ack: Ack) => void,
) {
  const { socket, pending, wait, setError, update, identity, activeCode } =
    session;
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
        } catch {
          // Storage may be blocked. Then there is nothing to forget.
        }
        activeCode.current = "";
        update(undefined);
      }
      setError(ack?.error || "No response. Check Wi-Fi and try again.");
    } else done?.(ack);
  });
}

function reconnect(session: Connection) {
  if (!session.socket.connected && session.socket.connect && !session.retrying.current) {
    session.retrying.current = true;
    session.wait(true);
    session.setError("Connecting…");
    session.socket.connect();
  }
}

function join(
  session: Connection,
  code: string,
  nickname: string,
  animal?: Animal,
) {
  const { identity, activeCode } = session;
  const saved =
    activeCode.current === code ? identity.current : identityFor(code);
  const player =
    saved?.name && readAs(saved.name) === readAs(nickname)
      ? saved
      : {
          name: nickname,
          animal,
          joinKey: Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
            n.toString(16).padStart(2, "0"),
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
  request(session, "join", { pin: code, ...player }, (ack) => {
    if (ack.token) remember({ name: player.name, token: ack.token });
  });
}

function resume(session: Connection) {
  const { connect, host, initialPin, activeCode, identity, setPin, setName } =
    session;
  connect(true);
  if (host) request(session, "resume", { pin: initialPin });
  else {
    try {
      activeCode.current ||= sessionStorage.getItem("current-game") || "";
    } catch {
      // Storage may be blocked. The player types the PIN instead.
    }
    const code = activeCode.current;
    if (!code) return;
    identity.current ??= identityFor(code);
    if (identity.current?.name) {
      setPin(code);
      setName(identity.current.name);
      join(session, code, identity.current.name);
    }
  }
}

// The place in this game is gone. Do not try to come back to it.
function forgetPlayer({ activeCode, identity, update }: Connection) {
  try {
    sessionStorage.removeItem("current-game");
    localStorage.removeItem("player-" + activeCode.current);
  } catch {
    // Storage may be blocked. Then there is nothing to forget.
  }
  identity.current = undefined;
  activeCode.current = "";
  update(undefined);
}

function closeSession(session: Connection) {
  const { host, update, exit, setError, setPin } = session;
  if (host) {
    update(undefined);
    exit.current();
    return;
  }
  forgetPlayer(session);
  setError("The host closed this game.");
  setPin("");
}

async function prepare(
  { socket, setError, playsIn }: Connection,
  photos: Map<string, string>,
  { pin, index, pictures = [], clip }: State,
  signal: AbortSignal,
) {
  const fetched = async (url: string, load: typeof loadPhoto) => {
    const data = await load(url, signal);
    if (!signal.aborted) photos.set(url, data);
  };
  // The game goes on without a sound. The player tries again and says so.
  const sound =
    clip && playsIn(pin) && fetched(clip, loadSound).catch(() => {});
  try {
    await Promise.all([
      sound,
      ...pictures.map((url) => fetched(url, loadPhoto)),
    ]);
  } catch {
    if (!signal.aborted)
      setError("A picture failed to load. Check Wi-Fi and reload the page.");
    return;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted || !socket.connected) return;
    try {
      await socket.timeout(2000).emitWithAck("picturesReady", { pin, index });
      return;
    } catch {
      /* A second, identical signal is safe for this round. */
    }
  }
  if (!signal.aborted)
    setError("No reply from the host. Check Wi-Fi and reload the page.");
}

function roundReceiver(session: Connection) {
  const { update, setExpired, setError } = session;
  let loading: AbortController | undefined;
  let screen = "";
  const photos = new Map<string, string>();

  function receive(s: State) {
    loading?.abort();
    if (s.phase === "loading" && s.pictures) {
      photos.clear();
      loading = new AbortController();
      void prepare(session, photos, s, loading.signal);
    } else if (s.question && photos.size) {
      // Display the bytes we actually decoded, including a successful retry.
      const local = (src?: string) =>
        src ? (photos.get(src) ?? src) : undefined;
      s = {
        ...s,
        question: {
          ...s.question,
          clip: local(s.question.clip),
          image: local(s.question.image),
          options: s.question.options.map((o) => ({
            ...o,
            image: local(o.image),
          })),
        },
      };
    } else if (!s.question && s.phase !== "golden") photos.clear();
    update(s);
    setExpired(false);
    setError("");
    // An update of the same screen must not pull anyone away from their place.
    const next = [s.pin, s.index, s.phase].join();
    if (next !== screen) window.scrollTo(0, 0);
    screen = next;
  }
  return { receive, abort: () => loading?.abort() };
}

function handleOffline(session: Connection, reason?: unknown) {
  if (session.host) {
    session.setError(connectionFailureMessage(reason, true));
    return;
  }
  let manual = reason === "io server disconnect" || session.socket.active === false;
  if (session.retrying.current) {
    session.retrying.current = false;
    session.socket.disconnect?.();
    manual = true;
  }
  session.setManualReconnect(manual);
  session.setError(connectionFailureMessage(reason));
}

function listen(session: Connection) {
  const { socket, pending, wait, connect, update } = session;
  const resumeGame = () => {
    session.retrying.current = false;
    session.setManualReconnect(false);
    wait(false);
    session.setError("");
    resume(session);
  };
  const { receive, abort } = roundReceiver(session);
  function cancel() {
    abort();
    pending.current++;
    wait(false);
  }
  function offline(reason?: unknown) {
    cancel();
    connect(false);
    handleOffline(session, reason);
  }
  function closed() {
    cancel();
    closeSession(session);
  }
  function removed() {
    cancel();
    forgetPlayer(session);
    session.setError("The host removed you. Join again with a new name.");
  }
  function progress(data: Partial<State>) {
    update((s) => (s ? { ...s, ...data } : s));
  }
  socket
    .on("connect", resumeGame)
    .on("disconnect", offline)
    .on("connect_error", offline)
    .on("closed", closed)
    .on("removed", removed)
    .on("progress", progress)
    .on("state", receive);
  if (socket.connected) resumeGame();
  return () => {
    cancel();
    socket
      .off("connect", resumeGame)
      .off("disconnect", offline)
      .off("connect_error", offline)
      .off("closed", closed)
      .off("removed", removed)
      .off("progress", progress)
      .off("state", receive);
  };
}

function PickAnimal({
  animal: chosen,
  choose,
}: {
  animal: Animal;
  choose: (animal: Animal) => void;
}) {
  return (
    <fieldset className="pick-animal">
      <legend>Your animal</legend>
      {animals.map((animal) => (
        <label key={animal}>
          <input
            type="radio"
            name="animal"
            aria-label={animal[0].toUpperCase() + animal.slice(1)}
            checked={animal === chosen}
            onChange={() => choose(animal)}
          />
          <Critter animal={animal} />
        </label>
      ))}
    </fieldset>
  );
}

function JoinFields({ session }: { session: Session }) {
  const { pin, name, setPin, setName, setError, online, busy } = session;
  return (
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
      <div>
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
          type="button"
          className="secondary suggest-name"
          onClick={() => {
            setName(suggestNickname(name));
            setError("");
          }}
        >
          <Dices size={18} aria-hidden />
          Suggest a name
        </button>
      </div>
      <PickAnimal animal={session.animal} choose={session.setAnimal} />
      {!online && session.manualReconnect && <button type="button" disabled={busy} onClick={session.reconnect}>Reconnect</button>}
      <button disabled={!online || busy || !name.trim() || pin.length !== 6}>
        Join game <ArrowRight />
      </button>
    </>
  );
}
function JoinGame({
  session,
  onExit,
  notice,
}: {
  session: Session;
  onExit: () => void;
  notice: string;
}) {
  const { host, pin, name, error } = session;
  return (
    <main className="live live-join">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          session.join(pin, name.trim());
        }}
      >
        <h1>
          <Mark /> Quiz Night
        </h1>
        {!host && <JoinFields session={session} />}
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
}
type StageProps = { s: State; session: Session };

// The owl has the stage, and the game goes on by itself.
const isShow = ({ phase }: State) =>
  ["golden", "locked", "spotlight"].includes(phase);

// The server refuses a button that was pressed on an outdated screen.
const expected = ({ pin, index, phase }: State) => ({ pin, index, phase });

function SoundControls({ session, s }: StageProps) {
  const { reader, clip, muted, mute } = session;
  const voice = s.phase !== "finished" && reader.voice;
  const sounds = [
    s.music && "music",
    clip.offered && "sound clip",
    voice && "voice",
  ].filter((sound) => typeof sound === "string");
  return (
    <>
      {s.phase !== "finished" && <Reader {...reader} />}
      {sounds.length > 0 && (
        <button
          className="secondary"
          aria-label={
            (muted ? "Enable " : "Mute ") +
            new Intl.ListFormat("en-GB").format(sounds)
          }
          onClick={() => mute(!muted)}
        >
          {muted ? <VolumeX /> : <Volume2 />}
        </button>
      )}
    </>
  );
}

function CheerSwitch({ session, s }: StageProps) {
  if (s.phase !== "lobby" && s.phase !== "results" && s.phase !== "finished")
    return null;
  return (
    <button
      className="secondary"
      disabled={!session.online || session.busy}
      aria-pressed={!s.cheersOff}
      onClick={() =>
        session.request("allowCheers", {
          ...expected(s),
          enabled: !!s.cheersOff,
        })
      }
    >
      Cheers {s.cheersOff ? "off" : "on"}
    </button>
  );
}

function QuestionBoxToggle({ session, s }: StageProps) {
  const open = Boolean(s.questionBox?.open);
  if (!open && !["lobby", "results", "card"].includes(s.phase)) return null;
  const name = open ? "Close question box" : "Open question box";
  return (
    <button
      className="secondary"
      aria-label={name}
      title={name}
      disabled={!session.online || session.busy}
      onClick={() =>
        session.request("questionBox", {
          ...expected(s),
          action: open ? "close" : "open",
        })
      }
    >
      <MessageSquare />
    </button>
  );
}

function LiveHeader({ session, s }: StageProps) {
  const { host, online } = session;
  const lobby = s.phase === "lobby",
    finished = s.phase === "finished",
    asking = s.phase === "question",
    card = s.phase === "card";
  return (
    <header className="row">
      <strong>
        {host ? (
          <>
            <Mark /> Quiz Night
          </>
        ) : (
          <>
            <Critter animal={s.me?.animal} />
            {s.me?.name}
          </>
        )}
      </strong>
      {!lobby && !finished && !card && (
        <span>
          {questionNumber(s)} / {s.total}
        </span>
      )}
      {s.me && !isShow(s) && !s.secret && (
        <strong>
          {s.me.score.toLocaleString()} pts
          {!lobby && !asking && (
            <small className="my-place">
              #{place(s.ranks, s.me.score)} of {s.ranks.length}
            </small>
          )}
        </strong>
      )}
      <MyTeam s={s} hidden={isShow(s)} />
      {host && <SoundControls session={session} s={s} />}
      {host && <HighContrast {...session.contrast} />}
      {host && <CheerSwitch session={session} s={s} />}
      {host && <FullScreen />}
      {host && <QuestionBoxToggle session={session} s={s} />}
      {host && !finished && (
        <EndGame
          counted={s.phase === "results" || (card && questionNumber(s) > 0)}
          disabled={!online}
          podium={() => session.request("podium", expected(s))}
          close={() =>
            session.request("end", { ...expected(s), confirmed: true })
          }
          hold={
            s.auto && !s.paused
              ? (paused) => session.request("pause", { ...expected(s), paused })
              : undefined
          }
        />
      )}
    </header>
  );
}

function GameDoor({ session, s }: StageProps) {
  return (
    <Door
      closed={s.closed}
      disabled={!session.online}
      change={(closed) => session.request("door", { ...expected(s), closed })}
    />
  );
}

function StartControls({
  session,
  s,
  next,
}: StageProps & { next: () => void }) {
  const { busy, online } = session;
  return (
    <div className="live-start">
      <div className="row">
        <GameDoor session={session} s={s} />
        <Pace
          seconds={s.auto}
          disabled={!online}
          change={(seconds) =>
            session.request("pace", { ...expected(s), seconds })
          }
        />
      </div>
      <SteadyButton waiting={busy || !online || !s.ranks.length} onClick={next}>
        Start quiz <ArrowRight />
      </SteadyButton>
    </div>
  );
}

// Who has joined, and in which team if there are any.
function Roster({ session, s }: StageProps) {
  const { host, online } = session;
  const waiting = session.busy || !online;
  const names = (ranks: Rank[]) =>
    host ? (
      <RemovableNames
        ranks={ranks}
        disabled={waiting}
        remove={(name) => session.request("remove", { ...expected(s), name })}
      />
    ) : (
      ranks.map(({ name, animal }) => (
        <span key={name}>
          <Critter animal={animal} />
          {name}
        </span>
      ))
    );
  if (!s.teams) return <div className="live-roster">{names(s.ranks)}</div>;
  if (host) return <TeamRoster teams={s.teams} ranks={s.ranks} names={names} />;
  return (
    <TeamPicker
      teams={s.teams}
      me={s.me?.name}
      waiting={waiting}
      choose={(team) => session.request("team", { pin: s.pin, team })}
    />
  );
}

function Lobby({
  session,
  s,
  network,
  next,
}: StageProps & { network: Props["network"]; next: () => void }) {
  const { host } = session;
  return (
    <div className="live-lobby">
      {s.cover && <Cover src={s.cover} />}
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
        {lobbyRules(s).map((rule) => (
          <p key={rule}>{rule}</p>
        ))}
        <div className="row">
          <h2 className="row">
            <Users /> {s.ranks.length} joined
          </h2>
          {host && (
            <TeamCount
              count={s.teams?.length}
              disabled={!session.online}
              change={(count) =>
                session.request("teams", { ...expected(s), count })
              }
            />
          )}
        </div>
        <Roster session={session} s={s} />
        {host && <StartControls session={session} s={s} next={next} />}
      </div>
    </div>
  );
}

const timeLeft = (s: State) => s.deadline - (s.serverTime ?? Date.now());

function QuestionPhoto({ s, q }: { s: State; q: Question }) {
  if (!q.stepPhoto || s.phase !== "question" || s.untimed)
    return <Picture src={q.image} alt="Question" />;
  const total = q.seconds * 1000;
  const sharpness = photoSharpness(timeLeft(s), total);
  const duration = total * 0.75;
  return (
    <Picture
      key={s.serverTime}
      src={q.image}
      alt="Question"
      className="focus-photo"
      style={{
        animationDuration: duration + "ms",
        animationDelay: -duration * sharpness + "ms",
      }}
    />
  );
}

function QuestionPrompt({
  s,
  q,
  host,
}: {
  s: State;
  q: Question;
  host?: boolean;
}) {
  const spot = q.type === "spot";
  // A phone points at the photo itself, and the results show it with the marks.
  const photo = q.image && (!spot || (host && s.phase === "question"));
  return (
    <div
      className="live-prompt"
      data-long={q.prompt.length > 80 || undefined}
      data-spot={spot || undefined}
    >
      {photo && <QuestionPhoto s={s} q={q} />}
      <h1>{q.prompt}</h1>
    </div>
  );
}

// What a player can do while the question is open.
function Asking({ session, s, q }: StageProps & { q: Question }) {
  const { host, update, expired, busy, online } = session;
  function vote(answer: Answer) {
    session.request("vote", { index: s.index, answer }, () =>
      update((prev) =>
        prev?.phase === "question" && prev.index === s.index
          ? {
              ...prev,
              voted: true,
            }
          : prev,
      ),
    );
  }
  if (s.voted) return <Receipt s={s} q={q} />;
  if (expired) return <p role="status">Time’s up. Waiting for results…</p>;
  return (
    <fieldset disabled={busy || !online}>
      <Vote
        key={s.index}
        question={q}
        timeLeft={s.deadline && timeLeft(s)}
        onVote={host ? undefined : vote}
      />
    </fieldset>
  );
}

function Round({ session, s, q }: StageProps & { q: Question }) {
  const asking = s.phase === "question";
  const rule = voteRule(q);
  return (
    <>
      {asking && (
        <div className="row live-progress">
          {!s.untimed && <Clock state={s} onExpired={session.setExpired} />}
          {s.count} / {s.ranks.length} answered
        </div>
      )}
      {(!asking || !s.voted || !isScored(q)) && (
        <QuestionPrompt s={s} q={q} host={session.host} />
      )}
      {asking && s.listen && s.me && (
        <p className="vote-rule">Listen to the shared screen</p>
      )}
      {asking && rule && (
        <p className="vote-rule" data-golden={q.golden}>
          {rule.name} · <span>{rule.rule}</span>
        </p>
      )}
      {asking ? (
        <Asking session={session} s={s} q={q} />
      ) : q.type === "open" ? (
        <OpenAnswers session={session} s={s} />
      ) : q.type === "ends" ? (
        <EndsResults s={s} q={q} />
      ) : (
        <Results session={session} s={s} q={q} />
      )}
    </>
  );
}

// What the main button does during a game.
function nextStep(s: State) {
  if (s.phase === "finished") return "Finish";
  if (s.phase === "loading") return "Start anyway";
  if (s.phase === "question") return "Reveal answers";
  if (isLastStep(s)) return "Show podium";
  return s.cardNext ? "Show title card" : "Next question";
}

function HostControls({ s, session, next }: StageProps & { next: () => void }) {
  const { busy, online } = session;
  const finished = s.phase === "finished",
    asking = s.phase === "question";
  const screen = s.index + s.phase;
  const main = useRef<HTMLButtonElement>(null);
  // The button before this one is gone, and the keyboard's place with it.
  useEffect(() => {
    if (document.activeElement === document.body)
      main.current?.focus({ preventScroll: true });
  }, [screen]);
  return (
    <footer className="row">
      <span>PIN {s.pin}</span>
      {!finished && <GameDoor session={session} s={s} />}
      <ClipControls clip={session.clip} />
      {!!s.auto && ["results", "loading", "card"].includes(s.phase) && (
        <UpNext s={s} session={session} />
      )}
      {s.phase === "results" && s.question?.meme && (
        <LiveMeme key={s.index} meme={s.question.meme} />
      )}
      {asking && (
        <SteadyButton
          waiting={busy || !online}
          screen={screen}
          className="secondary"
          onClick={() => {
            if (confirm("Skip this question? Nobody will score points for it."))
              session.request("skip", expected(s));
          }}
        >
          Skip question
        </SteadyButton>
      )}
      <SteadyButton
        ref={main}
        waiting={busy || !online}
        screen={screen}
        onClick={finished ? () => session.request("end", expected(s)) : next}
      >
        {nextStep(s)}
        <ArrowRight />
      </SteadyButton>
    </footer>
  );
}
function Stage({
  s,
  session,
  network,
  next,
}: StageProps & { network: Props["network"]; next: () => void }) {
  const { host } = session;
  const q = s.question;
  if ((s.phase === "locked" || s.phase === "spotlight") && q)
    return <Reveal s={s} q={q} key={s.phase} />;
  if (s.phase === "golden") return <GoldenAnnouncement s={s} />;
  if (s.phase === "card" && q) return <TitleCard q={q} host={host} />;
  if (s.phase === "lobby")
    return <Lobby s={s} session={session} network={network} next={next} />;
  if (s.phase === "loading")
    return (
      <div className="live-final" role="status">
        <h1>{loadingText(s).title}</h1>
        <p>{loadingText(s).hint}</p>
        {host && (
          <p>
            Waiting for {s.waiting} {s.waiting === 1 ? "screen" : "screens"}.
            You can start anyway
            {s.pictures?.length ? " if a phone is asleep" : ""}.
          </p>
        )}
      </div>
    );
  if (s.phase === "finished")
    return (
      <div className="live-final">
        <h1>Final scores</h1>
        <Standings teams={s.teams} me={s.me?.name} finished>
          <Board ranks={s.ranks} finished me={s.me} />
        </Standings>
      </div>
    );
  if (s.phase === "results" && !q) return <h1>Question skipped</h1>;
  return q && <Round s={s} session={session} q={q} />;
}

export function Live(props: Props) {
  const session = useSession(props);
  const { host, network, onExit } = props;
  const { online, error, state } = session;
  const notice = online
    ? error
    : connectionNotice({
        host,
        manualReconnect: session.manualReconnect,
        busy: session.busy,
        error,
      });
  const s = state;
  if (!s) return <JoinGame session={session} onExit={onExit} notice={notice} />;
  const message = notice || s.problem;
  const lobby = s.phase === "lobby";
  const revealing = isShow(s);
  function next(s: State) {
    session.clip.ready(s.pin);
    session.request("next", expected(s));
  }
  return (
    <main
      className={"live " + (host ? "live-tv" : "live-phone")}
      data-phase={s.phase}
      data-contrast={session.contrast.high || undefined}
      style={{ "--stage": s.theme } as React.CSSProperties}
    >
      <LiveHeader session={session} s={s} />
      {message && <p role="alert">{message}</p>}
      {!host && !online && session.manualReconnect && <button type="button" disabled={session.busy} onClick={session.reconnect}>Reconnect</button>}
      {host && <ClipNotice clip={session.clip} />}
      <Stage s={s} session={session} network={network} next={() => next(s)} />
      <QuestionBox
        key={s.pin}
        box={s.questionBox}
        host={host}
        review={Boolean(props.reviewQuestions)}
        disabled={!online || session.busy}
        send={(event, body, done) =>
          session.request(event, { ...expected(s), ...body }, done)
        }
      />
      {!s.cheersOff &&
        (s.phase === "results" || s.phase === "finished") &&
        (host ? (
          <CheerDisplay key={s.phase + s.index} socket={props.socket} />
        ) : (
          <CheerButtons socket={props.socket} state={s} />
        ))}
      {host && !lobby && !revealing && (
        <HostControls session={session} s={s} next={() => next(s)} />
      )}
    </main>
  );
}
