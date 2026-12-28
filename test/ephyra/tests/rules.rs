//! Pure rules: scoring, the editor's helpers, imports and the CSV export.

use ephyra::{gens, Arbitrary, Gen, GenExt};
use quiz_night_properties::{ask, quiz_json, Item, Kind, KINDS, PICTURES};
use serde_json::{json, Value};
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

fn score(question: Value, answer: Value, left: f64) -> i64 {
    ask(&json!({"do": "points", "cases": [[question, answer, left]]}))[0]["points"]
        .as_i64()
        .unwrap()
}

// -------------------------------------------------------------------- scoring

/// guide.md: "A correct live answer earns 500–1,000 points based on time
/// remaining". "Multiple select requires the exact set and ordering requires
/// the exact sequence." Open questions "award no points".
#[ephyra::test(tests = 20_000)]
fn only_the_exact_answer_earns_points(
    item: Item,
    #[ephyra(gen = gens::vec(gens::int(0usize..=6)).len(0..=7))] picks: Vec<usize>,
    #[ephyra(gen = gens::int(0u32..=1000))] left: u32,
) {
    let left = f64::from(left) / 1000.0;
    let right = score(item.json(), item.right(), left);
    if item.scored() {
        assert_eq!(
            right,
            item.worth() * (500.0 + 500.0 * left).round() as i64,
            "the right answer"
        );
        assert_eq!(score(item.json(), item.wrong(), left), 0, "a wrong answer");
    } else {
        assert_eq!(right, 0, "an open question");
    }
    // Any other selection, permitted or not.
    let mut same = picks.clone();
    if item.kind == Kind::Multi {
        same.sort_unstable();
    }
    let hit = item.scored() && json!(same) == item.right();
    assert_eq!(
        score(item.json(), json!(picks), left) > 0,
        hit,
        "picked {picks:?}"
    );
}

/// guide.md: "Everyone who points inside the circle is right. A mark on the
/// edge counts", and the circle is round on a photo of any shape.
#[ephyra::test(tests = 20_000)]
fn a_mark_is_right_inside_a_round_circle_only(
    #[ephyra(gen = (gens::int(0i64..=10_000), gens::int(0i64..=10_000)))] middle: (i64, i64),
    #[ephyra(gen = gens::int(500i64..=5000))] radius: i64,
    #[ephyra(gen = gens::int(1i64..=10_000))] shorter: i64,
    tall: bool,
    #[ephyra(gen = (gens::int(-1i64..=10_001), gens::int(-1i64..=10_001)))] mark: (i64, i64),
) {
    let (width, height) = if tall {
        (shorter, 10_000)
    } else {
        (10_000, shorter)
    };
    let question = json!({"type": "spot", "prompt": "?", "options": [], "seconds": 20,
        "correct": [middle.0, middle.1, radius, width, height]});
    let across = i128::from((mark.0 - middle.0) * width);
    let down = i128::from((mark.1 - middle.1) * height);
    let on_photo = [mark.0, mark.1].iter().all(|n| (0..=10_000).contains(n));
    let inside = across * across + down * down <= i128::from(radius * 10_000).pow(2);
    ephyra::cover(on_photo && inside, "the mark is right");
    ephyra::cover(on_photo && !inside, "the mark is wrong");
    assert_eq!(
        score(question, json!([mark.0, mark.1]), 1.0),
        if on_photo && inside { 1000 } else { 0 }
    );
}

/// Letters that Nordic hosts and phones actually produce.
fn word() -> impl Gen<Value = String> {
    let letters = "abzABZ019 -'.åäöÅÄÖéÉüñøæÆçšžßẞŁł🎲".chars().collect();
    gens::string_len(gens::pick_from(letters), 1..=12)
        .filter("blank", |w: &String| !w.trim().is_empty())
}

fn text_question(key: &str) -> Value {
    json!({"type": "text", "prompt": "?", "options": [], "correct": key, "seconds": 20})
}

/// guide.md: "Typed answers ignore capitals, outer spaces".
#[ephyra::test(tests = 20_000)]
fn typed_answers_ignore_capitals_and_outer_spaces(
    #[ephyra(gen = word())] key: String,
    padding: bool,
) {
    let pad = if padding { "  " } else { "" };
    let lower = format!("{pad}{}{pad}", key.to_lowercase());
    let upper = key.to_uppercase();
    assert_eq!(
        score(text_question(&key), json!(lower), 1.0),
        1000,
        "lower case"
    );
    assert_eq!(
        score(text_question(&key), json!(format!("{upper}{pad}")), 1.0),
        1000,
        "upper case"
    );
}

/// The same visible word has two Unicode spellings (é, or e plus an accent).
/// The host may paste one and a phone may type the other.
#[ephyra::test(tests = 20_000)]
fn typed_answers_accept_both_spellings_of_an_accent(#[ephyra(gen = word())] key: String) {
    let composed: String = key.nfc().collect();
    let decomposed: String = key.nfd().collect();
    assert_eq!(
        score(text_question(&decomposed), json!(composed), 1.0),
        1000,
        "phone types {composed:?}"
    );
    assert_eq!(
        score(text_question(&composed), json!(decomposed), 1.0),
        1000,
        "phone types {decomposed:?}"
    );
}

/// Phones replace what was typed: iOS turns ' into ’, " into ” and -- into —
/// by default (Settings, General, Keyboard, Smart Punctuation).
#[ephyra::test(tests = 20_000)]
fn typed_answers_accept_what_a_phone_makes_of_them(#[ephyra(gen = word())] key: String) {
    let phone = key.replace('\'', "’").replace('"', "”").replace("--", "—");
    assert_eq!(
        score(text_question(&key), json!(phone), 1.0),
        1000,
        "phone sends {phone:?}"
    );
}

/// The same word for a player: Unicode spelling, capitals, outer spaces and
/// the number of hyphens in a row do not count. `word()` has no other dashes.
fn same_word(a: &str, b: &str) -> bool {
    let fold = |s: &str| {
        let mut out = s.nfc().collect::<String>().trim().to_lowercase().replace('ß', "ss");
        while out.contains("--") {
            out = out.replace("--", "-");
        }
        out
    };
    fold(a) == fold(b)
}

/// guide.md: "Accents count". The answer without its accents is another word.
#[ephyra::test(gen = word(), tests = 20_000)]
fn an_answer_without_its_accents_earns_nothing(key: String) {
    let plain: String = key.nfd().filter(|c| !is_combining_mark(*c)).collect();
    let same = plain.nfc().eq(key.nfc());
    ephyra::cover(!same, "the word has an accent");
    assert_eq!(
        score(text_question(&key), json!(plain), 1.0) > 0,
        same,
        "{key:?} typed as {plain:?}"
    );
}

/// guide.md: the style of quotes, apostrophes and dashes does not count, on the
/// host's laptop or on the phone.
#[ephyra::test(gen = (word(), gens::int(0usize..=3), gens::int(0usize..=3)), tests = 20_000)]
fn quote_and_dash_styles_do_not_matter(text: String, host: usize, phone: usize) {
    let write = |style: usize| {
        text.replace('\'', ["'", "\u{2019}", "\u{2018}", "\u{2bc}"][style])
            .replace('.', ["\"", "\u{201d}", "\u{201e}", "\u{ab}"][style])
            .replace('-', ["-", "\u{2013}", "\u{2014}", "\u{2212}"][style])
    };
    assert_eq!(
        score(text_question(&write(host)), json!(write(phone)), 1.0),
        1000,
        "{:?} typed as {:?}",
        write(host),
        write(phone)
    );
}

fn two_words() -> impl Gen<Value = (String, String)> {
    (word(), word()).filter("the same word", |(a, b): &(String, String)| {
        !same_word(a, b)
    })
}

#[ephyra::test(gen = two_words(), tests = 20_000)]
fn a_different_word_earns_nothing(key: String, other: String) {
    assert_eq!(
        score(text_question(&key), json!(other), 1.0),
        0,
        "a different word was accepted"
    );
}

/// guide.md: "write other spellings that are just as right under Also accept.
/// Each earns the same points as the main answer".
#[ephyra::test(
    gen = (word(), gens::vec(word()).len(0..=4), word(), gens::int(0u32..=1000)),
    tests = 20_000
)]
fn every_accepted_spelling_counts_and_no_other(
    key: String,
    accept: Vec<String>,
    other: String,
    left: u32,
) {
    let mut question = text_question(&key);
    question["accept"] = json!(accept);
    let left = f64::from(left) / 1000.0;
    let main = score(question.clone(), json!(key), left);
    for spelling in &accept {
        assert_eq!(
            score(question.clone(), json!(spelling.to_uppercase()), left),
            main,
            "{spelling:?}"
        );
        assert_eq!(score(question.clone(), json!(spelling), left), main);
    }
    let known = accept.iter().chain([&key]).any(|s| same_word(s, &other));
    assert_eq!(score(question, json!(other), left) > 0, known, "{other:?}");
}

/// One number: coefficient * 10^power, and how to write it down.
#[derive(Clone, Debug, Arbitrary)]
struct Style {
    #[ephyra(gen = gens::int(-6i64..=6))]
    shift: i64,
    #[ephyra(gen = gens::int(0usize..=3))]
    zeros: usize,
    plus: bool,
    capital: bool,
}

fn write_number(coefficient: i64, power: i64, style: &Style) -> String {
    // Move the decimal point `point` digits left and correct with the exponent.
    let digits = format!("{:0>8}", coefficient.unsigned_abs());
    let point = (style.shift + 6) as usize % digits.len();
    let (whole, fraction) = digits.split_at(digits.len() - point);
    let sign = if coefficient < 0 {
        "-"
    } else if style.plus {
        "+"
    } else {
        ""
    };
    let zeros = "0".repeat(style.zeros);
    let exponent = power + point as i64;
    let dot = if point > 0 {
        format!(".{fraction}{zeros}")
    } else {
        String::new()
    };
    let e = if style.capital { "E" } else { "e" };
    let tail = if exponent == 0 {
        String::new()
    } else {
        format!("{e}{exponent}")
    };
    format!("{sign}{zeros}{whole}{dot}{tail}")
}

/// Every way to write a number is the same number, and its neighbor is not.
#[ephyra::test(tests = 20_000)]
fn numbers_match_by_exact_value(
    #[ephyra(gen = gens::int(-99_999_998i64..=99_999_998))] coefficient: i64,
    #[ephyra(gen = gens::int(-20i64..=20))] power: i64,
    a: Style,
    b: Style,
) {
    let q = |key: String| json!({"type": "number", "prompt": "?", "options": [], "correct": key, "seconds": 20});
    let (key, same) = (
        write_number(coefficient, power, &a),
        write_number(coefficient, power, &b),
    );
    let near = write_number(coefficient + 1, power, &b);
    assert_eq!(
        score(q(key.clone()), json!(same), 1.0),
        1000,
        "{key} written as {same}"
    );
    assert_eq!(
        score(q(key.clone()), json!(near), 1.0),
        0,
        "{key} is not {near}"
    );
}

/// guide.md: "whoever is nearest to the right number earns 1,000 points.
/// Equally near guesses all win, whether they are above or below it."
#[ephyra::test(
    gen = (
        (gens::int(-9_999i64..=9_999), gens::int(-3i64..=3)),
        gens::vec((gens::int(-9_999i64..=9_999), gens::int(-3i64..=3), ephyra::any::<Style>())).len(0..=6)
    ),
    tests = 20_000
)]
fn the_nearest_guesses_win(key: (i64, i64), guesses: Vec<(i64, i64, Style)>) {
    // In thousandths, so that every value here is a whole number.
    let exact = |c: i64, power: i64| i128::from(c) * 10i128.pow((power + 3) as u32);
    let plain = Style {
        shift: 0,
        zeros: 0,
        plus: false,
        capital: false,
    };
    let texts: Vec<String> = guesses
        .iter()
        .map(|(c, power, style)| write_number(*c, *power, style))
        .collect();
    let off: Vec<i128> = guesses
        .iter()
        .map(|(c, power, _)| (exact(*c, *power) - exact(key.0, key.1)).abs())
        .collect();
    let least = off.iter().min();
    let expected: Vec<&String> = texts
        .iter()
        .zip(&off)
        .filter(|(_, d)| Some(*d) == least)
        .map(|(text, _)| text)
        .collect();
    let key = write_number(key.0, key.1, &plain);
    let won = ask(&json!({"do": "nearest", "key": key, "guesses": texts}));
    assert_eq!(won, json!(expected), "nearest to {key} of {texts:?}");
}

/// guide.md: "asks for 1 to 5 for each of two to six things ... Players can
/// leave out what they did not try, but they rate at least one thing".
#[ephyra::test(tests = 20_000)]
fn a_vote_rates_at_least_one_of_the_things(
    #[ephyra(gen = gens::int(2usize..=6))] things: usize,
    #[ephyra(gen = gens::vec(gens::int(-1i64..=6)).len(7..=7))] mut marks: Vec<i64>,
    // Often as many as there are things, and sometimes any other number.
    #[ephyra(gen = gens::int(0usize..=14))] length: usize,
) {
    marks.truncate(if length > 7 { things } else { length });
    let question = json!({"type": "ratings", "prompt": "?", "seconds": 20, "correct": [],
        "options": vec![json!({"text": "Soup"}); things]});
    let allowed = marks.len() == things
        && marks.iter().all(|mark| (0..=5).contains(mark))
        && marks.iter().any(|mark| *mark > 0);
    ephyra::cover(allowed, "the vote counts");
    ephyra::cover(!allowed, "the vote is refused");
    let answer = ask(&json!({"do": "points", "cases": [[question, marks, 1.0]]}));
    assert_eq!(answer, json!([{"valid": allowed, "points": 0}]));
}

/// guide.md: "The reveal shows the average of each thing, best first. Things
/// with the same average keep your order. Only those who rated a thing count in
/// its average", and "a thing that nobody rated comes last".
#[ephyra::test(tests = 20_000)]
fn the_best_average_comes_first(
    #[ephyra(gen = gens::int(2usize..=6))] things: usize,
    #[ephyra(gen = gens::vec(gens::vec(gens::int(0u64..=5)).len(6..=6)).len(0..=9))] votes: Vec<
        Vec<u64>,
    >,
) {
    let answers: Vec<&[u64]> = votes.iter().map(|vote| &vote[..things]).collect();
    let rated: Vec<(u64, u64)> = (0..things)
        .map(|i| {
            let given = answers.iter().map(|vote| vote[i]).filter(|mark| *mark > 0);
            (given.clone().sum(), given.count() as u64)
        })
        .collect();
    let mut order: Vec<usize> = (0..things).collect();
    // Whole numbers, so that equal averages are equal: a/b > c/d as ad > cb.
    order.sort_by(|a, b| {
        let ((sum, count), (other, others)) = (rated[*a], rated[*b]);
        (other * count.max(1)).cmp(&(sum * others.max(1)))
    });
    let got = ask(&json!({"do": "ratings", "count": things, "answers": answers}));
    let list = got.as_array().unwrap();
    let field = |name: &str| {
        list.iter()
            .map(|row| row[name].as_u64())
            .collect::<Vec<_>>()
    };
    assert_eq!(
        field("index"),
        order.iter().map(|i| Some(*i as u64)).collect::<Vec<_>>()
    );
    assert_eq!(
        field("votes"),
        order.iter().map(|i| Some(rated[*i].1)).collect::<Vec<_>>()
    );
    for (row, i) in list.iter().zip(&order) {
        let (sum, count) = rated[*i];
        let average = row["average"].as_f64().unwrap();
        assert!(
            (average * count.max(1) as f64 - sum as f64).abs() < 1e-9,
            "{row}"
        );
    }
}

// --------------------------------------------------------------------- editor

/// What a host can type into the fields, inside their maximum lengths.
fn typed() -> impl Gen<Value = String> {
    gens::pick_from(
        [
            "", " ", "Blue", "  7 ", "-1.5", "1,5", "0x10", "True", "\u{a0}", "Ö",
        ]
        .map(String::from)
        .to_vec(),
    )
}

#[derive(Clone, Debug, Arbitrary)]
enum Edit {
    Copy(#[ephyra(gen = gens::int(0usize..=5))] usize),
    Kind(#[ephyra(gen = gens::int(0usize..=5))] usize, Kind),
    Timer(
        #[ephyra(gen = gens::int(0usize..=5))] usize,
        #[ephyra(gen = gens::int(3i64..=302))] i64,
    ),
    Duplicate,
    Prompt(
        #[ephyra(gen = gens::int(0usize..=5))] usize,
        #[ephyra(gen = typed())] String,
    ),
    Key(
        #[ephyra(gen = gens::int(0usize..=5))] usize,
        #[ephyra(gen = typed())] String,
    ),
    Check(
        #[ephyra(gen = gens::int(0usize..=5))] usize,
        #[ephyra(gen = gens::vec(gens::int(0usize..=3)).len(0..=4))] Vec<usize>,
    ),
    Option(
        #[ephyra(gen = gens::int(0usize..=5))] usize,
        #[ephyra(gen = gens::int(0usize..=3))] usize,
        #[ephyra(gen = typed())] String,
    ),
    Photo(
        #[ephyra(gen = gens::int(0usize..=5))] usize,
        #[ephyra(gen = gens::int(0usize..=3))] usize,
    ),
    Accept(
        #[ephyra(gen = gens::int(0usize..=5))] usize,
        #[ephyra(gen = gens::int(0usize..=13))] usize,
        #[ephyra(gen = typed())] String,
    ),
    Closest(#[ephyra(gen = gens::int(0usize..=5))] usize, bool),
    Named(#[ephyra(gen = gens::int(0usize..=5))] usize, bool),
    Golden(#[ephyra(gen = gens::int(0usize..=5))] usize, bool),
    /// What stands at the left, or at the right.
    End(
        #[ephyra(gen = gens::int(0usize..=5))] usize,
        bool,
        #[ephyra(gen = typed())] String,
    ),
    Card(#[ephyra(gen = gens::int(0usize..=5))] usize),
    Text(
        #[ephyra(gen = gens::int(0usize..=5))] usize,
        #[ephyra(gen = typed())] String,
    ),
}

/// guide.md: "If the title is missing or a question is incomplete, the editor
/// highlights the first field to fix." So a refused draft always names a field,
/// and a draft with a named field is always refused.
#[ephyra::test(gen = (quiz_night_properties::quizzes(), gens::vec(ephyra::any::<Edit>()).len(0..=8)), tests = 20_000)]
fn a_refused_draft_always_shows_what_to_fix(items: Vec<Item>, edits: Vec<Edit>) {
    let steps: Vec<Value> = edits
        .iter()
        .map(|e| match e {
            Edit::Copy(at) => json!({"do": "copy", "at": at}),
            Edit::Kind(at, kind) => json!({"do": "kind", "at": at, "kind": kind.name()}),
            Edit::Timer(at, s) => json!({"do": "timer", "at": at, "seconds": s}),
            Edit::Duplicate => json!({"do": "duplicate", "at": 0}),
            Edit::Prompt(at, text) => json!({"do": "patch", "at": at, "patch": {"prompt": text}}),
            Edit::Key(at, text) => json!({"do": "key", "at": at, "text": text}),
            Edit::Check(at, picks) => json!({"do": "check", "at": at, "picks": picks}),
            Edit::Option(at, option, text) => {
                json!({"do": "option", "at": at, "option": option, "patch": {"text": text}})
            }
            Edit::Photo(at, option) => {
                json!({"do": "option", "at": at, "option": option, "patch": {"image": PICTURES[0]}})
            }
            Edit::Accept(at, count, text) => {
                let mut lines: Vec<String> = (0..*count).map(|i| format!("Way {i}")).collect();
                lines.push(text.clone());
                json!({"do": "patch", "at": at, "patch": {"accept": lines}})
            }
            Edit::Closest(at, on) => json!({"do": "patch", "at": at, "patch": {"closest": on}}),
            Edit::Named(at, on) => json!({"do": "patch", "at": at, "patch": {"named": on}}),
            Edit::Golden(at, on) => json!({"do": "patch", "at": at, "patch": {"golden": on}}),
            Edit::End(at, left, text) => {
                let ends = if *left {
                    [text, "Right"]
                } else {
                    ["Left", text]
                };
                json!({"do": "patch", "at": at, "patch": {"ends": ends}})
            }
            Edit::Card(at) => json!({"do": "kind", "at": at, "kind": "title"}),
            Edit::Text(at, text) => json!({"do": "patch", "at": at, "patch": {"text": text}}),
        })
        .collect();
    let out =
        ask(&json!({"do": "draft", "quiz": quiz_json("a", "Friday", &items), "steps": steps}));
    let refused = out["checked"]["error"].as_str();
    let issue = &out["issue"];
    ephyra::cover(refused.is_some(), "the draft was refused");
    ephyra::cover(refused.is_none(), "the draft was saved");
    assert_eq!(
        refused.is_some(),
        !issue.is_null(),
        "refused with {refused:?}, highlighted {issue}"
    );
    if let Some(at) = issue["index"].as_u64() {
        assert!(at < out["quiz"]["questions"].as_array().unwrap().len() as u64);
    }
    if refused.is_none() {
        let saved = &out["checked"]["value"];
        let again = ask(&json!({"do": "validate", "quiz": saved, "fromFile": true}));
        assert_eq!(
            &again["value"], saved,
            "an export must import as the same quiz"
        );
    }
}

// --------------------------------------------------------- imports and exports

/// A line that a person could paste: no line breaks, not blank, no edge spaces.
fn line() -> impl Gen<Value = String> {
    let c = "aZ09 *-,;:?\"'()[]{}åÖ–\u{2028}\u{85}\t🎲"
        .chars()
        .collect();
    gens::string_len(gens::pick_from(c), 1..=10)
        .filter("blank or starred", |s: &String| {
            s.trim() == s && !s.is_empty() && !s.starts_with('*')
        })
        .filter("JavaScript trims it", |s: &String| {
            !s.starts_with('\u{2028}') && !s.ends_with('\u{2028}')
        })
}

type Block = (String, Vec<(bool, String)>);

/// Blocks with at least one starred answer each.
fn blocks() -> impl Gen<Value = Vec<Block>> {
    let answers = gens::vec((gens::bool(), line())).len(2..=6);
    let block = (
        line(),
        answers.filter("no star", |o: &Vec<(bool, String)>| {
            o.iter().any(|(star, _)| *star)
        }),
    );
    gens::vec(block).len(1..=4)
}

/// guide.md: text blocks keep their lines, even when the paste fits both formats.
#[ephyra::test(gen = (blocks(), gens::bool()), tests = 20_000)]
fn pasted_questions_keep_every_word(blocks: Vec<Block>, windows: bool) {
    let end = if windows { "\r\n" } else { "\n" };
    let text = blocks
        .iter()
        .map(|(prompt, options)| {
            let lines = options
                .iter()
                .map(|(star, o)| format!("{}{o}", if *star { "* " } else { "" }));
            std::iter::once(prompt.clone())
                .chain(lines)
                .collect::<Vec<_>>()
                .join(end)
        })
        .collect::<Vec<_>>()
        .join(&end.repeat(2));
    let out = ask(&json!({"do": "paste", "text": text, "format": "text"}));
    if !text.contains('\t') {
        let automatic = ask(&json!({"do": "paste", "text": text}));
        assert_eq!(automatic, out, "blocks without tabs need no format choice");
    }
    let Some(list) = out["value"].as_array() else {
        panic!("refused a well-formed paste: {}", out["error"]);
    };
    assert_eq!(list.len(), blocks.len());
    for (q, (prompt, options)) in list.iter().zip(&blocks) {
        let correct: Vec<usize> = (0..options.len()).filter(|&i| options[i].0).collect();
        assert_eq!(q["prompt"], json!(prompt));
        assert_eq!(
            q["options"],
            options
                .iter()
                .map(|(_, o)| json!({"text": o}))
                .collect::<Value>()
        );
        assert_eq!(q["correct"], json!(correct));
        assert_eq!(
            q["type"],
            if correct.len() > 1 { "multi" } else { "single" }
        );
    }
}

/// Quotes a cell the way that a spreadsheet does when it is copied.
fn cell(text: &str) -> String {
    if text.contains(['"', '\t']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text.into()
    }
}

/// guide.md: "Put the question in the first column and two to four answers in
/// the next ones, and mark each correct answer with a star."
#[ephyra::test(gen = (blocks(), gens::bool(), gens::int(0usize..=2)), tests = 20_000)]
fn spreadsheet_rows_keep_every_word(blocks: Vec<Block>, windows: bool, empty: usize) {
    let end = if windows { "\r\n" } else { "\n" };
    let text = blocks
        .iter()
        .map(|(prompt, options)| {
            let cells = options
                .iter()
                .map(|(star, o)| cell(&format!("{}{o}", if *star { "* " } else { "" })));
            let row: Vec<String> = std::iter::once(cell(prompt)).chain(cells).collect();
            row.join("\t") + &"\t".repeat(empty)
        })
        .collect::<Vec<_>>()
        .join(end);
    let out = ask(&json!({"do": "paste", "text": text}));
    let explicit = ask(&json!({"do": "paste", "text": text, "format": "spreadsheet"}));
    assert_eq!(out, explicit, "ordinary copied rows need no format choice");
    let Some(list) = out["value"].as_array() else {
        panic!("refused well-formed rows: {}", out["error"]);
    };
    assert_eq!(list.len(), blocks.len());
    for (q, (prompt, options)) in list.iter().zip(&blocks) {
        let words: Value = options.iter().map(|(_, o)| json!({"text": o})).collect();
        let correct: Vec<usize> = (0..options.len()).filter(|&i| options[i].0).collect();
        assert_eq!(q["prompt"], json!(prompt));
        assert_eq!(q["options"], words);
        assert_eq!(q["correct"], json!(correct));
    }
}

/// Whatever a local model answers is refused, or becomes questions that the
/// editor can insert with the model's first option as the only correct one.
#[ephyra::test(gen = gens::vec((line(), gens::vec(line()).len(0..=5))).len(0..=4), tests = 10_000)]
fn generated_questions_can_be_inserted(questions: Vec<(String, Vec<String>)>) {
    let body: Vec<Value> = questions
        .iter()
        .map(|(p, o)| json!({"prompt": p, "options": o}))
        .collect();
    let out = ask(&json!({"do": "ai", "questions": body}));
    ephyra::cover(out["rejected"] != true, "the questions were usable");
    if out["rejected"] == true {
        return;
    }
    let list = out["parsed"]["value"]
        .as_array()
        .unwrap_or_else(|| panic!("cannot insert: {}", out["parsed"]["error"]));
    assert_eq!(list.len(), questions.len());
    for (q, (_, options)) in list.iter().zip(&questions) {
        let key = q["correct"].as_array().unwrap();
        assert_eq!(key.len(), 1);
        assert_eq!(
            q["options"][key[0].as_u64().unwrap() as usize]["text"],
            json!(options[0])
        );
    }
}

fn nickname() -> impl Gen<Value = String> {
    let c = "aB1 =+-@\t\"',;\n\r＝＠å🎲".chars().collect();
    gens::string_len(gens::pick_from(c), 1..=10)
}

/// A strict RFC 4180 reader, written independently of the exporter.
fn read_csv(text: &str) -> Vec<Vec<String>> {
    let (mut rows, mut row, mut cell) = (Vec::new(), Vec::new(), String::new());
    let mut chars = text.chars().peekable();
    let mut quoted = false;
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => cell.push(chars.next().unwrap()),
            '"' => quoted = !quoted,
            ',' if !quoted => row.push(std::mem::take(&mut cell)),
            '\r' if !quoted && chars.peek() == Some(&'\n') => {
                chars.next();
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            _ => cell.push(c),
        }
    }
    assert!(
        !quoted && cell.is_empty() && row.is_empty(),
        "the file ends inside a row"
    );
    rows
}

/// guide.md: "place, player name and points in the displayed order. Tied
/// players share a place." Formula-like names get an apostrophe.
#[ephyra::test(gen = gens::vec((nickname(), gens::int(0i64..=5))).len(0..=8), tests = 20_000)]
fn standings_survive_a_spreadsheet(players: Vec<(String, i64)>) {
    let mut players = players;
    players.sort_by_key(|(_, score)| -score);
    let ranks: Vec<Value> = players
        .iter()
        .map(|(name, score)| json!({"name": name, "score": score}))
        .collect();
    let text = ask(&json!({"do": "csv", "ranks": ranks}));
    let rows = read_csv(
        text.as_str()
            .unwrap()
            .strip_prefix('\u{feff}')
            .expect("byte-order mark"),
    );
    assert_eq!(rows.len(), players.len() + 1);
    for (row, (name, score)) in rows[1..].iter().zip(&players) {
        let place = players.iter().filter(|(_, s)| s > score).count() + 1;
        assert_eq!(
            (row[0].as_str(), row[2].as_str()),
            (place.to_string().as_str(), score.to_string().as_str())
        );
        check_spreadsheet_name(name, &row[1]);
    }
}

fn check_spreadsheet_name(name: &str, cell: &str) {
    // All original characters must survive, in order. Protection can insert
    // apostrophes before text that a spreadsheet could split into a new cell.
    let mut original = name.chars().peekable();
    for c in cell.chars() {
        if original.peek() == Some(&c) {
            original.next();
        } else {
            assert_eq!(c, '\'', "unexpected character in {cell:?}");
        }
    }
    assert!(
        original.next().is_none(),
        "{name:?} lost characters in {cell:?}"
    );

    for (index, part) in cell.split([';', '\t', '\r', '\n']).enumerate() {
        let part = part.trim_start();
        if index > 0 && part.starts_with("-)") {
            continue;
        }
        let first = part.chars().next();
        assert!(
            !first.is_some_and(|c| "=+-@＝＋－＠".contains(c)),
            "{part:?} could run as a formula"
        );
    }
}

#[test]
fn every_kind_of_question_is_generated() {
    // Fails when src/types.ts gains a kind that these generators do not know.
    let types = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../src/types.ts"))
        .unwrap();
    let (_, declaration) = types
        .split_once("export const kinds = [")
        .expect("src/types.ts must export the kinds array");
    let (list, _) = declaration
        .split_once("] as const")
        .expect("the kinds array must end with as const");
    let names: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
    assert_eq!(
        names,
        KINDS.map(Kind::name),
        "update Kind in test/ephyra/src/lib.rs"
    );
}

/// Only approved questions reach guests. Rejected questions still count
/// towards the sender's limit and repeated support does not count again.
#[ephyra::test(tests = 2_000)]
fn question_box_moderates_before_sharing(
    #[ephyra(gen = gens::vec(gens::int(0usize..=47)).len(1..=35))] actions: Vec<usize>,
) {
    let steps: Vec<_> = actions
        .into_iter()
        .enumerate()
        .map(|(i, n)| [n % 6, i % 3, n / 6 + 1])
        .collect();
    let actual = ask(&json!({"do": "questionBox", "steps": steps}));
    let mut open = false;
    let mut questions = Vec::<(usize, usize, u8, [bool; 3])>::new();
    for (i, [action, player, entry]) in steps.into_iter().enumerate() {
        let room = questions.iter().filter(|q| q.0 == player).count() < 3;
        let new = !questions.iter().any(|q| (q.0, q.1) == (player, entry));
        match action {
            0 => open = true,
            1 => open = false,
            2 if open && room && new => questions.push((player, entry, 0, [false; 3])),
            3 | 4 | 5 => {
                if let Some(q) = questions.get_mut(entry - 1) {
                    match action {
                        3 if q.2 != 2 => q.2 = 1,
                        4 => q.2 = 2,
                        5 if open && q.2 == 1 && q.0 != player => q.3[player] = true,
                        _ => (),
                    }
                }
            }
            _ => (),
        }
        let visible: Vec<_> = questions
            .iter()
            .enumerate()
            .filter(|(_, q)| q.2 == 1)
            .map(|(index, q)| [index + 1, q.3.iter().filter(|&&v| v).count()])
            .collect();
        for guest in 0..3 {
            let remaining = 3 - questions.iter().filter(|q| q.0 == guest).count();
            assert_eq!(
                actual[i][guest],
                json!({"ids": visible, "remaining": remaining})
            );
        }
    }
}
