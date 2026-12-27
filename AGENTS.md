# Quiz Night

Quiz Night runs on a host computer. Players join over the local network using their phones. Keep the core game usable offline after setup. Local AI is optional.

## How to work

- Prioritize high user value for low implementation effort. Finish and verify one feature at a time in each branch. When working in parallel, choose issues with independent changes and start each in its own worktree from the current remote `main`.
- For documentation changes, check the instructions, links and screenshots against the app.
- When starting work on a GitHub issue, check for an active pull request or an `in progress` label. Add the label for your work, link the pull request to the issue and clear the label when you finish or hand it back. Record completed items on an issue that stays open.
- Look for an open pull request again before you fix something that you came across. Someone may have found it too.
- Preserve unrelated work. Keep changes ready for review and leave committing and pushing to the user's instructions.
- Delete a branch once its pull request is merged. First check that `main` holds all of its changes. Keep a branch that has an open pull request or unmerged work, and say so.

### Before a pull request

1. Fetch the latest `main`. Start new work from it. For an existing branch, assess whether changes on `main` conflict with or affect the branch before updating it. Merge `main` into the branch and test the combined tree when there is overlap, a relevant dependency or uncertainty. Do not rebase or rebuild an otherwise independent, mergeable branch just because `main` advanced; never force-push to avoid an update.
2. Run `npm run test:unit`, `npm run test:integration` and the browser tests for each changed screen.
3. Run every check under [Dependencies](#dependencies), and `npm run quality` for a larger change.
4. Update the changelog, the README, the guide and the affected pictures.
5. In the description, say which tests failed before the change. For a test that was written or extended afterwards, say how you broke the code to see it fail.

## Test-driven development

Use test-driven development (TDD) for features and bug fixes. Work in a red, green, refactor cycle.

1. **Red.** Write a focused test for the expected behavior before changing the implementation. Run it and verify that it fails for the intended reason. A missing dependency or unavailable browser does not demonstrate the defect.
2. **Green.** Make the smallest change that satisfies the test. Rerun it and confirm that it passes.
3. **Refactor.** Improve the implementation and tests while keeping them green. Run the relevant regression tests before moving on.

### Test pyramid

Tests are part of every change, without being asked for. Verify each feature, fix and refactoring with automated tests at the levels below, and say which level covers what. A change without a test needs a stated reason, such as wording in the documentation.

Identify coverage gaps before adding tests. Check which failures could still pass the existing suite, including missing results and partial updates. Automate each scenario at the lowest level that can reproduce the failure. Keep a regression test for each bug fix.

- Use fast, isolated unit tests for input combinations, scoring, tied ranks and group sizes from 1 to 100. Include boundaries such as 8/9 and 20/21.
- Use integration tests for persistence, server behavior, simultaneous votes and reconnects. Cover a typical room of 16 players and a load case with 100 concurrent voters.
- Use focused browser tests for interaction, accessibility, layout and recovery. Keep the end-to-end release rehearsal representative with 20 mobile browser sessions and native launcher checks on Windows and macOS. Avoid repeating each unit case in a full game.

### What to run and when

| When | Run |
| --- | --- |
| Every change | The new and affected tests, `npm run lint`, then `npm run test:unit` |
| Before a pull request | `npm run test:integration`, and the browser tests for a changed screen |
| Before a release | `npm test` and the release rehearsal |
| Every week, automatically | Mutation testing, the Ephyra property tests and every combination of settings |

Do not run mutation testing or Ephyra for every change. They take minutes, search for unknown gaps and are not needed to verify ordinary work. Start one by hand only after a large change to the rules or files it covers, or when you doubt the tests. What they find becomes an ordinary test, which then runs every time.

### Keep CI and tests fast

Slow checks slow down development. Keep CI, tests and builds as fast as possible, and run everything that does not depend on something else in parallel.

- Split independent work into parallel CI jobs. Let a job wait for another only when it needs its result.
- Write tests that can run beside each other. Give each its own temporary folder, a free port and its own browser context, and share no state between files.
- Test at the lowest level of the pyramid. Add a step to an existing browser flow before starting a new one.
- Wait for a condition, never for a fixed time. Pass in short timings or a controlled clock when a rule depends on time.
- Run fast checks on every push. Keep slow checks, and jobs that queue for scarce runners, from holding up a branch.
- Keep the full release rehearsal on every pull request and on `main`. Run source tests beside packaging and start the ZIP rehearsal after the artifact is ready. The required `rehearse` check passes only when both test jobs pass.
- When something is slow, measure queue time and run time for each job and test first, then fix the largest one. Keep the scenarios that give the test its coverage when reducing repeated work.
- When authorized to merge, refresh remote `main` and compare the tested head and its changes with changes merged since testing. If changes are clearly independent, the pull request is mergeable and every applicable workflow on its current head has succeeded, do not trigger another build unnecessarily. If shared rules, schemas, dependencies, tests, packaging or other behavior could interact, or if there are conflicts or uncertainty, update from `main` and test the combined tree first. Never bypass required checks or treat an unexecuted or stale check as evidence of a passing test, including the release rehearsal. After the merge, fetch `main`, verify that it contains the tested change and check the resulting CI.
- When improving CI, measure the critical path and queue time across representative runs before and after the change. Parallelize independent test groups, balance shards by actual run time and reuse compatible artifacts only when they were produced from the same commit. Remove duplicate work only if equivalent coverage is verified on that commit. Keep expensive exploratory checks on their appropriate cadence. Preserve merge gates and do not weaken tests to make the pipeline faster.
- Say so when a change makes a suite noticeably slower, and why it is worth it. Never gain speed by skipping, weakening or retrying a test.

### Avoid flaky tests

A flaky test passes and fails on the same code. It makes red checks easy to ignore, so fix it as soon as it appears, before other work.

- After an action, wait for what the action should produce, such as the text that comes with the new data. An old message can disappear before the next request is sent.
- When a test listens for requests or responses, keep its Playwright route in place until the test ends. With `times: 1`, Playwright can miss the event.
- Never hide the problem with a retry, a fixed wait or a longer timeout.
- Read the log and annotations before calling a red check flaky. A cancelled job may never have started.
- Find out whether the app or the test is wrong. A test that fails now and then may have found a real bug.
- Reproduce the failure first, for example by delaying a request. Then run the fixed test repeatedly under the same conditions.

### Regression tests

Every confirmed bug gets a regression test, whether it came from Ephyra, mutation analysis, a player or a review.

- Reduce it to the smallest input that still fails, then test it at the lowest level that reproduces it:

  | The bug is in | Level | Put the test in |
  | --- | --- | --- |
  | Scoring, validation, drafts, text or CSV | Unit | A pure module's test file, listed in `test:unit` |
  | Saved quizzes, photos or reports | Integration | A test that opens `Store` on a temporary folder, as in `test/photo-storage.test.ts` |
  | Joining, voting, phases or reconnects | Integration | A test that calls `games()` directly, as in `test/game-rules.test.ts`. Use sockets only when the network matters |
  | HTTP access or versions | Integration | `test/server.test.ts` |
  | The table, the last date or the retries of an assignment | Integration | `test/assignments.test.ts`. Pass your own clock to `launch()` |
  | Layout, focus or browser behavior | Browser | The matching Playwright test |

- List new integration test files in `test:integration`.
- Run the test on the unchanged code and confirm that it fails for the intended reason. A setup error is not a reproduction.
- If the fix comes later, mark the test `{ todo: true }`. It keeps running and is reported without failing the suite. Whoever fixes the bug removes `todo` first and sees it fail.
- Cover the kind of bug as well as the reported case. Extend the matching property in `test/ephyra` when its rule should have caught it.
- Never delete or weaken a regression test to make a change pass. If the intended behavior changed, update the guide and the test together.

### Mutation testing with Stryker

Coverage shows which lines ran. Mutation testing shows whether a test would notice if they were wrong. Stryker changes one detail at a time, such as `>` to `>=`, and runs the unit tests. A change that no test notices has survived and points to a missing check.

- `npm run test:mutation` covers the pure modules listed in `stryker.config.json`. It runs every week and never fails the build, so read the report. Add new pure modules to `mutate`.
- Start with survivors that could change an answer, a score or a saved quiz. Close each with a unit test for the behavior, not for the changed line. Ignore survivors that only alter a message or cannot change the result.
- Treat 85% as a goal, not a reason to add tests that check nothing useful.
- `src/game.ts`, `src/server.ts` and `src/store.ts` are not included, because their integration tests take seconds per change. The Ephyra properties exercise them instead.

### Property tests with Ephyra

The tests above check examples that someone thought of. [Ephyra](test/ephyra/README.md) looks for the ones nobody did. It generates thousands of quiz evenings, drafts, imports and saves, compares the app with rules and a reference model taken from the guide, and shrinks each failure to its smallest input.

- It sits beside the pyramid and replaces no level. What it finds becomes a regression test at the lowest level, and that test guards every push.
- Use it for rules with many combinations or orders of events: scoring, validation, imports, live sessions, versions and storage. Leave layout and React screens to the browser tests.
- It runs every week with a new seed.
- A clean run means that no generated input broke a known rule, not that the code is correct. A new rule finds more than a longer search.

### Which fixture to use

- `test/room.ts` plays against `src/game.ts` without a server. Rules belong here. Use `timings: "real"` when the length of a step is the point, as in `test/real-timings.test.ts`. Wait for a step with `untilPhase` or `untilPhaseEnds`, never with a loop of your own. They give up in time and tell which phase they saw last.
- `test/settings.ts` lists the settings and question types that `test/settings.test.ts` plays in combination, as [the guide](docs/guide.md#settings-in-combination) describes. Add every new setting, question type and host action that changes points, screens or reports.
- `test/access.test.ts` asks the real server what a phone may do. Add every new API action and host message to its lists.
- `test/stage.ts` shows the real screens with states that the test makes up. Use it for layout, wording and what a button sends. A made-up state can be one that the server never sends, so never test a rule with it.
- `test/evening.ts` gives a real server and a page per person. Use it for a flow, and add a step to an existing one before starting another.
- `test/phones.browser.ts` plays one evening with the phones in the engine of Safari and Firefox. Add every new kind of question to it.

A test that was written after the code has never failed. Before you trust it, break the code in the way a developer could and see it fail.

When closing a gap, verify that the test detects the missing or incorrect behavior, then run the relevant suite. Report remaining gaps by scenario and distinguish simulated devices from native platform runs.

## Low coupling and testability

- Before adding a feature, trace the rule from its inputs to each consumer. Check whether live play, practice, assignments and reports should share the same behavior. Give each rule one owner and reuse it across those modes.
- Keep grading, ranking, validation and formatting in pure functions with explicit inputs and outputs. Pass the smallest data a feature needs. For example, a standings CSV formatter can accept ranks and return text. The Reports screen handles the download.
- Keep React rendering, socket events, database access and file operations separate from those rules. When timing or randomness affects a decision, pass in the time or a random source so tests can control the clock and reproduce outcomes.
- Refactor when a concrete change would duplicate a rule or require unrelated infrastructure to test it. First capture existing public behavior with automated tests. Extract the smallest useful function or module in a separate commit, rerun those tests, then add the new behavior using TDD. Avoid speculative frameworks and unrelated rewrites.
- Preserve compatibility with saved quizzes, reports, exports and socket messages. Test old data and defaults when extending a format. Explicitly check which fields reach players before reveal, including after a reconnect.

## Code quality

The key words MUST, MUST NOT, SHOULD and MAY in this section are to be interpreted as described in [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119).

- The [fallow](https://github.com/fallow-rs/fallow) health score MUST stay at or above 90. Aim for a score above 95. Scores from 90 through 95 pass the score check. Functions MUST be 60 lines or fewer, including in tests. `npm run quality` enforces both checks. It leaves out the penalty for files that change often, which a plain `fallow health` includes.
- Every import MUST stay within its layer, and there MUST be no circular import at run time. `npm run quality` enforces both. `.fallowrc.json` holds the layers and `scripts/layers.json` what the rules must not import:

  | Layer | Files in `src/` | May import |
  | --- | --- | --- |
  | Rules | Every `.ts` file that no other layer names | Only rules. Not React, Socket.IO, Express or modules of Node.js |
  | Server | The files under `server`, such as `store.ts` and `game.ts` | Server and rules |
  | Browser | Every `.tsx` file, and the files under `browser`, such as `download.ts` | Browser and rules. From the server only types |

- A new `.ts` file belongs to the rules. Name it under `server` or `browser` only when that is where it runs, never to silence the check. The check follows imports, so it does not notice a rule that uses `document` or `fetch`.
- `npm run lint` MUST pass. [oxlint](https://oxc.rs) checks `src/` with the few rules in `.oxlintrc.json`, above all for errors that disappear in an empty `catch` and for promises that nobody waits for. It takes a second, so run it for every change in `src/`.
- Write `void` before a promise only when it handles its own errors. An empty `catch` MUST say in a comment why the error does not matter.
- Keep the rules of oxlint few. Add one only after a mistake that it would have found.
- You SHOULD run `npm run quality` for larger changes, such as a new module, a refactoring or a feature that touches several files. You MAY skip it for small ones.
- Branch pushes and pull requests run these checks. Fix failures before merging.
- You MUST NOT raise the score by excluding files, suppressing findings or splitting code that belongs together. A standalone script that nothing imports SHOULD be listed under `entry` in `.fallowrc.json`.
- You SHOULD check each finding before acting on it. Fallow estimates test coverage from imports, so it can call tested code untested.
- When you split a large function, the rules in it SHOULD move to a pure module with unit tests.

### Dependencies

Every dependency MUST be on its latest stable version. Check this before each pull request and before a release. Put updates in a separate commit.

| Where | How to check and update |
| --- | --- |
| `package.json` and `package-lock.json` | `npm outdated` MUST print nothing. Raise a new major version by hand, then run `npm update` to refresh indirect packages. `oxlint-tsgolint` follows the version of TypeScript, so raise them together |
| `.github/workflows/` | Compare the major version of each `uses:` line with `git ls-remote --tags https://github.com/<owner>/<action>` |
| `scripts/quality.ts` | `npm view fallow version` |
| `test/ephyra/` and `ephyra-cli` in `properties.yml` | `cargo update --manifest-path test/ephyra/Cargo.toml`, and `cargo search` for the pinned versions |

- You MUST read the release notes of a new major version and run `npm test` after updating. A browser test covers what types and unit tests miss.
- If the latest version breaks the app, keep the newest one that works and give the reason in the pull request.
- `npm audit --omit=dev` MUST report no vulnerabilities, because those packages reach the host. You SHOULD NOT force an indirect package outside the range that its parent accepts.
- Node.js is the exception. CI runs the oldest version that hosts may use, and raising it is a MAJOR release.

## Maintaining a growing game

- Keep changes small enough to review and revert independently. Group code by responsibility. When a screen grows a distinct feature, give that feature a focused component or module with a narrow interface. Keep shared rules independent of React, Socket.IO and SQLite. Avoid circular imports.
- For a new question type or scoring rule, check the editor, validation, import/export, live play, reconnect, reveal, practice, assignments and reports. Record which paths apply and test them. Give it an entry in `src/kinds.ts` first. Use exhaustive TypeScript checks for decisions that must handle every question type.
- Prefer additive changes with defaults for existing data. If a migration is needed, test it on a fixture from the old version, verify reopening and document recovery or rollback before release. Never use a host's real data for these tests.
- Before adding a dependency, check whether existing tools suffice. Consider offline operation, bundle size, maintenance and licensing. Keep the lockfile and packaged notices current.
- Update affected tests and documentation with the change. Explain non-obvious constraints where they matter and update this project map when responsibilities move.

## Setup and project map

Use Node.js 24 or newer. From the repository root, run `npm ci`, `npm run build`, then `npm start`. Open the printed host URL. Rebuild after client changes because the server serves compiled assets.

- `src/app.tsx` contains the host library, study modes and reports. `src/standings.ts` formats standings and answers for CSV export. `src/Editor.tsx` and `src/editor.css` implement quiz editing. `src/QuestionPicker.tsx` copies questions from other quizzes and `src/spreadsheet.ts` reads pasted cells.
- `src/kinds.ts` says for every question type whether it has a key, comes with answers and is answered in writing. `src/scoring.ts` and `src/quizDraft.ts` read it, so never list types for these decisions anywhere else.
- `src/verdicts.ts` chooses the words of the reveal.
- `src/award.ts` works out the standings after a round, always from the standings before it, and what changes when a host approves a typed answer.
- `src/popular.ts` decides who wins a popular vote, and `src/closest.ts` who made the closest guess.
- `src/favorites.ts` combines everyone's favorites into the order of the room, and `src/Favorites.tsx` shows it.
- `src/ratings.ts` holds the rules of Rate several things, and `src/Ratings.tsx` and `src/ratings.css` show it. An answer has one number for each thing, 0 for one that was left out. Never read it as places of answers. `src/averages.ts` writes averages so that different ones look different.
- `src/ends.ts` holds the rules of Between two ends. An answer has a step from 0 to 10 for each thing, in the order of the question, so never read its numbers as places of answers. `src/Ends.tsx` and `src/ends.css` have the sliders of a phone and the lines of the room, and `src/EndsFields.tsx` the names of the ends in the editor.
- `src/mix.ts` changes the order of questions, of their answers and of votes without names. A game, an assignment and a practice each use one mixed copy from start to end. For the votes, `src/game.ts` passes in the draws of `node:crypto`, which `src/mix.ts` cannot import because phones load it.
- `src/teams.ts` scores teams beside the players, always from the rounds so far. No total of a team is kept anywhere. While the standings are secret, screens get `teamRoster`, which knows no scores. `src/Teams.tsx` and `src/teams.css` have everything that people see of teams, from the lobby to the report.
- `src/secrecy.ts` holds what the screens get while the standings are secret. `withoutAnswer` in `src/answers.ts` strips a question before its answer is out. Add every new field that gives something away to the matching one.
- `src/cards.ts` holds the rules of title cards, which stand between the questions and ask nothing. Count and number questions with it, never by their place in the quiz. `src/TitleCard.tsx` shows a card and `src/CardFields.tsx` edits it.
- `src/spot.ts` holds the rules of Find the spot. Positions are whole shares of the photo, and the key is a circle that knows the shape of its photo. `src/Spot.tsx` and `src/spot.css` point at a photo and show the marks, and `src/SpotFields.tsx` draws the circle.
- `src/meme.ts` holds the rules of memes, `src/Meme.tsx` and `src/meme.css` play them and `src/MemeFields.tsx` edits them. Pass a question through `withoutMeme` before it goes anywhere but the shared screen.
- `src/clip.ts` holds the rules of sound clips and `src/soundTags.ts` takes the title out of a file. `src/player.ts` plays one sound at a time, `src/Clip.tsx` has the buttons for the shared screen and for a device of one's own, and `src/ClipFields.tsx` with `src/clipFile.ts` adds a sound in the editor. In a live game, pass a question through `withoutClip` before it goes to a phone.
- `src/practice.ts` scores practice and counts streaks.
- `src/assignment.ts` ranks the people who answered an assignment and decides when its last date has passed. `src/Assignments.tsx` and `src/assignments.css` show both under **Connect**. What a phone gets must never hold the table.
- `src/music.ts` decides what the shared screen plays at each step, and `src/playMusic.ts` plays it.
- `src/notes.ts` divides open answers into pages and columns for the shared screen. `src/Notes.tsx` shows them, and `src/notes.css` follows its numbers. `src/Pages.tsx` has the arrows of every list with pages.
- `src/animals.ts` lists the animals that players can be, and `src/Critter.tsx` draws them beside a name.
- `src/text.ts` handles written text. Use `readAnswer` for grading and grouping typed answers. Nicknames and word clouds use `readAs` or `seenAs`.
- `src/words.ts` holds the rules of word clouds where a player sends several words, and `src/Words.tsx` the phone's fields and the editor's choice. Several words are one answer, a list of texts. One word alone stays a plain text. Pass a result through `shownResult` before it goes to a screen, so that hidden words stay on the host computer.
- `src/choices.ts` holds the rules for answers to choose from: the marks of the host, the taps of a player and the votes on a screen.
- `src/draft.ts` contains editor rules. `src/quizDraft.ts` builds questions and reads pasted text. `src/quiz.ts` validates quizzes and writes the JSON file, which the screen downloads, and the browser loads it only for host actions that need it. Keep saved quizzes and exports compatible with existing files.
- `src/game.ts`, `src/scoring.ts`, `src/Live.tsx`, `src/Board.tsx` and `src/Reveal.tsx` cover live play. `src/Cheers.tsx` draws cheers on phones and the shared screen. `src/Reader.tsx` reads questions aloud on the host computer. `src/HostTools.tsx` has the host's buttons beside the next question. Use `src/SteadyButton.tsx` for a button that can be busy or that takes the place of another one. It keeps the keyboard's place and ignores the second half of a double-click.
- `src/photoFile.ts` prepares photos for a quiz. Show them with `src/Picture.tsx`, which keeps a GIF still for those who want less motion and does not compile without an `alt`. `src/Cover.tsx` shows the cover of a quiz, which is its `image`.
- `src/server.ts` serves the app and its connections. `src/api.ts` has one function per API action and decides which ones need host access. The library lists quizzes without photos. Ask for one with `quiz` when its questions are needed, because all photos together can hold up a running game. `src/store.ts` handles persistence, `src/network.ts` finds the host's addresses, `src/qr.ts` draws the QR code in a file that phones never load and `src/generate.ts` talks to the local AI. `src/submissions.ts` stores assignments with their attempts and last date, and protects retries. Use a temporary `QUIZ_DIR` for server tests. Keep real quizzes, photos, reports, PINs and pairing links out of fixtures and screenshots.

## Verification

Cover every scenario affected by a change with automated tests committed to the repository. Do not use manual testing or require manual sign-off. Before implementation, list the expected outcomes for normal use, boundary cases, invalid input, failures, recovery and interactions with existing features. Map each applicable outcome to a new or existing test and make sure it runs in CI.

For device, network and platform behavior, use automated browser sessions, network simulations and native CI runners. If a scenario cannot run, report it as unverified, explain the gap and identify the automation needed. Never count a simulated check as proof of physical device or venue behavior.

Run the relevant checks from the repository root. Browser tests use Playwright with Google Chrome. Tests that launch the server need permission to listen on local ports.

| Check | Command |
| --- | --- |
| Type checking and build | `npm run build` |
| Hidden errors and forgotten promises in `src/` | `npm run lint` |
| Fast unit tests without a browser, database or server | `npm run test:unit` |
| Build, game, server and storage integration | `npm run test:integration` |
| Weekly mutation analysis of pure modules, not for every change | `npm run test:mutation` |
| Weekly property tests with Ephyra, not for every change (needs Rust) | `npm run test:properties` |
| Quiz validation and imports | `node --test test/editor.test.ts` |
| Library and editing flows after building | `node --test test/library.test.ts test/collaboration.test.ts` |
| Mobile editor, pictures and export | `node test/editor.browser.mjs` |
| Phones with the engine of Safari or Firefox, after `npx playwright install webkit firefox` | `npm run test:phones -- webkit` |
| Full suite | `npm test` |
| Native launcher on the current OS | `npm run package` on Linux, then `node test/launcher.mjs` with that ZIP in `release/` on the target OS |
| Packaged release and multiplayer rehearsal | `npm run package` then `npm run verify:release` |

Include new unit test files in the `test:unit` script. Use `*.test.ts` names so the full suite also discovers them.

When Ephyra reports a failure, triage it as [test/ephyra/README.md](test/ephyra/README.md) describes, then add a [regression test](#regression-tests) with the smallest failing input before fixing the code. Try that input on an unchanged `main` first, to tell an old bug from one that your change caused. When you add a rule, a question type, a message or a saved field, extend the matching property and model, and run that property once.

Run units after each change and integration checks for pull requests. Review the weekly mutation report for missing behavior checks. Treat 85% as a goal. Run the browser and multiplayer rehearsal before releases.

For UI changes, check phone and desktop layouts. For edits to saved data, verify that saving, reloading and reopening preserve the intended changes and leave the original intact when copying. Report failures, skipped checks and simulated devices explicitly. Compare unexpected failures with the unchanged revision before attributing a cause.

## Documentation and releases

`README.md` is there to highlight every feature. Keep the list complete and the tone inviting, and only promise what the app does. Limits and details belong in `docs/guide.md`. Describe Quiz Night on its own terms in documentation, issues and pull requests, without naming other quiz products or comparing it with them. Update `README.md`, `docs/guide.md` and affected images in `docs/screens/` when the visible workflow changes. Capture them from the built app with `npm run screens`, which uses sample data. Extend `scripts/screens.mjs` for a new picture. It captures every picture again, so commit only those that your change affects. The pictures of practice, flashcards and an assignment on a phone are not in it yet. See [development and testing](docs/guide.md#development-and-testing) for LAN checks and release prerequisites. Keep generated `dist/`, `release/`, dependencies and local databases out of Git.

### Versions and releases

Versions follow [Semantic Versioning](https://semver.org/), written `MAJOR.MINOR.PATCH`. A release changes one number by one step and resets the numbers after it. Choose by what a host notices, not by the size of the change.

| Raise | When | Example |
| --- | --- | --- |
| MAJOR | A host has to act, or something that worked stops working | Saved quizzes, exports or reports need a manual step, or a newer Node.js is required |
| MINOR | Something new, and everything from before still works | A question type, an export or a setting |
| PATCH | Only fixes | A wrong score or a lost photo |

- Do not raise the version in every pull request. Add a line to `CHANGELOG.md` under `## Unreleased` when a host would notice the change. Tests, refactoring and CI need no line.
- To release, open a pull request that renames `## Unreleased` to the new version and date, and run `npm version <major|minor|patch> --no-git-tag-version`.
- After it is merged, tag that commit on `main` as `v` and the version. The tag starts the release rehearsal, including the Mac launcher. Share its ZIP only when every job is green. Then link to it from `README.md`, which says that there is no ready-made download.
- Never move or reuse a tag. Release a new patch instead.
- `test/version.test.ts` checks that the files, the changelog and the tag agree.
