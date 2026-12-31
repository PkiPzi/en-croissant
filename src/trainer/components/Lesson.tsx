import { Badge, Button, Group, Loader, Paper, ScrollArea, Stack, Text, Title } from "@mantine/core";
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconArrowRight,
  IconArrowsMaximize,
  IconBolt,
  IconBuildingCastle,
  IconCrosshair,
  IconDownload,
  IconFlag,
  IconGift,
  IconLock,
  IconPlayerPlay,
  IconPoint,
  IconShield,
  IconSwords,
  IconTargetArrow,
  IconWorldSearch,
} from "@tabler/icons-react";
import type { Color } from "chessops";
import { opposite } from "chessops/util";
import { notifications } from "@mantine/notifications";
import { useAtomValue } from "jotai";
import { type ComponentType, Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import AddEngine from "@/components/engines/AddEngine";
import { enginesAtom } from "@/state/atoms";
import type { Arrow } from "../arrows";
import { advance, type Path, playOut, rewind, stepOf } from "../detour";
import { findStockfish, useAnalysis } from "../engine";
import {
  branchPly,
  explainLine,
  lineId,
  outcome,
  type Point,
  sayMove,
  taughtMoves,
} from "../explain";
import { position } from "../facts";
import { isBad, type Line, type LineStep, moveNumber, nagText } from "../guide";
import type { Guide } from "../store";
import { playMoveSound } from "../useDrill";
import { costText, gradeMove, standing } from "../verdict";
import { ARROW } from "./AnswerCard";
import classes from "./Trainer.module.css";
import { TrainerBoard } from "./TrainerBoard";
import { buildingText, PopularReplies } from "./PopularMoves";
import { WebCard, type WebQuestion } from "./WebCard";

/** Long enough to see my own move land before the reply. */
const SETTLE_MS = 700;

const ICONS: Partial<Record<Point["kind"], ComponentType<{ size: number }>>> = {
  mate: IconFlag,
  check: IconBolt,
  mistake: IconAlertTriangle,
  castles: IconBuildingCastle,
  "clears-castling": IconBuildingCastle,
  "ends-castling": IconBuildingCastle,
  captures: IconSwords,
  threatens: IconCrosshair,
  "weak-point": IconCrosshair,
  pins: IconLock,
  sacrifices: IconGift,
  gambit: IconGift,
  leaves: IconAlertTriangle,
  protects: IconShield,
  saves: IconShield,
  develops: IconArrowRight,
  centre: IconTargetArrow,
  opens: IconArrowsMaximize,
};

const colorName = (color: Color) => (color === "white" ? "White" : "Black");

/** What sets this line apart in its chapter, e.g. "When Black plays 3... d6". */
export function branchText(line: Line, lines: Line[]): string | null {
  const ply = branchPly(line, lines);
  if (ply === null) return null;
  const { move, mine } = line.steps[ply];
  const who = mine ? "you play" : `${move.turn === "white" ? "White" : "Black"} plays`;
  return `When ${who} ${moveNumber(line.startFen, ply)} ${move.san}`;
}

export function Lesson({
  guide,
  lines,
  line: first,
  again = false,
  learned,
  onFinish,
  onPractise,
  nextAfter,
  onExit,
  onAdd,
  coach,
}: {
  guide: Guide;
  lines: Line[];
  /** The lesson to begin with. Other moves on the board can lead to others. */
  line: Line;
  /** Learned before: show all of it, and let any move be opened straight away. */
  again?: boolean;
  /** Lines already learned, whose shared opening moves are not taught again. */
  learned: Line[];
  onFinish: (line: Line) => void;
  onPractise: (line: Line, from: number) => void;
  nextAfter: (line: Line) => (() => void) | null;
  onExit: () => void;
  /** Builds a lesson against the last of these moves, which the opponent played. */
  onAdd?: (
    startFen: string,
    steps: LineStep[],
    signal: AbortSignal,
    onMove: (done: number) => void,
  ) => Promise<{ guide: Guide; lines: Line[] }>;
  /** Start off the guide from these moves, with Stockfish leading (used by the game review). */
  coach?: LineStep[];
}) {
  const me = guide.color;
  const them = opposite(me);
  const rival = colorName(them);
  const engine = findStockfish(useAtomValue(enginesAtom) ?? []);

  const [path, setPath] = useState<Path>(() => {
    if (coach) {
      const left = coach.length - 1;
      return { line: first, steps: coach, left, mistake: true, from: left, origin: null };
    }
    const from = again ? 0 : taughtMoves(first, learned);
    return {
      line: first,
      steps: first.steps.slice(0, from),
      left: null,
      mistake: false,
      from,
      origin: null,
    };
  });
  const [started, setStarted] = useState(coach !== undefined);
  const [reached, setReached] = useState(again ? first.steps.length : path.from);
  /** The opponent's reply was taken back so another can be tried. */
  const [choosing, setChoosing] = useState(false);
  /** A move of mine outside the guide, not yet accepted. */
  const [tried, setTried] = useState<LineStep | null>(null);
  const [question, setQuestion] = useState<WebQuestion | null>(null);

  const [building, setBuilding] = useState<{ move: string; done: number } | null>(null);
  const stopBuilding = useRef<AbortController | null>(null);
  useEffect(() => () => stopBuilding.current?.abort(), []);

  const { line, steps, left, from, origin } = path;
  const last = steps.at(-1) ?? null;
  const fen = last?.move.fenAfter ?? line.startFen;
  const pos = useMemo(() => position(fen), [fen]);
  const myTurn = pos.turn === me;
  const free = left !== null;
  const done = !free && steps.length === line.steps.length;
  const over = pos.isEnd();
  const reply = myTurn && last && !last.mine ? last.move : null;

  const here = useAnalysis(engine, started && (free || myTurn) ? fen : null);
  const answered = useAnalysis(engine, tried && tried.move.fenAfter);
  // The two positions before this one show what the last moves cost.
  const offGuide = (ply: number) => (free && myTurn && ply >= left ? steps[ply] : undefined);
  const theirs = offGuide(steps.length - 1);
  const mine = offGuide(steps.length - 2);
  const beforeTheirs = useAnalysis(engine, theirs?.move.fenBefore ?? null);
  const beforeMine = useAnalysis(engine, mine?.move.fenBefore ?? null);

  const search = here.data;
  const points = useMemo(
    () =>
      left === null
        ? explainLine(line, me, from)
        : explainLine(
            {
              ...line,
              steps: playOut(
                guide.chapters,
                line.startFen,
                steps,
                search?.sanMoves.slice(0, 2) ?? [],
                me,
              ),
            },
            me,
            left,
            "Stockfish",
          ),
    [guide.chapters, line, me, from, left, steps, search],
  );
  const result = useMemo(() => outcome(line, me), [line, me]);

  const suggestion = useMemo(() => {
    if (!free) return line.steps[steps.length] ?? null;
    const san = search?.sanMoves[0];
    return san ? stepOf(guide.chapters, fen, san, me) : null;
  }, [free, line, steps.length, search, guide.chapters, fen, me]);

  function go(next: Path) {
    const ply = next.steps.length;
    setPath(next);
    setTried(null);
    setChoosing(false);
    setStarted(true);
    setReached((prev) => (next.line === line ? Math.max(prev, ply) : ply));
    if (next.left === null) setQuestion(null);
    const played = next.steps.at(-1);
    if (played && ply >= steps.length) playMoveSound(played.move.san);
    if (next.left === null && ply === next.line.steps.length) onFinish(next.line);
  }

  function play(next: LineStep[]) {
    const moved = advance(guide, lines, path, next);
    if (moved) go(moved);
    else {
      setStarted(true);
      setTried(next.at(-1)!);
      playMoveSound(next.at(-1)!.move.san);
    }
  }

  const accept = (move: LineStep, mistake: boolean) =>
    go({ ...path, steps: [...steps, move], left: steps.length, mistake });

  /** Adds a lesson against a move of the opponent that has none, then opens it. */
  async function build(before: LineStep[], reply: LineStep) {
    if (!onAdd || building) return;
    const control = new AbortController();
    stopBuilding.current = control;
    const move = `${moveNumber(line.startFen, before.length)} ${reply.move.san}`;
    const all = [...before, reply];
    setBuilding({ move, done: 0 });
    try {
      const added = await onAdd(line.startFen, all, control.signal, (done) =>
        setBuilding({ move, done }),
      );
      // The guide was read anew, so the lines I came from are found again in it.
      const same = (old: Line) => added.lines.find((other) => lineId(other) === lineId(old)) ?? old;
      const here = {
        ...path,
        line: same(path.line),
        origin: path.origin && { ...path.origin, line: same(path.origin.line) },
        steps: before,
        left: null,
        mistake: false,
      };
      const opened = advance(added.guide, added.lines, here, all);
      if (opened && !control.signal.aborted) go(opened);
    } catch (error) {
      if (!control.signal.aborted) {
        notifications.show({
          color: "red",
          title: "Couldn't add the lesson",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    setBuilding(null);
  }

  function forward() {
    if (building) return;
    if (!started) {
      setStarted(true);
      return;
    }
    if (tried || choosing || !myTurn || done || !suggestion) return;
    play([...steps, suggestion]);
  }

  // Each stop is a position where I am to move.
  const earliest = coach ? coach.length : 0;
  const backTo = myTurn ? steps.length - 2 : steps.length - 1;
  function back() {
    if (building) return;
    if (tried) setTried(null);
    else if (choosing) setChoosing(false);
    else if (backTo >= earliest) go(rewind(path, backTo));
  }

  /** Takes the opponent's reply back, so another can be chosen. */
  function tryAnother() {
    const before = rewind(path, steps.length - 1);
    setPath(before);
    if (before.left === null) setQuestion(null);
    setChoosing(true);
  }

  // The opponent answers by itself, from the line or, off the guide, from Stockfish.
  const answer = started && !myTurn && !choosing && !tried && !done ? suggestion : null;
  useEffect(() => {
    if (!answer) return;
    const timer = setTimeout(() => play([...steps, answer]), SETTLE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one timer for each answer
  }, [answer]);

  const warned = tried !== null && isBad(tried.move);
  const cost =
    tried && search && answered.data ? gradeMove(search.score, answered.data.score, me) : null;
  const fine = !warned && cost?.kind === "fine";
  useEffect(() => {
    if (tried && fine) accept(tried, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the verdict is in
  }, [tried, fine]);

  // A sound move the guide lacks is worth a look on the web, once.
  const ask = free && !path.mistake && myTurn && !over && !question ? search : undefined;
  useEffect(() => {
    if (ask) setQuestion({ startFen: line.startFen, steps, search: ask });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, at the first position reached
  }, [ask]);

  useHotkeys("right", forward, { preventDefault: true });
  useHotkeys("left", back, { preventDefault: true });

  const next = tried ? answered.data?.sanMoves[0] : undefined;
  const punish = useMemo(() => {
    if (!tried || !next) return null;
    const all = playOut(guide.chapters, line.startFen, [...steps, tried], [next], me);
    const told = explainLine({ ...line, steps: all }, me, steps.length, "Stockfish");
    return { step: all.at(-1)!, points: told.at(-1)! };
  }, [tried, next, guide.chapters, line, steps, me]);
  const refused = tried !== null && (warned || (cost !== null && cost.kind !== "fine"));

  const arrows: Arrow[] = [];
  if (refused && punish) arrows.push({ ...punish.step.move, brush: ARROW.played.brush });
  else if (!tried && !choosing && myTurn && !done && suggestion) {
    arrows.push({
      ...suggestion.move,
      brush: free ? ARROW.best.brush : ARROW.guide.brush,
    });
  }

  const chapter = guide.chapters[line.chapter];
  const branch = branchText(line, lines);
  const number = lines.indexOf(line) + 1;
  const strip = free ? steps : line.steps;
  // A whole game before the change would only be in the way.
  const hidden = coach ? coach.length - 1 : 0;
  const shownPly = !free && myTurn && !choosing ? steps.length : steps.length - 1;
  const onNext = nextAfter(line);
  // While the reply is on its way my last move stays explained, so nothing flickers.
  const focus = !free && !myTurn && last?.mine && !choosing ? steps.length - 1 : steps.length;
  const lesson =
    !started || done || choosing || tried ? null : free ? suggestion : line.steps[focus];
  const replied = focus > 0 ? strip[focus - 1] : null;
  const showsReply =
    started && !choosing && !tried && (myTurn || !free) && replied && !replied.mine;

  // The moves up to the opponent's last turn, or to the one that is waiting for them.
  // Off the guide the list only comes up when I ask for another move.
  const turn =
    (free && !choosing) || !started || tried || over
      ? null
      : reply
        ? steps.slice(0, -1)
        : !myTurn && (choosing || done)
          ? steps
          : null;
  const theirStep = (before: LineStep[], san: string) =>
    stepOf(guide.chapters, before.at(-1)?.move.fenAfter ?? line.startFen, san, me);
  // An added lesson has no author's notes, so the web explains the move it is about.
  const { extra } = chapter;
  const taught =
    extra && !free && started && !tried && !choosing && myTurn && steps.length === extra.ply + 1
      ? {
          startFen: line.startFen,
          steps,
          search: null,
          lesson: line.steps.slice(steps.length).map((step) => step.move.san),
        }
      : null;

  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    viewport.current?.scrollTo({ top: 0 });
  }, [line, focus, tried, choosing, done]);

  const theirCost =
    theirs && beforeTheirs.data && search
      ? gradeMove(beforeTheirs.data.score, search.score, them)
      : null;
  const myCost =
    mine && beforeMine.data && beforeTheirs.data
      ? gradeMove(beforeMine.data.score, beforeTheirs.data.score, me)
      : null;

  return (
    <div className={classes.drill}>
      <TrainerBoard
        fen={tried ? tried.move.fenAfter : fen}
        orientation={me}
        lastMove={tried?.move ?? last?.move ?? null}
        canMove={!building && !tried && !over && (myTurn || started)}
        arrows={arrows}
        onMove={(san) => play([...steps, stepOf(guide.chapters, fen, san, me)])}
        score={free ? (here.data?.score ?? null) : undefined}
        reply={reply}
        onReplace={(san) =>
          reply && play([...steps.slice(0, -1), stepOf(guide.chapters, reply.fenBefore, san, me)])
        }
      />

      <div className={classes.panel}>
        <Group justify="space-between" wrap="nowrap">
          <Button
            variant="subtle"
            size="compact-sm"
            leftSection={<IconArrowLeft size={16} />}
            onClick={onExit}
          >
            {coach ? "Back to the review" : "Openings"}
          </Button>
          {!coach && (
            <Text fz="sm" c="dimmed">
              {number > 0 ? `Lesson ${number} of ${lines.length}` : "Extra lesson"}
            </Text>
          )}
        </Group>

        <div>
          <Title order={4}>{chapter.name}</Title>
          {free ? (
            <Group justify="space-between" wrap="nowrap" mt={4}>
              <Text fz="sm" c="orange">
                {coach ? "Your game, changed at" : "Off the guide since"}{" "}
                {moveNumber(line.startFen, left)} {steps[left]?.move.san}
              </Text>
              {!coach && !building && (
                <Group gap="xs" wrap="nowrap">
                  {onAdd && engine && !path.mistake && steps[left] && !steps[left].mine && (
                    <Button
                      variant="light"
                      size="compact-sm"
                      onClick={() => build(steps.slice(0, left), steps[left])}
                    >
                      Add as a lesson
                    </Button>
                  )}
                  <Button variant="light" size="compact-sm" onClick={() => go(rewind(path, left))}>
                    Back to the lesson
                  </Button>
                </Group>
              )}
            </Group>
          ) : (
            branch && (
              <Text fz="sm" c="dimmed">
                {branch}
              </Text>
            )
          )}
          {origin && !free && (
            <Group justify="space-between" wrap="nowrap" mt={4}>
              <Text fz="sm" c="blue">
                {chapter.extra
                  ? `This is your lesson against ${strip[from].move.san}.`
                  : `Your guide has a lesson for ${strip[from].move.san}. This is it.`}
              </Text>
              <Button
                variant="light"
                size="compact-sm"
                style={{ flexShrink: 0 }}
                onClick={() => go({ ...origin, left: null, mistake: false, origin: null })}
              >
                Back to lesson {lines.indexOf(origin.line) + 1 || "before"}
              </Button>
            </Group>
          )}
        </div>

        <nav className={classes.strip} aria-label="Moves of this line">
          {strip.map(({ move, mine: my }, i) => {
            if (i < hidden) return null;
            const ply = my ? i : i + 1;
            return (
              <Fragment key={i}>
                {(i === hidden || move.turn === "white") && (
                  <span className={classes.number}>{moveNumber(line.startFen, i)}</span>
                )}
                <button
                  type="button"
                  data-mine={my || undefined}
                  aria-current={started && i === shownPly ? "step" : undefined}
                  disabled={building !== null || (free ? ply < earliest : ply > reached)}
                  onClick={() => go(rewind(path, ply))}
                >
                  {move.san}
                </button>
              </Fragment>
            );
          })}
        </nav>

        {building && (
          <Paper withBorder p="md" aria-live="polite">
            <Group justify="space-between" wrap="nowrap">
              <Group gap="sm" wrap="nowrap">
                <Loader size={18} />
                <Text fz="sm">{buildingText(building.move, building.done)}</Text>
              </Group>
              <Button
                size="xs"
                variant="default"
                onClick={() => {
                  stopBuilding.current?.abort();
                  setBuilding(null);
                }}
              >
                Stop
              </Button>
            </Group>
          </Paper>
        )}

        {!building && !done && !tried && !choosing && !over && (engine || !free) && (
          <Group gap="xs">
            <Button variant="default" onClick={back} disabled={!started || backTo < earliest}>
              Back
            </Button>
            <Button
              autoFocus
              flex={1}
              onClick={forward}
              aria-disabled={started && !(myTurn && suggestion)}
              rightSection={started ? <IconArrowRight size={16} /> : <IconPlayerPlay size={16} />}
            >
              {!started
                ? "Start the lesson"
                : myTurn && suggestion
                  ? `Play ${suggestion.move.san}`
                  : myTurn
                    ? "Stockfish is thinking..."
                    : `${rival} is moving...`}
            </Button>
          </Group>
        )}

        <ScrollArea className={classes.moves} viewportRef={viewport} offsetScrollbars="present">
          <Stack gap="md">
            {!started && (
              <Paper withBorder p="md">
                <Stack gap="md">
                  <Text fz="sm">
                    {again
                      ? "You've learned this line before. Go through it again, or click any move above to jump to it."
                      : from > 0
                        ? `You already know the first ${from === 1 ? "move" : `${from} moves`}, so this lesson starts at ${moveNumber(line.startFen, from)} ${line.steps[from].move.san}.`
                        : "Go through the line one move at a time and see what each move is for."}{" "}
                    The green arrow shows your move: play it on the board and {rival} answers. You
                    can also try any other move, for either side, and see what happens.
                  </Text>
                  {chapter.intro && <GuideNote text={chapter.intro} />}
                  <Outcome points={result} title="Where this line takes you" />
                </Stack>
              </Paper>
            )}

            {choosing && (
              <Paper withBorder p="md">
                <Stack gap="sm">
                  <Text fw={600}>Choose another move for {rival}</Text>
                  <Text fz="sm">
                    Pick one of the most played moves below, or move any {rival} piece on the board.
                    You'll learn what to do against it.
                  </Text>
                  <Button variant="default" onClick={() => setChoosing(false)}>
                    Cancel
                  </Button>
                </Stack>
              </Paper>
            )}

            {tried && (
              <Paper withBorder p="md" aria-live="polite">
                <Stack gap="md">
                  {refused ? (
                    <>
                      <div>
                        <Title order={3}>
                          {cost?.kind === "mistake"
                            ? `${tried.move.san} is a mistake`
                            : cost?.kind === "slip"
                              ? `${tried.move.san} is a weaker move`
                              : `The guide advises against ${tried.move.san}`}
                        </Title>
                        {cost && cost.kind !== "fine" && (
                          <Text c="dimmed">It costs you {costText(cost)}.</Text>
                        )}
                      </div>
                      {tried.move.comment && <GuideNote text={tried.move.comment} />}
                      {punish && (
                        <div>
                          <Text fw={600} mb="xs">
                            {rival}'s best answer is {punish.step.move.san}
                          </Text>
                          <Points points={punish.points} />
                        </div>
                      )}
                      {suggestion && !free && (
                        <div>
                          <Text fw={600} mb="xs">
                            The guide plays {suggestion.move.san} instead
                          </Text>
                          <Points points={points[steps.length].slice(0, 2)} />
                        </div>
                      )}
                      <Text fz="sm">
                        Go back to the lesson, or continue and learn how to play on from here?
                      </Text>
                    </>
                  ) : here.error || answered.error ? (
                    <Text>Stockfish couldn't check {tried.move.san} this time.</Text>
                  ) : engine ? (
                    <Group gap="sm">
                      <Loader size={18} />
                      <Text>Checking {tried.move.san} with Stockfish...</Text>
                    </Group>
                  ) : (
                    <Text>{tried.move.san} isn't in your guide, so Stockfish has to check it.</Text>
                  )}
                  {!engine && <GetStockfish />}
                  <Group gap="xs" grow>
                    <Button autoFocus onClick={() => setTried(null)}>
                      Go back
                    </Button>
                    {refused && (
                      <Button variant="default" onClick={() => accept(tried, true)}>
                        Continue anyway
                      </Button>
                    )}
                  </Group>
                </Stack>
              </Paper>
            )}

            {showsReply && (
              <Paper withBorder p="md">
                <Stack gap="sm">
                  <Group justify="space-between" wrap="nowrap">
                    <Text fw={600}>
                      {rival} played {replied.move.san + nagText(replied.move)}
                    </Text>
                    {myTurn && (
                      <Button variant="light" size="compact-sm" onClick={tryAnother}>
                        Try another move
                      </Button>
                    )}
                  </Group>
                  {theirCost && theirCost.kind !== "fine" && (
                    <Text fz="sm" c="green">
                      {theirCost.kind === "mistake" ? "This is a mistake" : "This is a bit weak"}:
                      it costs {rival} {costText(theirCost)}. Now you can use it.
                    </Text>
                  )}
                  <Points points={points[focus - 1]} small />
                  {replied.move.comment && <GuideNote text={replied.move.comment} />}
                </Stack>
              </Paper>
            )}

            {lesson && lesson.mine && (
              <Paper withBorder p="md" aria-live="polite">
                <Stack gap="md">
                  <div>
                    <Group gap="sm" align="center">
                      <Title order={2}>{lesson.move.san + nagText(lesson.move)}</Title>
                      <Badge variant="light" color={free ? "blue" : "green"}>
                        {free ? "Stockfish's advice" : "Your move"}
                      </Badge>
                    </Group>
                    <Text c="dimmed">{sayMove(lesson.move.san)}</Text>
                  </div>

                  <Points points={points[focus]} />
                  {lesson.move.comment && <GuideNote text={lesson.move.comment} />}
                  {free && search && <Text fz="sm">{standing(search.score, me)}</Text>}
                  {free &&
                    mine === steps[left] &&
                    myCost?.kind === "fine" &&
                    beforeMine.data!.sanMoves[0] !== mine.move.san && (
                      <Text fz="sm" c="dimmed">
                        {mine.move.san} is playable, but Stockfish prefers{" "}
                        {beforeMine.data!.sanMoves[0]}.
                      </Text>
                    )}
                  {free && mine && myCost && myCost.kind !== "fine" && (
                    <Text fz="sm" c="orange">
                      Your {mine.move.san} cost {costText(myCost)}. {beforeMine.data!.sanMoves[0]}{" "}
                      was better.
                    </Text>
                  )}
                  {lesson.others.some((move) => move.comment) && (
                    <div>
                      <Text fz="sm" fw={600} mb={4}>
                        Other moves the guide looks at
                      </Text>
                      <Stack gap="xs">
                        {lesson.others
                          .filter((move) => move.comment)
                          .map((move) => (
                            <Text key={move.san} fz="sm" c="dimmed" className={classes.note}>
                              <Text span inherit fw={600} c="var(--mantine-color-text)">
                                {move.san + nagText(move)}
                              </Text>{" "}
                              {move.comment}
                            </Text>
                          ))}
                      </Stack>
                    </div>
                  )}
                </Stack>
              </Paper>
            )}

            {taught && <WebCard question={taught} color={me} />}

            {free && !tried && !choosing && (
              <>
                {over && (
                  <Paper withBorder p="md">
                    <Title order={3}>
                      {!pos.isCheckmate()
                        ? "The game is a draw"
                        : myTurn
                          ? "You got checkmated"
                          : "Checkmate, you win"}
                    </Title>
                  </Paper>
                )}
                {!engine && !over && (
                  <Paper withBorder p="md">
                    <Stack gap="md">
                      <Text>
                        {coach ? "" : "Your guide stops here. "}Stockfish can show you how to play
                        on.
                      </Text>
                      <GetStockfish />
                    </Stack>
                  </Paper>
                )}
                {here.error && !here.isValidating && (
                  <Group justify="space-between">
                    <Text fz="sm">Stockfish didn't answer.</Text>
                    <Button size="xs" variant="default" onClick={() => here.mutate()}>
                      Try again
                    </Button>
                  </Group>
                )}
                {question && <WebCard question={question} color={me} />}
                {myTurn && search && !over && question?.steps.at(-1)?.move.fenAfter !== fen && (
                  <Button
                    variant="default"
                    leftSection={<IconWorldSearch size={18} />}
                    onClick={() => setQuestion({ startFen: line.startFen, steps, search })}
                  >
                    Search the web for this position
                  </Button>
                )}
              </>
            )}

            {done && !tried && !choosing && (
              <Paper withBorder p="md">
                <Stack gap="md">
                  <Title order={3}>You've seen the whole line</Title>
                  <Outcome points={result} title="Where you are now" />
                  <Text fz="sm">
                    Now play it from memory. The trainer plays {rival} and asks for your moves.
                  </Text>
                  <Button
                    autoFocus
                    leftSection={<IconTargetArrow size={18} />}
                    onClick={() => onPractise(line, from)}
                  >
                    Practise this line
                  </Button>
                  <Group gap="xs" grow>
                    <Button variant="default" onClick={() => go(rewind(path, from))}>
                      See it again
                    </Button>
                    {onNext && (
                      <Button variant="default" onClick={onNext}>
                        Next lesson
                      </Button>
                    )}
                  </Group>
                  {!over && (
                    <Text fz="sm" c="dimmed">
                      Want to see what comes next? Move any piece on the board.
                    </Text>
                  )}
                </Stack>
              </Paper>
            )}

            {(onAdd || choosing) && turn && !building && (
              <PopularReplies
                guide={guide}
                lines={lines}
                startFen={line.startFen}
                before={turn}
                played={reply && !choosing ? reply.san : null}
                canBuild={onAdd !== undefined && engine !== null && !free}
                onChoose={(san) => play([...turn, theirStep(turn, san)])}
                onBuild={(san) => build(turn, theirStep(turn, san))}
              />
            )}
          </Stack>
        </ScrollArea>
      </div>
    </div>
  );
}

export function GetStockfish() {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Text fz="sm" c="dimmed">
        Stockfish is a free chess engine. Install it once, and you can go on from here.
      </Text>
      <Button leftSection={<IconDownload size={18} />} onClick={() => setOpened(true)}>
        Get Stockfish
      </Button>
      <AddEngine opened={opened} setOpened={setOpened} />
    </>
  );
}

export function Points({ points, small }: { points: Point[]; small?: boolean }) {
  return (
    <ul className={classes.points} data-small={small}>
      {points.map(({ kind, text, why }) => {
        const Icon = ICONS[kind] ?? IconPoint;
        return (
          <li key={kind}>
            <Icon size={small ? 16 : 18} />
            <div>
              <Text fz={small ? "sm" : undefined}>{text}</Text>
              {why && (
                <Text fz="sm" c="dimmed">
                  {why}
                </Text>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function GuideNote({ text }: { text: string }) {
  return (
    <div className={classes.guideNote}>
      <Text fz="sm" fw={600} mb={4}>
        From the guide
      </Text>
      <Text fz="sm" className={classes.note}>
        {text}
      </Text>
    </div>
  );
}

function Outcome({ title, points }: { title: string; points: string[] }) {
  return (
    <div>
      <Text fz="sm" fw={600} mb={4}>
        {title}
      </Text>
      {points.map((point) => (
        <Text key={point} fz="sm">
          {point}
        </Text>
      ))}
    </div>
  );
}
