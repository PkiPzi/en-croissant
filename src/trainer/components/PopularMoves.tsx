import { Badge, Button, Group, Loader, Paper, Progress, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconChevronRight, IconPlus } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { useAtomValue } from "jotai";
import { type ReactNode, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { enginesAtom } from "@/state/atoms";
import { stepOf } from "../detour";
import { findStockfish } from "../engine";
import { lineId } from "../explain";
import { addLesson, MY_MOVES } from "../extra";
import { type Line, type LineStep, moveNumber } from "../guide";
import {
  type Cover,
  coverOf,
  likeliestSpots,
  type Popular,
  popularMoves,
  shareText,
  type Spot,
  TOP,
  useGameDatabase,
  usePopular,
} from "../popular";
import { type Guide, setChapters } from "../store";
import { movesText } from "../web";
import { GetStockfish } from "./Lesson";
import classes from "./Trainer.module.css";

const rivalOf = (guide: Guide) => (guide.color === "white" ? "Black" : "White");

const levelText = ({ games, below }: Popular) =>
  `${games.toLocaleString("en")} games${below ? ` between players rated under ${below}` : ""}`;

function ReplyRow({
  san,
  share,
  number,
  current,
  onClick,
  children,
}: {
  san: string;
  share: number;
  number: string;
  current?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={classes.replyRow}
      aria-current={current || undefined}
      disabled={!onClick}
      onClick={onClick}
    >
      <Text fz="sm">
        <Text span inherit c="dimmed">
          {number}
        </Text>{" "}
        <Text span inherit fw={600}>
          {san}
        </Text>
      </Text>
      <Progress value={share * 100} size="sm" aria-hidden />
      <Text fz="sm" ta="right">
        {shareText(share)}
      </Text>
      <span className={classes.replyAction}>{children}</span>
    </button>
  );
}

const Action = ({ children, add }: { children: ReactNode; add?: boolean }) => (
  <Text span fz="xs" c={add ? "orange" : "blue"} className={classes.learned}>
    {add && <IconPlus size={14} />}
    {children}
    {!add && <IconChevronRight size={14} />}
  </Text>
);

/** In a lesson: what the opponent plays here most, and a way to learn each answer. */
export function PopularReplies({
  guide,
  lines,
  startFen,
  before,
  played,
  canBuild,
  onChoose,
  onBuild,
}: {
  guide: Guide;
  lines: Line[];
  startFen: string;
  /** The moves up to the opponent's turn. */
  before: LineStep[];
  /** What this lesson has them play. */
  played: string | null;
  /** New lessons need Stockfish. Without it other moves lead off the guide as usual. */
  canBuild: boolean;
  onChoose: (san: string) => void;
  onBuild: (san: string) => void;
}) {
  const database = useGameDatabase();
  const { data, error } = usePopular(database, before.at(-1)?.move.fenAfter ?? startFen);
  const rival = rivalOf(guide);

  if (database === null) return <GetDatabase />;
  // Nothing to learn from an error or an empty list, and the lesson goes on without it.
  if (error || data?.moves.length === 0) return null;
  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <div>
          <Text fw={600}>
            {played ? `What ${rival} plays here most` : `What ${rival} plays next most often`}
          </Text>
          <Text fz="sm" c="dimmed">
            {data
              ? `From ${levelText(data)}. Choose a move to learn your answer.`
              : "Looking it up..."}
          </Text>
        </div>
        <div className={classes.replies}>
          {data?.moves.slice(0, TOP).map(({ san, share }) => {
            const current = san === played;
            const known =
              !canBuild || coverOf(guide, lines, startFen, before, san).in !== "nothing";
            return (
              <ReplyRow
                key={san}
                san={san}
                share={share}
                number={moveNumber(startFen, before.length)}
                current={current}
                onClick={current ? undefined : () => (known ? onChoose : onBuild)(san)}
              >
                {current ? (
                  <Text span fz="xs" c="dimmed">
                    This lesson
                  </Text>
                ) : (
                  <Action add={!known}>{known ? "Learn" : "Add lesson"}</Action>
                )}
              </ReplyRow>
            );
          })}
        </div>
      </Stack>
    </Paper>
  );
}

export function GetDatabase() {
  return (
    <Paper withBorder p="md">
      <Stack gap="sm" align="flex-start">
        <Text fz="sm">
          To see which moves are popular, the app needs a game database. You can download one on the
          Databases page.
        </Text>
        <Button component={Link} to="/databases" variant="default" size="xs">
          Open Databases
        </Button>
      </Stack>
    </Paper>
  );
}

export const buildingText = (move: string, done: number) =>
  `Building a lesson against ${move}: your move ${done + 1} of ${MY_MOVES}.`;

type Missing = { spot: Spot; san: string };
type Work = { at: number; total: number; move: string; done: number };

const SHOWN = 6;

/** On the guide's card: the positions met most often, and which popular moves have no lesson. */
export function PopularOverview({
  guide,
  otherGuides,
  lines,
  learned,
  onLearn,
}: {
  guide: Guide;
  otherGuides: Guide[];
  lines: Line[];
  learned: Set<string>;
  onLearn: (line: Line) => void;
}) {
  const database = useGameDatabase();
  const engine = findStockfish(useAtomValue(enginesAtom) ?? []);
  const [count, setCount] = useState(SHOWN);
  const [work, setWork] = useState<Work | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const { data, error, mutate } = useSWR(
    database && ["trainer-spots", database, guide.id, count, lines.map(lineId).join("|")],
    () => likeliestSpots(lines, guide.color, count, (fen) => popularMoves(database!, fen)),
    { keepPreviousData: true, revalidateOnFocus: false },
  );

  async function add(wanted: Missing[]) {
    if (!engine || !database || work) return;
    const control = new AbortController();
    stop.current = control;
    let into = guide;
    try {
      for (const [at, { spot, san }] of wanted.entries()) {
        const { startFen, steps } = spot;
        const move = `${moveNumber(startFen, steps.length)} ${san}`;
        const fen = steps.at(-1)?.move.fenAfter ?? startFen;
        const busy = (done: number) => setWork({ at, total: wanted.length, move, done });
        busy(0);
        into = await addLesson({ engine, database }, into, otherGuides, {
          startFen,
          steps: [...steps, stepOf(guide.chapters, fen, san, guide.color)],
          signal: control.signal,
          onMove: busy,
        });
      }
    } catch (reason) {
      if (!control.signal.aborted) {
        notifications.show({
          color: "red",
          title: "Couldn't add the lesson",
          message: reason instanceof Error ? reason.message : String(reason),
        });
      }
    }
    if (stop.current === control) setWork(null);
  }

  if (database === null) return <GetDatabase />;
  if (!data) {
    return error ? (
      <Group justify="space-between">
        <Text fz="sm">The game database couldn't be read.</Text>
        <Button size="xs" variant="default" onClick={() => mutate()}>
          Try again
        </Button>
      </Group>
    ) : (
      <Group gap="xs">
        <Loader size={14} />
        <Text fz="sm" c="dimmed">
          Looking through the game database...
        </Text>
      </Group>
    );
  }

  const rows = data.spots.map((spot) => ({
    spot,
    replies: spot.popular.moves.slice(0, TOP).map((move) => ({
      ...move,
      cover: coverOf(guide, lines, spot.startFen, spot.steps, move.san),
    })),
  }));
  const missing: Missing[] = rows.flatMap(({ spot, replies }) =>
    replies.filter(({ cover }) => cover.in === "nothing").map(({ san }) => ({ spot, san })),
  );
  const rival = rivalOf(guide);

  function action(spot: Spot, san: string, cover: Cover) {
    if (cover.in === "nothing") {
      return {
        onClick: engine && !work ? () => add([{ spot, san }]) : undefined,
        label: <Action add>Add lesson</Action>,
      };
    }
    if (cover.in === "chapter") {
      const { index } = guide.chapters[cover.line.chapter];
      return {
        onClick: work ? undefined : () => setChapters(guide, [...guide.selected, index]),
        label: <Action add>Add chapter</Action>,
      };
    }
    const known = learned.has(lineId(cover.line));
    return {
      onClick: () => onLearn(cover.line),
      label: <Action>{known ? "Learned" : "Learn"}</Action>,
    };
  }

  return (
    <Stack gap="lg">
      <Text fz="sm">
        These are the positions you will meet most often, with {rival}'s {TOP} most popular moves in
        each. Add a lesson for any move you want to be ready for.
      </Text>
      {!engine && <GetStockfish />}
      {work ? (
        <Group justify="space-between" wrap="nowrap" aria-live="polite">
          <Group gap="xs" wrap="nowrap">
            <Loader size={14} />
            <Text fz="sm">
              {work.total > 1 && `Lesson ${work.at + 1} of ${work.total}. `}
              {buildingText(work.move, work.done)}
            </Text>
          </Group>
          <Button
            size="xs"
            variant="default"
            onClick={() => {
              stop.current?.abort();
              setWork(null);
            }}
          >
            Stop
          </Button>
        </Group>
      ) : (
        missing.length > 1 &&
        engine && (
          <Button
            variant="default"
            leftSection={<IconPlus size={16} />}
            style={{ alignSelf: "flex-start" }}
            onClick={() => add(missing)}
          >
            Add all {missing.length} missing lessons
          </Button>
        )
      )}

      {rows.map(({ spot, replies }) => (
        <div key={spot.steps.map((step) => step.move.san).join(" ")}>
          <Group justify="space-between" wrap="nowrap" mb={4}>
            <Title order={6}>
              {spot.steps.length > 0 ? movesText(spot.startFen, spot.steps) : "The first move"}
            </Title>
            {spot.reach < 1 && (
              <Badge variant="light" color="gray" style={{ flexShrink: 0 }} tt="none">
                {shareText(spot.reach)} of games
              </Badge>
            )}
          </Group>
          <div className={classes.replies}>
            {replies.map(({ san, share, cover }) => {
              const { onClick, label } = action(spot, san, cover);
              return (
                <ReplyRow
                  key={san}
                  san={san}
                  share={share}
                  number={moveNumber(spot.startFen, spot.steps.length)}
                  onClick={onClick}
                >
                  {label}
                </ReplyRow>
              );
            })}
          </div>
          <Text fz="xs" c="dimmed" mt={4}>
            {levelText(spot.popular)}
          </Text>
        </div>
      ))}

      {data.more && (
        <Button variant="subtle" onClick={() => setCount(data.spots.length + SHOWN)}>
          Show more positions
        </Button>
      )}
    </Stack>
  );
}
