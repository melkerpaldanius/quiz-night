//! Saved quizzes, assignments and reports against a reference model, through
//! the real HTTP server and SQLite files in a temporary folder.

use std::collections::BTreeMap;

use ephyra::{gens, Arbitrary, Gen};
use quiz_night_properties::{
    ask, quiz_json, quiz_with, shown_order, Item, Junk, Kind, Rules, PICTURES, WORDS,
};
use serde_json::{json, Value};

const NAMES: [&str; 4] = ["Al", " Åsa ", "", "🎲"];

fn repeated_id() -> impl Gen<Value = u8> {
    gens::int(0u8..=2)
}

#[derive(Clone, Debug, PartialEq, Arbitrary)]
struct Draft {
    #[ephyra(gen = gens::int(0usize..=9))]
    title: usize,
    #[ephyra(gen = quiz_night_properties::quizzes())]
    items: Vec<Item>,
    rules: Rules,
}

#[derive(Clone, Debug, PartialEq, Arbitrary)]
enum Step {
    /// `id` 0 sends no creation ID. The others repeat, as a retry does.
    Create {
        #[ephyra(gen = repeated_id())]
        id: u8,
        draft: Draft,
    },
    /// The same creation again, after a lost reply.
    Recreate(#[ephyra(gen = gens::int(1u8..=2))] u8),
    Edit {
        #[ephyra(gen = gens::int(0usize..=3))]
        slot: usize,
        draft: Draft,
        #[ephyra(gen = gens::bool_with(0.3))]
        stale: bool,
    },
    Delete(#[ephyra(gen = gens::int(0usize..=3))] usize),
    Assign(#[ephyra(gen = gens::int(0usize..=3))] usize),
    Submit {
        #[ephyra(gen = gens::int(0usize..=3))]
        slot: usize,
        #[ephyra(gen = gens::int(0usize..=3))]
        name: usize,
        /// Which questions are answered correctly, as bits.
        #[ephyra(gen = gens::int(0u8..=15))]
        right: u8,
        #[ephyra(gen = repeated_id())]
        attempt: u8,
        #[ephyra(gen = gens::bool_with(0.1))]
        incomplete: bool,
    },
    Restart,
}

#[ephyra::generator(metrics = history_metrics)]
fn histories() -> impl Gen<Value = Vec<Step>> {
    gens::vec(ephyra::any::<Step>()).len(1..=14)
}

#[allow(clippy::ptr_arg)] // `ephyra check` passes this exact type.
fn history_metrics(steps: &Vec<Step>, _size: usize) -> Vec<(&'static str, f64)> {
    let count = |f: fn(&Step) -> bool| steps.iter().filter(|s| f(s)).count() as f64;
    vec![
        ("steps", steps.len() as f64),
        ("edits", count(|s| matches!(s, Step::Edit { .. }))),
        ("submissions", count(|s| matches!(s, Step::Submit { .. }))),
        ("restarts", count(|s| matches!(s, Step::Restart))),
    ]
}

#[derive(Clone, Debug)]
struct Saved {
    creation: u8,
    now: Draft,
    before: Option<Draft>,
}

struct Task {
    draft: Draft,
    /// Attempt ID to the details it was submitted with and its score.
    receipts: BTreeMap<u8, (String, Vec<Value>, i64)>,
}

fn json_of(draft: &Draft, id: &Value) -> Value {
    let mut quiz = quiz_with(draft.rules, "", WORDS[draft.title], &draft.items);
    quiz["id"] = id.clone();
    quiz
}

#[ephyra::test(gen = histories(), tests = 400)]
fn saved_work_is_never_lost_or_overwritten(steps: Vec<Step>) {
    // What each step asks for, and what the app has to answer.
    let mut last: BTreeMap<u8, Draft> = BTreeMap::new();
    let mut saved: Vec<Saved> = Vec::new();
    let mut tasks: Vec<Task> = Vec::new();
    let mut reports: Vec<(String, String, i64)> = Vec::new();
    let mut requests = Vec::new();
    type After = (
        Option<(u64, Option<i64>)>,
        Vec<Draft>,
        Vec<Draft>,
        Vec<(String, String, i64)>,
    );
    let mut expected: Vec<After> = Vec::new();
    let mut conflicts = 0;

    for step in &steps {
        let mut answer = None;
        let request = match step {
            Step::Create { .. } | Step::Recreate(_) => {
                let (id, draft) = match step {
                    Step::Create { id, draft } => (*id, draft.clone()),
                    Step::Recreate(id) => match last.get(id) {
                        Some(draft) => (*id, draft.clone()),
                        None => continue,
                    },
                    _ => unreachable!(),
                };
                let mut request = json!({"do": "create", "quiz": json_of(&draft, &json!(""))});
                if id > 0 {
                    request["creationId"] = json!(format!("{id:032x}"));
                    last.insert(id, draft.clone());
                }
                // guide.md and server.ts: a retry returns the first copy. An
                // edited or different quiz under that ID is a conflict.
                answer = Some(match saved.iter().find(|s| id > 0 && s.creation == id) {
                    Some(s) if s.now == draft => (200, None),
                    Some(_) => (409, None),
                    None => {
                        saved.push(Saved {
                            creation: id,
                            now: draft,
                            before: None,
                        });
                        (200, None)
                    }
                });
                request
            }
            Step::Edit { slot, draft, stale } => {
                if !saved.is_empty() {
                    let at = slot % saved.len();
                    let s = &mut saved[at];
                    if *stale && s.before.as_ref() != Some(&s.now) {
                        conflicts += 1;
                        answer = Some((409, None));
                    } else {
                        s.before = Some(std::mem::replace(&mut s.now, draft.clone()));
                        answer = Some((200, None));
                    }
                }
                json!({"do": "edit", "slot": slot, "stale": stale, "quiz": json_of(draft, &json!(""))})
            }
            Step::Delete(slot) => {
                if !saved.is_empty() {
                    saved.remove(slot % saved.len());
                    answer = Some((200, None));
                }
                json!({"do": "delete", "slot": slot})
            }
            Step::Assign(slot) => {
                if !saved.is_empty() {
                    let mut draft = saved[slot % saved.len()].now.clone();
                    // guide.md: "Practice, flashcards and assignments skip
                    // title cards."
                    draft.items.retain(|item| !item.card);
                    if draft.items.iter().any(Item::live_only) {
                        answer = Some((400, None));
                    } else {
                        tasks.push(Task {
                            draft,
                            receipts: BTreeMap::new(),
                        });
                        answer = Some((200, None));
                    }
                }
                json!({"do": "assign", "slot": slot})
            }
            Step::Submit {
                slot,
                name,
                right,
                attempt,
                incomplete,
            } => {
                let mut request =
                    json!({"do": "submit", "slot": slot, "name": NAMES[*name], "answers": []});
                if *attempt > 0 {
                    request["attempt"] = json!(format!("{attempt:032x}"));
                }
                if !tasks.is_empty() {
                    let at = slot % tasks.len();
                    let task = &mut tasks[at];
                    let hit = |i: usize| right >> i & 1 == 1;
                    let items = &task.draft.items;
                    let mut answers: Vec<Value> = items
                        .iter()
                        .enumerate()
                        .map(|(i, q)| if hit(i) { q.right() } else { q.wrong() })
                        .collect();
                    if *incomplete {
                        answers.pop();
                    }
                    request["answers"] = json!(answers);
                    // guide.md: "assignments award 1,000 points per correct
                    // answer", and "count [a golden question] twice too".
                    let score: i64 = items
                        .iter()
                        .enumerate()
                        .filter(|(i, q)| hit(*i) && q.scored())
                        .map(|(_, q)| 1000 * q.worth())
                        .sum();
                    let name = NAMES[*name].trim().to_string();
                    let details = (name.clone(), answers, score);
                    answer = Some(if name.is_empty() || *incomplete {
                        (400, None)
                    } else {
                        // guide.md: "Each attempt creates one report."
                        match task.receipts.get(attempt).filter(|_| *attempt > 0) {
                            Some(first) if *first == details => (200, Some(score)),
                            Some(_) => (409, None),
                            None => {
                                task.receipts.insert(*attempt, details);
                                reports.push((
                                    format!("Assignment · {}", WORDS[task.draft.title]),
                                    name,
                                    score,
                                ));
                                (200, Some(score))
                            }
                        }
                    });
                }
                request
            }
            Step::Restart => json!({"do": "restart"}),
        };
        requests.push(request);
        expected.push((
            answer,
            saved.iter().map(|s| s.now.clone()).collect(),
            tasks.iter().map(|t| t.draft.clone()).collect(),
            reports.clone(),
        ));
    }

    let log = ask(&json!({"do": "storage", "steps": requests}));
    let mut opened: BTreeMap<usize, Value> = BTreeMap::new();
    for (i, (answer, saved, tasks, reports)) in expected.iter().enumerate() {
        let shot = &log[i];
        if let Some((status, score)) = answer {
            assert_eq!(
                shot["reply"]["status"],
                json!(status),
                "step {i} was answered with {}",
                shot["reply"]["body"]
            );
            if let Some(score) = score {
                assert_eq!(
                    shot["reply"]["body"]["score"],
                    json!(score),
                    "assignment score"
                );
            }
        }
        let library = &shot["library"];
        let slots = shot["slots"].as_array().unwrap();
        assert_eq!(slots.len(), saved.len(), "step {i}: quizzes the host has");
        assert_eq!(
            library["quizzes"].as_array().unwrap().len(),
            saved.len(),
            "step {i}: quizzes in the library"
        );
        assert_eq!(library["warnings"], json!([]));
        for (n, (id, draft)) in slots.iter().zip(saved).enumerate() {
            let quizzes = library["quizzes"].as_array().unwrap();
            let found = quizzes
                .iter()
                .find(|q| q["id"] == *id)
                .unwrap_or_else(|| panic!("quiz {n} is gone"));
            assert_eq!(
                *found,
                json_of(draft, id),
                "step {i}: saved quiz {n} changed"
            );
            assert_eq!(
                library["versions"][id.as_str().unwrap()],
                shot["versions"][n],
                "step {i}: version of quiz {n}"
            );
        }
        for (n, draft) in tasks.iter().enumerate() {
            let mut open = json_of(draft, &shot["tasks"][n]["id"]);
            let shown = shot["tasks"][n]["questions"].as_array().unwrap();
            for (q, shown) in open["questions"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .zip(shown)
            {
                // guide.md: "Everyone ... sees the same order, and it is never
                // the right one."
                if let Some(order) = shown_order(shown) {
                    assert_ne!(json!(order), q["correct"], "the right order is on screen");
                    let first = opened.entry(n).or_insert_with(|| shot["tasks"][n].clone());
                    assert_eq!(*first, shot["tasks"][n], "assignment {n} changed its order");
                    let saved = q["options"].clone();
                    q["options"] = order.iter().map(|&i| saved[i].clone()).collect();
                }
                q["correct"] = json!([]);
                for hidden in ["meme", "accept"] {
                    q.as_object_mut().unwrap().remove(hidden);
                }
            }
            // guide.md: "Phones and assignments do without" the cover.
            open.as_object_mut().unwrap().remove("image");
            assert_eq!(
                shot["tasks"][n], open,
                "step {i}: assignment {n}, without its answer key"
            );
        }
        let got: Vec<(String, String, i64)> = library["reports"]
            .as_array()
            .unwrap()
            .iter()
            .rev()
            .map(|r| {
                let rank = &r["ranks"][0];
                (
                    r["title"].as_str().unwrap().into(),
                    rank["name"].as_str().unwrap().into(),
                    rank["score"].as_i64().unwrap(),
                )
            })
            .collect();
        assert_eq!(got, *reports, "step {i}: reports");
    }
    ephyra::cover(conflicts > 0, "an outdated edit was refused");
    ephyra::cover(!reports.is_empty(), "an assignment was submitted");
}

/// Picture data that the import accepts, not only what the editor produces.
#[ephyra::generator]
fn photos() -> impl Gen<Value = String> {
    let c = "ABCDwxyz0189+/".chars().collect();
    gens::string_len(gens::pick_from(c), 6..=17)
}

/// guide.md: Export and import include the pictures. A picture that was
/// accepted must come back unchanged, or the next save looks like a conflict.
#[ephyra::test(gen = photos(), tests = 400)]
fn an_accepted_picture_can_be_saved_twice(data: String) {
    let data = match data.len() % 4 {
        1 => format!("{data}AA="),
        2 => format!("{data}=="),
        3 => format!("{data}="),
        _ => data,
    };
    let mut quiz = quiz_json("", "Photo", &[Item::of(Kind::Rating)]);
    quiz["questions"][0]["image"] = json!(format!("data:image/gif;base64,R0lGODlh{data}"));
    let checked = ask(&json!({"do": "validate", "quiz": quiz, "fromFile": true}));
    assert!(checked["error"].is_null(), "{}", checked["error"]);
    let log = ask(&json!({"do": "storage", "steps": [
        {"do": "create", "quiz": quiz},
        {"do": "edit", "slot": 0, "quiz": quiz},
    ]}));
    assert_eq!(log[0]["reply"]["status"], json!(200));
    assert_eq!(
        log[1]["reply"]["status"],
        json!(200),
        "the same host saves again: {}",
        log[1]["reply"]["body"]
    );
}

/// The app says "Check available disk space and try again". Trying again has to
/// save the whole picture, wherever the first attempt was cut off.
#[ephyra::test(gen = (gens::int(0usize..=2), gens::int(0usize..=60)), tests = 200)]
fn a_save_can_be_retried_after_a_full_disk(picture: usize, bytes: usize) {
    let item = Item {
        image: Some(picture as u8),
        ..Item::of(Kind::Rating)
    };
    let quiz = quiz_json("", "Photo", &[item]);
    let log = ask(&json!({"do": "storage", "steps": [
        {"do": "interrupted", "image": PICTURES[picture], "bytes": bytes},
        {"do": "create", "quiz": quiz},
    ]}));
    assert_eq!(log[1]["reply"]["status"], json!(200));
    let stored = &log[1]["library"]["quizzes"][0]["questions"][0]["image"];
    assert_eq!(
        *stored,
        json!(PICTURES[picture]),
        "the picture after {bytes} bytes and a retry"
    );
}

const ACTIONS: [&str; 15] = [
    "bootstrap",
    "redeem",
    "task",
    "submit",
    "pair",
    "network",
    "report",
    "library",
    "quiz",
    "save",
    "delete",
    "assign",
    "stop",
    "unknown",
    "..%2fsave",
];

/// No request from the network makes the server fail, and without a host's
/// token none changes the library.
#[ephyra::test(
    gen = gens::vec((gens::int(0usize..=14), ephyra::any::<Junk>(), gens::bool())).len(1..=8),
    tests = 400
)]
fn no_request_breaks_the_server(requests: Vec<(usize, Junk, bool)>) {
    let item = Item {
        image: Some(0),
        ..Item::of(Kind::Text)
    };
    let mut steps = vec![json!({"do": "create", "quiz": quiz_json("", "Safe", &[item])})];
    for (action, body, auth) in &requests {
        steps.push(
            json!({"do": "request", "action": ACTIONS[*action], "body": body.json(), "auth": auth}),
        );
    }
    let log = ask(&json!({"do": "storage", "steps": steps}));
    for (i, (action, body, auth)) in requests.iter().enumerate() {
        let status = log[i + 1]["reply"]["status"].as_u64().unwrap();
        let action = ACTIONS[*action];
        assert!(
            status < 500,
            "{action} {} was answered with {status}",
            body.json()
        );
        let open = matches!(
            action,
            "bootstrap" | "redeem" | "task" | "submit" | "unknown" | "..%2fsave"
        );
        assert!(
            *auth || open || (400..500).contains(&status),
            "{action} without a token was answered with {status}"
        );
    }
    let safe = |shot: &Value| {
        shot["library"]["quizzes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|q| q["title"] == "Safe")
    };
    assert!(
        safe(log.as_array().unwrap().last().unwrap()),
        "the saved quiz is gone"
    );
}
