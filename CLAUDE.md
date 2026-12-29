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

| Where                                    | What                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| `src/trainer/guide.ts`                   | PGN → chapters → drill lines                                                  |
| `src/trainer/facts.ts`                   | Fact sheet of a move, computed from the board (threats, pins, sacrifices...)  |
| `src/trainer/explain.ts`                 | Fact sheet → plain sentences, no LLM; where a line ends up; lesson helpers    |
| `src/trainer/detour.ts`                  | Free moves in a lesson: along the line, into another lesson, or off the guide |
| `src/trainer/web.ts`                     | Question to Claude with web search; drops sentences naming impossible moves   |
| `src/trainer/schedule.ts`                | Spaced repetition (ts-fsrs), which line comes next                            |
| `src/trainer/session.ts`                 | One sitting: deck changes and moves missed so far                             |
| `src/trainer/verdict.ts`                 | Right / other good guide move / wrong, and the comparison sentence            |
| `src/trainer/engine.ts`                  | Stockfish comparison through the app's existing `getBestMoves`                |
| `src/trainer/store.ts`                   | SWR hooks over the Rust commands                                              |
| `src/trainer/useDrill.ts`, `components/` | Drill state and screens                                                       |
| `src/routes/trainer.tsx`                 | The `/trainer` page                                                           |
| `src-tauri/src/trainer/claude.rs`        | Runs the `claude` command; web search is its only tool                        |
| `src-tauri/src/trainer/mod.rs`           | SQLite storage, `trainer.db` in the app data folder                           |

Upstream files touched: `src-tauri/src/main.rs` (module + commands), `src/components/Sidebar.tsx`
(link), `src-tauri/tauri.conf.json` (update address removed, or the official release would replace this build). Generated: `src/bindings/generated.ts` (written when a debug build starts),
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
  asking for the line from memory.
- **Free moves in a lesson.** Either side's pieces can be moved at any time. A move the guide covers opens that
  lesson (never one taught from the other side). Any other move of mine is judged by winning chances: below 3.5
  points lost is fine, below 10 weaker, else a mistake, and then the trainer asks once before going on. Off the
  guide Stockfish plays the opponent and advises me. After a mistake the guide is not picked up again.
- **Web search** (user's request) runs by itself once when a sound move leaves the guide, else on a button.
  Answers are saved in `web_answers`, per model, side and position.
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
- [ ] 3. LLM rewriting behind one provider interface, with a picker and "who answered"
- [ ] 4. Maia, "what if", "My rating" (default 1000)
- [ ] 5. Counterintuitive moves: flag, play the refutation, offer a simpler move
- [ ] 6. Sparring after the guide ends, against Maia or limited Stockfish

Later, do not build yet but do not block: chess.com import, hint ladder, trap drills, plan cards, progress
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
