# Opening trainer on En Croissant

A personal opening trainer for a chess beginner, built on a clone of
[En Croissant](https://github.com/franciscoBSalgueiro/en-croissant) (GPL-3.0; keep the license and
notices). Work happens on the branch `opening-trainer`; `origin` is the user's public fork, `upstream` the official project.

Goal: learn openings from imported PGN guides and understand **why** each move is played.

## Rules

- One milestone at a time. After each: run the app and the tests, tell the user how to try it, stop.
- New code stays in its own modules so upstream can be pulled. Edits to upstream files: a few lines.
- Never write opening theory from memory. Use the user's PGN files; tests use `src/trainer/tests/fixture.ts`.
- The user's PGN guides are other people's work: never commit them.
- Ask before installing system packages. Commit only when asked.
- Plain, short interface text: the user is a beginner.

## Layout

| Where                                               | What                                                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------- |
| `src/trainer/guide.ts`                              | PGN → chapters → drill lines                                                  |
| `src/trainer/facts.ts`                              | Fact sheet of a move, computed from the board (threats, pins, sacrifices...)  |
| `src/trainer/explain.ts`                            | Fact sheet → plain sentences, no LLM; where a line ends up; lesson helpers    |
| `src/trainer/detour.ts`                             | Free moves in a lesson: along the line, into another lesson, or off the guide |
| `src/trainer/web.ts`                                | Question to Claude with web search; drops sentences naming impossible moves   |
| `src/trainer/popular.ts`                            | Popular replies from the game database; which positions come up most          |
| `src/trainer/extra.ts`                              | Builds a lesson against a move the guide lacks, and writes it as PGN          |
| `src/trainer/schedule.ts`                           | Spaced repetition (ts-fsrs), which line comes next                            |
| `src/trainer/session.ts`                            | One sitting: deck changes and moves missed so far                             |
| `src/trainer/verdict.ts`                            | Right / other good guide move / wrong, and the comparison sentence            |
| `src/trainer/engine.ts`                             | Stockfish comparison through the app's existing `getBestMoves`                |
| `src/trainer/store.ts`                              | SWR hooks over the Rust commands                                              |
| `src/trainer/useDrill.ts`, `components/`            | Drill state and screens                                                       |
| `src/routes/trainer.tsx`                            | The `/trainer` page                                                           |
| `src/review/games.ts`                               | Recent public games from Lichess and Chess.com                                |
| `src/review/analyse.ts`                             | Whole-game analysis with the app's `analyze_game`, saved per game             |
| `src/review/judge.ts`                               | Labels (brilliant ... blunder) and accuracy                                   |
| `src/review/rating.ts`                              | What rating a game was played like                                            |
| `src/review/explain.ts`, `ask.ts`                   | Why a move is good or bad, from the board; the same in Claude's words         |
| `src/review/components/`, `src/routes/review.tsx`   | The `/review` page                                                            |
| `src/puzzles/puzzle.ts`, `topics.ts`                | A puzzle as a line of play, my puzzle rating; the themes offered              |
| `src/puzzles/store.ts`                              | Picks puzzles from the app's puzzle file, saves results and missed ones       |
| `src/puzzles/components/`, `src/routes/puzzles.tsx` | The `/puzzles` page                                                           |
| `src-tauri/src/trainer/claude.rs`                   | Runs the `claude` command; web search is the only tool it can get             |
| `src-tauri/src/trainer/mod.rs`                      | SQLite storage, `trainer.db` in the app data folder                           |

Upstream files touched: `src-tauri/src/main.rs` (module + commands), `src/components/Sidebar.tsx`
(link), `src-tauri/tauri.conf.json` (update address removed, or the official release would replace this build). `src/state/atoms.ts` (coordinates on by default). Generated: `src/bindings/generated.ts` (written when a debug build starts),
`src/routeTree.gen.ts` (written by vite).

## Build and test

```sh
pnpm install
pnpm build                                 # what the rofi entry runs; rebuild after every milestone
pnpm dev                                   # the app, with live reload
pnpm test                                  # frontend tests
pnpm lint && pnpm exec oxfmt --check       # types, lint, format
cd src-tauri && cargo test --no-default-features trainer
```

- First builds on this machine: about 17 minutes (debug) and 22 (release). Later ones: about 30 s and 80 s.
- `src-tauri/target` is a symlink to a bigger disk. The real folder's path must end in `target`: the app
  finds its sounds, openings and models only when it runs from `target/debug`.
- The user starts the app from rofi: `~/.local/share/applications/chess-opening-trainer.desktop` runs
  `src-tauri/target/release/en-croissant`.
- `gst-plugins-good` must be installed. Without it WebKit freezes the whole window at the first move sound.
- `WEBKIT_DISABLE_DMABUF_RENDERER=1` is not needed here (KDE Wayland, GTX 1650).

## Decisions

- **Not upstream's drill mode.** It makes cards from side lines of my own bad moves, asks one position twice
  with different answers after a transposition, and drops moves after a null move.
- A card is one position plus the guide's move, shared by every line that reaches it.
- My side plays the first move not marked `?`, `??` or `?!`; the opponent plays every move in the guide.
- Chapters that start mid-opening are joined back to move one when the guide has a route there.
- Import starts with the first group of chapters, and only those taught from my side.
- **Learn before practise.** Each line is a lesson; practice only uses lines whose lesson was finished
  (`lessons` table, keyed by `lineId`). A lesson skips opening moves taught in an earlier line, and ends by
  asking for the line from memory. A learned lesson opened again is shown from move one, any move can be jumped to, and
  the next lesson is then the next in the list.
- **Free moves in a lesson.** Either side's pieces can be moved at any time. A move the guide covers opens that
  lesson (never one taught from the other side). Any other move of mine is judged by winning chances: below 3.5
  points lost is fine, below 10 weaker, else a mistake, and then the trainer asks once before going on. Off the
  guide Stockfish plays the opponent and advises me. After a mistake the guide is not picked up again.
- **Popular moves.** The opponent's 4 most played moves, from the app's local game database (0.1-0.6 s a position in
  10 million games). Players under 1600 if there are 200 such games, else under 2000, else all. Lichess's own
  explorer would fit beginners better but needs a login. The guide card lists the positions met most often first:
  the reach of a position is the product of the opponent's move shares on the way there.
  "Try another move" always shows the list. Off the guide a choice goes on with Stockfish instead of a new lesson.
- **Puzzles.** The app's own puzzle tab stays as it is; `/puzzles` reuses its download and Rust commands, and the
  trainer's board and explanations. My puzzle rating starts at 1000 (Elo, step 80 for the first 10, then 24). A wrong
  move or a hint counts as missed: the puzzle returns by schedule until it is remembered for 21 days, without
  changing the rating. Any checkmate solves it. Puzzles that need an underpromotion are left out.
- **Added lessons** (`extra_lessons` table, one PGN each, never written into the guide's own PGN, which is how a
  re-import is recognised). My moves: another guide's, else a usual one, if Stockfish finds it "fine", else
  Stockfish's. The opponent's: the most popular. Five moves of mine, about 15 s. Their chapters come after the guide's
  own and are always selected. The web explains the move once, when the lesson reaches it.
- **Web search** (user's request) runs by itself once when a sound move leaves the guide, else on a button.
  Answers are saved in `web_answers`, per model, side and position.
- **Game review.** 0.4 s per position, two lines. The raw looks are saved (`game_reviews`), labels and texts are
  computed when shown, so changing the rules needs no new analysis. Labels go by winning chance lost: 2, 5, 10, 20
  points. Brilliant: a piece is offered, the move is (nearly) best and the game was not already won. Great: the
  only good move, and neither a capture nor an escape. "Play the best move" opens `Lesson` with `coach`.
- **Game rating** (`src/review/rating.ts`). Measured on 31,573 Lichess games: accuracy and rating correlate at only
  about 0.3, so a rating from accuracy alone is off by 400 points. It therefore starts at the player's real rating
  and moves by 200 points (Elo's assumption) per standard deviation from normal games at that level, pace and length.
- The trainer has its own `EvalBar`; the app's throws outside an analysis tab. Board coordinates default to "edge".
- Claude may only reword the review's facts (no tools); the web search is for lessons and coach mode.
- Explanations may only state what `facts.ts` computed or what the guide's author wrote. A threat counts only
  if the exchange on that square wins material and survives the moved piece being taken.
- Moves already known are played automatically up to the first one that needs an answer.
- A miss counts once per position per line. "Show the move" counts as a miss. A missed move returns in the
  same sitting, then by schedule.
- Another good guide move is neither right nor wrong: the drill asks for this line's move.
- Stockfish: 1 s per search, half the logical cores less one, 64 MB hash. Differences under 0.2 pawns read as
  "about as good".
- SQLite, not localStorage: development and installed builds do not share localStorage.
- Trainer text is English only, outside the translation files, to avoid conflicts with upstream.

## Milestones

- [x] 0. Unmodified app builds and runs
- [x] 1. Import a PGN, drill it, compare a wrong move with the guide and Stockfish
- [x] 2. Learn mode, fact sheet, template explanations (must work with no LLM)
- [x] 2b. Free moves in lessons, Stockfish as coach, web search through Claude
- [x] 2c. Game review of Lichess and Chess.com games
- [x] 2d. Popular replies in lessons, and added lessons for those the guide lacks
- [x] 2e. Puzzles by level and theme, with explanations
- [ ] 3. LLM rewriting behind one provider interface, with a picker and "who answered"
- [ ] 4. Maia, "what if", "My rating" (default 1000)
- [ ] 5. Counterintuitive moves: flag, play the refutation, offer a simpler move
- [ ] 6. Sparring after the guide ends, against Maia or limited Stockfish

Later, do not build yet but do not block: hint ladder, trap drills, plan cards, progress
view, "why not this move?" box, local LLM.

## Notes for later milestones

- **LLM, primary:** Claude Code headless on the user's login. Haiku by default, model configurable. No tools,
  and `ANTHROPIC_API_KEY` must not be passed. Checked, about 3 s, prompt on stdin, answer in `.result`:
  `env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN claude -p --model haiku --tools "" --safe-mode --strict-mcp-config --disable-slash-commands --no-session-persistence --output-format json --system-prompt "..."`
  (`--bare` ignores the login).
- **LLM, fallback:** xAI Grok, OpenAI-compatible, `https://api.x.ai/v1`, model configurable. Key from an
  environment variable or the system keyring, never the repo. Test against a mock.
- The LLM may use only the fact sheet. Check every move it names against the sheet; otherwise show the
  template. Cache per position and provider.
- **Maia-3** (`maia3-5m`, CPU, own Python environment and process): it computes move probabilities but does not
  print them over UCI, so it needs a small wrapper. The app's local engines have no field for arguments.
  Ratings are on the Lichess scale. Licensed AGPL-3.0.
