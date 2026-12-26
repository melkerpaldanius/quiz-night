# Property tests with Ephyra

[Ephyra](https://github.com/datadog-labs/ephyra) is Datadog's property-based testing library. It generates inputs, checks a rule against each one and shrinks a failure to the smallest input that still shows it. It is written in Rust, so this crate drives the TypeScript code through `worker.ts`, a Node process that answers one JSON line per request. The app has no dependency on it.

Ephyra is experimental research software. The version is pinned in `Cargo.toml`. Its `main` branch documents features that 0.0.2 does not have.

## Run

You need Node.js 24 and [Rust](https://rustup.rs/) 1.88 or newer. From the repository root:

```sh
npm ci
npm run test:properties
```

This takes about four minutes on two cores. Settings are environment variables:

| Goal | Command |
| --- | --- |
| Repeat one failure | `EPHYRA_REPLAY=<seed>:<iteration> npm run test:properties` with the line from the report |
| Run one file or property | `cargo test --test session every_screen` in this folder, after `npm run build` |
| Search longer | `EPHYRA_TESTS=1000000 EPHYRA_BUDGET_MS=600000 npm run test:properties` |
| Collect several failures per property | `EPHYRA_FAILURES=10 npm run test:properties` |
| Run the properties for known bugs | `cargo test -- --ignored --skip __ephyra` in this folder, after `npm run build` |
| Use another Node | `NODE=/path/to/node npm run test:properties` |
| Share the compiled tests between worktrees | Set `CARGO_TARGET_DIR` for all of them, and `QUIZ_WORKER` to the `worker.ts` of the one to test. Without it, the code of another worktree may run |

The **Weekly property tests** workflow runs every Monday with a new seed and more time.

## What is checked

The expected behavior comes from [the guide](../../docs/guide.md), not from the code. Each property quotes its rule.

| File | Rule |
| --- | --- |
| `tests/rules.rs` | Only the exact answer earns points, however it is typed. A refused draft shows what to fix. Pasted, generated and exported text keeps its content. |
| `tests/session.rs` | After any order of joins, removals, votes, dropouts, reconnects, choices of a team and host actions, every screen shows what a reference model says. Answers and anonymous names never leak. No message can stop the game. |
| `tests/storage.rs` | Saved quizzes, assignments and reports match a reference model through edits, conflicts, retries and restarts on the real server. An assignment has one row per person and closes at its last date. No request breaks it. |
| `src/lib.rs` | The worker connection and the generators for valid quizzes. |

Not covered: React screens and `src/app.tsx` (practice, flashcards, reports), rendering, real networks and browsers. The Playwright tests cover those. Games started with **Mix the questions and answers** are covered by `test/mix.test.ts` and `test/game-rules.test.ts`.

## When a property fails

1. **Reproduce** it with the `EPHYRA_REPLAY` line.
2. **Triage** it. Is the input valid according to the guide, and does the result contradict a sentence there? Then it is a bug. If the model, a generator or the worker is wrong, fix the test. If the guide is silent, decide the rule and write it down.
3. **Keep it.** Add the smallest input as a plain test at the lowest level that reproduces it, as [AGENTS.md](../../AGENTS.md#regression-tests) describes. Confirm that it fails for the intended reason. If the fix comes later, mark the test `todo` and the property `#[ignore = "known bug, see <test file>"]`, so that the weekly run stays green until it finds something new.
4. **Fix the code**, remove both marks and run both suites. Never weaken a property or change the app only to make one pass.

Ephyra remembers failures in `.ephyra/regressions/` and tries them first next time. Commit those files. Delete an entry only when Ephyra reports that it is stale after a generator change.

## When nothing fails

A clean run is a reason to extend the tests. Prefer a new rule over more time on an old one.

- See what the properties never reach. Node writes its own coverage:

  ```sh
  NODE_V8_COVERAGE=/tmp/ephyra-coverage npm run test:properties
  npx c8 report --temp-directory /tmp/ephyra-coverage --include "src/**"
  ```

- After changing a generator or shrinker, install the command once with `cargo install ephyra-cli --version 0.0.2 --locked` and run `ephyra check --no-instrument` in this folder. It verifies that generated and shrunk values stay valid. `ephyra guide` explains how to write them.
- `cover` lines in a report warn when a situation, such as a refused save, became rare.

A new question type fails `every_kind_of_question_is_generated` until `Kind` in `src/lib.rs` knows it.
