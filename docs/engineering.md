# Quiz Night engineering guide

## Fixtures and regression tests

The [development guide](guide.md#development-and-testing) lists setup, test commands, LAN prerequisites and
the settings matrix. Use the actual scripts and workflow logs for the current revision.

| Area | Preferred fixture |
| --- | --- |
| Scoring, validation, drafts, text and CSV | Unit test of the pure module. Cover omissions and partially applied changes as well as incorrect results. |
| Saved quizzes, photos and reports | Temporary `Store`, as in [photo storage tests](../test/photo-storage.test.ts). For copies, exercise saving, reloading and reopening, and check that the original is intact. |
| Live rules, voting, phases and reconnects | [Room fixture](../test/room.ts) and `games()`, as in [game rules tests](../test/game-rules.test.ts). Use sockets when networking matters. For phase duration use `timings: "real"` and wait with `untilPhase` or `untilPhaseEnds`. |
| HTTP and host access | [Server tests](../test/server.test.ts) and [access tests](../test/access.test.ts). Extend the access lists for every new API action and host message. Use a temporary `QUIZ_DIR` and an isolated port. |
| Assignment standings, deadline and idempotent retry | [Assignment integration tests](../test/assignments.test.ts). Inject a clock into `launch()`. |
| Screen state, wording, layout or outgoing UI action | [Stage fixture](../test/stage.ts) with controlled state. Use [evening fixture](../test/evening.ts) for real server-to-browser flows and extend an existing flow where practical. |
| Phone compatibility | [Phone scenario](../test/phones.browser.ts) for each question type. Install WebKit and Firefox with Playwright and run `npm run test:phones -- webkit` and `npm run test:phones -- firefox`. |
| Settings interactions | [Settings fixtures](../test/settings.ts) and [integration tests](../test/settings.test.ts). Maintain pair and risk-based triple coverage for PRs and exhaustive valid combinations for the weekly run. |

Isolate each test's temporary folders, server port and browser context. Delay a request to reproduce timing
failures and wait for its resulting state, such as text from the new response. Keep a Playwright route
installed until the event under test has been observed. Where the fix is tracked separately, a deliberately
deferred regression can use `{ todo: true }` with the issue reference. Remove it and observe the expected
failure before fixing it. For CI failures, first read logs and annotations, and check if the relevant steps
started. Repeat a fixed flaky test under the same conditions. If behavior intentionally changes, update the
affected regression and guide together.

[Ephyra's guide](../test/ephyra/README.md) describes the seed, shrinking and focused replay. It covers rules
such as scoring, validation, import, event ordering, versions and storage. Stryker runs the unit suite on
the pure modules named in [its configuration](../stryker.config.json). The weekly HTML/JSON artifact is
useful for reviewing meaningful survivors. The application behavior tests cover server, game and store
behavior, and Ephyra complements that coverage. Inspect individual Fallow findings before changing code. It
infers coverage from imports. Standalone scripts can be proper entry points in
[the Fallow configuration](../.fallowrc.json). Keep the lint list focused on known errors.

## Where behavior belongs

- [Question kinds](../src/kinds.ts) is the source for whether a kind has a key, offers answers or accepts
  typed input. [Title cards](../src/cards.ts) are excluded from question counts and numbering. Ratings use
  one value per item and zero for omissions. Between two ends uses ordered steps from 0 to 10. Several words
  form a single answer represented by a list, and one word stays text. Treat these values according to the
  type's own model.
- [Text normalization](../src/text.ts) supplies `readAnswer` for grading and grouping typed answers and
  `readAs` or `seenAs` for nicknames and word clouds. [Mixing](../src/mix.ts) keeps one mixed copy for a
  whole game, practice or assignment. The server supplies randomness to shared rules.
  [Awards](../src/award.ts) use standings before the round, and [team totals](../src/teams.ts) are derived
  from rounds to date.
- [Live state](../src/game.ts) uses `withoutAnswer` before reveal, `withoutMeme` outside the shared screen's
  live presentation, `withoutClip` for live phones, and `shownResult` to filter hidden text. Use
  [secrecy rules](../src/secrecy.ts) and a score-free roster while standings are hidden.
  [Assignments](../src/assignment.ts) expose no standings table to phones. Keep the library list small and
  load full quizzes and photos on demand through [the API](../src/api.ts).
- Use [Picture](../src/Picture.tsx) to show photos with accessible alternatives and to respect
  reduced-motion preferences for GIFs. Use [SteadyButton](../src/SteadyButton.tsx) for actions that are busy
  or replace another control, preserving keyboard focus and guarding double clicks. Keep rules and UI
  separate. When extracting a rule, capture the existing behavior first and keep the extraction separately
  reviewable.

## Checking a pull request

Read the PR's current head and merge status and fetch remote `main`. Actions can display the same head SHA
for two different events. Use the event, job steps and checkout SHA to distinguish lightweight
`branch checks` from PR or main `checks` with integration and to identify the test merge base. For a PR run,
the default checkout is GitHub's synthetic merge ref. A push checks out the corresponding branch.
Verify the independent `source-tests` and `zip-rehearsal` results under `Release rehearsal`, its required
`rehearse` verdict and the Windows launcher. Every PR and push to `main` runs the full rehearsal. A manual
run can show steps executed on a branch revision. GitHub evaluates its own eligible events for rulesets.

When an authorized merge has completed, use GitHub's merged commit and compare its change to the reviewed
PR. After squash or rebase merge, verify the resulting diff and behavior against the former base and fetch
main's CI results. Before authorized branch cleanup, check for work pushed after the PR head you reviewed.

For CI changes, compare queue and run times on representative PR and main runs for the same coverage.
Compute the critical path across jobs. Balance shards with observed times and reuse compatible artifacts
from the same commit only. Keep the scenarios that supplied coverage. If a run failed before tests started,
an authorized retry can supply evidence without classifying the original result as passing.

## Dependencies

Run `npm outdated` to review direct npm updates and inspect indirect changes in the lockfile. Review action
releases for workflow `uses:` references, the Fallow version in [quality.ts](../scripts/quality.ts), and the
Rust crates and matching Ephyra CLI pin in [the workflow](../.github/workflows/properties.yml). An update
command belongs in a dependency change. Review the release notes before a major upgrade and keep TypeScript
and `oxlint-tsgolint` compatible. Prefer updating a transitive package through its parent dependency's
supported range. Use separate GitHub update PRs or a maintenance session if an update is unrelated.

## Release procedure

1. Prepare an authorized release PR. Rename `## Unreleased` to `## <version> - <YYYY-MM-DD>` and run
   `npm version <major|minor|patch> --no-git-tag-version`. [Version tests](../test/version.test.ts) check
   package metadata and the newest changelog entry, and check the tag on tag runs.
2. After authorized merge, check the resulting commit and expected CI on remote `main`. Create the
   authorized version tag on that exact commit. Use the tag run's `quiz-night` artifact for distribution,
   after checking the actual source, packaging, 20-session rehearsal and native Windows and macOS launcher
   steps completed successfully.
3. When a runner was never acquired, use the job annotations to distinguish an infrastructure failure from a
   failed launcher. An authorized targeted rerun may provide the missing proof for the same tag. Keep the
   release blocked until all required evidence for that tag and artifact is present.
4. After publication, update the download link and remove obsolete text about ZIP availability.
   For [sample-data screenshots](guide.md#development-and-testing), `npm run screens` regenerates the
   sample set. Keep only the affected image edits. If a screen lacks a capture, add it to
   [the screenshot script](../scripts/screens.mjs).

Native launcher checks verify the archive on their respective operating systems. Browser sessions simulate
mobile viewports. LAN checks can exercise the advertised address and QR flow on the test network. Physical
phones, browser installations, venue networks and real assistive technology remain separate evidence. The
host's manual event worksheet is for event preparation. Automated tests provide engineering acceptance
evidence.
