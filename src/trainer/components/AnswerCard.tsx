import { Alert, Anchor, Loader, Paper, Stack, Text } from "@mantine/core";
import { Link } from "@tanstack/react-router";
import type { Color } from "chessops";
import { type GuideMove, nagText } from "../guide";
import type { Answer } from "../useDrill";
import { compareText, scoreText } from "../verdict";
import classes from "./Trainer.module.css";

export const ARROW = {
  played: { brush: "red", color: "#882020" },
  guide: { brush: "green", color: "#15781b" },
  best: { brush: "blue", color: "#003088" },
};

export function AnswerCard({
  answer,
  move,
  color,
}: {
  answer: Answer;
  move: GuideMove;
  color: Color;
}) {
  if (answer.kind === "other") {
    return (
      <Alert color="blue" title={`${answer.san} is also in this guide`}>
        <Text fz="sm">
          This line continues with a different move. Try again, it doesn't count as a miss.
        </Text>
        {answer.move.comment && (
          <Text fz="sm" mt="xs" c="dimmed" className={classes.note}>
            {answer.move.comment}
          </Text>
        )}
      </Alert>
    );
  }
  if (answer.kind !== "wrong") return null;

  const { comparison, note } = answer;
  const compared = comparison !== null && typeof comparison === "object" ? comparison : null;
  const rows = [
    { ...ARROW.played, label: "You played", san: answer.san, result: compared?.played },
    { ...ARROW.guide, label: "The guide", san: move.san, result: compared?.guide },
    { ...ARROW.best, label: "Stockfish", san: compared?.best.san, result: compared?.best },
  ];

  return (
    <Paper withBorder p="md" aria-live="polite">
      <Stack gap="sm">
        <Text fw={600}>The guide plays {move.san + nagText(move)} here</Text>

        <div className={classes.compare}>
          {rows.map((row) => (
            <Row key={row.label} {...row} waiting={comparison === "thinking"} side={color} />
          ))}
        </div>

        {compared && <Text fz="sm">{compareText(compared, color)}</Text>}
        {comparison === "failed" && (
          <Text fz="sm" c="dimmed">
            Stockfish couldn't compare the moves this time.
          </Text>
        )}
        {comparison === "no-engine" && (
          <Text fz="sm" c="dimmed">
            To see how the moves compare,{" "}
            <Anchor component={Link} to="/engines" fz="sm">
              install Stockfish
            </Anchor>{" "}
            on the Engines page.
          </Text>
        )}

        {note?.comment && <Note title={`About ${answer.san}`} text={note.comment} />}
        {move.comment && <Note title={`About ${move.san}`} text={move.comment} />}
        <Text fz="sm" c="dimmed">
          Play {move.san} on the board to go on. This position will come back soon.
        </Text>
      </Stack>
    </Paper>
  );
}

function Row({
  label,
  color,
  san,
  result,
  waiting,
  side,
}: {
  label: string;
  color: string;
  san?: string;
  result?: { score: Parameters<typeof scoreText>[0] };
  waiting: boolean;
  side: Color;
}) {
  return (
    <>
      <span className={classes.swatch} style={{ background: color }} />
      <Text fz="sm" c="dimmed">
        {label}
      </Text>
      <Text fz="sm" fw={600}>
        {san ?? ""}
      </Text>
      <Text fz="sm" className={classes.score}>
        {result ? scoreText(result.score, side) : waiting && <Loader size={12} />}
      </Text>
    </>
  );
}

function Note({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <Text fz="xs" fw={600}>
        {title}
      </Text>
      <Text fz="sm" className={classes.note}>
        {text}
      </Text>
    </div>
  );
}
