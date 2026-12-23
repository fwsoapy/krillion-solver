# Krillion Solver

![Krillion Solver](og.png)

**[Open the solver](https://fwsoapy.github.io/krillion-solver/)**

Type a [Krillion](https://krillion.io) prompt and see every accepted answer, from the One in a Krillion gem down to Plankton. Click an answer to copy it. Tap the mic and say the prompt; it snaps to the closest one, so "2024 winner olympics" still finds the Winter Olympics prompt.

It opens on today's dive. Inside a dive, **Next prompt** takes you to the next one without going back, and the numbers 1 to 7 jump to any of them. The left and right arrow keys do the same, `/` starts a search, and with the mic on you can say "next" or "go back". **All dives** lists every day.

It covers the daily dives since dive #1 on July 16, 2026. December 1 is missing because no source has it, and December 2 to 18, 21 and 22 have partial lists (the site says so on those days).

## The extension

`extension/` is a Chrome extension for krillion.io. It reads the prompt off your screen in the daily dive and in Puffer Party and opens a panel with the answers.

- **Crosses off used answers.** In Puffer Party it watches the other players' bubbles and hides every answer someone already gave. Yours drop off once the game has judged them: a listed answer it turns down was said under another name, and one that's on no list goes under Wrong. In the daily dive they drop off when you press Enter.
- **Today's answers come straight from the game.** The website's copy only fills in when the game doesn't answer, so a new dive works from the first minute and the tiers are the current ones.
- **Learns party prompts.** Party mode has prompts the daily dive never used. The extension saves every accepted answer it sees, with its tier, so the next time that prompt comes up you get a list.
- **Auto answer** (off by default). On your turn it picks a tier from the range you set (common ones more often) and types that tier's most popular unused answer one key at a time at the speed you pick, then presses Enter. Party answers are ordered by how often they've been said. A new question stays up 2 seconds before it starts typing, so you can read it. Switch on "Make mistakes" and it makes typos it backspaces and fixes, and now and then tries an answer said earlier (never the one just said). On a prompt with no list, it guesses from the closest daily prompt's list. Keep it to unrated rooms: in rated ones you move other people's ratings.
- Common tiers are likelier picks: with Plankton to One in a Krillion set, Plankton comes up most and One in a Krillion least.
- **Pre-type** (party, off by default) types your next answer while someone else holds the puffer, so it goes out the moment the puffer reaches you. If another player says that answer first, it deletes it and types a new one.
- Auto answer types plain lowercase letters (é becomes e); the game corrects close answers. A long answer goes as its first 2 words first, and in full only if those are turned down. Type in the game's box yourself, or click an answer in the panel, and auto answer switches off on the spot.
- **Auto queue** (off by default) clicks Play again when a party game ends, and takes your seat back if the game kicks you for idling, or joins another room with Quick Play if yours filled up.
- **Contribute answers** (off by default) sends the answers you see on party prompts that have no daily list to the project, so those prompts can get lists for everyone. It sends the prompt, the answer and its tier, nothing about you or the other players. Each answer goes once per tier (one the game re-rates goes again), at the end of a game or every few minutes, 50 per request with a backlog sent in quick batches. The answers land in a Google Sheet; [`collector/`](collector/README.md) has the script and how to set it up.
- With Contribute on, your turned-down answers on party prompts are reported too, and drop off that prompt's list for everyone unless someone gets them accepted.
- Ratings follow the game: if it rates an answer differently later, the latest rating is the one kept and sent.
- It keeps working in a background tab or a minimized window. Chrome slows a hidden tab's timers, so the extension times its typing and contributing from its background worker instead.
- Click any answer to type it into the game's box.
- Drag the panel by its title bar. Double-click the title to put it back.

To install it:

1. [Download the zip](https://fwsoapy.github.io/krillion-solver/krillion-solver-extension.zip) and unzip it
2. Open `chrome://extensions` and switch on Developer mode
3. Click **Load unpacked** and pick the unzipped `krillion-solver-extension` folder

To update it, unzip the new download over the old folder and click the reload arrow on the extension's card, then reload the game. New daily dives load by themselves, so you only do this for new versions of the extension.

From a clone of this repo: run `node build.js` and load the `extension` folder instead.

Classic-mode answer sheets (`data/classic.json`) come from playdaily.org's API, used with Krillion's permission (at most 1,200 requests an hour). The scheduled update refreshes them; to run it by hand: `node classic.js --minutes N`. `node build.js` adds them to the extension.

If `.cache/p0rt1k/krillion.sql` is present, `node build.js` also adds that dump's prompts that `classic.json` lacks to your local extension. They aren't published because that dump has no license.

## Where the answers come from

Krillion shows its own answer sheet for the current day only. `live.js` reads it, with Krillion's permission. `update.js` saves it each day (`official/<date>.json.gz`) and uses it as the source of truth for that day's answers and tiers. The extension uses the same file for today's dive. The call's id changes when the game updates, so `live.js` looks it up in the game's own scripts each time.

The tiers a dive starts with are a guess. Once people have played, the game moves answers between tiers (34 of the ones we could compare on December 23), so every run reads the sheet again and saves what changed (`official/<date>.moves.json`). Early in the day the website can be an hour or more behind.

For days without a saved sheet, `update.js` merges three fan archives:

- [krillion.run](https://krillion.run/answers/archive/) has the full list for each day up to November 30, 2026, when it stopped
- [minutecryptic.today](https://minutecryptic.today/krillion-answers) fills in answers and gems the others missed
- [The Word Finder](https://www.thewordfinder.com/misc-solvers/krillion-answers/) covers the days krillion.run lacks

A source that's down or has nothing for a day is skipped, and a day never loses answers it already had. Days over a week old stay as they are; `node update.js --all` builds every day again.

Each tier lists the most common answers first, 20 at a time. Krillion's own counts of what players typed (`official/<date>.counts.json`) lead, or The Word Finder's top 10 on days without them. The rest go by how familiar their words are, using an English word-frequency list ([FrequencyWords](https://github.com/hermitdave/FrequencyWords), CC BY-SA 4.0), the same kind of data Krillion uses to set tiers. It works well for words and names and less well for titles made of everyday words, like a horror film called "They".

The extension also bundles a word list made from the same FrequencyWords list (CC BY-SA 4.0), kept in `data/words.txt`. It answers party prompts like "Name an English word containing “bio”" that have no answer list.

Party answers (`data/party.json`) come from the opt-in collector sheet plus generated answer lists in `collector/generated/`. They refresh on their own every few hours: the update job runs `node party.js --fetch`, which saves the collector's answers to `collector/sheet.json` and rebuilds `data/party.json`. The extension loads the newest list from the website and falls back to its built-in copy. By hand: put a sheet export in `collector/sheet.json` (`{ "prompt": ["answer/T"] }`, T = K, D, R, S, T or P from One in a Krillion down to Plankton), then run `node party.js` and `node build.js`.

Party prompts that match a classic prompt get its official answer sheet (`collector/party-classic.json`, checked by hand).

17 small prompts, like "Name a country that borders Brazil", have no gem in any source. The game seems to skip the gem on short closed lists, and the solver says so.

## Run it yourself

The page loads `data/` with `fetch`, so open it from a local server, not as a file:

```bash
python -m http.server 8000
```

Then go to http://localhost:8000.

```bash
node update.js    # download new days and rebuild data/ (cached in .cache/)
node build.js     # copy the data, match.js and live.js into extension/
node build.js --zip  # the same, plus the zip on the website; do this after changing the extension
node test.js      # matching, merging, parsing, the zip, and a check of every data file
node site-test.js # clicks through the whole website in a real browser, voice included (needs Playwright)
```

`mock-game.html` copies the game's page structure, judges answers like the game's server and runs the extension's script against it. Add `?test` (party) or `?daily&test` to run `extension-test.js`: new daily dives the website lacks, dozens of auto-answered turns, typos, lost turns, rejected answers, new questions and auto queue, with a pass or fail for each.

## Keeping it current

`.github/workflows/update.yml` runs `update.js` every hour or so and commits what changed. A run shortly before midnight in New York waits for the new dive and publishes it right away. Turn on Actions for the repo and it keeps the site up to date.

The run ends with `node update.js --check`, which fails when today's dive or one from the last week isn't in the data. A red run means the site is behind.

## License

MIT. Not affiliated with Krillion. The tier art belongs to the game.
