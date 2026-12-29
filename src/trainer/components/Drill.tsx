import { Button, Group, Paper, ScrollArea, Stack, Text, Title } from "@mantine/core";
import { IconArrowLeft, IconArrowRight, IconBulb, IconEye } from "@tabler/icons-react";
import dayjs from "dayjs";
import { useEffect, useRef, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { positionFromFen } from "@/utils/chessops";
import type { Arrow } from "../arrows";
import { type Line, type LineStep, moveNumber, nagText } from "../guide";
import type { Deck } from "../schedule";
import type { Guide } from "../store";
import { useDrill } from "../useDrill";
import { parseSan } from "chessops/san";
import { makeUci } from "chessops/util";
import { AnswerCard, ARROW } from "./AnswerCard";
import classes from "./Trainer.module.css";
import { TrainerBoard } from "./TrainerBoard";

function uciOf(fen: string, san: string): string | null {
  const [pos] = positionFromFen(fen);
  const move = pos && parseSan(pos, san);
  return move ? makeUci(move) : null;
}

export function Drill({
  guide,
  lines,
  deck,
  ask,
  onNext = null,
  onExit,
}: {
  guide: Guide;
  lines: Line[];
  deck: Deck;
  /** Cards to ask for even when they are not due, e.g. right after a lesson. */
  ask?: string[];
  onNext?: (() => void) | null;
  onExit: () => void;
}) {
  const drill = useDrill(guide, lines, deck, ask);
  const { line, ply, step, myTurn, answer, shown, results, askFrom, totals } = drill;
  const [hintAt, setHintAt] = useState<string | null>(null);
  const done = line !== null && step === null;

  useHotkeys("enter", drill.goOn, { enabled: done, preventDefault: true });

  if (!line) {
    return (
      <Finished
        title={ask ? "You know this line now" : "All done for now"}
        text={`You answered ${totals.right} right and missed ${totals.missed}.${
          drill.nextDue
            ? ` The next position is due ${dayjs(drill.nextDue).format("D MMM, HH:mm")}.`
            : ""
        }`}
        onNext={onNext}
        onExit={onExit}
      />
    );
  }

  const chapter = guide.chapters[line.chapter];
  const last = ply > 0 ? line.steps[ply - 1] : null;
  const fen = step?.move.fenBefore ?? line.steps[ply - 1].move.fenAfter;
  const hintKey = `${line.chapter}/${ply}`;
  // The note on the move just played often names my next move, so it waits.
  const hiddenNote = myTurn && last && !last.mine ? last.move.comment : "";

  const arrows: Arrow[] = [];
  if (step && (answer?.kind === "wrong" || shown)) {
    const compared = typeof answer?.comparison === "object" ? answer.comparison : null;
    const best = compared?.best.san;
    if (best && best !== step.move.san && best !== answer?.san) {
      const uci = uciOf(fen, best);
      if (uci) arrows.push({ san: best, uci, brush: ARROW.best.brush });
    }
    if (answer?.kind === "wrong") {
      arrows.push({ san: answer.san, uci: answer.uci, brush: ARROW.played.brush });
    }
    arrows.push({ san: step.move.san, uci: step.move.uci, brush: ARROW.guide.brush });
  }

  const mine = line.steps.flatMap((s, i) => (s.mine ? [i] : []));

  return (
    <div className={classes.drill}>
      <TrainerBoard
        fen={fen}
        orientation={guide.color}
        lastMove={last ? last.move : null}
        canMove={myTurn}
        arrows={arrows}
        onMove={drill.play}
      />

      <div className={classes.panel}>
        <Group justify="space-between" wrap="nowrap">
          <Button
            variant="subtle"
            size="compact-sm"
            leftSection={<IconArrowLeft size={16} />}
            onClick={onExit}
          >
            Openings
          </Button>
          <Text fz="sm" c="dimmed">
            {totals.right} right, {totals.missed} missed
          </Text>
        </Group>

        <div>
          <Title order={4}>{chapter.name}</Title>
          <Text fz="xs" c="dimmed" mb={6}>
            {mine.length} of your moves in this line
          </Text>
          <div className={classes.track} aria-hidden>
            {mine.map((i) => (
              <span
                key={i}
                data-state={
                  results[i] ?? (i === ply ? "current" : i < askFrom && i < ply ? "known" : "ahead")
                }
              />
            ))}
          </div>
        </div>

        {answer && step ? (
          <AnswerCard answer={answer} move={step.move} color={guide.color} />
        ) : (
          <Paper withBorder p="md" aria-live="polite">
            {done ? (
              <Stack gap="sm">
                <Text fw={600}>
                  {Object.values(results).includes("missed")
                    ? "Line finished. The missed moves will come back."
                    : "Line finished with no misses."}
                </Text>
                <Button rightSection={<IconArrowRight size={16} />} onClick={drill.goOn} autoFocus>
                  {ask ? "Go on" : "Next line"}
                </Button>
              </Stack>
            ) : shown && step ? (
              <Stack gap="xs">
                <Text fw={600}>
                  The guide plays {step.move.san + nagText(step.move)}. Play it on the board.
                </Text>
                {step.move.comment && (
                  <Text fz="sm" className={classes.note}>
                    {step.move.comment}
                  </Text>
                )}
              </Stack>
            ) : myTurn ? (
              <Stack gap="sm">
                <Text fw={600}>
                  {last && !last.mine ? `They played ${last.move.san}. ` : ""}What does the guide
                  play?
                </Text>
                {hiddenNote && hintAt === hintKey && (
                  <Text fz="sm" className={classes.note}>
                    {hiddenNote}
                  </Text>
                )}
                <Group gap="xs">
                  {hiddenNote && hintAt !== hintKey && (
                    <Button
                      variant="light"
                      size="xs"
                      leftSection={<IconBulb size={14} />}
                      onClick={() => setHintAt(hintKey)}
                    >
                      Read the guide's note
                    </Button>
                  )}
                  <Button
                    variant="default"
                    size="xs"
                    leftSection={<IconEye size={14} />}
                    onClick={drill.showMove}
                  >
                    Show the move
                  </Button>
                </Group>
              </Stack>
            ) : (
              <Text c="dimmed">
                {step?.mine ? "Playing the moves you know..." : "Your opponent is moving..."}
              </Text>
            )}
          </Paper>
        )}

        <Played
          startFen={line.startFen}
          steps={line.steps.slice(0, ply)}
          intro={chapter.intro}
          hideLastNote={hiddenNote !== ""}
        />
      </div>
    </div>
  );
}

function Played({
  startFen,
  steps,
  intro,
  hideLastNote,
}: {
  startFen: string;
  steps: LineStep[];
  intro: string;
  hideLastNote: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    viewport.current?.scrollTo({ top: viewport.current.scrollHeight, behavior: "smooth" });
  }, [steps.length]);

  return (
    <ScrollArea className={classes.moves} viewportRef={viewport} offsetScrollbars>
      {intro && (
        <Text fz="sm" c="dimmed" mb="xs" className={classes.note}>
          {intro}
        </Text>
      )}
      {steps.map(({ move, mine }, i) => (
        <div key={i} className={classes.move}>
          <Text fz="sm" fw={mine ? 700 : 400}>
            {moveNumber(startFen, i)} {move.san + nagText(move)}
          </Text>
          <Text fz="sm" className={classes.note}>
            {hideLastNote && i === steps.length - 1 ? "" : move.comment}
          </Text>
        </div>
      ))}
    </ScrollArea>
  );
}

function Finished({
  title,
  text,
  onNext,
  onExit,
}: {
  title: string;
  text: string;
  onNext: (() => void) | null;
  onExit: () => void;
}) {
  return (
    <Stack align="center" justify="center" h="100%" gap="sm">
      <Title order={3}>{title}</Title>
      <Text c="dimmed">{text}</Text>
      <Group>
        <Button variant={onNext ? "default" : "filled"} onClick={onExit}>
          Back to openings
        </Button>
        {onNext && (
          <Button autoFocus onClick={onNext}>
            Next lesson
          </Button>
        )}
      </Group>
    </Stack>
  );
}
