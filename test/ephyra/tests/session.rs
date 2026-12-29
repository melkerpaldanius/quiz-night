//! A whole quiz evening against a small reference model. Ephyra generates the
//! evening (who joins, votes, drops out, reconnects, and what the hosts press),
//! src/game.ts plays it on a controlled clock, and the model below says what
//! every screen must show after each step.

use std::collections::{BTreeMap, BTreeSet};

use ephyra::{gens, Arbitrary, BoxGen, Gen, GenExt, Source};
use quiz_night_properties::{
    ask, items, quiz_json, quiz_with, quizzes, shown_order, straighten, Item, Junk, Kind, Rules,
    SPELLINGS,
};
use serde_json::{json, Value};
use unicode_normalization::UnicodeNormalization;

/// The same instant as in worker.ts.
const CLOCK_START: u64 = 1_700_000_000_000;
const LOADING_MS: u64 = 20_000;
const ALL_IN_MS: u64 = 1200;
const LOST_MS: u64 = 60_000;
const GOLDEN_MS: u64 = 2600;
const LOCKED_MS: u64 = 1450;
const SPOTLIGHT_MS: u64 = 2400;
/// guide.md: a player picks one of twelve animals. The last two are none of them.
const ANIMALS: [&str; 5] = ["fox", "firefly", "hedgehog", "unicorn", ""];
fn animal_of(dev: u8, name: usize) -> &'static str {
    ANIMALS[(dev as usize + name) % ANIMALS.len()]
}

const TEAMS: [&str; 6] = ["Owls", "Foxes", "Bats", "Badgers", "Moths", "Hedgehogs"];
/// No team here has more than eight players, and 840 divides by all of 1 to 8.
/// A team's average counted in these parts is a whole number.
const PARTS: i64 = 840;
const NAMES: [&str; 9] = [
    "Al",
    "Bea",
    "AL",
    " Bea ",
    "Cy",
    "Åsa",
    "",
    "a name of over 24 letters",
    "A\u{30a}SA",
];

/// Devices 0 and 1 belong to hosts, 2 to 6 to players.
#[derive(Clone, Copy, Debug, PartialEq, Arbitrary)]
enum Pick {
    Right,
    Wrong,
    Garbage(#[ephyra(gen = gens::int(0u8..=6))] u8),
}

fn host() -> impl Gen<Value = u8> {
    gens::frequency(vec![
        (6, gens::constant(0u8).boxed()),
        (1, gens::constant(1u8).boxed()),
    ])
}
fn phone() -> impl Gen<Value = u8> {
    gens::int(2u8..=6)
}
fn rarely() -> impl Gen<Value = bool> {
    gens::bool_with(0.06)
}

#[derive(Clone, Debug, PartialEq, Arbitrary)]
enum Step {
    Wait(#[ephyra(gen = gens::pick_from(vec![50u64, 700, 1450, 2400, 5000, 31_000, 61_000]))] u64),
    Join {
        #[ephyra(gen = phone())]
        dev: u8,
        #[ephyra(gen = gens::int(0usize..=8))]
        name: usize,
        #[ephyra(gen = gens::int(0u8..=3))]
        key: u8,
    },
    Rejoin {
        #[ephyra(gen = phone())]
        dev: u8,
        #[ephyra(gen = gens::int(0usize..=4))]
        player: usize,
    },
    Vote {
        #[ephyra(gen = phone())]
        dev: u8,
        pick: Pick,
        #[ephyra(gen = rarely())]
        stale: bool,
    },
    Next {
        #[ephyra(gen = host())]
        dev: u8,
        #[ephyra(gen = rarely())]
        stale: bool,
        #[ephyra(gen = rarely())]
        disk_full: bool,
    },
    Ready {
        #[ephyra(gen = gens::int(0u8..=6))]
        dev: u8,
        #[ephyra(gen = rarely())]
        stale: bool,
    },
    Drop(#[ephyra(gen = gens::int(0u8..=6))] u8),
    Resume(#[ephyra(gen = host())] u8),
    Start(
        #[ephyra(gen = host())] u8,
        #[ephyra(gen = gens::int(0usize..=1))] usize,
        /// Without a time limit.
        bool,
    ),
    End(#[ephyra(gen = host())] u8),
    /// Ends the evening early, with a podium and a report.
    Podium {
        #[ephyra(gen = host())]
        dev: u8,
        #[ephyra(gen = rarely())]
        disk_full: bool,
    },
    Remove {
        #[ephyra(gen = host())]
        dev: u8,
        #[ephyra(gen = gens::int(0usize..=4))]
        player: usize,
    },
    Door {
        #[ephyra(gen = host())]
        dev: u8,
        closed: bool,
    },
    /// How long the results stay up by themselves. Zero waits for a button.
    Pace {
        #[ephyra(gen = host())]
        dev: u8,
        #[ephyra(gen = gens::pick_from(vec![0u64, 5, 10, 60]))]
        seconds: u64,
    },
    Pause {
        #[ephyra(gen = host())]
        dev: u8,
        paused: bool,
    },
    /// The room agrees that a typed answer should count, or no longer.
    Approve {
        #[ephyra(gen = host())]
        dev: u8,
        #[ephyra(gen = gens::int(0usize..=3))]
        answer: usize,
        approved: bool,
    },
    /// How many teams play. Zero is a game without them.
    Teams {
        #[ephyra(gen = host())]
        dev: u8,
        #[ephyra(gen = gens::pick_from(vec![2usize, 3, 6, 0, 1, 7]))]
        count: usize,
    },
    Choose {
        #[ephyra(gen = phone())]
        dev: u8,
        #[ephyra(gen = gens::int(0usize..=3))]
        team: usize,
    },
    /// A phone that sends a host's messages.
    Sneak(
        #[ephyra(gen = phone())] u8,
        #[ephyra(gen = gens::int(0u8..=11))] u8,
    ),
}

/// Weighted so that most evenings get through several rounds.
fn step(g: &mut Source) -> Step {
    let dev = g.int(2u8..=6);
    match g.int(0u32..=99) {
        0..=2 => Step::Approve {
            dev: g.draw(&host()),
            answer: *g.pick(&[0, 0, 0, 0, 1, 2, 3]),
            approved: g.bool_with(0.7),
        },
        3..=26 => Step::Next {
            dev: g.draw(&host()),
            stale: g.bool_with(0.04),
            disk_full: g.bool_with(0.1),
        },
        27..=48 => {
            let pick = match g.int(0u32..=9) {
                0..=5 => Pick::Right,
                6..=8 => Pick::Wrong,
                _ => Pick::Garbage(g.int(0u8..=6)),
            };
            Step::Vote {
                dev,
                pick,
                stale: g.bool_with(0.04),
            }
        }
        49..=66 => {
            Step::Wait(*g.pick(&[50, 50, 700, 1450, 2400, 2400, 5000, 5000, 31_000, 61_000]))
        }
        67..=77 => Step::Join {
            dev,
            name: g.int(0..=8),
            key: g.int(0..=3),
        },
        78..=83 => Step::Rejoin {
            dev,
            player: g.int(0..=4),
        },
        84..=87 => Step::Ready {
            dev: g.int(0..=6),
            stale: g.bool_with(0.1),
        },
        88..=91 => Step::Drop(g.int(0..=6)),
        92 => Step::Resume(g.draw(&host())),
        93..=94 => Step::Start(g.draw(&host()), g.int(0..=1), g.bool()),
        95 => Step::End(g.draw(&host())),
        96 => match g.int(0u32..=2) {
            0 => Step::Podium {
                dev: g.draw(&host()),
                disk_full: g.bool_with(0.2),
            },
            1 => Step::Remove {
                dev: g.draw(&host()),
                player: g.int(0..=4),
            },
            _ => Step::Door {
                dev: g.draw(&host()),
                closed: g.bool(),
            },
        },
        97 => match g.int(0u32..=2) {
            0 => Step::Teams {
                dev: g.draw(&host()),
                count: *g.pick(&[2, 3, 6, 0, 1, 7]),
            },
            1 => Step::Choose {
                dev,
                team: g.int(0..=3),
            },
            _ => Step::Door {
                dev: g.draw(&host()),
                closed: g.bool_with(0.4),
            },
        },
        98 => Step::Pause {
            dev: g.draw(&host()),
            paused: g.bool_with(0.6),
        },
        _ => match g.int(0u32..=3) {
            0 => Step::Pace {
                dev: g.draw(&host()),
                seconds: *g.pick(&[0, 5, 10, 60]),
            },
            _ => Step::Sneak(dev, g.int(0..=11)),
        },
    }
}

#[derive(Clone, Debug, PartialEq, Arbitrary)]
struct Evening {
    #[ephyra(gen = quizzes())]
    quiz: Vec<Item>,
    #[ephyra(gen = quizzes())]
    other: Vec<Item>,
    rules: Rules,
    /// Removed in the lobby, before anything else happens.
    #[ephyra(gen = gens::int(0usize..=9))]
    early: usize,
    /// Chosen in the lobby, so that many evenings run by themselves.
    #[ephyra(gen = gens::pick_from(vec![0u64, 0, 5, 10, 60]))]
    pace: u64,
    #[ephyra(gen = gens::bool_with(0.4))]
    untimed: bool,
    /// Chosen in the lobby. Zero is an evening without teams.
    #[ephyra(gen = gens::pick_from(vec![0usize, 0, 2, 3]))]
    teams: usize,
    /// What the first two phones choose. The last one is not always there.
    #[ephyra(gen = gens::int(0usize..=2))]
    first_team: usize,
    #[ephyra(gen = gens::int(0usize..=2))]
    second_team: usize,
    /// Only typed answers, which a host can approve afterwards.
    #[ephyra(gen = gens::bool_with(0.3))]
    typed: bool,
    #[ephyra(gen = step_lists())]
    steps: Vec<Step>,
}

/// The derived generator shrinks steps field by field. Fresh ones are weighted.
struct Weighted(BoxGen<Step>);
impl Gen for Weighted {
    type Value = Step;
    fn generate(&self, g: &mut Source) -> Step {
        step(g)
    }
    fn shrink(
        &self,
        value: &Step,
        visit: &mut dyn FnMut(Step) -> std::ops::ControlFlow<()>,
    ) -> std::ops::ControlFlow<()> {
        self.0.shrink(value, visit)
    }
    fn mutate(&self, value: &Step, g: &mut Source) -> Step {
        if g.bool() {
            self.0.mutate(value, g)
        } else {
            step(g)
        }
    }
}

fn step_lists() -> impl Gen<Value = Vec<Step>> {
    gens::vec(Weighted(ephyra::any::<Step>().boxed())).len(0..=70)
}

#[ephyra::generator(metrics = evening_metrics)]
fn evenings() -> impl Gen<Value = Evening> {
    ephyra::any::<Evening>()
}

fn evening_metrics(e: &Evening, _size: usize) -> Vec<(&'static str, f64)> {
    let count = |f: fn(&Step) -> bool| e.steps.iter().filter(|s| f(s)).count() as f64;
    vec![
        ("steps", e.steps.len() as f64),
        ("votes", count(|s| matches!(s, Step::Vote { .. }))),
        (
            "host presses next",
            count(|s| matches!(s, Step::Next { .. })),
        ),
        ("dropouts", count(|s| matches!(s, Step::Drop(_)))),
    ]
}

// ----------------------------------------------------------------- the model

#[derive(Clone, Debug)]
struct Vote {
    answer: Value,
    points: i64,
    elapsed: Option<u64>,
    /// The points for a right answer at that moment.
    worth: i64,
}

#[derive(Clone, Debug)]
struct Player {
    name: String,
    /// The one that the player joined with first.
    animal: Option<&'static str>,
    key: Option<u8>,
    score: i64,
    streak: Option<i64>,
    place: Option<i64>,
    movement: Option<i64>,
    vote: Option<Vote>,
    /// Neither answered nor was connected when the latest question ended.
    away: bool,
    /// When the last phone of this player lost its connection.
    lost_at: Option<u64>,
    team: Option<usize>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase {
    Lobby,
    Loading,
    Golden,
    Question,
    Locked,
    Spotlight,
    Results,
    Card,
    Finished,
}

impl Phase {
    fn name(self) -> &'static str {
        [
            "lobby",
            "loading",
            "golden",
            "question",
            "locked",
            "spotlight",
            "results",
            "card",
            "finished",
        ][self as usize]
    }
}

/// A closed round: its question, votes with their voter, attendance, and the
/// answers that a host approved.
type Round = (usize, Vec<(usize, Vote)>, usize, Vec<&'static str>);

/// guide.md: "Everyone who voted for the answer with the most votes earns 1,000
/// points. If answers tie for the most votes, all of them win."
fn winners(votes: &[(usize, Vote)]) -> Vec<u64> {
    let mut counts: BTreeMap<u64, usize> = BTreeMap::new();
    for (_, vote) in votes {
        *counts.entry(vote.answer[0].as_u64().unwrap()).or_default() += 1;
    }
    let most = counts.values().copied().max();
    let leads = |n: &usize| Some(*n) == most;
    counts
        .into_iter()
        .filter(|(_, n)| leads(n))
        .map(|(i, _)| i)
        .collect()
}

/// guide.md: "whoever is nearest to the right number earns 1,000 points.
/// Equally near guesses all win". Generated players send the exact number or
/// the same wrong one. `rules.rs` compares every other distance.
fn closest(item: &Item, votes: &[(usize, Vote)]) -> Vec<Value> {
    let exact = votes.iter().any(|(_, v)| v.answer == item.right());
    vec![if exact { item.right() } else { item.wrong() }]
}

/// The answer key that screens and reports may show once a round is over.
fn revealed_key(item: &Item, votes: &[(usize, Vote)]) -> Value {
    if item.kind == Kind::Popular {
        json!(winners(votes))
    } else {
        item.json()["correct"].clone()
    }
}

struct Game {
    quiz: Vec<Item>,
    title: &'static str,
    phase: Phase,
    index: usize,
    deadline: u64,
    players: Vec<Player>,
    /// Who looks at the game: a host screen (`None`) or a player's phone.
    seats: BTreeMap<u8, Option<usize>>,
    waiting: BTreeSet<u8>,
    /// Players who had joined when voting closed.
    roster: usize,
    before: Option<Vec<String>>,
    /// The players as they were before the latest round was counted.
    standing: Vec<Player>,
    rounds: Vec<Round>,
    rules: Rules,
    /// guide.md: "Clear New players can join ... to let nobody new in."
    closed: bool,
    /// guide.md: "The game can move on by itself".
    auto: Option<u64>,
    paused: bool,
    /// guide.md: "Select No time limit beside Start game".
    untimed: bool,
    opened_at: u64,
    /// When the latest answer to this question came in.
    answered_at: Option<u64>,
    /// guide.md: "Turn on Teams in the lobby and choose how many". Zero without.
    teams: usize,
    /// Join keys of players whom the host removed.
    removed: BTreeSet<u8>,
    /// A host who started the game and has not confirmed the live screen.
    unconfirmed: Option<u8>,
}

/// Names that look the same on the leaderboard are the same name.
fn looks_like(name: &str) -> String {
    name.to_lowercase().nfc().collect()
}

struct Model {
    now: u64,
    rules: Rules,
    quizzes: [Vec<Item>; 2],
    game: Option<Game>,
    reports: Vec<Value>,
}

/// guide.md: "Equal scores share a rank."
fn place(players: &[Player], score: i64) -> i64 {
    1 + players.iter().filter(|p| p.score > score).count() as i64
}

impl Game {
    fn item(&self) -> &Item {
        &self.quiz[self.index]
    }
    fn is_last(&self) -> bool {
        self.index + 1 == self.quiz.len()
    }
    /// guide.md: "End the evening early after any question", or during a break.
    fn has_scores(&self) -> bool {
        self.phase == Phase::Results || (self.phase == Phase::Card && !self.rounds.is_empty())
    }
    fn has_screen(&self) -> bool {
        self.seats.values().any(Option::is_none)
    }
    /// When this phase ends by itself. Zero waits for a host. guide.md: "A
    /// question ends a moment after everyone has answered", and without a time
    /// limit "a phone that has lost its connection gets a minute to come back".
    fn due(&self) -> u64 {
        let ends_early = self.auto.is_some() || self.untimed;
        let (Phase::Question, true, Some(at)) = (self.phase, ends_early, self.answered_at) else {
            return self.deadline;
        };
        let mut end = at + ALL_IN_MS;
        for p in &self.players {
            if p.vote.is_some() || p.away {
                continue;
            }
            match p.lost_at {
                Some(lost) if self.untimed => end = end.max(lost.max(self.opened_at) + LOST_MS),
                _ => return self.deadline,
            }
        }
        if self.untimed {
            end
        } else {
            end.min(self.deadline)
        }
    }
    /// Another phone can still show the same player.
    fn vacate(&mut self, dev: u8, now: u64) {
        let seat = self.seats.remove(&dev);
        if let Some(Some(player)) = seat {
            if !self.seats.values().any(|s| *s == Some(player)) {
                self.players[player].lost_at = Some(now);
            }
        }
    }
    fn come_back(&mut self, dev: u8, player: usize, now: u64) {
        self.vacate(dev, now);
        self.seats.insert(dev, Some(player));
        self.players[player].away = false;
        self.players[player].lost_at = None;
    }
    /// guide.md: "The countdown waits while no host screen is open", and "A
    /// meme plays to its end first".
    fn schedule(&mut self, now: u64) {
        let running = self.auto.filter(|_| self.has_screen());
        let stay = match self.phase {
            // guide.md: "a phone that is stuck does not stop the evening", and
            // neither does a pause that comes a step too late.
            Phase::Loading => running.map(|_| LOADING_MS),
            Phase::Results => running
                .filter(|_| !self.paused)
                .map(|s| (s * 1000).max(self.item().meme_ms())),
            _ => return,
        };
        self.deadline = stay.map_or(0, |ms| now + ms);
    }
    /// guide.md: "If the report cannot be saved, the game stops and waits".
    fn stop(&mut self, now: u64) {
        if self.auto.is_some() {
            self.paused = true;
            self.schedule(now);
        }
    }
    /// guide.md: "Whoever has not chosen when the quiz starts is put in the
    /// smallest team", and so is someone who joins later.
    fn settle_teams(&mut self) {
        for i in 0..self.players.len() {
            if self.players[i].team.is_none() {
                self.players[i].team = (0..self.teams).min_by_key(|team| self.members(*team).len());
            }
        }
    }
    fn members(&self, team: usize) -> Vec<usize> {
        let in_team = |i: &usize| self.players[*i].team == Some(team);
        (0..self.players.len()).filter(in_team).collect()
    }
    /// guide.md: "After every question, a team gets the average of the points
    /// that its players earned in it". Players who had joined when the question
    /// ended are the first ones of the list.
    fn team_parts(&self, team: usize, rounds: &[Round]) -> i64 {
        let earned = rounds.iter().map(|(_, votes, attended, _)| {
            let there = |player: &usize| player < attended;
            let team: Vec<usize> = self.members(team).into_iter().filter(there).collect();
            let points: i64 = votes
                .iter()
                .filter(|(player, _)| team.contains(player))
                .map(|(_, vote)| vote.points)
                .sum();
            points * PARTS / (team.len() as i64).max(1)
        });
        earned.sum()
    }
    /// Name, score in parts, change of place, and the players.
    fn team_standings(&self) -> Vec<(usize, i64, Option<i64>, Vec<String>)> {
        // guide.md: "A team without players is not shown and cannot win".
        let teams: Vec<usize> = (0..self.teams)
            .filter(|team| !self.members(*team).is_empty())
            .collect();
        let known = self.rounds.len() - usize::from(self.phase == Phase::Locked);
        let rounds = &self.rounds[..known];
        let place = |team: usize, rounds: &[Round]| {
            let score = self.team_parts(team, rounds);
            let better = |other: &&usize| self.team_parts(**other, rounds) > score;
            1 + teams.iter().filter(better).count() as i64
        };
        let gave = |round: &Round| self.quiz[round.0].awards_points();
        let movement = |team: usize| {
            let (latest, earlier) = rounds.split_last()?;
            // Gone once the next question or card opens, like that of a player.
            if latest.0 != self.index {
                return None;
            }
            let first = *self.members(team).first()?;
            let had_place = earlier.iter().any(|r| gave(r) && first < r.2);
            (gave(latest) && had_place).then(|| place(team, earlier) - place(team, rounds))
        };
        let mut list: Vec<_> = teams
            .iter()
            .map(|&team| {
                let score = self.team_parts(team, rounds);
                (team, score, movement(team), self.names(team))
            })
            .collect();
        list.sort_by_key(|(_, score, _, _)| -score);
        list
    }
    fn names(&self, team: usize) -> Vec<String> {
        let name = |i: usize| self.players[i].name.clone();
        self.members(team).into_iter().map(name).collect()
    }
    /// The next question, its pictures, or a title card.
    fn open(&mut self, now: u64) {
        self.settle_teams();
        self.index += usize::from(matches!(self.phase, Phase::Results | Phase::Card));
        self.before = None;
        self.paused = false;
        for p in &mut self.players {
            p.vote = None;
            p.movement = None;
        }
        let pictures = self.item().photo().is_some() || self.item().kind == Kind::Picture;
        // guide.md: "The card stays up until you go on, also in a game that
        // moves on by itself."
        if self.item().card {
            self.phase = Phase::Card;
            self.deadline = 0;
        } else if pictures || self.item().clip.is_some() {
            self.phase = Phase::Loading;
            // guide.md: "A sound clip is loaded by the shared screen only."
            self.waiting = self
                .seats
                .iter()
                .filter(|(_, seat)| pictures || seat.is_none())
                .map(|(dev, _)| *dev)
                .filter(|d| self.unconfirmed != Some(*d))
                .collect();
            self.schedule(now);
        } else {
            self.begin(now);
        }
    }
    /// guide.md: "The owl announces one for a moment ... before the question and
    /// its timer start."
    fn begin(&mut self, now: u64) {
        self.waiting.clear();
        if self.item().is_golden() {
            self.phase = Phase::Golden;
            self.deadline = now + GOLDEN_MS;
        } else {
            self.vote_now(now);
        }
    }
    fn vote_now(&mut self, now: u64) {
        self.phase = Phase::Question;
        self.answered_at = None;
        self.opened_at = now;
        self.deadline = if self.untimed {
            0
        } else {
            now + self.item().seconds * 1000
        };
    }
    fn lock(&mut self, now: u64) {
        self.roster = self.players.len();
        // guide.md: "If it stays away for a whole question, or for a minute of
        // one, the next ones do not wait for it".
        for (i, player) in self.players.iter_mut().enumerate() {
            let connected = self.seats.values().any(|seat| *seat == Some(i));
            let long = player
                .lost_at
                .is_some_and(|at| at <= self.opened_at || now - at >= LOST_MS);
            player.away = player.vote.is_none() && !connected && long;
        }
        let mut votes: Vec<(usize, Vote)> = self
            .players
            .iter()
            .enumerate()
            .filter_map(|(i, p)| Some((i, p.vote.clone()?)))
            .collect();
        let item = self.item().clone();
        let won: Vec<Value> = if item.kind == Kind::Popular {
            winners(&votes).into_iter().map(|i| json!([i])).collect()
        } else if item.is_closest() {
            closest(&item, &votes)
        } else {
            Vec::new()
        };
        for (player, vote) in &mut votes {
            if won.contains(&vote.answer) {
                vote.points = 1000 * item.worth();
                self.players[*player].vote = Some(vote.clone());
            }
        }
        self.rounds
            .push((self.index, votes, self.roster, Vec::new()));
        self.phase = Phase::Locked;
        self.deadline = now + LOCKED_MS;
    }
    fn award(&mut self) {
        self.standing = self.players[..self.roster].to_vec();
        self.count();
    }
    fn count(&mut self) {
        for (p, old) in self.players.iter_mut().zip(&self.standing) {
            (p.score, p.streak, p.place) = (old.score, old.streak, old.place);
        }
        let graded = self.item().scored();
        let mut ranked: Vec<&Player> = self.players[..self.roster]
            .iter()
            .filter(|p| p.place.is_some())
            .collect();
        ranked.sort_by_key(|p| -p.score);
        self.before = (!ranked.is_empty()).then(|| ranked.iter().map(|p| p.name.clone()).collect());
        for p in &mut self.players[..self.roster] {
            let points = p.vote.as_ref().map_or(0, |v| v.points);
            p.score += points;
            if graded {
                p.streak = Some(if points > 0 {
                    p.streak.unwrap_or(0) + 1
                } else {
                    0
                });
            }
        }
        for i in 0..self.roster {
            let now = place(&self.players, self.players[i].score);
            let p = &mut self.players[i];
            p.movement = p.place.map(|old| old - now);
            p.place = Some(now);
        }
    }
    /// guide.md: "Everyone who typed the same gets the points that a right
    /// answer would have earned at that moment", and "Select it again to undo".
    fn approve(&mut self, answer: &'static str, approved: bool, now: u64) -> bool {
        if self.phase != Phase::Results || self.item().kind != Kind::Text {
            return false;
        }
        let key = self.item().json();
        let accepted = [&json!([key["correct"]]), &key["accept"]]
            .into_iter()
            .filter_map(Value::as_array)
            .any(|list| list.contains(&json!(answer)));
        let (_, votes, _, list) = self.rounds.last_mut().unwrap();
        let typed = votes.iter().any(|(_, v)| v.answer == answer);
        if approved && (accepted || !typed) {
            return false;
        }
        list.retain(|other| *other != answer);
        if approved {
            list.push(answer);
        }
        for (player, vote) in votes.iter_mut() {
            if vote.answer == answer && !accepted {
                vote.points = if approved { vote.worth } else { 0 };
                self.players[*player].vote = Some(vote.clone());
            }
        }
        self.count();
        self.schedule(now);
        true
    }
    fn leave(&mut self, dev: u8, now: u64) {
        if self.waiting.remove(&dev) && self.waiting.is_empty() {
            self.begin(now);
        }
    }
    fn ranks(&self) -> Vec<(String, i64)> {
        let mut r: Vec<_> = self
            .players
            .iter()
            .map(|p| (p.name.clone(), p.score))
            .collect();
        r.sort_by_key(|(_, score)| -score);
        r
    }
}

impl Model {
    fn new(rules: Rules, quizzes: &[Vec<Item>; 2]) -> Model {
        Model {
            now: CLOCK_START,
            rules,
            quizzes: quizzes.clone(),
            game: None,
            reports: Vec::new(),
        }
    }

    fn wait(&mut self, ms: u64) {
        let end = self.now + ms;
        while let Some(g) = &mut self.game {
            let due = g.due();
            if due == 0 || due > end {
                break;
            }
            self.now = due;
            match g.phase {
                Phase::Loading => g.begin(self.now),
                Phase::Results if g.is_last() => self.finish(),
                Phase::Results => g.open(self.now),
                Phase::Golden => g.vote_now(self.now),
                Phase::Question => g.lock(self.now),
                Phase::Locked => {
                    if g.item().awards_points() {
                        g.award();
                    }
                    g.phase = Phase::Spotlight;
                    g.deadline = self.now + SPOTLIGHT_MS;
                }
                _ => {
                    g.phase = Phase::Results;
                    g.schedule(self.now);
                }
            }
        }
        self.now = end;
    }

    /// Applies one step. Returns the request for the app, and whether the app
    /// must accept it (`None` when there is nothing to accept).
    fn apply(&mut self, step: &Step) -> (Value, Option<bool>) {
        let now = self.now;
        // What a screen that is up to date would send.
        let (index, phase) = self
            .game
            .as_ref()
            .map_or((0, Phase::Lobby), |g| (g.index, g.phase));
        match *step {
            Step::Wait(ms) => {
                self.wait(ms);
                (json!({"do": "wait", "ms": ms}), None)
            }
            Step::Drop(dev) => {
                if let Some(g) = &mut self.game {
                    g.vacate(dev, now);
                    if g.unconfirmed == Some(dev) {
                        g.unconfirmed = None;
                    }
                    g.leave(dev, now);
                    if !g.has_screen() {
                        g.schedule(now);
                    }
                }
                (json!({"do": "drop", "dev": dev}), None)
            }
            Step::Ready { dev, stale } => {
                if let (Some(g), false) = (&mut self.game, stale) {
                    g.leave(dev, now);
                }
                (
                    json!({"do": "ready", "dev": dev, "index": index + usize::from(stale)}),
                    None,
                )
            }
            Step::Start(dev, which, untimed) => (
                json!({"do": "start", "dev": dev, "id": (["a", "b"][which]), "untimed": untimed}),
                Some(self.start(dev, which, untimed)),
            ),
            Step::Resume(dev) => {
                let ok = self.game.as_mut().is_some_and(|g| {
                    let alone = !g.has_screen();
                    g.seats.insert(dev, None);
                    if g.unconfirmed == Some(dev) {
                        g.unconfirmed = None;
                    }
                    if alone {
                        g.schedule(now);
                    }
                    true
                });
                (json!({"do": "resume", "dev": dev}), Some(ok))
            }
            Step::Join { dev, name, key } => {
                let key = (key > 0).then_some(key);
                let animal = animal_of(dev, name);
                let mut request =
                    json!({"do": "join", "dev": dev, "name": NAMES[name], "animal": animal});
                if let Some(k) = key {
                    request["joinKey"] = json!(format!("{k:032x}"));
                }
                (request, Some(self.join(dev, NAMES[name], key, animal)))
            }
            Step::Rejoin { dev, player } => {
                let ok = self.game.as_mut().is_some_and(|g| {
                    let known = player < g.players.len();
                    if known {
                        g.come_back(dev, player, now);
                    }
                    known
                });
                (
                    json!({"do": "rejoin", "dev": dev, "player": player}),
                    Some(ok),
                )
            }
            Step::Vote { dev, pick, stale } => {
                let index = index + usize::from(stale);
                let item = self.game.as_ref().map(|g| g.item().clone());
                let answer = match (pick, &item) {
                    // Any accepted spelling is as right as the main one.
                    (Pick::Right, Some(i)) if i.accept && i.kind == Kind::Text && dev % 2 == 0 => {
                        json!(SPELLINGS[0])
                    }
                    (Pick::Right, Some(i)) => i.right(),
                    (Pick::Wrong, Some(i)) => i.wrong(),
                    // Two zeros are a corner of the photo.
                    (Pick::Garbage(5), Some(i)) if i.kind == Kind::Spot => json!([0, 0, 0]),
                    // Two zeros are a step for each of two things.
                    (Pick::Garbage(5), Some(i)) if i.kind == Kind::Ends => {
                        json!(vec![11; i.options])
                    }
                    (Pick::Garbage(n), _) => [
                        json!([]),
                        json!([9]),
                        json!([-1]),
                        json!(""),
                        json!(null),
                        json!([0, 0]),
                        // More words than any cloud takes.
                        json!(["a", "b", "c", "d"]),
                    ][n as usize]
                        .clone(),
                    _ => json!([0]),
                };
                let ok = !stale && self.vote(dev, pick, &answer);
                (
                    json!({"do": "vote", "dev": dev, "index": index, "answer": answer}),
                    Some(ok),
                )
            }
            Step::Next {
                dev,
                stale,
                disk_full,
            } => {
                let ok = !stale && self.next(dev, disk_full);
                let index = index + usize::from(stale);
                (
                    json!({"do": "next", "dev": dev, "index": index, "phase": phase.name(), "failSave": disk_full}),
                    Some(ok),
                )
            }
            Step::End(dev) => {
                let ok = self
                    .game
                    .as_ref()
                    .is_some_and(|g| g.seats.get(&dev) == Some(&None));
                if ok {
                    self.game = None;
                }
                (
                    json!({"do": "end", "dev": dev, "index": index, "phase": phase.name()}),
                    Some(ok),
                )
            }
            Step::Podium { dev, disk_full } => {
                let asked = self
                    .game
                    .as_ref()
                    .is_some_and(|g| g.seats.get(&dev) == Some(&None) && g.has_scores());
                let ok = asked && !disk_full;
                if ok {
                    self.finish();
                } else if asked {
                    self.game.as_mut().unwrap().stop(now);
                }
                (
                    json!({"do": "podium", "dev": dev, "index": index, "phase": phase.name(), "failSave": disk_full}),
                    Some(ok),
                )
            }
            Step::Remove { dev, player } => {
                let name = self
                    .game
                    .as_ref()
                    .and_then(|g| g.players.get(player))
                    .map_or("nobody".into(), |p| p.name.clone());
                (
                    json!({"do": "remove", "dev": dev, "index": index, "phase": phase.name(), "name": name, "player": player}),
                    Some(self.remove(dev, player)),
                )
            }
            Step::Door { dev, closed } => {
                let ok = self.game.as_mut().is_some_and(|g| {
                    let host = g.seats.get(&dev) == Some(&None);
                    if host {
                        g.closed = closed;
                    }
                    host
                });
                (
                    json!({"do": "door", "dev": dev, "closed": closed}),
                    Some(ok),
                )
            }
            Step::Pace { dev, seconds } => {
                let ok = self.game.as_mut().is_some_and(|g| {
                    let ok = g.seats.get(&dev) == Some(&None) && g.phase == Phase::Lobby;
                    if ok {
                        g.auto = (seconds > 0).then_some(seconds);
                    }
                    ok
                });
                (
                    json!({"do": "pace", "dev": dev, "index": index, "phase": phase.name(), "seconds": seconds}),
                    Some(ok),
                )
            }
            Step::Teams { dev, count } => {
                let ok = self.game.as_mut().is_some_and(|g| {
                    let ok = g.seats.get(&dev) == Some(&None)
                        && g.phase == Phase::Lobby
                        && [0, 2, 3, 4, 5, 6].contains(&count);
                    if ok {
                        g.teams = count;
                        for p in &mut g.players {
                            p.team = p.team.filter(|team| *team < count);
                        }
                    }
                    ok
                });
                (
                    json!({"do": "teams", "dev": dev, "index": index, "phase": phase.name(), "count": count}),
                    Some(ok),
                )
            }
            Step::Choose { dev, team } => {
                let ok = self.game.as_mut().is_some_and(|g| {
                    let player = g.seats.get(&dev).copied().flatten();
                    let ok = player.is_some() && g.phase == Phase::Lobby && team < g.teams;
                    if ok {
                        g.players[player.unwrap()].team = Some(team);
                    }
                    ok
                });
                (
                    json!({"do": "team", "dev": dev, "team": TEAMS[team]}),
                    Some(ok),
                )
            }
            Step::Approve {
                dev,
                answer,
                approved,
            } => {
                // Wrong, right for some, accepted by some, and never typed.
                let answer = ["something else", "Sthlm", "another way", "unheard of"][answer];
                let ok = self.game.as_mut().is_some_and(|g| {
                    g.seats.get(&dev) == Some(&None) && g.approve(answer, approved, now)
                });
                (
                    json!({"do": "approve", "dev": dev, "index": index, "phase": phase.name(), "answer": answer, "approved": approved}),
                    Some(ok),
                )
            }
            Step::Pause { dev, paused } => {
                let ok = self.game.as_mut().is_some_and(|g| {
                    let ok = g.seats.get(&dev) == Some(&None) && g.auto.is_some();
                    if ok {
                        g.paused = paused;
                        g.schedule(now);
                    }
                    ok
                });
                (
                    json!({"do": "pause", "dev": dev, "paused": paused}),
                    Some(ok),
                )
            }
            Step::Sneak(dev, what) => {
                let what = [
                    "next", "end", "start", "resume", "podium", "remove", "door", "pace", "pause",
                    "approve", "skip", "teams",
                ][what as usize];
                (
                    json!({"do": what, "dev": dev, "index": index, "phase": phase.name(), "id": "a", "name": "Al", "closed": true, "seconds": 5, "paused": true, "answer": "something else", "approved": true, "count": 2}),
                    Some(false),
                )
            }
        }
    }

    /// guide.md: "In the lobby, select a name and confirm to remove a player".
    fn remove(&mut self, dev: u8, player: usize) -> bool {
        let Some(g) = &mut self.game else {
            return false;
        };
        if g.seats.get(&dev) != Some(&None) || g.phase != Phase::Lobby || player >= g.players.len()
        {
            return false;
        }
        g.removed.extend(g.players.remove(player).key);
        g.seats.retain(|_, seat| *seat != Some(player));
        for seat in g.seats.values_mut().flatten() {
            *seat -= usize::from(*seat > player);
        }
        true
    }

    fn finish(&mut self) {
        let g = self.game.as_mut().unwrap();
        g.phase = Phase::Finished;
        g.deadline = 0;
        g.paused = false;
        self.reports.push(report(g));
    }

    fn start(&mut self, dev: u8, which: usize, untimed: bool) -> bool {
        if self
            .game
            .as_ref()
            .is_some_and(|g| g.phase != Phase::Finished)
        {
            return false;
        }
        self.game = Some(Game {
            quiz: self.quizzes[which].clone(),
            title: ["Friday", "Saturday"][which],
            phase: Phase::Lobby,
            index: 0,
            deadline: 0,
            players: Vec::new(),
            seats: BTreeMap::from([(dev, None)]),
            waiting: BTreeSet::new(),
            roster: 0,
            before: None,
            standing: Vec::new(),
            rounds: Vec::new(),
            rules: self.rules,
            closed: false,
            auto: None,
            paused: false,
            untimed,
            teams: 0,
            opened_at: 0,
            answered_at: None,
            removed: BTreeSet::new(),
            unconfirmed: Some(dev),
        });
        true
    }

    fn join(&mut self, dev: u8, name: &str, key: Option<u8>, animal: &'static str) -> bool {
        let now = self.now;
        let Some(g) = &mut self.game else {
            return false;
        };
        // A lost reply: the same key and name find the same player again.
        if let Some(i) = g.players.iter().position(|p| key.is_some() && p.key == key) {
            let same = g.players[i].name == name.trim();
            if same {
                g.come_back(dev, i, now);
            }
            return same;
        }
        let name = name.trim();
        let taken = g
            .players
            .iter()
            .any(|p| looks_like(&p.name) == looks_like(name));
        let long = name.encode_utf16().count() > 24;
        if g.phase == Phase::Finished
            || g.closed
            || key.is_some_and(|k| g.removed.contains(&k))
            || g.seats.contains_key(&dev)
            || name.is_empty()
            || long
            || taken
        {
            return false;
        }
        g.players.push(Player {
            name: name.into(),
            animal: (!["unicorn", ""].contains(&animal)).then_some(animal),
            key,
            score: 0,
            streak: None,
            place: None,
            movement: None,
            vote: None,
            away: false,
            lost_at: None,
            team: None,
        });
        g.seats.insert(dev, Some(g.players.len() - 1));
        if g.phase != Phase::Lobby {
            g.settle_teams();
        }
        true
    }

    fn vote(&mut self, dev: u8, pick: Pick, answer: &Value) -> bool {
        let now = self.now;
        let Some(g) = &mut self.game else {
            return false;
        };
        let Some(Some(player)) = g.seats.get(&dev).copied() else {
            return false;
        };
        if g.phase != Phase::Question
            || g.players[player].vote.is_some()
            || matches!(pick, Pick::Garbage(_))
        {
            return false;
        }
        let item = g.item().clone();
        let total = item.seconds * 1000;
        let left = g.deadline.saturating_sub(now);
        // guide.md: "If the quiz gives the Same points for everyone, it earns
        // 1,000 points at any time, and response times ... are left out". The
        // same goes for a game without a time limit.
        let same = g.rules.same_points || g.untimed;
        let share = if same {
            1.0
        } else {
            left as f64 / total as f64
        };
        let worth = item.worth() * (if g.rules.wide_speed {
            1.0 + 999.0 * share
        } else {
            500.0 + 500.0 * share
        }).round() as i64;
        let right = item.scored() && pick == Pick::Right;
        let elapsed = (item.scored() && !same).then_some(total - left);
        g.players[player].vote = Some(Vote {
            answer: item.kept(answer),
            points: if right { worth } else { 0 },
            elapsed,
            worth,
        });
        g.answered_at = Some(now);
        true
    }

    fn next(&mut self, dev: u8, disk_full: bool) -> bool {
        let now = self.now;
        let Some(g) = &mut self.game else {
            return false;
        };
        if g.seats.get(&dev) != Some(&None) {
            return false;
        }
        if g.unconfirmed == Some(dev) {
            g.unconfirmed = None;
        }
        match g.phase {
            Phase::Finished | Phase::Golden | Phase::Locked | Phase::Spotlight => return false,
            Phase::Loading => g.begin(now),
            Phase::Question => g.lock(now),
            Phase::Results | Phase::Card if g.is_last() => {
                if disk_full {
                    g.stop(now);
                    return false;
                }
                self.finish();
            }
            // guide.md: "At least one player is required."
            Phase::Lobby if g.players.is_empty() => return false,
            Phase::Results | Phase::Card | Phase::Lobby => g.open(now),
        }
        true
    }
}

fn result(g: &Game, item: &Item, player: usize, v: &Vote) -> Value {
    let mut r = json!({"answer": v.answer, "points": v.points});
    if !item.nameless() {
        r["name"] = json!(g.players[player].name);
    }
    if let Some(ms) = v.elapsed {
        r["elapsedMs"] = json!(ms);
    }
    r
}

/// Votes without names are shuffled, so compare those without their order.
fn normal(item: &Item, results: &Value) -> Value {
    let mut list = results.as_array().cloned().unwrap_or_default();
    if item.nameless() {
        list.sort_by_key(Value::to_string);
    }
    json!(list)
}

fn report(g: &Game) -> Value {
    json!({
        "title": g.title,
        "teams": (g.teams > 0).then(|| g.team_standings()),
        "ranks": g.ranks(),
        "rounds": g.rounds.iter().map(|(index, votes, attended, approved)| {
            let item = &g.quiz[*index];
            let results = votes.iter().map(|(p, v)| result(g, item, *p, v)).collect::<Value>();
            let mut question = item.plain();
            question["correct"] = revealed_key(item, votes);
            if !approved.is_empty() {
                let mut accept = question["accept"].as_array().cloned().unwrap_or_default();
                accept.extend(approved.iter().map(|text| json!(text.to_lowercase())));
                question["accept"] = json!(accept);
            }
            json!({"question": question, "results": normal(item, &results), "participants": attended})
        }).collect::<Vec<_>>(),
    })
}

// ---------------------------------------------------------------- comparison

fn by_name(list: &Value) -> Vec<(String, i64)> {
    list.as_array()
        .unwrap()
        .iter()
        .map(|r| {
            (
                r["name"].as_str().unwrap().into(),
                r["score"].as_i64().unwrap(),
            )
        })
        .collect()
}
fn sorted<T: Ord>(mut v: Vec<T>) -> Vec<T> {
    v.sort();
    v
}

/// The picture addresses are random, so compare a question without them.
fn words(q: &Value) -> Value {
    json!([
        q["type"],
        q["prompt"],
        q["seconds"],
        q["words"],
        q["ends"],
        q["options"]
            .as_array()
            .map(|o| o.iter().map(|o| o["text"].clone()).collect::<Vec<_>>())
    ])
}

/// Every message, at any time: nothing reaches a screen before its moment.
fn nothing_leaks(message: &Value, phone: bool) {
    let phase = message["phase"].as_str().unwrap_or("");
    let revealed = matches!(phase, "spotlight" | "results");
    if !revealed {
        assert!(message["results"].is_null(), "votes visible in {phase}");
        let key = &message["question"]["correct"];
        assert!(
            key.is_null() || *key == json!([]),
            "answer key visible in {phase}: {key}"
        );
    }
    assert!(
        !phone || message["problem"].is_null(),
        "a phone hears of a full disk"
    );
    assert!(
        !phone || message["approved"].is_null(),
        "a phone hears what a host can undo"
    );
    if !revealed {
        for text in SPELLINGS {
            assert!(
                !message.to_string().contains(text),
                "an accepted spelling visible in {phase}"
            );
        }
    }
    // guide.md: "Totals and places are not sent to any screen before the podium."
    if message["secret"] == true {
        for rank in message["ranks"]
            .as_array()
            .unwrap()
            .iter()
            .chain([&message["me"]])
        {
            assert!(rank["score"].as_i64().unwrap_or(0) == 0, "a secret total");
            assert!(rank["movement"].is_null(), "a secret place");
        }
        for team in message["teams"].as_array().into_iter().flatten() {
            assert_eq!(team["score"], 0, "a secret score of a team");
            assert!(team["movement"].is_null(), "a secret place of a team");
        }
        assert!(message["previousOrder"].is_null(), "the secret old order");
    }
    // guide.md: "Phones never receive it. The shared screen receives it at the
    // reveal, so it cannot give the answer away."
    if phone || !revealed {
        assert!(
            message["question"]["meme"].is_null(),
            "a meme in {phase}, phone: {phone}"
        );
    }
    // guide.md: "They are not sent the sound."
    if phone {
        assert!(
            message["clip"].is_null() && message["question"]["clip"].is_null(),
            "a sound on a phone in {phase}"
        );
    }
    if message["question"]["type"] == "anonymous" {
        for r in message["results"].as_array().into_iter().flatten() {
            assert_eq!(
                r.as_object().unwrap().keys().collect::<Vec<_>>(),
                ["answer", "points"],
                "an anonymous vote"
            );
        }
    }
    assert!(
        !message.to_string().contains("joinKey"),
        "a credential reached a screen"
    );
}

/// The teams on a screen or in a report. Level teams keep the order of the list,
/// so their order is as certain as their scores.
fn teams_match(got: &Value, want: &[(usize, i64, Option<i64>, Vec<String>)], place: &str) {
    let got = got.as_array().map_or(&[][..], Vec::as_slice);
    let names: Vec<_> = got.iter().map(|t| t["name"].as_str().unwrap()).collect();
    let expected: Vec<_> = want.iter().map(|(team, ..)| TEAMS[*team]).collect();
    assert_eq!(names, expected, "teams {place}");
    for (team, (_, parts, movement, members)) in got.iter().zip(want) {
        let name = &team["name"];
        let shown = team["score"].as_f64().unwrap() * PARTS as f64;
        assert!(
            (shown - *parts as f64).abs() < 1e-3,
            "{name} has {shown} and not {parts} parts {place}"
        );
        assert_eq!(team["members"], json!(members), "players of {name} {place}");
        assert_eq!(
            team["movement"].as_i64(),
            *movement,
            "change of {name} {place}"
        );
    }
    // guide.md: "Teams with the same average share a place."
    for (a, b) in got.windows(2).zip(want.windows(2)) {
        assert_eq!(
            a[0]["score"] == a[1]["score"],
            b[0].1 == b[1].1,
            "level teams {place}"
        );
    }
}

/// guide.md: "While the standings are secret, so are the scores of the teams".
fn shown_teams_match(g: &Game, dev: u8, view: &Value, secret: bool) {
    let place = format!("on device {dev}");
    if g.teams == 0 {
        return assert!(view["teams"].is_null(), "teams {place}");
    }
    let lobby = g.phase == Phase::Lobby;
    if !lobby && !secret {
        return teams_match(&view["teams"], &g.team_standings(), &place);
    }
    let listed = (0..g.teams).filter(|team| lobby || !g.members(*team).is_empty());
    let want: Vec<_> = listed.map(|team| (team, 0, None, g.names(team))).collect();
    teams_match(&view["teams"], &want, &place);
}

/// The names in the order of joining, or the leaderboard.
fn standings_match(g: &Game, dev: u8, view: &Value, secret: bool) {
    let ranks = by_name(&view["ranks"]);
    for rank in view["ranks"].as_array().unwrap() {
        let player = g.players.iter().find(|p| rank["name"] == *p.name).unwrap();
        assert_eq!(rank["animal"].as_str(), player.animal, "animal on {dev}");
    }
    if secret {
        let names: Vec<_> = g.players.iter().map(|p| (p.name.clone(), 0)).collect();
        assert_eq!(ranks, names, "names on device {dev}");
        return;
    }
    assert!(
        ranks.windows(2).all(|w| w[0].1 >= w[1].1),
        "leaderboard order on device {dev}"
    );
    assert_eq!(
        sorted(ranks),
        sorted(g.ranks()),
        "leaderboard on device {dev}"
    );
}

/// The votes as one device may see them. While the standings are secret, a
/// phone gets its own result, and only how the others answered.
fn visible(g: &Game, seat: Option<usize>, secret: bool) -> Value {
    let item = g.item();
    let votes = &g.rounds.last().unwrap().1;
    let shown = votes.iter().map(|(player, vote)| {
        if secret && seat.is_some_and(|me| me != *player) {
            json!({"answer": vote.answer, "points": i64::from(vote.points > 0)})
        } else {
            result(g, item, *player, vote)
        }
    });
    shown.collect()
}

fn in_any_order(list: &Value) -> Value {
    let mut list = list.as_array().cloned().unwrap_or_default();
    list.sort_by_key(Value::to_string);
    json!(list)
}

fn screen_matches(g: &Game, dev: u8, seat: Option<usize>, view: &Value, settled: bool) {
    if view.is_null() {
        assert!(!settled, "device {dev} never got a screen");
        return;
    }
    assert_eq!(view["phase"], g.phase.name(), "phase on device {dev}");
    assert_eq!(
        view["index"],
        json!(g.index),
        "place in the quiz on device {dev}"
    );
    assert_eq!(view["title"], g.title);
    // guide.md: "after a card, question 6 of 10 is still question 6 of 10".
    let cards = |items: &[Item]| items.iter().filter(|i| i.card).count();
    assert_eq!(view["total"], json!(g.quiz.len() - cards(&g.quiz)));
    assert_eq!(
        view["cards"].as_u64().unwrap_or(0) as usize,
        cards(&g.quiz[..=g.index]),
        "cards so far on device {dev}"
    );
    assert_eq!(
        view["cardNext"] == true,
        g.quiz.get(g.index + 1).is_some_and(|i| i.card),
        "what comes next on device {dev}"
    );
    if !settled {
        return;
    }
    let item = g.item();
    let secret = g.rules.secret && g.phase != Phase::Finished;
    assert_eq!(view["untimed"] == true, g.untimed, "clock on device {dev}");
    assert_eq!(
        view["samePoints"] == true,
        g.untimed || g.rules.same_points,
        "points on device {dev}"
    );
    assert_eq!(
        view["speedMode"] == "wide",
        g.rules.wide_speed,
        "speed mode on device {dev}"
    );
    assert_eq!(view["secret"] == true, secret, "secrecy on device {dev}");
    standings_match(g, dev, view, secret);
    shown_teams_match(g, dev, view, secret);
    if seat.is_none() {
        assert_eq!(view["closed"] == true, g.closed, "door on device {dev}");
        assert_eq!(view["paused"] == true, g.paused, "pause on device {dev}");
        assert_eq!(
            view["auto"].as_u64().filter(|s| *s > 0),
            g.auto,
            "pace on device {dev}"
        );
        if g.phase == Phase::Results {
            let approved = g.rounds.last().map_or(Vec::new(), |round| round.3.clone());
            let shown = view["approved"].as_array().cloned().unwrap_or_default();
            assert_eq!(
                json!(shown),
                json!(approved),
                "approved answers on device {dev}"
            );
        }
    }
    assert_eq!(
        view["count"],
        json!(g.players.iter().filter(|p| p.vote.is_some()).count()),
        "answers on device {dev}"
    );
    // Phones do not count down to the next question, so nobody tells them when
    // a host pauses.
    let hosts_only = g.auto.is_some() && matches!(g.phase, Phase::Loading | Phase::Results);
    if seat.is_none() || !hosts_only {
        assert_eq!(view["deadline"], json!(g.deadline), "timer on device {dev}");
    }
    if g.phase == Phase::Loading {
        assert_eq!(
            view["waiting"],
            json!(g.waiting.len()),
            "screens left to load on device {dev}"
        );
    }
    let asking = matches!(g.phase, Phase::Question | Phase::Locked);
    let revealed = matches!(g.phase, Phase::Spotlight | Phase::Results);
    if asking || revealed {
        assert_eq!(
            words(&view["question"]),
            words(&item.json()),
            "question on device {dev}"
        );
        if seat.is_none() {
            assert_eq!(
                view["question"]["clip"].is_string(),
                item.clip.is_some(),
                "sound on device {dev}"
            );
        }
    }
    // guide.md: "The phones say Listen to the shared screen".
    assert_eq!(
        view["listen"] == true,
        item.clip.is_some() && matches!(g.phase, Phase::Loading | Phase::Question),
        "a word about the sound on device {dev}"
    );
    if g.phase == Phase::Card {
        let mut shown = view["question"].clone();
        let mut card = item.json();
        // The address of a photo is random.
        for q in [&mut shown, &mut card] {
            q["image"] = json!(q["image"].is_string());
        }
        assert_eq!(shown, card, "title card on device {dev}");
        assert!(view["results"].is_null(), "old votes on device {dev}");
    }
    if revealed || g.phase == Phase::Locked {
        assert_eq!(
            view["participants"],
            json!(g.roster),
            "attendance on device {dev}"
        );
    }
    if revealed {
        let votes = &g.rounds.last().unwrap().1;
        let expected = visible(g, seat, secret);
        // Secret standings leave out the order as well.
        let (got, want) = if secret && seat.is_some() {
            (in_any_order(&view["results"]), in_any_order(&expected))
        } else {
            (normal(item, &view["results"]), normal(item, &expected))
        };
        assert_eq!(got, want, "votes on device {dev}");
        assert_eq!(
            view["question"]["correct"],
            revealed_key(item, votes),
            "answer key on device {dev}"
        );
        if seat.is_none() {
            let meme = &view["question"]["meme"];
            let shown = if meme.is_null() {
                Value::Null
            } else {
                json!([meme["text"], meme["motion"]])
            };
            assert_eq!(shown, item.meme_words(), "meme on device {dev}");
        }
    }
    if g.phase == Phase::Results {
        let before = view["previousOrder"].as_array().map(|l| {
            l.iter()
                .map(|n| n.as_str().unwrap().to_string())
                .collect::<Vec<_>>()
        });
        assert_eq!(
            before.map(sorted),
            g.before.clone().filter(|_| !secret).map(sorted),
            "old order on device {dev}"
        );
    }
    let Some(player) = seat.map(|i| &g.players[i]) else {
        return;
    };
    let me = &view["me"];
    assert_eq!(me["name"], player.name, "whose phone device {dev} is");
    assert_eq!(
        me["score"],
        json!(if secret { 0 } else { player.score }),
        "own score on device {dev}"
    );
    assert_eq!(
        me["streak"].as_i64(),
        player.streak,
        "own streak on device {dev}"
    );
    assert_eq!(
        me["movement"].as_i64(),
        player.movement.filter(|_| !secret),
        "own rank change on device {dev}"
    );
    assert_eq!(
        view["voted"],
        json!(player.vote.is_some()),
        "own vote on device {dev}"
    );
    let verdict = player
        .vote
        .as_ref()
        .filter(|_| asking && item.scored())
        .map(|v| v.points > 0);
    assert_eq!(
        view["myCorrect"].as_bool(),
        verdict,
        "own verdict on device {dev}"
    );
}

#[ephyra::test(gen = evenings(), tests = 10_000)]
fn every_screen_shows_the_same_true_game(evening: Evening) {
    let Evening {
        quiz,
        other,
        rules,
        early,
        pace,
        untimed,
        teams,
        first_team,
        second_team,
        typed,
        steps,
    } = evening;
    let quiz: Vec<Item> = quiz
        .into_iter()
        .map(|item| Item {
            kind: if typed && !item.card {
                Kind::Text
            } else {
                item.kind
            },
            ..item
        })
        .collect();
    // Every evening starts with a host and two players, whatever comes next.
    let opening = [
        Step::Start(0, 0, untimed),
        Step::Join {
            dev: 2,
            name: 0,
            key: 0,
        },
        Step::Join {
            dev: 3,
            name: 1,
            key: 1,
        },
    ];
    // Now and then the host removes one of them before the start.
    let removal = (early < 2).then_some(Step::Remove {
        dev: 0,
        player: early,
    });
    let steps: Vec<Step> = opening
        .into_iter()
        .chain(removal)
        .chain([Step::Pace {
            dev: 0,
            seconds: pace,
        }])
        .chain((teams > 0).then_some(Step::Teams {
            dev: 0,
            count: teams,
        }))
        .chain([
            Step::Choose {
                dev: 2,
                team: first_team,
            },
            Step::Choose {
                dev: 3,
                team: second_team,
            },
        ])
        .chain(steps)
        .collect();
    let quizzes = [
        quiz_with(rules, "a", "Friday", &quiz),
        quiz_with(rules, "b", "Saturday", &other),
    ];
    let chosen = [quiz, other];
    // The app plays the whole evening in one request. The model then replays it
    // to judge each step.
    let mut model = Model::new(rules, &chosen);
    let requests: Vec<Value> = steps.iter().map(|step| model.apply(step).0).collect();
    let out = ask(&json!({"do": "session", "quizzes": quizzes, "steps": requests}));

    let mut model = Model::new(rules, &chosen);
    let mut rounds = 0;
    let mut early_podium = false;
    let mut breaks = false;
    let mut all_in = false;
    let mut lost = false;
    let mut approvals = 0;
    let mut undone = false;
    let mut teams_apart = false;
    let mut late_member = false;
    for (i, step) in steps.iter().enumerate() {
        let (_, accept) = model.apply(step);
        if let Some(g) = model.game.as_ref().filter(|g| g.due() != g.deadline) {
            all_in |= !g.untimed;
            lost |= g.untimed && g.players.iter().any(|p| p.vote.is_none());
        }
        if let (Step::Approve { approved, .. }, Some(true)) = (step, accept) {
            approvals += u32::from(*approved);
            undone |= !approved && approvals > 0;
        }
        early_podium |= matches!(step, Step::Podium { .. }) && accept == Some(true);
        let shot = &out["log"][i];
        let ack = &shot["ack"];
        if let Some(accept) = accept {
            assert_eq!(
                ack["error"].is_null(),
                accept,
                "step {i} {step:?} was answered with {ack}"
            );
        }
        for (dev, inbox) in
            serde_json::from_value::<Vec<(u8, Vec<(String, Value)>)>>(shot["sent"].clone()).unwrap()
        {
            for (event, message) in inbox {
                nothing_leaks(&message, dev >= 2);
                assert!(["state", "progress", "closed", "removed"].contains(&event.as_str()));
            }
        }
        // Votes and arrivals are gathered for 50 ms before they are sent.
        let settled = matches!(step, Step::Wait(_));
        let mut views: BTreeMap<u8, Value> =
            serde_json::from_value::<Vec<(u8, Value)>>(shot["views"].clone())
                .unwrap()
                .into_iter()
                .collect();
        let orders: BTreeSet<_> = views
            .values()
            .filter_map(|v| shown_order(&v["question"]))
            .collect();
        assert!(orders.len() < 2, "step {i}: two orders in one room");
        views.values_mut().for_each(straighten);
        if let Some(g) = &model.game {
            rounds = rounds.max(g.rounds.len());
            breaks |= g.phase == Phase::Card && rounds > 0;
            if g.teams > 0 && !g.rounds.is_empty() {
                let list = g.team_standings();
                teams_apart |= list.len() > 1 && list[0].1 > list[1].1;
                late_member |= g.rounds[0].2 < g.players.len();
            }
            for (&dev, &seat) in &g.seats {
                screen_matches(g, dev, seat, &views[&dev], settled);
            }
        }
        for (dev, view) in &views {
            let seated = model
                .game
                .as_ref()
                .is_some_and(|g| g.seats.contains_key(dev));
            assert!(
                seated || view.is_null(),
                "device {dev} still shows a game it is not in"
            );
        }
    }
    let reports = out["reports"].as_array().unwrap();
    assert_eq!(reports.len(), model.reports.len(), "saved reports");
    for (got, want) in reports.iter().zip(&model.reports) {
        assert_eq!(got["title"], want["title"]);
        let want_ranks: Vec<(String, i64)> = serde_json::from_value(want["ranks"].clone()).unwrap();
        assert_eq!(
            sorted(by_name(&got["ranks"])),
            sorted(want_ranks),
            "final standings"
        );
        assert_eq!(got["teams"].is_null(), want["teams"].is_null(), "teams");
        let want_teams: Option<Vec<_>> = serde_json::from_value(want["teams"].clone()).unwrap();
        teams_match(
            &got["teams"],
            &want_teams.unwrap_or_default(),
            "in the report",
        );
        let got_rounds = got["rounds"].as_array().unwrap();
        let want_rounds = want["rounds"].as_array().unwrap();
        assert_eq!(got_rounds.len(), want_rounds.len(), "rounds in the report");
        for (a, b) in got_rounds.iter().zip(want_rounds) {
            let mut a = a.clone();
            straighten(&mut a);
            let question = &a["question"];
            let kind = &question["type"];
            if kind == "anonymous" || kind == "open" && question["named"] != true {
                a["results"]
                    .as_array_mut()
                    .unwrap()
                    .sort_by_key(Value::to_string);
            }
            assert_eq!(&a, b, "a round in the report");
        }
        // The points in the rounds add up to the standings.
        for (name, score) in by_name(&got["ranks"]) {
            let sum: i64 = got_rounds
                .iter()
                .flat_map(|r| r["results"].as_array().unwrap())
                .filter(|r| r["name"] == name.as_str())
                .map(|r| r["points"].as_i64().unwrap())
                .sum();
            assert_eq!(sum, score, "points of {name}");
        }
    }
    ephyra::cover(rounds >= 1, "a round was closed");
    ephyra::cover(rounds >= 2, "two rounds were closed");
    ephyra::cover(!reports.is_empty(), "a report was saved");
    ephyra::cover(early_podium, "an evening ended early");
    ephyra::cover(breaks, "a title card came after a round");
    ephyra::cover(approvals > 0, "a host approved an answer");
    ephyra::cover(undone, "a host took an approval back");
    ephyra::cover(teams_apart, "one team was ahead of another");
    ephyra::cover(late_member, "someone joined a team late");
    ephyra::cover(all_in, "everyone answered before the time was up");
    ephyra::cover(
        lost,
        "only lost phones kept a question without a clock open",
    );
}

fn events() -> impl Gen<Value = &'static str> {
    gens::pick_from(vec![
        "join",
        "vote",
        "picturesReady",
        "next",
        "skip",
        "end",
        "start",
        "resume",
        "podium",
        "remove",
        "door",
        "pace",
        "pause",
        "teams",
        "team",
        "active",
        "disconnect",
    ])
}

/// One phone must not be able to stop the game for everyone. An exception in a
/// message handler ends the server process, so any crash here is a failure.
#[ephyra::test(
    gen = (items(), gens::vec((events(), gens::vec(ephyra::any::<Junk>()).len(0..=2))).len(1..=12)),
    tests = 10_000
)]
fn no_message_can_stop_the_game(quiz: Vec<Item>, messages: Vec<(&'static str, Vec<Junk>)>) {
    let mut steps = vec![
        json!({"do": "start", "dev": 0, "id": "a"}),
        json!({"do": "join", "dev": 2, "name": "Al"}),
        json!({"do": "next", "dev": 0, "index": 0, "phase": "lobby"}),
    ];
    // Device 2 plays, device 3 has not joined. Both send whatever they like.
    for (n, (event, args)) in messages.iter().enumerate() {
        let args: Vec<Value> = args.iter().map(Junk::json).collect();
        steps.push(json!({"do": "raw", "dev": 2 + n % 2, "event": event, "args": args}));
    }
    steps.push(json!({"do": "resume", "dev": 1}));
    steps.push(json!({"do": "wait", "ms": 50}));
    let out = ask(
        &json!({"do": "session", "quizzes": [quiz_json("a", "Friday", &quiz)], "steps": steps}),
    );
    let last = out["log"].as_array().unwrap().last().unwrap();
    let screen = &last["views"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v[0] == 1)
        .unwrap()[1];
    assert!(
        ["loading", "golden", "question"].contains(&screen["phase"].as_str().unwrap_or("closed")),
        "a phone moved the game to {}",
        screen["phase"]
    );
    assert_eq!(screen["index"], 0);
}

/// A skip keeps one report entry for its question without awarding points.
#[ephyra::test(gen = gens::vec(ephyra::any::<bool>()).len(1..=8), tests = 500)]
fn skipped_rounds_keep_their_places_in_the_report(skips: Vec<bool>) {
    let quiz: Vec<Item> = (0..skips.len())
        .map(|index| Item { prompt: index, ..Item::of(Kind::Single) })
        .collect();
    let mut steps = vec![
        json!({"do": "start", "dev": 0, "id": "a"}),
        json!({"do": "join", "dev": 2, "name": "Al"}),
        json!({"do": "next", "dev": 0, "index": 0, "phase": "lobby"}),
    ];
    for (index, skip) in skips.iter().enumerate() {
        steps.push(json!({"do": "vote", "dev": 2, "index": index, "answer": [0]}));
        let action = if *skip { "skip" } else { "next" };
        steps.push(json!({"do": action, "dev": 0, "index": index, "phase": "question"}));
        if !*skip {
            steps.push(json!({"do": "wait", "ms": LOCKED_MS + SPOTLIGHT_MS}));
            steps.push(json!({"do": "next", "dev": 0, "index": index, "phase": "results"}));
        }
    }
    let quiz = quiz_json("a", "Friday", &quiz);
    let out = ask(&json!({"do": "session", "quizzes": [&quiz], "steps": steps}));
    let reports = out["reports"].as_array().unwrap();
    assert_eq!(reports.len(), 1);
    let saved = reports[0]["rounds"].as_array().unwrap();
    assert_eq!(saved.len(), skips.len());
    for (index, (round, skip)) in saved.iter().zip(&skips).enumerate() {
        assert_eq!(round["question"]["prompt"], quiz["questions"][index]["prompt"]);
        assert_eq!(round["skipped"].as_bool().unwrap_or(false), *skip);
        assert_eq!(round["results"].as_array().unwrap().len(), usize::from(!*skip));
    }
    let played = skips.iter().filter(|skip| !**skip).count();
    assert_eq!(reports[0]["ranks"][0]["score"], json!(played * 1000));
    assert_eq!(reports[0]["ranks"][0]["streak"].as_u64().unwrap_or(0), played as u64);
}

/// Choices whose order says something: most neighbors differ.
fn telling_choices() -> impl Gen<Value = Vec<usize>> {
    gens::vec(gens::int(0usize..=3))
        .len(4..=5)
        .filter("too uniform", |c: &Vec<usize>| {
            c.windows(2).filter(|w| w[0] != w[1]).count() >= 3
        })
}

/// guide.md: "Anonymous polls omit names and shuffle responses." The model
/// above ignores their order, so check here that it gives nobody away.
#[ephyra::test(gen = telling_choices(), tests = 300)]
fn the_order_of_anonymous_votes_gives_nobody_away(choices: Vec<usize>) {
    let poll = Item {
        options: 4,
        ..Item::of(Kind::Anonymous)
    };
    let rounds = 20;
    let mut steps = vec![json!({"do": "start", "dev": 0, "id": "a"})];
    for (i, _) in choices.iter().enumerate() {
        steps.push(json!({"do": "join", "dev": 2 + i, "name": format!("P{i}")}));
    }
    let mut phase = "lobby";
    let mut reveals = Vec::new();
    for round in 0..rounds {
        let shown = if round == 0 { 0 } else { round - 1 };
        steps.push(json!({"do": "next", "dev": 0, "index": shown, "phase": phase}));
        for (i, choice) in choices.iter().enumerate() {
            steps.push(json!({"do": "vote", "dev": 2 + i, "index": round, "answer": [choice]}));
        }
        steps.push(json!({"do": "next", "dev": 0, "index": round, "phase": "question"}));
        reveals.push(steps.len());
        steps.push(json!({"do": "wait", "ms": LOCKED_MS + SPOTLIGHT_MS}));
        phase = "results";
    }
    let out = ask(
        &json!({"do": "session", "quizzes": [quiz_json("a", "Friday", &vec![poll; rounds])], "steps": steps}),
    );
    let mut orders = BTreeSet::new();
    for at in reveals {
        let results = out["log"][at]["views"][0][1]["results"]
            .as_array()
            .expect("the reveal");
        assert_eq!(results.len(), choices.len());
        let order: Vec<&Value> = results.iter().map(|r| &r["answer"]).collect();
        orders.insert(json!(order).to_string());
    }
    // Any fixed order gives them away, not only the one they joined in.
    assert!(orders.len() > 1, "every round showed the votes as {orders:?}");
}

fn person() -> impl Gen<Value = String> {
    gens::string_len(gens::pick_from("aBcåÄöéñ1 ".chars().collect()), 1..=8)
        .filter("blank", |n: &String| !n.trim().is_empty())
}

/// "That name is taken" protects the leaderboard from two identical names. A
/// name in the other Unicode spelling looks exactly the same.
#[ephyra::test(gen = person(), tests = 10_000)]
fn names_that_look_the_same_are_taken(name: String) {
    let steps = json!([
        {"do": "start", "dev": 0, "id": "a"},
        {"do": "join", "dev": 2, "name": name.nfc().collect::<String>()},
        {"do": "join", "dev": 3, "name": name.nfd().collect::<String>()},
    ]);
    let item = Item::of(Kind::Rating);
    let out = ask(
        &json!({"do": "session", "quizzes": [quiz_json("a", "Friday", &[item])], "steps": steps}),
    );
    assert!(out["log"][1]["ack"]["error"].is_null());
    assert!(
        !out["log"][2]["ack"]["error"].is_null(),
        "two players are called {name:?}"
    );
}
