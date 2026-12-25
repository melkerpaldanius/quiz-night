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

**Play together**

- Join with a QR code or a six-digit PIN. There is no app or account.
- Play offline over your own Wi-Fi or hotspot. Tested with 1 to 100 simulated players.
- Many [question types](#question-types), from quick choices to word clouds and popular votes.
- Latecomers can join while a game is running.
- Every question has its own timer, and the host can reveal the answer early. Picture rounds wait until the screens have loaded.
- Phones give private feedback, then the shared screen reveals the answer to everyone.
- Faster answers earn more points. Streaks, speed awards and places gained are celebrated.
- The leaderboard moves after every round, ties share a place and the evening ends with a podium. Large rooms get several pages, and each phone opens on its own.
- Optional memes: a photo with a speech bubble moves across the shared screen when the results are up.
- Music that you can mute, and a mascot that reacts to the results.
- A phone that drops out can reload and carry on with its name, score and vote. A host who closes the tab can resume the game.

**Create quizzes**

- Start with seven ready-made quizzes and 110 questions, or build your own with up to 100 questions.
- Add photos to questions and answers. Click, drop or paste them. Large photos are scaled down for you.
- Choose a color theme, music and timers. Set one timer for all questions at once.
- Duplicate a quiz or a question, move questions and switch question type without starting over.
- Paste questions as text, or copy, import and export a quiz with its pictures.
- Draft questions with an optional AI that runs on your own computer.
- The editor points to the first field that needs fixing, and warns you when someone else has changed the same quiz.

**Play in other ways**

- Practice alone with immediate feedback, or study with flashcards.
- Share a self-paced assignment with a QR code, collect the answers as reports and close it when you are done.

**Host with confidence**

- Test the Wi-Fi with one phone before the guests arrive, or rehearse with the enclosed worksheet.
- Pair a second device as co-host with a private code that works once.
- Review every round and answer in Reports, and download the standings as a CSV file.
- Quizzes, photos and reports stay on your computer. Use a trusted private network, and see [network and saved data](docs/guide.md#network-and-saved-data) for where files are kept and how to back them up.
- Screens respect the setting for reduced motion.
- Runs on macOS, Windows and Linux. A ZIP with launchers for macOS and Windows makes it easy to share.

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

## Compared with Kahoot! and Mentimeter

Checked on 25 December 2026. Each answer about another product links to the official page it comes from. "Not verified" means that we found no official answer. Plans change, so follow the link before you decide.

| Feature | Quiz Night | Kahoot! for personal use | Mentimeter |
| --- | --- | --- | --- |
| Cost | Free and open source | [Free and paid plans][k-plans] | [Free and paid plans][m-plans] |
| Players on the free plan | No set limit, tested with 100 simulated players | [Up to 10][k-go] | [50 a month, or no limit but limited results on newer accounts][m-free] |
| Live game without internet | Yes | [No][k-host] | [No][m-needs] |
| Players in other places | No, everyone shares a network | [Yes][k-apps] | [Yes][m-remote] |
| Join without an account | Yes | [Yes][k-apps] | [Yes][m-features] |
| One correct answer | Yes | [Yes][k-plans] | [Yes][m-quiz] |
| Several correct answers | Yes | [Paid, from Bronze][k-plans] | [Yes][m-quiz] |
| Typed answer | Yes, one accepted answer | [Paid, from Gold][k-plans] | [Yes, several accepted answers][m-quiz] |
| Correct order, for points | Yes | [Paid, from Bronze][k-plans] | [No][m-types] |
| Number, for points | Yes, the exact number | [Paid, from Gold][k-plans] | [No, only without points][m-types] |
| Popular vote, for points | Yes | Not verified | Not verified |
| Poll | Yes | [Paid, from Bronze][k-plans] | [Yes][m-types] |
| Rating or scale | Yes | [Paid, from Silver][k-plans] | [Yes][m-types] |
| Word cloud | Yes | [Paid, from Silver][k-plans] | [Yes][m-types] |
| Open text answers | No | [Paid, from Gold][k-plans] | [Yes][m-types] |
| Pin on an image | No | [Paid, from Silver][k-plans] | [Yes][m-types] |
| Audience Q&A | No | [Paid, included in Gold][k-go] | [Yes][m-types] |
| More points for speed | Yes | [Yes][k-points] | [Yes, optional][m-quiz] |
| Double points | No | [Yes][k-double] | Not verified |
| Teams | No | [Yes, limit depends on plan][k-plans] | Not verified |
| Music | Yes | [Yes][k-plans] | [Yes][m-music] |
| Memes on the shared screen | Yes | Not verified | Not verified |
| Quiz in your own time | Yes | [Yes][k-plans] | [No, quizzes are live only][m-quiz] |
| Download results | Yes, standings as CSV | [Paid, from Bronze][k-plans] | [Paid, from Basic][m-quiz] |
| Questions drafted by AI | Yes, on your own computer with Ollama | [Yes, limit depends on plan][k-plans] | [Yes][m-ai] |

In short, Quiz Night suits a room full of friends on the same Wi-Fi. Choose one of the others for teams, remote players or presentations. Schools and companies have other Kahoot! plans. Quiz Night is not affiliated with either product.

[k-plans]: https://kahoot.com/register/kahoot-study-pricing/
[k-go]: https://kahoot.com/kahoot-go/
[k-host]: https://support.kahoot.com/hc/en-us/articles/360039422694-How-to-host-a-live-kahoot
[k-apps]: https://support.kahoot.com/hc/en-us/articles/115016045047-Intro-to-Kahoot-mobile-apps
[k-points]: https://support.kahoot.com/hc/en-us/articles/39818967108627-Accuracy-experience-How-to-host-a-kahoot
[k-double]: https://support.kahoot.com/hc/en-us/articles/360055064374-How-to-let-Kahoot-participants-choose-more-than-one-answer
[m-plans]: https://www.mentimeter.com/plans
[m-free]: https://help.mentimeter.com/en/articles/1258367-what-is-included-in-the-free-account
[m-needs]: https://www.mentimeter.com/requirements
[m-remote]: https://help.mentimeter.com/en/articles/3810352-how-to-use-mentimeter-in-a-remote-session
[m-features]: https://www.mentimeter.com/features
[m-quiz]: https://help.mentimeter.com/en/articles/410463-how-to-create-a-quiz-competition
[m-types]: https://help.mentimeter.com/en/articles/6385783-what-s-the-difference-between-quiz-slides-and-question-slides
[m-music]: https://help.mentimeter.com/en/articles/4522355-can-i-add-audio-to-my-menti
[m-ai]: https://www.mentimeter.com/features/ai-quiz-generator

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
