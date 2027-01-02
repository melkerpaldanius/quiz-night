# Changelog

Versions follow [Semantic Versioning](https://semver.org/). [AGENTS.md](AGENTS.md#versions-and-releases) explains what each number means for Quiz Night.

## Unreleased

- Show hosted players a scannable QR code and copyable direct join link.

- Clarify host email verification and password reset, and improve mobile sign-in layout.

- Add an optional, default-off hosted account verification and password recovery form.

- Add an experimental, default-off hosted account registration form for staging.

- Give live players neutral, actionable connection guidance.

- Let guests open the game PIN form from hosted host sign-in.

- Keep live answer correctness hidden on phones until the shared reveal.

- Add an optional 1–1,000 point speed scoring mode.
- Show when host sign-in is unavailable in the hosted reference.

### Fixed

- Share simultaneous hosted session checks and discard pending checks for the signed-out browser session.
- Reconnect a hosted host after its credentials are refreshed following a server disconnect.
- Open and submit hosted assignment links without a host credential.
- Open the host session immediately when a pairing link is used from a PIN page.
- Ask which format to use when pasted question blocks also form spreadsheet rows, so tabs, quotes and multiline cells import as intended.

- Show the final podium after the live report is saved. Retry an unconfirmed save without creating a duplicate.
- Start Quiz Night on the configured local port when Node.js is set to use an HTTP proxy.

### Documentation

- Explain how to invite remote players over a private VPN.

### Added

- Play a sound clip with a question on the shared screen, for a music round or a famous voice. Version 1.1.0 and earlier open such a quiz without its sounds, and saving it there leaves them out.
- Play in two to six teams with your own phones. Players choose their team in the lobby, and the average of its players counts. The teams stand first on the results, on the podium and in the report, and the standings file gets a column for them.
- Put title cards between the questions to introduce a round or a break, with a text and a photo. Earlier versions of Quiz Night cannot open a quiz with a title card.
- Open a moderated question box for guests to ask the host questions and support each other's questions.
- Ask the room to put its **Favorites in order**. The shared screen shows the combined order and how close it was, and each phone its player's own order beside it. Earlier versions cannot open a quiz with this question type.
- **Rate several things** in one question, such as the courses of a dinner. Players give each 1 to 5 and leave out what they did not try. The shared screen shows the averages, best first, and each phone its player’s own ratings beside them. Earlier versions cannot open a quiz with this question type.
- Ask where the room stands **Between two ends**, such as beach and mountains, with one to six things to place between them. The shared screen shows the average and a mark for every answer, and each phone its player's own marks beside them. Earlier versions cannot open a quiz with this question type.
- Combine standings from several reports and download per-game scores and totals as CSV.
- See who did best in an assignment. **Connect** has one table with everyone who answered, where the first attempt counts, and a CSV file of it.
- Set a last date for an assignment. After that, the page says that it is closed. Move or remove the date at any time.

- Let a question photo come into focus on the shared screen and phones as time runs down.
- Cheer from your phone on the results screen and podium. The host can turn cheers off.
- Turn on high contrast for live questions in a bright room.
- Choose a local voice to read questions and answer choices aloud on the shared screen.
- Hide a word on every screen and restore the whole word cloud with **Show all**.
- Let each player send up to three words to a word cloud, so that a small group fills it too. One word stays the default.
- Skip an open question without awarding points or breaking streaks.
- Let the game move on by itself, so that the host can play too.
- Play without a time limit. A question ends when everyone has answered, and every correct answer earns 1,000 points.
- Accept up to ten other spellings of a typed answer.
- Approve a typed answer afterwards, on the results. The points, places and report follow, and it can be undone until the next question.
- Let the closest guess win a number question.
- Golden questions, which are worth twice as much and announced by the owl.
- Keep the standings secret until the podium.
- Choose the same points for everyone, instead of more for faster answers.
- Paste questions straight from a spreadsheet.
- Up to six answers for choice questions, polls, popular votes and ordering. Earlier versions cannot open a quiz with more than four.
- Download every answer of a game or assignment as a CSV file.
- Suggest a fun nickname when someone joins.
- Ask an open question and show what everyone wrote as notes on the shared screen, with or without names. Earlier versions cannot open a quiz with one.
- Find the spot: ask players to point at the right place in a photo, such as a town on a map. The reveal shows every mark and the right spot. Earlier versions cannot open a quiz with one.
- Give a quiz a cover picture. It stands behind the title in the library and in the lobby.
- Quiet music in the lobby, and three tunes to choose from. Listen to them in the editor. Quizzes with music keep their tune.
- Pick one of twelve night animals when you join. It stands beside your name in the lobby, on the leaderboard, at the reveal, on the podium and in the report.
- Show the quiz in full screen.
- Pick questions from your other quizzes.
- End the evening after any question with a podium and a saved report.
- Remove a player from the lobby.
- Stop new players from joining, before or during a game.
- Play a quiz again with the questions and answers in a new order.
- Ask the local AI for questions in your language, at your difficulty, from your own text. Choose how many to request and review single choice, true or false and typed answers before adding them.

### Changed

- Small GIFs keep moving, and pictures with a see-through background keep it. Before, every photo became a still JPEG with a white background.
- The answers of an ordering question are mixed for the players. Tapping from top to bottom no longer gives full points.
- A name needs something to see, and names that differ only in extra spaces or invisible characters count as the same.
- Closing an assignment asks first, because its table goes with it. The reports stay.
- A game needs at least one player to start, also when the last one is removed at the same moment.
- Phones download a little less when they join, because only hosts fetch what draws the QR code.

### Fixed

- Count `Straße` and `STRASSE` as the same typed answer when grading or approving answers.
- Preserve plain-text questions when quotes and tabs make part of the paste look like spreadsheet cells.
- Hiding a word or an open answer no longer counts its author as having skipped the question.

- A double-click on **Next question** no longer closes the new question at once, and one on **Show podium** no longer closes the podium.
- Emoji and names written from right to left are no longer cut to pieces on the leaderboard.
- Updates no longer pull the page to the top while someone reads or scrolls, and the keyboard keeps its place after each button.
- **Start quiz** stays in view however many have joined and however long the title is.
- **End game** works even if the game moves on while the host decides.
- The library opens quickly and at any size, also with many large photos. Opening it during a game no longer delays answers or the clock.
- A library tab left open during an update can still use its editor and save its draft. Refresh the tab to use the faster library.
- Saving or deleting a quiz again after a lost reply no longer reports a conflict.
- A draft on the host computer can be saved after the server has restarted, and the browser asks before a reload would lose it.
- Going through the question types with the arrow keys no longer wipes the choices.
- A damaged report or assignment no longer keeps the whole library from opening.
- A name or answer cannot hide a formula behind a semicolon in a downloaded CSV file.
- The reveal fits a host's own phone without breaking words.
- A phone whose number keyboard has no minus sign, such as an iPhone, can answer below zero with the **±** button.
- The buttons on a co-host's phone cover less of the results when a question has a meme.
- Screen readers name the photos in practice, flashcards and assignments.

## 1.1.0 - 2026-12-25

### Added

- Popular vote, a question type without a correct answer. Everyone who picks the answer with the most votes earns 1,000 points, and tied answers all win.
- Memes. Give a question a photo and a quote that move across the shared screen when the results are up.
- Duplicate a quiz or a question, and set one timer for every question.
- Download the standings of a game or assignment as a CSV file.
- The editor opens the first incomplete question and highlights the field to fix.
- A woodland theme for the offline picture round in the phone test.

### Changed

- Typed answers ignore the style of quotes, apostrophes and dashes. Accents still count.
- Names that look the same count as the same nickname.
- Changing the question type keeps a compatible answer and asks for a decision when several are possible.

### Fixed

- A photo is complete when a save is retried after a full disk. Saving a quiz again repairs a photo that was cut off earlier.
- An answer typed with an iPhone's curly apostrophe is no longer wrong.
- Letters such as å, ä and ö match in either Unicode spelling, in answers, nicknames and word clouds.
- An imported photo with unusual encoding no longer causes a false version conflict.
- A lost reply no longer creates a second copy of a new quiz or a second report for an assignment.

## 1.0.0 - 2026-12-24

First version. Host a quiz on a laptop or TV while friends play on their phones over the same Wi-Fi.
