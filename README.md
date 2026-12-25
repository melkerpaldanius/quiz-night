# Quiz Night

Host a quiz on your laptop or TV. Friends scan a QR code and play on their phones over the same Wi-Fi. No accounts or internet needed after setup.

![Quiz Night library with Around the world selected and controls to start, edit or duplicate the quiz.](docs/screens/library.png)

## Run from source

Install [Node.js 24 or newer](https://nodejs.org/), then run these commands in the project folder.

```sh
npm ci
npm run build
npm start
```

Open the address printed in your terminal. Pick a quiz, select **Start game** and share the QR code. Once everyone joins, press **Start quiz**. Playing alone? Choose **Practice**.

Got the packaged **Quiz Night.zip**? Follow [Start here](START%20HERE.txt) instead.

![The owl reveals the correct choices on the shared screen while a player sees their own score on a phone.](docs/screens/reveal.png)

## Features

- **Play together.** Friends join with a QR code or PIN. There is no app to install. Tested with 1 to 100 simulated players.
- **Suspenseful reveals.** Phones give private feedback, then the shared screen reveals the answer. Speed awards, streaks, a moving leaderboard and a podium keep it lively.
- **Reconnects.** A phone that drops out can reload and carry on with its name, score and vote.
- **Ready to play.** Seven starter quizzes hold 110 questions.
- **Your own quizzes.** Add photos, timers, a color theme and music. Duplicate, paste, import and export quizzes, or draft questions with an optional local AI.
- **Play alone.** Use practice, flashcards or a self-paced assignment that you share with a QR code.
- **Reports.** Review every round afterwards and download the standings as a CSV file.
- **Memes.** If you like, a photo with a speech bubble moves across the shared screen when the results are up.
- **Co-host.** Pair a second device to help run the evening.

## Question types

| Type | What players do | Points |
| --- | --- | --- |
| **Single choice** | Pick the correct answer out of two to four | 500–1,000 |
| **Multiple select** | Pick every correct answer and nothing else | 500–1,000 |
| **True or false** | Decide whether a statement is true | 500–1,000 |
| **Picture choice** | Pick the correct photo | 500–1,000 |
| **Text** | Type the answer. Capitals do not matter | 500–1,000 |
| **Number** | Type the exact number | 500–1,000 |
| **Ordering** | Put the answers in the right order | 500–1,000 |
| **Popular vote** | Vote for the answer that most people will pick. Ties all win. Live games only | 1,000 |
| **Poll** | Vote and compare opinions | None |
| **Anonymous poll** | Vote without names. Live games only | None |
| **Rating** | Give 1 to 5 | None |
| **Word cloud** | Send a word or short phrase | None |

Faster correct answers earn more points in a live game. Practice and assignments give 1,000 points per correct answer. See [what players see](docs/guide.md#what-players-see) for the details.

## Make a quiz your own

Pick a starter quiz and select **Duplicate quiz**. Give the copy a title, then use **Duplicate question** to reuse a question's answers and photos. To set the same timer for every current question, enter the seconds and select **Apply to all**.

Select **Save quiz** to add the copy to your library. If a question is incomplete, the editor opens it and highlights the field to fix. Your other edits stay in the draft.

## Screenshots

Expand a section to see each screen. QR codes are examples and game PINs are hidden.

<details>
<summary><strong>Connect devices and rehearse</strong></summary>

| Test Wi-Fi | Pair a co-host |
| --- | --- |
| ![Connect page with a Wi-Fi test, co-host invitation and assignment controls](docs/screens/connect.png) | ![Co-host pairing screen showing a demonstration QR code](docs/screens/pair.png) |

![Offline phone rehearsal worksheet with the group size selector and expected scores](docs/screens/guide.png)

</details>

<details>
<summary><strong>Create and edit quizzes</strong></summary>

| New quiz | Question editor |
| --- | --- |
| ![New quiz with the first question ready for editing](docs/screens/create.png) | ![Question editor with Apply to all beside the timer and Duplicate question below the answers](docs/screens/editor.png) |

![Saving an incomplete quiz opens question 2 and highlights the missing answer](docs/screens/save-error.png)

| Import or paste | Local AI |
| --- | --- |
| ![Import panel with two pasted questions and starred correct choices](docs/screens/import.png) | ![Optional local AI panel with a topic ready for Ollama](docs/screens/generator.png) |

</details>

<details>
<summary><strong>Join and play</strong></summary>

| Join on a phone | Host lobby and waiting room |
| --- | --- |
| <img src="docs/screens/join.png" width="180" alt="Phone join screen with PIN and nickname fields"> | ![Host lobby with four players and a phone waiting for the host to start](docs/screens/lobby.png) |

![Host and phone views of a geography question with four lettered answers](docs/screens/question.png)

![Host and phone views of a popular vote, where the answer with the most votes wins 1,000 points](docs/screens/popular.png)

![An owl with a speech bubble moves across the results on the shared screen while the phone shows only the results](docs/screens/meme.png)

| Loading pictures | Picture question |
| --- | --- |
| ![Host waiting for one screen to finish downloading the pictures](docs/screens/loading.png) | ![The Quiz Night owl and four woodland animals on the host screen and a phone](docs/screens/pictures.png) |

| Private feedback | Answers locked |
| --- | --- |
| ![Correct and incorrect phone receipts with the answers hidden](docs/screens/right.png) | ![The owl waits for the shared reveal on the host screen and phone](docs/screens/suspense.png) |

</details>

<details>
<summary><strong>Scores and reports</strong></summary>

![Answer counts and leaderboard on the shared screen alongside a player's score and rank change](docs/screens/results.png)

![First, second and third place on the host and phone podiums](docs/screens/podium.png)

Open **Reports**, expand a game and choose **Download standings (CSV)** to save places, names and points for a spreadsheet. Individual answers stay out of the file.

![Reports page with tied places, the CSV download button and an expanded round](docs/screens/reports.png)

</details>

<details>
<summary><strong>Practice, flashcards and assignments</strong></summary>

| Practice | Final score |
| --- | --- |
| ![Practice mode awarding points after a correct answer](docs/screens/practice.png) | ![Practice completion screen showing the total score](docs/screens/complete.png) |

![Flashcard with the answer revealed](docs/screens/flashcards.png)

| Share a quiz | Answer and submit |
| --- | --- |
| ![Host sharing a self-paced assignment through the Connect page](docs/screens/assign.png) | ![Phone views of the first assignment question and the final submission receipt](docs/screens/assignment.png) |

</details>

## Quality and stability

A quiz night should not stop halfway. Every change is tested automatically, from single scoring rules to full games.

- **Unit, integration and browser tests** cover rules, saved data and screens. A release rehearsal plays 15 rounds with 20 simulated phones.
- **Property testing** with [Ephyra](https://github.com/datadog-labs/ephyra) generates thousands of quiz evenings every week and looks for one that breaks a rule.
- **Mutation testing** with [Stryker](https://stryker-mutator.io/) plants small faults every week to check that the tests notice them.
- **Code quality** is checked on every branch push and pull request. Run `npm run quality` locally to check both requirements. We require a [Fallow](https://github.com/fallow-rs/fallow) score of at least **90/100**. Our goal is **above 95/100**. Every measured function must be **60 lines or fewer**, including in tests.

See [development and testing](docs/guide.md#development-and-testing) for the commands.

[Hosting guide](docs/guide.md) · [Troubleshooting](docs/guide.md#troubleshooting) · [Development and testing](docs/guide.md#development-and-testing) · [MIT License](LICENSE)
