# Quiz Night guide

[Back to Quiz Night](../README.md)

[Run from source](#run-from-source) · [Use the ZIP](#use-the-zip) · [Host a game](#host-a-game) · [Create a quiz](#create-a-quiz) · [Other ways to play](#other-ways-to-play) · [Settings](#settings) · [Troubleshooting](#troubleshooting) · [Network and saved data](#network-and-saved-data) · [Development and testing](#development-and-testing)

## Run from source

Install [Node.js](https://nodejs.org/) **24 or newer**. If you downloaded the source ZIP from GitHub, extract it and open a terminal in the folder containing `package.json`. Run the following commands from the repository root.

```sh
npm ci
npm run build
npm start
```

Open the host URL printed in the terminal, usually [http://127.0.0.1:3000](http://127.0.0.1:3000). Keep the terminal open and the laptop awake. After editing the source, rebuild and restart.

**Try it solo** by opening **Library → Wild things → Practice**. For a group, [host a game](#host-a-game).

## Use the ZIP

If you have the packaged **Quiz Night.zip** with an `app/server.mjs` file, install Node.js 24 or newer on the host and extract the entire archive. The packaged app includes the compiled client and server. You can skip the npm commands.

| Host | Start from the extracted Quiz Night folder |
| --- | --- |
| macOS | Double-click **Start Quiz Night.command** |
| Windows | Double-click **Start Quiz Night.cmd** |
| Bash | Run `bash "Start Quiz Night.command"` |
| Manual | Run `node app/server.mjs` and open the printed URL |

The launchers open the host page in your default browser. See [START HERE.txt](../START%20HERE.txt) for the quick-start guide.

To make a ZIP for someone else, run `npm run package` from the repository after installing dependencies. This uses the system `zip` utility and writes `release/Quiz Night.zip`. The archive includes the starter quizzes, phone rehearsal and third-party notices. Your saved quizzes and reports stay on your computer. Export custom quizzes separately.

## Host a game

1. Connect the host computer and phones to the same trusted Wi-Fi or hotspot. Mirror the host screen to a TV if you like.
2. Open **Connect** and scan the test QR code on one phone. Check for **Connected to Quiz Night**.
3. In **Library**, pick a quiz and select **Start game**. To use a quiz again with friends who have played it, select **Mix the questions and answers** first. To play without a clock, select **No time limit**. Players scan the new lobby QR code and choose a nickname. **Suggest a name** fills in a fun one, and another tap gives a new one. Each player also gets a night animal by chance and can pick another of the twelve before joining. Several players can have the same animal, because the name is what tells them apart. A screen reader reads only the name. They can also type the displayed network address and enter the six-digit PIN.
4. To [play in teams](#playing-in-teams), choose how many under **Teams**. Select **Start quiz** once everyone has joined. At least one player is required. Picture rounds wait for screens to load before starting the timer. A sound clip is loaded by the shared screen only. Use **Start anyway** if a device gets stuck.
5. Let the timer expire or choose **Reveal answers** to close voting early. After the reveal, choose **Next question**.
6. After the last question, select **Show podium** to save the report. Select **Finish** to return to the library. Open **Reports** to review scores and responses.

**Players** can join until the podium. In the lobby, select a name and confirm to remove a player who joined twice, left or picked a silly name. The phone says that the host removed it and can join again, and the name is free straight away. Clear **New players can join**, in the lobby or during the game, to let nobody new in. Those who have already joined can always come back.

**To approve a typed answer**, select it on the shared screen while the results of a **Text** question are up. Everyone who typed the same gets the points that a right answer would have earned at that moment. Capitals and outer spaces do not matter. One approval covers both `Straße` and `STRASSE`. The standings, streaks, speed awards, phones and the report follow, as if the answer had been right from the start. Select it again to undo. You can do both until the next question or the podium. The approval counts for that question in this game. To accept a spelling every time, add it under **Also accept** in the editor.

**To play along as the host**, scan the code in the lobby with your own phone and join like everyone else. Your phone gets no more than the others do. Then choose how long the results stay up under **Next question**, from 5 to 60 seconds, and select **Start quiz**. The game can move on by itself from there to the podium, where it stops.

- A question ends a moment after everyone has answered. A phone that has lost its connection keeps its chance until the time is up, or for a minute in a game without a time limit. If it stays away for a whole question, or for a minute of one, the next ones do not wait for it until it is back.
- The shared screen counts down to the next question. **Pause** stops the countdown and **Continue** starts it again. **Next question** works at any time.
- A meme plays to its end first, even if that takes longer.
- If you approve a typed answer, the countdown starts over so that everyone can see the new standings. Select **Pause** first if the room needs to talk about it.
- Pictures get 20 seconds to load. After that the question starts anyway, so a phone that is stuck does not stop the evening.
- The countdown waits while no host screen is open, and starts again when one is back.
- The countdown also waits while you decide under **End game**.
- If the report cannot be saved, the game stops and waits. The shared screen says why.

On the results and podium screens, tap the heart, star or owl on your phone to cheer. Each player gets one cheer every half second. When five or more arrive together, the owl joins in. With reduced motion, the shared screen counts cheers instead. The host can select **Cheers on** in the lobby, during results or on the podium to switch them off for this game.

For a bright room, select **High contrast** (the half-filled circle) on the shared screen. Answers get solid colors and thicker borders. The host browser remembers your choice on this site. By default, the shared screen and each phone follow their own device’s contrast preference.

While voting is open, choose **Skip question** and confirm to discard its votes and move on. Points and streaks stay as they were before the question. The report marks the question as skipped. Skipping the last question opens the podium.

**End game** ends the evening early. While the results of a question are up, or a title card after one, choose **Show podium** to finish with the scores so far and save a report of the questions you played, or **Close without saving**. In the lobby or while a question is open, **End game** closes the game for everyone and saves nothing. If the quiz has music, the speaker button on the host screen mutes it. The full screen button shows the quiz in full screen until you select it again or press Esc. Browsers that cannot do that, such as Safari on an iPhone, have no such button. In a large room, use the arrows beside the standings to change page.
In the lobby or during a question, use **Read aloud** on the shared screen to pick a voice that speaks the language of your quiz. The list only appears when the browser offers a voice installed on that computer. Reading starts with the question and follows the choices in screen order. A picture without a caption gets its letter. The clock keeps running, so allow enough time or play without a time limit. Music pauses while the voice reads. The speaker button mutes both. Select **Off** to stop reading for the rest of the game. Phones stay silent.

**A question with a sound clip** plays it once on the shared screen when the question opens. The phones say **Listen to the shared screen** and stay silent. They are not sent the sound.

- Use **Play sound again**, **Stop sound** and the volume slider at the bottom of the shared screen. The browser remembers the volume. The speaker button at the top mutes the sound as well.
- One thing is heard at a time. The music is quiet while the sound plays, and **Read aloud** begins when it has ended. If you play it again in the middle of the reading, the voice starts over afterwards.
- The sound stops when the voting closes. On the results you can play it once more. The clock runs while it plays, so give the question enough time.
- It comes from the screen where someone has pressed **Start quiz** or **Next question**. A second host screen stays silent during the whole question, without music as well, until someone does that there or selects **Play sound**. If two screens play at the same time, mute one of them.
- After a reload, select **Resume game** and the sound starts from the beginning. If the browser holds it back, the shared screen says so and has a button that plays it.
- If a sound cannot be loaded or played, the question opens without it and the shared screen offers **Try again**.


To export results, open **Reports**, expand the game or assignment and choose **Download standings (CSV)**. The file contains place, player name and points in the displayed order, and the team if you [played in teams](#playing-in-teams). Tied players share a place. **Download answers (CSV)** has one row for each answer, with the question, player, answer, points and time in seconds. Several words from one player share a row, with a plus sign between them. Questions without points leave the points empty. The time is empty in older reports and when speed did not count. Anonymous polls and open answers without names say **Anonymous** and are sorted by answer, so neither file tells who gave which answer. If your spreadsheet puts everything in one column, import the file as UTF-8 with a comma delimiter. Names, questions and answers that could be interpreted as formulas are prefixed with an apostrophe.

In **Reports**, open **Compare reports**, select at least two reports and choose **Combine standings**. The table and its CSV give each player’s points per report, number of games and total. A dash in the table or a blank in the CSV means the player was absent. Use the same nickname each time. Capitals and differences in spacing are ignored. Longer quizzes can award more points. Select **Include assignments** to add assignment reports.

One live game runs at a time. Press **Ctrl+C** in the host terminal to stop the server. This ends unfinished games and revokes paired access. After a restart, pages that are open on the host computer go on by themselves, also with a draft in the editor. Paired devices have to pair again. Saved quizzes, assignments and reports survive a restart.

### Good to know

Select **Open question box** to collect questions from phones alongside the quiz. Each joined guest can ask up to three questions, with up to 180 characters each. Pair a private device under **Connect**, resume the game on that device, and use **Review questions** to approve or reject a submission. Phones only see approved questions and can support each other's questions once. The host can select **Show on shared screen** for an approved question, then **Hide question**. Closing the box stops new questions and clears the displayed question.

- One live game runs at a time. Everyone needs a route to the host over a trusted network, such as Wi-Fi or a [private VPN](#play-with-friends-elsewhere).
- A report is saved when you show the podium, after the last question or earlier with **End game**. Closing a game without the podium leaves no report.
- The app is in English. Questions and answers can be in any language.
- A quiz can hold up to 100 questions and 8 MB with its photos and sounds.
- The connection is not encrypted, so keep the game on a network you trust and off the public internet.
- Quizzes, photos, sounds and reports are kept on the host computer. See [network and saved data](#network-and-saved-data) for where, and how to back them up.

### What players see

The phone confirms the answer without revealing whether it was correct. It hides the player's pick and the answer key until voting closes and the shared reveal begins. Names that look the same count as the same nickname, whatever the capitals, the style of apostrophes and dashes, extra spaces or invisible characters. Ask everyone to stick to one nickname.

The reveal shows the right answer, how many people got it right, wrong or skipped it, and personal highlights for speed and streaks. Players move to their new leaderboard positions. Equal scores share a rank. If the standings are secret, the screens show the results of the question and each phone its player's own points for the round. Totals and places are not sent to any screen before the podium. The TV shows up to 20 players per page, and each phone opens on its player's page. Device settings for reduced motion are respected.

- **Scored questions** include single choice, multiple select, true/false, picture choice, text, number, ordering and find the spot. A correct live answer earns 500–1,000 points based on time remaining when the host receives it, or 1–1,000 with the wider speed setting. If the quiz gives the **Same points for everyone**, it earns 1,000 points at any time, and response times and speed awards are left out of the screens and the report. The lobby says which rule applies. Multiple select requires the exact set and ordering requires the exact sequence. The answers of an ordering question are mixed for each game, assignment and practice. Everyone in the room sees the same order, and it is never the right one. Typed answers ignore capitals, outer spaces and the style of quotes, apostrophes and dashes. Accents count, so `Malmo` does not match `Malmö` unless the host also accepts it, in the editor or on the results. In a number question, **±** changes the sign, because not every phone keyboard has a minus sign. Streaks and speed badges add no bonus points.
- **Find the spot** asks players to point at a place in a photo. Tap the photo to put down a mark, tap again or drag the mark to move it, and choose **Submit** when it is right. While a finger drags the mark, a lens shows the place enlarged. With a keyboard, the arrow keys place and move the mark, with Shift in larger steps. Everyone who points inside the circle is right. A mark on the edge counts, and it does not matter how close to the middle it is. The reveal shows the circle on the shared screen with a mark for each answer, without names. Each phone shows the circle and its player’s own mark. The report says who pointed where, in percent from the left and the top of the photo.
- **Popular votes** have no correct answer. Everyone who voted for the answer with the most votes earns 1,000 points. If answers tie for the most votes, all of them win. Speed does not count, and streaks stay as they are. The screens say that the most votes win, and the counts stay hidden until the reveal. With only two players, every vote wins.
- **Closest wins** is a choice for number questions. When voting closes, whoever is nearest to the right number earns 1,000 points. Equally near guesses all win, whether they are above or below it. Speed does not count, and streaks stay as they are. The phones say that the guess is in, not whether it was right. The reveal shows the right number, the winner and how far off the guess was.
- **Golden questions** are worth twice as much, whether the points come from speed, a popular vote or the closest guess. The owl announces one for a moment on the shared screen and the phones, before the question and its timer start. Practice and assignments count it twice too, and reports show the points that were given.
- **Open questions** include polls, anonymous polls, favorites in order, two ends, ratings of one or several things, word clouds and open answers. They award no points and preserve streaks. Anonymous polls omit names and shuffle responses. Small groups may still infer choices.
- **Favorites in order** asks everyone to put all the answers in order, with their favorite first. The reveal shows one order for the whole room. It goes by the average place that the players gave each answer, so an answer that many put second can beat one that a few put first. The average stands beside each answer and its bar gets longer the higher it is, so you can see how close it was. Answers with the same average are marked **shared** and share a place. Each phone also shows its player's own order. The answers are mixed for each game, assignment and practice, and everyone in the room sees the same order. Reports list what each player answered, and the order of the room when at least two did.
- **Rate several things** asks for 1 to 5 for each of two to six things, such as the courses of a dinner. A second tap on the same number takes it away. Players can leave out what they did not try, but they rate at least one thing before **Submit**. The reveal shows the average of each thing, best first. Things with the same average keep your order. Only those who rated a thing count in its average. The number of votes stands below the average when some of those who answered left that thing out, and a thing that nobody rated comes last with **No votes**. Averages have one decimal, or two if one would make different averages look the same. Each phone also shows its player’s own ratings. Everyone gets the things in your order, unless you [mix the quiz](#mixing-a-quiz). Reports list what each player gave, and the averages when at least two people answered.
- **Between two ends** asks where people stand between two extremes, such as beach and mountains. Each player puts every thing on one of eleven steps, from 0 at the left end to 10 at the right one, by dragging its mark, touching the line or using the arrow keys. A mark that nobody has touched is dashed, and **Submit** waits until all of them have a place. For the middle, touch the mark where it is. The results have a line for each thing, in the order of the quiz. A dot stands for each answer, without a name, and a diamond below the line for the average, with its number at the end. So a room that is split in two looks different from one that agrees on the middle. In a large room the dots overlap. Each phone also shows its player's own mark. The lines take the place of the leaderboard, because nobody gets points. The report has the same lines and says who chose which step.
- **Word clouds** take one word or short phrase of up to 40 characters from each player. Under the question in the editor, you can allow up to two or three. Players then add their words with Enter or **Add**, can take one back, and send them together with **Submit**. One word is enough. The same word twice from one player counts once, so the number beside a word tells how many players sent it. However many words someone sends, it is one answer in the count of who has answered. When the time runs out, words that were added go in by themselves. If you select **Reveal answers** first, words that were not submitted are lost.
- **Open answers** can have up to 180 characters. After the vote, the shared screen shows them all as notes in place of the leaderboard. When they do not fit together, the host turns the pages with the arrows. Phones list every note. In the editor, **Show names beside the answers** decides whether everyone sees who wrote what, and players are told before they write. Without names, the notes are shuffled, and neither the screens nor the report say who wrote them. If the standings are secret, phones leave the names out.
- On the results screen of a word cloud or open answers, a host can select a word or a note to hide every matching response on all screens. Other words from the same player stay. Players still count as having answered when their response is hidden. **Show all** brings the hidden text back. Words and notes appear before a host can hide them. The report and its answers CSV keep the original responses marked **(hidden)**.

### Mixing a quiz

**Mix the questions and answers** is beside **Start game** and is off until you select it. That game then uses a new order for the questions, and for the answers of single choice, multiple select, picture choice, polls and popular votes, and for the things to rate or to place between two ends. Right answers, photos and memes move along. The two ends never change sides. True or false keeps its order. Title cards stay in place, and each round is mixed by itself. Leave it off if an answer depends on its place, such as “All of the above” or a list of years. The saved quiz never changes, and practice and assignments keep its order. The answers of an ordering question and of favorites in order are always mixed, whatever you select.

### Playing in teams

Couples, tables, or the bride's side against the groom's. There are two ways to do it.

**Everyone on their own phone.** Turn on **Teams** in the lobby and choose how many, from two to six. Each player then taps a team on their own phone, and can change until the quiz starts. The shared screen shows who is where, and who has no team yet. The teams are the Owls, Foxes, Bats, Badgers, Moths and Hedgehogs, in that order.

- After every question, a team gets the average of the points that its players earned in it. A small team can win against a large one, and an average can end between two whole points. The screens round it, and add decimals only if two teams would otherwise look level.
- The teams come first on the results and the podium. Select **Players** there to see everyone's own place and points, which count as they always do. Each phone shows the place and points of its team under its own.
- Whoever has not chosen when the quiz starts is put in the smallest team, and so is someone who joins later. Their phone shows which one. Someone who comes late counts from the first question they can answer, so the team loses nothing from the rounds before.
- Someone who leaves stays in the team, with no points for the questions they miss.
- Teams with the same average share a place. A team without players is not shown and cannot win.
- If you choose fewer teams, the players of a team that is gone choose again. After the start, the teams stay as they are.
- While the standings are secret, so are the scores of the teams. The phones show only the name of the team.
- The report lists the teams with all their players, followed by the players. **Download standings (CSV)** gets a **Team** column at the end. **Compare reports** adds up players, not teams.

**One phone per team.** Leave **Teams** off, and let each team join on one phone with the name of the team as its nickname. The team agrees on an answer together, and the leaderboard and the podium show one row for each team. This suits a table where not everyone has a phone.

### Playing without a time limit

Select **No time limit** beside **Start game** when a clock would shut someone out, such as those who read slowly or use a screen reader. It is off until you select it and applies to that game only. The timers in the quiz stay as they are.

- No screen shows a clock. A question ends a moment after everyone has answered. **Reveal answers** ends it at any time, for example when someone has left the table.
- Every correct answer earns 1,000 points, as with **Same points for everyone**. Response times and speed awards are left out. Golden questions, popular votes and **Closest wins** give what they always do.
- Someone who joins while a question is open gets to answer it.
- If everyone else has answered, a phone that has lost its connection gets a minute to come back. If it was gone before the question opened, as phones that fell asleep are, the minute starts then. After that the question ends without it. A question that nobody has answered stays open until you end it.
- The game can still move on by itself between the questions. Choose how long the results stay up under **Next question** in the lobby.

### Starter library

Seven quizzes include 110 questions. Each gives players 20 seconds to answer.

| Quiz | Questions | Topics |
| --- | ---: | --- |
| Around the world | 15 | Capitals, landmarks and geography |
| Wild things | 15 | Animals, habitats and surprising abilities |
| The tasting menu | 15 | Ingredients, cooking and food traditions |
| Out of this world | 15 | Planets, astronomy and space exploration |
| Music makers | 15 | Instruments, artists, composers and theory |
| Nordic neighbours | 15 | Nordic cities, traditions and languages |
| The big mix | 20 | Science, art, sports, literature and maths |

### Play with friends elsewhere

Friends on another internet connection can join over a private device-to-device VPN such as [Tailscale](https://tailscale.com/kb/1084/sharing). The other players can still use the local Wi-Fi link as usual.

1. Connect the host computer and each remote player's phone to the VPN. Share access to the host computer only with the invited players. If you manage VPN access rules, allow their devices to reach only the Quiz Night TCP port on the host. Keep port forwarding and public sharing off.
2. On the host, open **Connect** and note the port from the test address. Give the remote players the host's VPN IPv4 address with that port. For example, if the VPN app shows `100.64.10.20` and **Connect** shows port `3000`, use `http://100.64.10.20:3000`. Keep the host awake and allow Quiz Night through its firewall on the trusted VPN connection.
3. Start the quiz and send the remote players the VPN address with the current lobby PIN as `/?pin=123456`, replacing the digits with the actual PIN. They can also open the base address and enter the PIN themselves. Keep using the Wi-Fi QR code for people in the room.
4. Ask each remote player to join and wait for their nickname to appear in the lobby before starting. The phone shows the questions and results. If you want everyone to see the shared screen too, share it separately in your call.

Quiz Night serves plain HTTP inside the VPN. Keep host and pairing links private. When you finish, close the game and remove guest access to the host if it is no longer needed.

## Create a quiz

Select **Create quiz** to add questions, set timers, mark correct choices and choose a theme and music. Each quiz can contain 1–100 questions and up to 8 MB including encoded images and sounds.

- Choose **Cover** beside the theme to give the quiz a picture of its own. It stands behind the title in the library and fills the lobby on the shared screen, darkened so that the words can be read. Phones and assignments do without it, and **High contrast** hides it. It follows a copy and an export, and counts towards the 8 MB. Without a cover, the night sky stays.
- Select **Music** and choose between **Night owl**, **Moonlight** and **Fireflies**. **Listen** plays the tune once. It plays on the shared screen during the questions, and slower and quieter in the lobby. The reveal has sounds of its own, and the results are silent. Browsers play nothing before a click on the page, so after a reload the music starts with your first click.
- Choose a points setting beside the theme and music. The usual speed setting awards 500–1,000 points; the wider speed setting awards 1–1,000. **Same points for everyone** suits a room where children and grandparents play together. Choose **Standings secret until the podium** to keep everyone in the game to the end.
- Select **Edit quiz** in the library to change any quiz, including the ready-made ones. The bin deletes the selected quiz for good after you confirm. A deleted ready-made quiz does not come back, so choose **Export** first if you may want it again.
- Select **Duplicate quiz** in the library to edit a separate draft. Choose **Save quiz** to add it to the library or **Cancel** to leave the library unchanged.
- Choice questions, polls, popular votes, favorites in order, orderings and **Rate several things** have two to six answers. Version 1.1.0 and earlier cannot open a quiz with more than four, so keep to four if you share it with someone who has an older copy. Those versions cannot open a quiz with **Favorites in order** or **Rate several things** either.
- Switching between single choice, multiple select and picture choice keeps a compatible answer. If several correct answers become one, select the intended answer before saving. Poll choices and ordering positions never become a correct answer automatically. If you pass a type that cannot hold the choices, such as **Text** or true/false, they come back when you choose one that can, until you leave the question.
- Select **Golden question** beside the timer to make a question worth twice as much. It is there for every question that gives points.
- For a **Number** question, choose **Exact number** or **Closest wins**. With **Closest wins**, exponents above 100 are refused, such as `1e999`.
- For an **Ordering** question, type the answers in the right order. Players get them mixed.
- For **Find the spot**, add a question photo and click the right place in it. Drag the circle to move it, or use the arrow keys, and choose its size below the photo. It is at least a tenth of the photo’s longer side across, because a finger is wide. Another photo removes the circle, and the editor asks for a new one. A question has one circle, and its photo is always sharp from the start. Version 1.1.0 and earlier cannot open a quiz with such a question.
- For **Favorites in order**, enter two to six answers with text, photos or both. There is no right order to set. Switching between it, **Ordering** and **Poll** keeps the answers, but check the positions when you return to **Ordering**.
- For **Rate several things**, enter two to six things as answers, with text, photos or both, in the order that players should see them. Switching between it, **Poll** and **Favorites in order** keeps them.
- For **Between two ends**, write what stands at the left and at the right end, with up to 60 characters each, and one to six things with text, photos or both. There is no right place to set. The names of the ends belong to this type. If you pass another one on the way, they come back like the answers do. Version 1.1.0 and earlier cannot open a quiz with such a question.
- For a **Popular vote**, choose that question type and enter two to six answers. There is no answer to mark, because the room decides.
- For a **Text** question, write other spellings that are just as right under **Also accept**, one per line and up to ten. Each earns the same points as the main answer in live games, practice and assignments. The reveal, reports and flashcards show the main answer, and reports show what each player typed.
- Select **Duplicate question** to insert an editable copy immediately after the current question, including its photos, sound, answers and timer.
- Select **Add from another quiz** to copy questions from any other quiz in the library. Choose the quiz, tick the questions and add them after the current one. The copies bring their photos, sound, timer and meme, and the other quiz does not change. If they would make the quiz larger than 100 questions or 8 MB, none are added.
- To set a common timer, enter 5–300 whole seconds on one question, choose **Apply to all** and confirm. This updates the questions currently in the draft. You can still adjust individual timers before saving.
- Choose **Save quiz**. If the title is missing or a question is incomplete, the editor highlights the first field to fix. Correct it and save again. Keep the editor open until saving succeeds. If the reply gets lost, save again. The browser asks before a reload would lose your changes.

**Pictures** can go on the question, the answers or both. Click the photo button, drop an image onto it, or focus the button and paste. The editor accepts PNG, JPEG, GIF and WebP files up to 15 MB each and scales them down to a maximum edge of 1,200 pixels. Most become JPEGs.

- For a question photo, select **Show the photo step by step** to start with a blur. The shared screen and phones use the same timer. The photo is sharp for the last quarter and at the reveal, even if voting ends early. Devices set to reduce motion use four steps. Without a timer, including in practice, the photo starts sharp.
- A moving GIF of up to 1 MB is kept as it is. A larger one stands still, and the editor says so under the photo.
- A picture with a see-through background keeps it. On the dark shared screen, pictures in questions and answers get a white background so that a dark drawing stays visible. Memes do not.
- On a device set to reduce motion, a GIF stands still.

**Sound clips** can go on any question, but not on a title card. Select **Add sound clip** or drop a file on the button, and use **Play sound** to listen. The sound can be up to 1 MB as MP3, M4A, AAC, WAV or FLAC. These play in Chrome, Safari and Firefox. If a file is too large, broken or of another kind, the editor says so and the question stays as it was.

- 1 MB is about a minute of music as an MP3 at 128 kbit/s, but only six seconds as a WAV with the quality of a CD. Cut out the part you need in a sound editor first.
- A sound takes a third more room inside a quiz, so five of the largest fit. For a round of ten songs, use MP3 files of up to 30 seconds.
- The name of the file is not kept, and the title, artist and cover inside it are removed, so that they cannot give the answer away.
- In practice, flashcards and assignments the sound plays on that device when someone selects **Play sound**, never by itself. Reports have the same button.
- Export and import include the sound. Version 1.1.0 and earlier open the quiz without it.
- Only use sounds that you have the right to play.

**Memes** are optional. A picture with a speech bubble moves across the shared screen once the results of a question are up. Select **Add meme**, choose a photo and write a quote of up to 120 characters, or leave the quote empty to show only the picture. Choose **Glide past**, **Pop up** or **Bounce around**, and select **Play preview** to see it.

- A meme starts a moment after the results appear and plays once for 6 to 12 seconds, longer for a longer quote. It moves above the buttons, so you can choose **Next question** at any time. Select **Replay meme**, a round arrow on a phone, to show it again.
- Phones never receive it. The shared screen receives it at the reveal, so it cannot give the answer away.
- Questions without a meme work as before. A meme that you leave empty is ignored when you save.
- Practice, assignments and reports leave it out. Export and import include it.
- On a computer set to reduce motion, the picture and the quote stand still.
- A cut-out with a see-through background moves without a frame around it. Only use photos of people who are fine with it.

**Title cards** introduce a round or a break. Select **Add title card** to put one after the open question, and use **Move up** if it should come first. Write a heading and, if you like, a text of up to 300 characters and a photo.

- The shared screen shows the card. Phones show the heading and ask everyone to look up.
- The card stays up until you go on, also in a game that moves on by itself. A break lasts as long as you like.
- A title card gives no points and is not counted, so after a card, question 6 of 10 is still question 6 of 10. Reports leave it out.
- Practice, flashcards and assignments skip title cards.
- Copies, exports and imports keep them. In the editor, each card counts towards the limit of 100 questions.
- A quiz needs at least one question before it can start.
- Earlier versions of Quiz Night cannot open a quiz with a title card.

**Paste quiz** accepts exported JSON, rows from a spreadsheet or question blocks separated by blank lines. Mark each correct answer with a star. Try pasting these two questions.

```text
Which planet is closest to the Sun?
* Mercury
Mars
Venus

Which numbers are even?
* 2
3
* 4
```

You can also collect questions in a spreadsheet, select the rows and paste them. Put the question in the first column and two to six answers in the next ones, and mark each correct answer with a star. No heading row is needed.

| A | B | C | D | E |
| --- | --- | --- | --- | --- |
| Which planet is closest to the Sun? | \* Mercury | Mars | Venus | |
| Which numbers are even? | \* 2 | 3 | \* 4 | |

Several stars make a multiple select question. Empty cells at the end of a row and empty rows are ignored, and a line break inside a cell becomes a space. If a row cannot be used, the editor gives its number and what is wrong, and adds nothing.

If the same paste fits both formats, choose **Insert as text** to keep the separate lines as answers, or **Insert as spreadsheet** to keep each cell as one question or answer. The editor keeps the paste until you choose.

**Copy quiz** in the editor shows the quiz with its photos and sounds as selected text. Press ⌘C or Ctrl+C, then use **Paste quiz** in a new draft. **Export** downloads JSON including the pictures and sounds. Choose **Import or paste → Import quiz** to create a separate quiz. Importing inside an existing draft replaces its contents when saved.

**Local AI** drafts questions using Ollama on the host at `127.0.0.1:11434`. Install Ollama and download a text model first. Set `QUIZ_MODEL` to choose an installed model, or let the app select one.

Enter a topic (up to 500 characters), paste a source text (up to 10,000 characters), or do both. Choose 1–20 questions, the difficulty and a language. You can ask for true or false and typed answers alongside single choice. The True and False buttons stay in English.

Select **Generate**. The model may miss instructions or give fewer usable questions than requested. The editor skips malformed entries and shows how many came through. Check the marked answers against your source, tick the questions you want and select **Insert questions**. You can edit them before saving. If generation fails, check that Ollama is running with a local model and try a shorter request.

### Other ways to play

- **Practice** gives immediate feedback. **Flashcards** reveal answers on demand.
- **Assign** shares a self-paced copy by QR code. See [assignments](#assignments). Practice and assignments award 1,000 points per correct answer. Anonymous polls, open answers without names, popular votes and **Closest wins** need a room of players, so they are live only. Practice gives no points for them.
- **Connect → Pair device** gives a co-host full administrative access. Share the invitation privately, off the TV. It works once within two minutes. If two editors change the same quiz, copy your draft before refreshing. Changes are not merged automatically.

### Assignments

Select **Assign** in the library to share a quiz that people answer in their own time. **Connect** then shows its QR code, with your assignments below it. The newest comes first. Select the title of an assignment to see its code again. The host’s computer has to be on, with Quiz Night running, for anyone to answer.

- **One table** shows everyone who has answered. Each person has one row, and the first attempt counts, because people see their score after it. The row says how many attempts there were if there was more than one. Equal points share a place. Select the arrows beside **Assignments** to fetch new answers, and **Download standings (CSV)** to save places, names and points.
- **Names** that differ only in capitals or spacing belong to the same person, as in a game. Two people with the same name therefore share a row, with the points of whoever answered first. Ask them to add an initial.
- **Last date** is optional. Choose a day and a time in your own time zone and select **Save date**, straight away or later. Phones show the same moment in theirs. The clock of the host’s computer decides. From that moment, nobody can open the assignment or send in answers, and the page says that it is closed. You still see the table. Save a later date or select **Remove date** to open it again. To stop at once and keep the table, choose a time that has passed.
- **Reports** has every attempt as well. Each attempt creates one report. If the connection drops during submission, retry from the same page. An attempt that was saved in time still gets its score after the last date. Opening the link again starts a new attempt.
- **Close assignment** asks first, because the link stops working and the table goes away. The reports stay. Download the standings first if you want to keep the table.

The table of an assignment from version 1.1 or earlier starts with the answers that arrive after the update, and a note says so. Earlier answers are only in **Reports**.

### Settings

The app works without any settings. To change one, set the variable before you start the server, for example `PORT=3030 npm start` in Bash.

| Variable | What it does | If it is not set |
| --- | --- | --- |
| `PORT` | Port of the host page and the join links | 3000, or a free port when 3000 is busy |
| `QUIZ_DIR` | Folder for quizzes, photos, sounds and reports | The [default data directory](#network-and-saved-data) |
| `QUIZ_MODEL` | Installed Ollama model for **Local AI** | The first local model that Ollama lists |
| `QUIZ_NO_OPEN` | `1` keeps the launchers from opening the browser | The launchers open the host page |
| `QUIZ_HOSTED_WIRING` | Absolute path to the operator-supplied wiring module for the experimental hosted entry point | Hosted entry point does not start |
| `QUIZ_HOSTED_BIND` | Bind address for the experimental hosted entry point | Hosted entry point does not start |
| `QUIZ_HOSTED_ORIGIN` | Canonical external HTTPS origin of the hosted app | Hosted entry point does not start |
| `NEON_AUTH_BASE_URL` | Managed Auth HTTPS endpoint for the configured branch | Hosted entry point does not start |
| `QUIZ_HOSTED_ENROLLMENT` | Set to `1` for the experimental staging registration form; see the hosted staging release procedure | Registration stays disabled |
| `QUIZ_HOSTED_RECOVERY` | Set to `1` for the experimental existing-account verification and password-reset form | Recovery stays disabled |
| `NEON_AUTH_COOKIE_SECRET` | Server-only secret for signing Auth session cookies; keep it in the runtime secret store | Hosted entry point does not start |
| `DATABASE_URL` | Pooled, TLS-verified PostgreSQL connection for hosted runtime | Hosted entry point does not start |
| `DATABASE_URL_UNPOOLED` | Direct TLS-verified PostgreSQL connection for the explicitly confirmed migration target; used only by the migration command | Migration command does not run |

## Troubleshooting

| Problem | What to try |
| --- | --- |
| A phone cannot connect | Use the address shown under **Connect**. The loopback address `127.0.0.1` only works on the host. Check Wi-Fi, select the correct network interface and choose **Refresh addresses** if the network changed. |
| The QR code opens but the page times out | Check that the host and phones have finished any Wi-Fi sign-in page and are on the same network. Venue guest Wi-Fi may isolate devices, a captive portal may block access, or the host firewall may block Node; these are possible causes, not a diagnosis. Ask the venue whether devices can reach each other. If needed, connect the host and phones to a trusted personal hotspot, then select the matching address and choose **Refresh addresses**. Keep the host firewall restricted to trusted private networks. |
| A player disconnects | Reload the same link in the same browser with site storage enabled. The host can choose **Resume game** while the server is running. |
| The host opens an old version | Finish the current game, stop its server, launch the updated copy and have players reopen the new join link. |
| Port 3000 is busy | Read the actual URL in the terminal. To choose a specific port in Bash, run `PORT=3030 npm start` from a built source copy. |

For a rehearsal, open **Phone test/Run the check.html** in the extracted ZIP. Choose a group size from 1 to 100, import **Phone test/Phone check.json** and follow the 19-round worksheet. Try it on the actual Wi-Fi and phones before a large event.

## Network and saved data

Use a trusted private network. The server listens on all IPv4 interfaces over plain HTTP. Keep host access and pairing codes private. Anyone with an assignment link can submit under a chosen name. Avoid exposing the server to the public internet.

The terminal prints the data directory. To back up quizzes, photos, sounds and reports, stop the server and copy the whole directory. Deleting a quiz leaves shared photos and sounds, past reports and existing assignment snapshots in storage.

| System | Default data directory |
| --- | --- |
| macOS | `~/Library/Application Support/Quiz Night/` |
| Windows | `%LOCALAPPDATA%\Quiz Night` |
| Linux | `$XDG_DATA_HOME/Quiz Night` or `~/.local/share/Quiz Night/` |

Set `QUIZ_DIR` to use a separate data directory.

The server adds three tables to `sessions.sqlite` for assignments: `submission_receipts` for retries, `assignment_attempts` for the table of results and `assignment_details` for the last date. Closing an assignment removes its rows from all three and keeps its reports. Before upgrading, stop the server and back up the data directory. To roll back, stop the new server and reopen the same directory with the earlier build. Earlier builds ignore the tables that they do not know. They take answers after the last date, and those answers are only in **Reports**. Version 1.0 does not deduplicate retries.

## Development and testing

The app uses TypeScript, React, Express, Socket.IO and SQLite. Install Google Chrome for browser tests. The release checks below use Bash, `zip`, `unzip` and a connected network interface.

| Command | What it checks |
| --- | --- |
| `npm run test:unit` | Draft editing, validation, imports, scoring, answer formatting and standings CSV export. Requires no browser, database or listening port. |
| `npm run test:integration` | Builds the app and checks game sessions, HTTP and Socket.IO behavior, and saved data using temporary local servers. |
| `npm run test:mutation` | Runs StrykerJS on the modules listed under `mutate` in `stryker.config.json`, using the unit suite. Writes HTML and JSON to `reports/mutation/`. |
| `npm run test:properties` | Searches for failing inputs with [Ephyra](https://github.com/datadog-labs/ephyra). Compares thousands of generated quiz evenings, drafts, imports and saves with a reference model. Needs Rust 1.88 or newer. See [test/ephyra](../test/ephyra/README.md). |
| `npm run quality` | Runs the same [Fallow](https://github.com/fallow-rs/fallow) checks as CI on branch pushes and pull requests. A score below 90/100, any measured function over 60 lines, a circular import or an import that crosses the layers in `.fallowrc.json` fails the check. The goal is above 95/100. Downloads a pinned version the first time. |
| `npm run lint` | Checks `src/` with [oxlint](https://oxc.rs), as CI does on branch pushes and pull requests. Finds errors that disappear without a trace and promises that nobody waits for. |
| `npm run screens` | Captures the pictures in `docs/screens` again from the built app, with sample data. Run it after a visible change. |
| `npm test` | Builds the app, runs all `test/*.test.ts` files and the Chrome editor suite. Ollama is simulated. The release workflow checks native ZIP launchers. |
| `node test/lan.mjs` | Decodes the rendered test and lobby QR codes and joins through the host's network address. |
| `node --test test/party.test.ts` | Plays three rounds with four browser players and checks feedback, rank movement and the podium. |
| `npm run verify:release` | Extracts the ZIP made by `npm run package`, launches it and checks 19 rounds, saved scores and restart with 20 players by default. |

For a quick check, run `npm run test:unit` after installing dependencies. Put new isolated test files in the `test:unit` script in `package.json` and name them `*.test.ts` so the full suite also finds them. To measure unit coverage, run the following command. The report covers TypeScript modules loaded by the tests. React screens run in the browser and need separate checks.

```sh
node --experimental-test-coverage --test-coverage-include="src/*.ts" --test-coverage-include="scripts/issue-intake.ts" --test-coverage-include="scripts/release-evidence.ts" --test-coverage-include="scripts/collect-release-evidence.ts" --test --test-isolation=none test/animals.test.ts test/animation.test.ts test/answers.test.ts test/assignment.test.ts test/award.test.ts test/cards.test.ts test/choices.test.ts test/clip.test.ts test/collect-release-evidence.test.ts test/closest.test.ts test/draft.test.ts test/editor.test.ts test/ends.test.ts test/favorites.test.ts test/generate.test.ts test/golden.test.ts test/identity.test.ts test/issue-intake.test.ts test/local-credentials.test.ts test/kinds.test.ts test/live-connection-message.test.ts test/meme.test.ts test/mix.test.ts test/music.test.ts test/mutation-gaps.test.ts test/network.test.ts test/nicknames.test.ts test/notes.test.ts test/pairs.test.ts test/photo-encoding.test.ts test/popular.test.ts test/practice.test.ts test/quality.test.ts test/release-evidence.test.ts test/ratings.test.ts test/readme.test.ts test/report.test.ts test/reveal.test.ts test/room.test.ts test/scoring.test.ts test/secrecy.test.ts test/sound-tags.test.ts test/spellings.test.ts test/spot.test.ts test/spreadsheet.test.ts test/standings.test.ts test/teams.test.ts test/text-answers.test.ts test/verdicts.test.ts test/version.test.ts test/voting-deadline.test.ts test/words.test.ts
```

To check the required main-push evidence for a specific full commit SHA, run `node scripts/collect-release-evidence.ts FULL_SHA`. The read-only collector checks the main head and complete push run list before and after fetching the latest-attempt jobs. It stops if the head or run metadata changes, a result is incomplete, or the 30-second deadline expires. Set `GITHUB_TOKEN` in the environment if authenticated read access is needed. A passing result does not authorize a release or deployment.

The release rehearsal unpacks into a folder with a dash and an ampersand in its name. It needs a UTF-8 locale. If the import of the rehearsal quiz times out in a container, set `LC_ALL=C.UTF-8`.

On a runner without a usable local network address, set `QUIZ_TEST_LOOPBACK=1` for `npm test` or `npm run verify:release`. Pairing and simulated phones use localhost, and the worksheet loads from the packaged HTML in memory. The default release rehearsal still opens the file directly and uses the advertised network address. Run `node test/lan.mjs` separately on the intended network to check the advertised address.

Run a release rehearsal with 20 mobile-sized Chrome sessions and a large question photo uploaded in the editor.

```sh
npm run package
PLAYERS=20 LARGE_PHOTOS=editor npm run verify:release
```

Set `PLAYERS` from 1 to 100. With 20 browser sessions the rehearsal reloads four phones together during voting and interrupts one photo download. It checks that player identities and vote states survive, the photo retries and the final report matches the game after restart. At 100 players the rehearsal uses 20 browser sessions and 80 independent Socket.IO clients. Simulations cannot check physical cameras, hotspot limits or the venue's network.

For WebKit, run `npx playwright install webkit` once, then `PHONE_ENGINE=webkit PLAYERS=8 npm run verify:release`. The host stays in Chrome. Set `QUIZ_EVIDENCE` to save screenshots. Use `HOST_FIRST=1` to stop the server before closing players, `BLOCK_WS=0` to disable the forced polling fallback, or `LARGE_PHOTOS=1` for a larger import. With Playwright's FFmpeg component available, set `QUIZ_VIDEO` when running the party test to save silent recordings of the TV and phone.

### Settings in combination

Two settings can each work and still break each other. `test/settings.test.ts` therefore plays short games with teams, golden questions, secret standings, mixed answers, no time limit and the other settings together, for every question type. It compares the screens, the scores and the report with the rules in this guide.

There are thousands of possible games, so it chooses about a hundred that together hold **every pair of settings** and a few risky groups of three. The choice is the same every time. The first test of the file prints how many pairs there are and how many the rules exclude. The games take about two seconds in `npm run test:integration`. **Weekly property tests** plays all of them. To do the same:

```sh
SETTINGS=all node --test test/settings.test.ts
```

The settings are a list in `test/settings.ts`, with the tests that cover each on its own:

- **A new setting** is a new line in `factors`, or a new value in one. Use it in `quizFor`, or in the game in `test/settings.test.ts`, and add what it changes to the expected points or screens there.
- **A new question type** needs a right and a wrong answer in `samples`. Without them, type checking fails.
- **Settings that cannot meet** get a rule with the reason in `rules`. Tests check that the app keeps every other combination in a quiz, and none that a rule excludes.
- **A setting that hides what another one does** goes in `masks`, such as a skipped question that nobody gets points for. Another game then has to show it.
- **Three settings that touch the same thing** can go in `riskyTriples`.

A failed game has its settings as its name. Add a small test for the cause as well, in the file of the setting that broke.

### GitHub Actions

- **Quiz checks** runs quality, lint and unit tests on every branch push. Pull requests and pushes to `main` also run the build, integration tests and phone checks. The fast push job on other branches is called **branch checks**.
- **Weekly mutation tests** runs on Mondays at 05:17 UTC from the default branch, or manually from Actions. Download the `mutation-report` artifact within 30 days and open the HTML report. The 85% target is advisory. Prioritize survivors that could change an answer, score or saved quiz.
- **Weekly property tests** runs on Mondays at 05:47 UTC from the default branch, or manually from Actions with a chosen seed and time budget. Each run searches with a new seed. A failed run prints the smallest failing input and a line that reproduces it, and uploads both as the `property-failures` artifact for 30 days. A second job plays every possible [combination of settings](#settings-in-combination).
- **Release rehearsal** runs on every pull request, including documentation changes and fork pull requests, on pushes to `main`, on `v*` tags and on manual dispatch. **source-tests** runs `npm test` while **package** builds the ZIP. **zip-rehearsal** plays 19 rounds with 20 simulated phones and a large photo from that ZIP. Both test jobs must succeed for **rehearse** to pass.
- **launch (windows-latest)** extracts the same ZIP, starts its native launcher and checks the server and web assets. The macOS job does the same on `v*` tags and manual runs, because GitHub's Macs are often busy. Start the workflow manually before sharing a ZIP with Mac users. Wait for all jobs to pass before using the `quiz-night` artifact. If GitHub cancels **launch (macos-latest)** because no runner becomes available, choose **Re-run failed jobs**. Publishing a release remains a separate step. [CHANGELOG.md](../CHANGELOG.md) lists what each version contains.

## License

Quiz Night is open source under the [MIT License](../LICENSE). The release ZIP includes the project license and a separate `Third party notices.txt` for bundled dependencies.
