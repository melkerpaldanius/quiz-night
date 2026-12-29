//! Shared pieces for the Quiz Night property tests: the connection to the Node
//! worker and generators for valid quizzes. See README.md.

use std::{
    cell::RefCell,
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

use ephyra::{gens, Arbitrary, Gen, GenExt};
use serde_json::{json, Value};

// --------------------------------------------------------------------- worker

struct Worker {
    child: Child,
    stdin: Option<ChildStdin>,
    replies: mpsc::Receiver<String>,
    requests: u64,
}

impl Drop for Worker {
    fn drop(&mut self) {
        // The worker ends by itself when its input closes, so that Node can
        // write its coverage (NODE_V8_COVERAGE).
        self.stdin.take();
        let _ = self.child.wait();
    }
}

thread_local! {
    // Cargo runs each property on its own thread, so each gets its own worker.
    static WORKER: RefCell<Option<Worker>> = const { RefCell::new(None) };
}

fn start() -> Worker {
    let node = std::env::var("NODE").unwrap_or_else(|_| "node".into());
    let script = std::env::var("QUIZ_WORKER")
        .unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/worker.ts").into());
    let mut child = Command::new(&node)
        .arg(script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap_or_else(|e| panic!("cannot start {node}: {e}. Install Node.js 24 or set NODE"));
    let stdin = child.stdin.take().unwrap();
    let stdout = BufReader::new(child.stdout.take().unwrap());
    let (send, replies) = mpsc::channel();
    thread::spawn(move || {
        for line in stdout.lines().map_while(Result::ok) {
            if send.send(line).is_err() {
                break;
            }
        }
    });
    Worker {
        child,
        stdin: Some(stdin),
        replies,
        requests: 0,
    }
}

/// Runs one request in the app's own code. A crash or a hang there is a failure.
pub fn ask(request: &Value) -> Value {
    let (id, line) = WORKER.with_borrow_mut(|slot| {
        let worker = slot.get_or_insert_with(start);
        worker.requests += 1;
        let id = worker.requests;
        let mut request = request.clone();
        request["id"] = json!(id);
        let sent = writeln!(worker.stdin.as_mut().unwrap(), "{request}");
        let line = sent
            .ok()
            .and_then(|()| worker.replies.recv_timeout(Duration::from_secs(30)).ok());
        if line.is_none() {
            let _ = worker.child.kill();
            *slot = None;
        }
        (id, line)
    });
    let line = line.unwrap_or_else(|| panic!("the app hung or exited"));
    let mut reply: Value = serde_json::from_str(&line).expect("worker speaks JSON");
    assert_eq!(
        reply["id"],
        json!(id),
        "test setup: replies are out of step"
    );
    if let Some(crash) = reply.get("crash") {
        panic!("the app threw: {}", crash.as_str().unwrap_or("?"));
    }
    reply["ok"].take()
}

// ------------------------------------------------------------------ questions

#[derive(Clone, Copy, Debug, PartialEq, Eq, Arbitrary)]
pub enum Kind {
    Single,
    Multi,
    Boolean,
    Picture,
    Poll,
    Anonymous,
    Popular,
    Text,
    Number,
    Order,
    Rating,
    Cloud,
    Favorites,
    Open,
    Spot,
    Ratings,
    Ends,
}

pub const KINDS: [Kind; 17] = [
    Kind::Single,
    Kind::Multi,
    Kind::Boolean,
    Kind::Picture,
    Kind::Poll,
    Kind::Anonymous,
    Kind::Popular,
    Kind::Favorites,
    Kind::Ends,
    Kind::Text,
    Kind::Number,
    Kind::Order,
    Kind::Rating,
    Kind::Ratings,
    Kind::Cloud,
    Kind::Open,
    Kind::Spot,
];

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Single => "single",
            Kind::Multi => "multi",
            Kind::Boolean => "boolean",
            Kind::Picture => "picture",
            Kind::Poll => "poll",
            Kind::Anonymous => "anonymous",
            Kind::Popular => "popular",
            Kind::Favorites => "favorites",
            Kind::Text => "text",
            Kind::Number => "number",
            Kind::Order => "order",
            Kind::Rating => "rating",
            Kind::Ratings => "ratings",
            Kind::Cloud => "cloud",
            Kind::Open => "open",
            Kind::Spot => "spot",
            Kind::Ends => "ends",
        }
    }
    /// Has an answer key. guide.md: "Open questions include polls, anonymous
    /// polls, favorites in order, two ends, ratings of one or several things, word
    /// clouds and open answers. They award no points and preserve streaks." A
    /// popular vote has no key either. The room decides.
    pub fn has_key(self) -> bool {
        !matches!(
            self,
            Kind::Poll
                | Kind::Anonymous
                | Kind::Popular
                | Kind::Favorites
                | Kind::Rating
                | Kind::Ratings
                | Kind::Cloud
                | Kind::Open
                | Kind::Ends
        )
    }
}

/// Small real pictures, one per format that the editor accepts.
pub const PICTURES: [&str; 3] = [
    "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//",
];

/// The start of a WAV and of an MP3, which is all that a save looks at.
pub const SOUNDS: [&str; 2] = [
    "data:audio/wav;base64,UklGRgAAAABXQVZF",
    "data:audio/mpeg;base64,SUQzBAAAAAAAAAAA",
];

pub const WORDS: [&str; 10] = [
    "Malmö",
    "blue",
    "New York",
    "Åbo",
    "São Paulo",
    "42",
    "a",
    "*star",
    "x=1, y=2",
    "🎲 dice",
];
pub const NUMBERS: [&str; 7] = [
    "7",
    "-3.5",
    "0",
    "1000000",
    ".25",
    "1e3",
    "9007199254740993",
];

fn picture() -> impl Gen<Value = Option<u8>> {
    gens::frequency(vec![
        (5, gens::constant(None).boxed()),
        (1, gens::int(0u8..=2).map(Some).boxed()),
    ])
}

fn sound() -> impl Gen<Value = Option<u8>> {
    gens::frequency(vec![
        (5, gens::constant(None).boxed()),
        (1, gens::int(0u8..=1).map(Some).boxed()),
    ])
}

/// A picture, a quote and a movement for the shared screen.
fn meme_parts() -> impl Gen<Value = Option<(u8, usize, u8)>> {
    let meme = (
        gens::int(0u8..=2),
        gens::int(0usize..=9),
        gens::int(0u8..=2),
    );
    gens::frequency(vec![
        (3, gens::constant(None).boxed()),
        (1, meme.map(Some).boxed()),
    ])
}

/// A question that the editor accepts. `key` picks the correct answer.
#[derive(Clone, Debug, PartialEq, Arbitrary)]
pub struct Item {
    pub kind: Kind,
    #[ephyra(gen = gens::int(0usize..=9))]
    pub prompt: usize,
    #[ephyra(gen = gens::int(2usize..=6))]
    pub options: usize,
    #[ephyra(gen = gens::int(0usize..=719))]
    pub key: usize,
    #[ephyra(gen = gens::int(5u64..=30))]
    pub seconds: u64,
    #[ephyra(gen = picture())]
    pub image: Option<u8>,
    #[ephyra(gen = sound())]
    pub clip: Option<u8>,
    #[ephyra(gen = meme_parts())]
    pub meme: Option<(u8, usize, u8)>,
    /// Asked for in the editor. Only some kinds can use each of these.
    #[ephyra(gen = gens::bool_with(0.2))]
    pub golden: bool,
    #[ephyra(gen = gens::bool_with(0.5))]
    pub closest: bool,
    #[ephyra(gen = gens::bool_with(0.5))]
    pub accept: bool,
    #[ephyra(gen = gens::int(1usize..=3))]
    pub words: usize,
    #[ephyra(gen = gens::bool_with(0.5))]
    pub named: bool,
    /// A title card between the questions. See `quizzes`.
    #[ephyra(gen = gens::constant(false))]
    pub card: bool,
}

/// Other spellings that a host accepts for a typed answer.
pub const SPELLINGS: [&str; 2] = ["Sthlm", "another way"];

/// The `n`th way to order the numbers below `len`.
pub fn permutation(len: usize, mut n: usize) -> Vec<usize> {
    let mut left: Vec<usize> = (0..len).collect();
    let mut out = Vec::new();
    while !left.is_empty() {
        out.push(left.remove(n % left.len()));
        n /= left.len() + 1;
    }
    out
}

/// The members of a nonempty set of numbers below `len`.
fn subset(len: usize, n: usize) -> Vec<usize> {
    let mask = 1 + n % ((1 << len) - 1);
    (0..len).filter(|i| mask >> i & 1 == 1).collect()
}

/// guide.md: "Each player puts every thing on one of eleven steps, from 0 at the
/// left end to 10 at the right one."
fn steps(things: usize, n: usize) -> Vec<usize> {
    (0..things).map(|thing| (n + 3 * thing) % 11).collect()
}

/// guide.md: "Players can leave out what they did not try, but they rate at
/// least one thing". 0 stands for one that is left out. Never all of them,
/// because two numbers in a row differ.
fn marks(len: usize, n: usize) -> Vec<usize> {
    (n..n + len).map(|mark| mark % 6).collect()
}

impl Item {
    /// A question with nothing special about it.
    pub fn of(kind: Kind) -> Item {
        Item {
            kind,
            prompt: 0,
            options: 2,
            key: 0,
            seconds: 20,
            image: None,
            clip: None,
            meme: None,
            golden: false,
            closest: false,
            accept: false,
            words: 1,
            named: false,
            card: false,
        }
    }
    /// guide.md: "A title card gives no points and is not counted". An open
    /// question without choices comes closest to that.
    pub fn title_card(n: usize) -> Item {
        Item {
            card: true,
            prompt: n % WORDS.len(),
            key: n,
            image: (n % 3 == 1).then_some(0),
            ..Item::of(Kind::Rating)
        }
    }
    /// guide.md: "Closest wins is a choice for number questions."
    pub fn is_closest(&self) -> bool {
        self.closest && self.kind == Kind::Number
    }
    /// Graded as soon as someone answers.
    pub fn scored(&self) -> bool {
        self.kind.has_key() && !self.is_closest()
    }
    pub fn awards_points(&self) -> bool {
        self.kind.has_key() || self.kind == Kind::Popular
    }
    /// guide.md: "Without names, the notes are shuffled, and neither the
    /// screens nor the report say who wrote them."
    pub fn nameless(&self) -> bool {
        self.kind == Kind::Anonymous || self.kind == Kind::Open && !self.named
    }
    /// guide.md: "Anonymous polls, open answers without names, popular votes
    /// and Closest wins need a room of players, so they are live only."
    pub fn live_only(&self) -> bool {
        self.nameless() || self.kind == Kind::Popular || self.is_closest()
    }
    /// guide.md: "Golden questions are worth twice as much".
    pub fn is_golden(&self) -> bool {
        self.golden && self.awards_points()
    }
    pub fn worth(&self) -> i64 {
        1 + i64::from(self.is_golden())
    }
    pub fn choices(&self) -> usize {
        match self.kind {
            Kind::Boolean => 2,
            Kind::Text | Kind::Number | Kind::Rating | Kind::Cloud | Kind::Open | Kind::Spot => 0,
            _ => self.options,
        }
    }
    /// The smallest circle, on a photo that is up to five times as wide as it
    /// is high, or the other way around. It never reaches the top left corner.
    fn circle(&self) -> [usize; 5] {
        let shorter = 10_000 / (self.options - 1);
        let (width, height) = if self.key % 2 == 0 {
            (10_000, shorter)
        } else {
            (shorter, 10_000)
        };
        let place = |n: usize| 1000 * (1 + n % 9);
        [place(self.key), place(self.key / 9), 500, width, height]
    }
    /// A mark so many shares of the longer side away from the middle.
    fn mark(&self, away: usize) -> Value {
        let [x, y, _, width, _] = self.circle();
        if width == 10_000 {
            json!([x + away, y])
        } else {
            json!([x, y + away])
        }
    }
    /// The answer key as the editor saves it.
    fn answer_key(&self) -> Value {
        match self.kind {
            Kind::Spot => json!(self.circle()),
            _ if self.kind.has_key() => self.right(),
            _ => json!([]),
        }
    }
    /// guide.md: "Find the spot" needs a photo to point at.
    pub fn photo(&self) -> Option<u8> {
        self.image.or((self.kind == Kind::Spot).then_some(0))
    }
    /// guide.md: "Word clouds take one word ... from each player. ... you can
    /// allow up to two or three."
    pub fn takes_several(&self) -> bool {
        self.kind == Kind::Cloud && self.words > 1
    }
    /// What the host keeps. guide.md: "The same word twice from one player
    /// counts once". One word alone is a plain text.
    pub fn kept(&self, answer: &Value) -> Value {
        let Some(sent) = answer.as_array().filter(|_| self.takes_several()) else {
            return answer.clone();
        };
        let mut words: Vec<&str> = Vec::new();
        for word in sent.iter().filter_map(Value::as_str) {
            if !words.iter().any(|w| w.eq_ignore_ascii_case(word)) {
                words.push(word);
            }
        }
        match words[..] {
            [only] => json!(only),
            _ => json!(words),
        }
    }
    /// The correct answer, or an ordinary response to an open question.
    pub fn right(&self) -> Value {
        let n = self.choices();
        match self.kind {
            Kind::Multi => json!(subset(n, self.key)),
            Kind::Order | Kind::Favorites => json!(permutation(n, self.key)),
            Kind::Text => json!(WORDS[self.key % WORDS.len()]),
            Kind::Number => json!(NUMBERS[self.key % NUMBERS.len()]),
            Kind::Rating => json!([1 + self.key % 5]),
            Kind::Ratings => json!(marks(n, self.key)),
            Kind::Cloud if self.words > 1 => json!(["cloudy", "windy", "mild"][..self.words]),
            Kind::Cloud => json!("cloudy"),
            Kind::Open => json!("a knife"),
            // guide.md: "A mark on the edge counts."
            Kind::Spot => self.mark(500),
            Kind::Ends => json!(steps(n, self.key)),
            _ => json!([self.key % n]),
        }
    }
    /// A permitted answer that is not the correct one.
    pub fn wrong(&self) -> Value {
        let n = self.choices();
        match self.kind {
            Kind::Multi => json!(subset(n, self.key + 1)),
            Kind::Order | Kind::Favorites => json!(permutation(n, self.key + 1)),
            Kind::Text => json!("something else"),
            Kind::Number => json!("8"),
            Kind::Rating => json!([1 + (self.key + 1) % 5]),
            Kind::Ratings => json!(marks(n, self.key + 1)),
            Kind::Cloud if self.words > 1 => json!(["Sunny", "sunny"]),
            Kind::Cloud => json!("sunny"),
            Kind::Open => json!("🏝️".repeat(60)),
            Kind::Spot => self.mark(501),
            Kind::Ends => json!(steps(n, self.key + 1)),
            _ => json!([(self.key + 1) % n]),
        }
    }
    /// The quote and the movement of the meme, without its photo.
    pub fn meme_words(&self) -> Value {
        self.meme.map_or(Value::Null, |(_, text, motion)| {
            json!([WORDS[text], (["glide", "pop", "bounce"][motion as usize])])
        })
    }
    /// guide.md: "A meme starts a moment after the results appear and plays once
    /// for 6 to 12 seconds, longer for a longer quote."
    pub fn meme_ms(&self) -> u64 {
        self.meme.map_or(0, |(_, text, _)| {
            8500 + 50 * WORDS[text].encode_utf16().count() as u64
        })
    }
    /// The question as the editor saves it.
    pub fn json(&self) -> Value {
        let mut q = self.plain();
        if let Some((photo, text, motion)) = self.meme {
            q["meme"] = json!({
                "image": PICTURES[photo as usize],
                "text": WORDS[text],
                "motion": (["glide", "pop", "bounce"][motion as usize]),
            });
        }
        q
    }
    /// guide.md: "Practice, assignments and reports leave it out."
    pub fn plain(&self) -> Value {
        if self.card {
            return self.card_json();
        }
        let mut q = json!({"type": self.kind.name(), "prompt": format!("Question about {}?", WORDS[self.prompt])});
        if let Some(i) = self.photo() {
            q["image"] = json!(PICTURES[i as usize]);
        }
        if let Some(i) = self.clip {
            q["clip"] = json!(SOUNDS[i as usize]);
        }
        q["options"] = (0..self.choices())
            .map(|i| match self.kind {
                Kind::Boolean => json!({"text": (["True", "False"][i])}),
                Kind::Picture => json!({"text": "", "image": PICTURES[i % 3]}),
                _ => json!({"text": format!("Option {i}")}),
            })
            .collect();
        q["correct"] = self.answer_key();
        if self.accept && self.kind == Kind::Text {
            q["accept"] = json!(SPELLINGS);
        }
        if self.is_closest() {
            q["closest"] = json!(true);
        }
        if self.kind == Kind::Ends {
            q["ends"] = json!(["Left", "Right"]);
        }
        if self.named && self.kind == Kind::Open {
            q["named"] = json!(true);
        }
        if self.is_golden() {
            q["golden"] = json!(true);
        }
        if self.takes_several() {
            q["words"] = json!(self.words);
        }
        q["seconds"] = json!(self.seconds);
        q
    }
    fn card_json(&self) -> Value {
        let mut q = json!({"type": "title", "prompt": format!("Round {}", self.key)});
        if self.key % 2 == 1 {
            q["text"] = json!(WORDS[self.prompt]);
        }
        if let Some(i) = self.image {
            q["image"] = json!(PICTURES[i as usize]);
        }
        q["options"] = json!([]);
        q["correct"] = json!([]);
        q["seconds"] = json!(self.seconds);
        q
    }
}

/// What a host chooses for a whole quiz.
#[derive(Clone, Copy, Debug, Default, PartialEq, Arbitrary)]
pub struct Rules {
    /// 0 is silent, 1 the first tune, and 2 and 3 the others.
    #[ephyra(gen = gens::int(0u8..=3))]
    pub tune: u8,
    pub cover: bool,
    pub same_points: bool,
    pub wide_speed: bool,
    pub secret: bool,
}

pub fn quiz_json(id: &str, title: &str, items: &[Item]) -> Value {
    quiz_with(Rules::default(), id, title, items)
}

/// Field order matches src/quiz.ts, which decides a saved quiz's version.
pub fn quiz_with(rules: Rules, id: &str, title: &str, items: &[Item]) -> Value {
    let mut quiz = json!({"id": id, "title": title, "theme": "#005050", "music": rules.tune > 0});
    if rules.tune > 1 {
        quiz["tune"] = json!(["moon", "firefly"][rules.tune as usize - 2]);
    }
    if rules.same_points {
        quiz["samePoints"] = json!(true);
    }
    if rules.wide_speed {
        quiz["speedMode"] = json!("wide");
    }
    if rules.secret {
        quiz["secret"] = json!(true);
    }
    if rules.cover {
        quiz["image"] = json!(PICTURES[0]);
    }
    quiz["questions"] = items.iter().map(Item::json).collect();
    quiz
}

/// guide.md: "The answers of an ordering question are mixed for each game,
/// assignment and practice." Favorites in order are mixed as well. Generated
/// answers are called "Option 0" and so on in the order of the saved quiz.
/// Returns the saved place of each shown one.
pub fn shown_order(question: &Value) -> Option<Vec<usize>> {
    if question["type"] != "order" && question["type"] != "favorites" {
        return None;
    }
    let options = question["options"].as_array()?;
    let place = |o: &Value| o["text"].as_str()?.strip_prefix("Option ")?.parse().ok();
    options.iter().map(place).collect()
}

fn renumber(answer: &mut Value, order: &[usize]) {
    for place in answer.as_array_mut().into_iter().flatten() {
        *place = json!(order[place.as_u64().unwrap() as usize]);
    }
}

/// Puts a mixed question and its votes back in the order of the saved quiz.
/// Also checks that the order on screen was never the right one.
pub fn straighten(shown: &mut Value) {
    let Some(order) = shown_order(&shown["question"]) else {
        return;
    };
    let key = &shown["question"]["correct"];
    let top_to_bottom: Vec<usize> = (0..order.len()).collect();
    assert_ne!(*key, json!(top_to_bottom), "the right order was on screen");
    renumber(&mut shown["question"]["correct"], &order);
    let options = shown["question"]["options"].as_array_mut().unwrap();
    options.sort_by_key(|o| o["text"].to_string());
    for result in shown["results"].as_array_mut().into_iter().flatten() {
        renumber(&mut result["answer"], &order);
    }
}

#[ephyra::generator]
pub fn quiz_is_valid(items: &[Item]) -> bool {
    let reply =
        ask(&json!({"do": "validate", "quiz": quiz_json("a", "Quiz", items), "fromFile": false}));
    reply.get("error").is_none()
}

#[ephyra::generator(quiz_is_valid, metrics = quiz_metrics)]
pub fn items() -> impl Gen<Value = Vec<Item>> {
    gens::vec(ephyra::any::<Item>()).len(1..=4)
}

/// A quiz with title cards before, between and after its questions.
#[ephyra::generator(quiz_is_valid)]
pub fn quizzes() -> impl Gen<Value = Vec<Item>> {
    let some = gens::frequency(vec![
        (5, gens::constant(0usize).boxed()),
        (2, gens::constant(1usize).boxed()),
        (1, gens::constant(2usize).boxed()),
    ]);
    (items(), gens::vec(some).len(5..=5)).map(|(items, cards)| {
        let mut quiz = Vec::new();
        for (i, count) in cards.iter().enumerate().take(items.len() + 1) {
            quiz.extend((0..*count).map(|n| Item::title_card(2 * i + n)));
            quiz.extend(items.get(i).cloned());
        }
        quiz
    })
}

#[allow(dead_code, clippy::ptr_arg)] // Called by `ephyra check` with this exact type.
fn quiz_metrics(items: &Vec<Item>, _size: usize) -> Vec<(&'static str, f64)> {
    vec![
        ("questions", items.len() as f64),
        ("scored", items.iter().filter(|i| i.scored()).count() as f64),
        (
            "with pictures",
            items
                .iter()
                .filter(|i| i.photo().is_some() || i.kind == Kind::Picture)
                .count() as f64,
        ),
    ]
}

// -------------------------------------------------------------------- garbage

/// Names and values that the app itself uses, and their usual neighbors.
#[derive(Clone, Debug, PartialEq, Arbitrary)]
pub enum Atom {
    Null,
    Bool(bool),
    Int(#[ephyra(gen = gens::pick_from(vec![0i64, 1, -1, 2, 1 << 53, i64::MIN]))] i64),
    Fraction,
    Word(#[ephyra(gen = gens::int(0usize..=13))] usize),
}

#[derive(Clone, Debug, PartialEq, Arbitrary)]
pub enum Inner {
    Atom(Atom),
    List(#[ephyra(gen = gens::vec(ephyra::any::<Atom>()).len(0..=3))] Vec<Atom>),
    Object(
        #[ephyra(gen = gens::vec((key(), ephyra::any::<Atom>())).len(0..=4))] Vec<(usize, Atom)>,
    ),
}

/// Any small JSON value, for messages that no real screen sends.
#[derive(Clone, Debug, PartialEq, Arbitrary)]
pub enum Junk {
    Atom(Atom),
    List(#[ephyra(gen = gens::vec(ephyra::any::<Inner>()).len(0..=3))] Vec<Inner>),
    Object(
        #[ephyra(gen = gens::vec((key(), ephyra::any::<Inner>())).len(0..=5))] Vec<(usize, Inner)>,
    ),
}

fn key() -> impl Gen<Value = usize> {
    gens::int(0usize..=19)
}

const JUNK_WORDS: [&str; 14] = [
    "",
    "$pin",
    "question",
    "lobby",
    "Al",
    "text",
    "multi",
    "a",
    "__proto__",
    "\u{0}",
    "\u{202e}",
    "0123456789abcdef0123456789abcdef",
    "data:image/png;base64,",
    "1e999",
];
const JUNK_KEYS: [&str; 20] = [
    "pin",
    "name",
    "token",
    "joinKey",
    "index",
    "phase",
    "answer",
    "id",
    "quiz",
    "version",
    "creationId",
    "answers",
    "attemptId",
    "questions",
    "options",
    "correct",
    "type",
    "length",
    "__proto__",
    "topic",
];

fn object<T>(fields: &[(usize, T)], json: impl Fn(&T) -> Value) -> Value {
    Value::Object(
        fields
            .iter()
            .map(|(k, v)| (JUNK_KEYS[*k].to_string(), json(v)))
            .collect(),
    )
}

impl Atom {
    fn json(&self) -> Value {
        match self {
            Atom::Null => Value::Null,
            Atom::Bool(b) => json!(b),
            Atom::Int(i) => json!(i),
            Atom::Fraction => json!(0.5),
            Atom::Word(i) => json!(JUNK_WORDS[*i]),
        }
    }
}

impl Inner {
    fn json(&self) -> Value {
        match self {
            Inner::Atom(a) => a.json(),
            Inner::List(v) => v.iter().map(Atom::json).collect(),
            Inner::Object(v) => object(v, Atom::json),
        }
    }
}

impl Junk {
    pub fn json(&self) -> Value {
        match self {
            Junk::Atom(a) => a.json(),
            Junk::List(v) => v.iter().map(Inner::json).collect(),
            Junk::Object(v) => object(v, Inner::json),
        }
    }
}
