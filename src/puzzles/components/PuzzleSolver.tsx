import { Badge, Button, Group, Loader, Paper, ScrollArea, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconArrowLeft, IconArrowRight, IconBulb } from "@tabler/icons-react";
import { useAtomValue } from "jotai";
import { useEffect, useMemo, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import useSWRImmutable from "swr/immutable";
import { enginesAtom } from "@/state/atoms";
import type { Arrow } from "@/trainer/arrows";
import { ARROW } from "@/trainer/components/AnswerCard";
import { Points } from "@/trainer/components/Lesson";
import trainer from "@/trainer/components/Trainer.module.css";
import { TrainerBoard } from "@/trainer/components/TrainerBoard";
import { stepOf } from "@/trainer/detour";
import { findStockfish, useAnalysis } from "@/trainer/engine";
import { explainLine, outcome, sayMove } from "@/trainer/explain";
import { type LineStep, moveNumber } from "@/trainer/guide";
import { playMoveSound } from "@/trainer/useDrill";
import { costText, gradeMove } from "@/trainer/verdict";
import { lineOf, type Puzzle, solves } from "../puzzle";
import { saveAnswer, themesOf } from "../store";
import { type Topic, topicOf } from "../topics";
import classes from "./Puzzles.module.css";

/** Long enough to see the board before the opponent moves. */
const SETTLE_MS = 700;

export function PuzzleSolver({
  puzzle,
  file,
  topic,
  again,
  rating: before,
  loading,
  onNext,
  onExit,
}: {
  puzzle: Puzzle;
  file: string;
  topic: Topic | null;
  /** One I missed before. It does not change my rating. */
  again: boolean;
  /** My rating before this puzzle. */
  rating: number;
  /** The next puzzle is on its way. */
  loading: boolean;
  onNext: () => void;
  onExit: () => void;
}) {
  const { line, me } = useMemo(() => lineOf(puzzle), [puzzle]);
  const { steps, startFen } = line;
  const points = useMemo(() => explainLine(line, me, 0, "Stockfish"), [line, me]);
  const engine = findStockfish(useAtomValue(enginesAtom) ?? []);

  /** How many of the puzzle's moves are on the board. */
  const [at, setAt] = useState(0);
  /** The same while looking back through a finished puzzle. */
  const [view, setView] = useState(steps.length);
  const [wrong, setWrong] = useState<LineStep | null>(null);
  const [help, setHelp] = useState<"none" | "piece" | "move">("none");
  /** Set by the first mistake or hint, or when it is solved without one. */
  const [result, setResult] = useState<"solved" | "missed" | null>(null);
  const [after, setAfter] = useState<number | null>(null);

  const done = at === steps.length;
  const shown = done ? view : at;
  const last = steps[shown - 1]?.move ?? null;
  const fen = last?.fenAfter ?? startFen;
  const next = done ? null : steps[at];
  const myTurn = next?.mine === true;
  const rival = me === "white" ? "Black" : "White";
  const { data: themes } = useSWRImmutable(done && ["puzzle-themes", file, puzzle.id], () =>
    themesOf(file, puzzle.id),
  );
  const ideas = (themes ?? []).flatMap((id) => topicOf(id) ?? []);

  function settle(outcome: "solved" | "missed") {
    if (result) return;
    setResult(outcome);
    saveAnswer(puzzle, outcome === "solved").then(setAfter, (error) =>
      notifications.show({
        color: "red",
        title: "Couldn't save the puzzle",
        message: String(error),
      }),
    );
  }

  useEffect(() => {
    if (!next || next.mine) return;
    const timer = setTimeout(() => {
      playMoveSound(next.move.san);
      setAt((now) => now + 1);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [next]);

  function play(san: string) {
    if (!next) return;
    const played = stepOf([], fen, san, me);
    playMoveSound(played.move.san);
    if (!solves(next, played)) {
      setWrong(played);
      settle("missed");
      return;
    }
    setHelp("none");
    // Another checkmate than the puzzle's ends it just as well.
    const end = played.move.san === next.move.san ? at + 1 : steps.length;
    setAt(end);
    if (end === steps.length) settle("solved");
  }

  function hint() {
    settle("missed");
    setHelp(help === "none" ? "piece" : "move");
  }

  const look = (ply: number) => setView(Math.min(steps.length, Math.max(0, ply)));
  useHotkeys("left", () => done && look(view - 1), { preventDefault: true });
  useHotkeys("right", () => done && look(view + 1), { preventDefault: true });

  const best = useAnalysis(engine, wrong && fen);
  const answered = useAnalysis(engine, wrong && wrong.move.fenAfter);
  const cost =
    wrong && best.data && answered.data
      ? gradeMove(best.data.score, answered.data.score, me)
      : null;
  const reply = answered.data?.sanMoves[0];
  const punish = useMemo(() => {
    if (!wrong || !reply) return null;
    const step = stepOf([], wrong.move.fenAfter, reply, me);
    const all = { ...line, steps: [...steps.slice(0, at), wrong, step] };
    return { step, points: explainLine(all, me, 0, "Stockfish").at(-1)! };
  }, [wrong, reply, line, steps, at, me]);

  const arrows: Arrow[] = [];
  if (wrong && punish) arrows.push({ ...punish.step.move, brush: ARROW.played.brush });
  else if (!wrong && myTurn && help === "move") {
    arrows.push({ ...next.move, brush: ARROW.guide.brush });
  } else if (!wrong && myTurn && help === "piece") {
    const from = next.move.uci.slice(0, 2);
    arrows.push({ san: "", uci: from + from, brush: ARROW.guide.brush });
  }

  // My last right move stays explained until the next one is found.
  const praised = !done && at > 1 ? at - (myTurn ? 2 : 1) : null;
  const change = after === null ? 0 : after - before;

  return (
    <div className={trainer.drill}>
      <TrainerBoard
        fen={wrong ? wrong.move.fenAfter : fen}
        orientation={me}
        lastMove={wrong?.move ?? last}
        canMove={myTurn && !wrong}
        arrows={arrows}
        onMove={play}
      />

      <div className={trainer.panel}>
        <Group justify="space-between" wrap="nowrap">
          <Button
            variant="subtle"
            size="compact-sm"
            leftSection={<IconArrowLeft size={16} />}
            onClick={onExit}
          >
            Puzzles
          </Button>
          <Text fz="sm" c="dimmed" aria-live="polite">
            {again ? "Missed before" : `Your rating ${after ?? before}`}
            {!again && change !== 0 && (
              <Text span inherit c={change > 0 ? "green" : "orange"}>
                {" "}
                ({change > 0 ? "+" : ""}
                {change})
              </Text>
            )}
          </Text>
        </Group>

        <div>
          <Title order={4}>{topic?.name ?? "Find the best move"}</Title>
          <Text fz="sm" c="dimmed">
            You play {me === "white" ? "White" : "Black"}. Puzzle rating {puzzle.rating}.
          </Text>
        </div>

        {done ? (
          <Button
            autoFocus
            loading={loading}
            rightSection={<IconArrowRight size={16} />}
            onClick={onNext}
          >
            Next puzzle
          </Button>
        ) : (
          !wrong && (
            <Button
              variant="default"
              leftSection={<IconBulb size={18} />}
              disabled={!myTurn || help === "move"}
              onClick={hint}
            >
              {help === "none" ? "Give me a hint" : "Show the move"}
            </Button>
          )
        )}

        <ScrollArea className={trainer.moves} offsetScrollbars="present">
          <Stack gap="md">
            {!done && !wrong && (
              <Paper withBorder p="md" aria-live="polite">
                <Stack gap="sm">
                  <Text fw={600}>
                    {!myTurn
                      ? `${rival} is moving...`
                      : at === 1
                        ? `${rival} played ${steps[0].move.san}. What is your best move?`
                        : `Right. ${rival} answered ${steps[at - 1].move.san}. What now?`}
                  </Text>
                  {topic && <Text fz="sm">{topic.idea}</Text>}
                  {help === "piece" && <Text fz="sm">Use the piece with the green ring.</Text>}
                  {help === "move" && next && (
                    <Text fz="sm">
                      The move is {next.move.san}: {sayMove(next.move.san)}. Play it on the board.
                    </Text>
                  )}
                </Stack>
              </Paper>
            )}

            {praised !== null && !wrong && (
              <Paper withBorder p="md">
                <Text fw={600} mb="xs">
                  Why {steps[praised].move.san} was right
                </Text>
                <Points points={points[praised]} small />
              </Paper>
            )}

            {wrong && (
              <Paper withBorder p="md" aria-live="polite">
                <Stack gap="md">
                  <div>
                    <Title order={3}>{wrong.move.san} isn't it</Title>
                    {cost && (
                      <Text c="dimmed">
                        {cost.kind === "mistake"
                          ? `It costs you ${costText(cost)}.`
                          : "It's playable, but there is something stronger."}
                      </Text>
                    )}
                  </div>
                  {engine && !answered.data && !answered.error && (
                    <Group gap="sm">
                      <Loader size={18} />
                      <Text fz="sm">Checking it with Stockfish...</Text>
                    </Group>
                  )}
                  {punish && (
                    <div>
                      <Text fw={600} mb="xs">
                        {rival}'s best answer is {punish.step.move.san}
                      </Text>
                      <Points points={punish.points} />
                    </div>
                  )}
                  <Group gap="xs" grow>
                    <Button autoFocus onClick={() => setWrong(null)}>
                      Try again
                    </Button>
                    <Button
                      variant="default"
                      onClick={() => {
                        setWrong(null);
                        setHelp("move");
                      }}
                    >
                      Show the move
                    </Button>
                  </Group>
                </Stack>
              </Paper>
            )}

            {done && (
              <Paper withBorder p="md" aria-live="polite">
                <Stack gap="md">
                  <div>
                    <Title order={3}>{result === "solved" ? "Solved" : "That's the answer"}</Title>
                    {result === "missed" && (
                      <Text fz="sm" c="dimmed">
                        This puzzle will come back later, so you can try it again.
                      </Text>
                    )}
                  </div>
                  {ideas.length > 0 && (
                    <Stack gap="xs">
                      {ideas.map(({ id, name, idea }) => (
                        <Text key={id} fz="sm">
                          <Badge variant="light" tt="none" mr={6}>
                            {name}
                          </Badge>
                          {idea}
                        </Text>
                      ))}
                    </Stack>
                  )}
                  <ol className={classes.solution}>
                    {steps.map(({ move, mine }, i) => (
                      <li key={move.fenAfter}>
                        <Button
                          variant={view === i + 1 ? "light" : "subtle"}
                          size="compact-sm"
                          mb={4}
                          color={mine ? undefined : "gray"}
                          aria-current={view === i + 1 ? "step" : undefined}
                          onClick={() => look(i + 1)}
                        >
                          {moveNumber(startFen, i)} {move.san}
                        </Button>
                        {mine && <Points points={points[i]} small />}
                      </li>
                    ))}
                  </ol>
                  <div>
                    <Text fz="sm" fw={600} mb={4}>
                      Where you are now
                    </Text>
                    {/* The rest is about openings: pieces in the game, a king in the middle. */}
                    <Text fz="sm">{outcome(line, me)[0]}</Text>
                  </div>
                </Stack>
              </Paper>
            )}
          </Stack>
        </ScrollArea>
      </div>
    </div>
  );
}
