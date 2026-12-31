import {
  Anchor,
  Button,
  Divider,
  Group,
  Loader,
  Paper,
  Progress,
  ScrollArea,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import {
  IconArrowLeft,
  IconArrowRight,
  IconBulb,
  IconPlayerPlay,
  IconSparkles,
  IconTargetArrow,
} from "@tabler/icons-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Color } from "chessops";
import { opposite } from "chessops/util";
import { useAtomValue } from "jotai";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import useSWRImmutable from "swr/immutable";
import { enginesAtom } from "@/state/atoms";
import type { Arrow } from "@/trainer/arrows";
import { ARROW } from "@/trainer/components/AnswerCard";
import { GetStockfish, Lesson, Points } from "@/trainer/components/Lesson";
import trainer from "@/trainer/components/Trainer.module.css";
import { TrainerBoard } from "@/trainer/components/TrainerBoard";
import { modelAtom, ModelSelect } from "@/trainer/components/WebCard";
import { stepOf } from "@/trainer/detour";
import { findStockfish, useAnalysis } from "@/trainer/engine";
import { type LineStep, moveNumber } from "@/trainer/guide";
import { playMoveSound } from "@/trainer/useDrill";
import { useReview } from "../analyse";
import { askWhy } from "../ask";
import { type Branch, colorName, type Explanation, explainMove } from "../explain";
import type { Game } from "../games";
import { gameRating } from "../rating";
import {
  accuracyOf,
  isKey,
  isPoor,
  judgeGame,
  type Label,
  LABELS,
  type Look,
  type Verdict,
} from "../judge";
import { WinChart } from "./WinChart";
import classes from "./Review.module.css";

const PLAY_MS = 1100;

/** A line shown on the board in place of the game. */
type Preview = { branch: Branch; at: number; playing: boolean };

export function GameReview({ game, onExit }: { game: Game; onExit: () => void }) {
  const { me, startFen } = game;
  const engine = findStockfish(useAtomValue(enginesAtom) ?? []);
  const { steps, review, loading, done, error, retry } = useReview(game, engine);

  const [ply, setPly] = useState(0);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [coach, setCoach] = useState<LineStep[] | null>(null);

  const verdicts = useMemo(
    () => review && judgeGame(steps, review.looks, review.book),
    [steps, review],
  );
  const last = ply > 0 ? steps[ply - 1] : null;
  const verdict = last && verdicts ? verdicts[ply - 1] : null;
  const explanation = useMemo(
    () =>
      review && verdict
        ? explainMove(startFen, steps, ply - 1, verdict.label, review.looks, me)
        : null,
    [review, verdict, startFen, steps, ply, me],
  );

  function goTo(next: number) {
    if (next < 0 || next > steps.length) return;
    setPly(next);
    setOpen(false);
    setPreview(null);
    if (next === ply + 1) playMoveSound(steps[ply].move.san);
  }

  const nextKey = verdicts
    ? steps.findIndex((step, i) => i >= ply && step.mine && isKey(verdicts[i].label))
    : -1;

  useHotkeys("right", () => goTo(ply + 1), { preventDefault: true, enabled: !coach });
  useHotkeys("left", () => goTo(ply - 1), { preventDefault: true, enabled: !coach });

  const playing = preview?.playing === true;
  const shownAt = preview?.at ?? 0;
  useEffect(() => {
    if (!playing || !preview) return;
    const timer = setTimeout(() => {
      const at = preview.at + 1;
      playMoveSound(preview.branch.steps[at].move.san);
      setPreview({ ...preview, at, playing: at < preview.branch.steps.length - 1 });
    }, PLAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one timer for each move shown
  }, [playing, shownAt, preview?.branch]);

  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    viewport.current?.scrollTo({ top: 0 });
  }, [ply]);

  const title = `${game.white.name} vs ${game.black.name}`;
  if (coach) {
    const chapter = {
      index: 0,
      name: title,
      group: null,
      orientation: null,
      startFen,
      intro: "",
      moves: [],
      skipped: [],
    };
    return (
      <Lesson
        guide={{ id: 0, name: title, color: me, chapters: [chapter], selected: [] }}
        lines={[]}
        line={{ chapter: 0, startFen, steps }}
        learned={[]}
        coach={coach}
        onFinish={() => {}}
        onPractise={() => {}}
        nextAfter={() => null}
        onExit={() => setCoach(null)}
      />
    );
  }

  /** Plays on from here with other moves than those of the game. */
  function leave(at: number, san: string) {
    if (steps[at]?.move.san === san) {
      goTo(at + 1);
      return;
    }
    const fen = at > 0 ? steps[at - 1].move.fenAfter : startFen;
    setPreview(null);
    setCoach([...steps.slice(0, at), stepOf([], fen, san, me)]);
    playMoveSound(san);
  }

  const shown = preview ? preview.branch.steps[preview.at] : last;
  const best = explanation?.better?.steps[0] ?? null;
  const position = preview && preview.branch === explanation?.better ? ply - 1 : ply;
  const showsBest =
    verdict !== null && best !== null && !["book", "forced"].includes(verdict.label);
  const arrows: Arrow[] = showsBest && !preview ? [{ ...best.move, brush: ARROW.guide.brush }] : [];

  return (
    <div className={trainer.drill}>
      <TrainerBoard
        fen={shown?.move.fenAfter ?? startFen}
        orientation={me}
        lastMove={shown?.move ?? null}
        canMove={!preview}
        arrows={arrows}
        onMove={(san) => leave(ply, san)}
        reply={last?.move ?? null}
        onReplace={(san) => leave(ply - 1, san)}
        score={review?.looks[position].score ?? null}
        badge={
          verdict && !preview
            ? { text: LABELS[verdict.label].sign, fill: LABELS[verdict.label].color }
            : null
        }
      />

      <div className={trainer.panel}>
        <Group justify="space-between" wrap="nowrap">
          <Button
            variant="subtle"
            size="compact-sm"
            leftSection={<IconArrowLeft size={16} />}
            onClick={onExit}
          >
            My games
          </Button>
          <Anchor component="button" fz="sm" onClick={() => openUrl(game.url)}>
            Open on {game.site}
          </Anchor>
        </Group>

        <div>
          <Title order={4}>{title}</Title>
          <Text fz="sm" c="dimmed">
            You had {colorName(me)} and {game.result === "drawn" ? "drew" : game.result}.{" "}
            {game.opening}
          </Text>
        </div>

        <Group gap="xs">
          <Button
            variant="default"
            onClick={() => goTo(ply - 1)}
            disabled={ply === 0}
            aria-label="Previous move"
          >
            <IconArrowLeft size={16} />
          </Button>
          <Button
            variant="default"
            onClick={() => goTo(ply + 1)}
            disabled={ply === steps.length}
            aria-label="Next move"
          >
            <IconArrowRight size={16} />
          </Button>
          <Button
            flex={1}
            onClick={() => goTo(nextKey + 1)}
            disabled={nextKey < 0}
            rightSection={<IconArrowRight size={16} />}
          >
            {verdicts && nextKey < 0 ? "No more key moves" : "My next key move"}
          </Button>
        </Group>

        {review && verdicts && (
          <WinChart
            startFen={startFen}
            steps={steps}
            looks={review.looks}
            verdicts={verdicts}
            ply={ply}
            me={me}
            onSelect={goTo}
          />
        )}

        <ScrollArea className={trainer.moves} viewportRef={viewport} offsetScrollbars="present">
          <Stack gap="md">
            {!review && !loading && (
              <Paper withBorder p="md">
                <Stack gap="sm">
                  {error ? (
                    <>
                      <Text>The review didn't finish: {error}</Text>
                      <Button onClick={retry}>Try again</Button>
                    </>
                  ) : engine ? (
                    <>
                      <Text fw={600}>
                        Stockfish is looking at move {Math.floor(done / 2) + 1} of{" "}
                        {Math.ceil(steps.length / 2)}
                      </Text>
                      <Progress value={(done / steps.length) * 100} aria-label="Review progress" />
                      <Text fz="sm" c="dimmed">
                        You can click through the game while you wait.
                      </Text>
                    </>
                  ) : (
                    <>
                      <Text>The review needs Stockfish.</Text>
                      <GetStockfish />
                    </>
                  )}
                </Stack>
              </Paper>
            )}

            {review && verdicts && ply === 0 && (
              <Summary game={game} looks={review.looks} steps={steps} verdicts={verdicts} />
            )}

            {last && verdict && explanation && (
              <Paper withBorder p="md" aria-live="polite">
                <Stack gap="md">
                  <Group gap="sm" wrap="nowrap" align="flex-start">
                    <Sign label={verdict.label} large />
                    <div>
                      <Title order={3}>
                        {last.move.san} {LABELS[verdict.label].says}
                      </Title>
                      <Text c="dimmed" fz="sm">
                        {moveNumber(startFen, ply - 1)}{" "}
                        {last.mine ? "Your move" : `${colorName(opposite(me))}'s move`}.{" "}
                        {explanation.after}
                      </Text>
                    </div>
                  </Group>
                  {showsBest && (
                    <Text>
                      The best move was <b>{best.move.san}</b>.
                    </Text>
                  )}
                  <Group gap="xs" grow>
                    <Button
                      variant={open ? "default" : "filled"}
                      leftSection={<IconBulb size={18} />}
                      onClick={() => {
                        setOpen(!open);
                        setPreview(null);
                      }}
                    >
                      {open ? "Hide" : "Explain"}
                    </Button>
                    {showsBest && (
                      <Button
                        variant="default"
                        leftSection={<IconTargetArrow size={18} />}
                        onClick={() => leave(ply - 1, best.move.san)}
                      >
                        Play {best.move.san}
                      </Button>
                    )}
                  </Group>
                  {open && review && (
                    <Why
                      game={game}
                      steps={steps}
                      ply={ply - 1}
                      label={verdict.label}
                      looks={review.looks}
                      explanation={explanation}
                      preview={preview}
                      onPreview={setPreview}
                    />
                  )}
                </Stack>
              </Paper>
            )}

            <Moves
              startFen={startFen}
              steps={steps}
              verdicts={verdicts}
              ply={ply}
              onSelect={(i) => goTo(i + 1)}
            />
          </Stack>
        </ScrollArea>
      </div>
    </div>
  );
}

function Sign({ label, large }: { label: Label; large?: boolean }) {
  const { sign, color, name } = LABELS[label];
  return (
    <span className={classes.sign} data-large={large} style={{ background: color }} title={name}>
      {sign}
    </span>
  );
}

function Summary({
  game,
  looks,
  steps,
  verdicts,
}: {
  game: Game;
  looks: Look[];
  steps: LineStep[];
  verdicts: Verdict[];
}) {
  const { me } = game;
  const rival = opposite(me);
  const mine = gameRating(game, looks, me);
  const theirs = gameRating(game, looks, rival);
  const count = (label: Label, mine: boolean) =>
    verdicts.filter((verdict, i) => verdict.label === label && steps[i].mine === mine).length;
  const percent = (color: Color) => {
    const accuracy = accuracyOf(steps, verdicts, color);
    return accuracy === null ? "-" : `${accuracy.toFixed(0)}%`;
  };
  return (
    <Paper withBorder p="md">
      <div className={classes.counts}>
        <Text fw={600}>You</Text>
        <span />
        <span />
        <span />
        <Text fw={600}>Opponent</Text>
        <Text fz="xl" fw={700}>
          {percent(me)}
        </Text>
        <span />
        <Text fz="sm" c="dimmed">
          Accuracy
        </Text>
        <span />
        <Text fz="xl" fw={700}>
          {percent(rival)}
        </Text>
        {(mine || theirs) && (
          <>
            <Text fz="xl" fw={700}>
              {mine?.rating ?? "-"}
            </Text>
            <span />
            <Text fz="sm" c="dimmed">
              Game rating
            </Text>
            <span />
            <Text fz="xl" fw={700}>
              {theirs?.rating ?? "-"}
            </Text>
            <Text fz="sm" c="dimmed">
              {game[me].rating ?? "-"}
            </Text>
            <span />
            <Text fz="sm" c="dimmed">
              Real rating
            </Text>
            <span />
            <Text fz="sm" c="dimmed">
              {game[rival].rating ?? "-"}
            </Text>
          </>
        )}
        {(Object.keys(LABELS) as Label[])
          .filter((label) => count(label, true) + count(label, false) > 0)
          .map((label) => (
            <Fragment key={label}>
              <Text>{count(label, true)}</Text>
              <Sign label={label} />
              <Text fz="sm">{LABELS[label].name}</Text>
              <span />
              <Text>{count(label, false)}</Text>
            </Fragment>
          ))}
      </div>
      {mine && (
        <Text fz="sm" mt="md">
          You played more accurately than in {mine.betterThan}% of games by players rated{" "}
          {game[me].rating}.{" "}
          <Text span c="dimmed">
            One game is only a rough guide.
          </Text>
        </Text>
      )}
    </Paper>
  );
}

function Moves({
  startFen,
  steps,
  verdicts,
  ply,
  onSelect,
}: {
  startFen: string;
  steps: LineStep[];
  verdicts: Verdict[] | null;
  ply: number;
  onSelect: (index: number) => void;
}) {
  return (
    <nav className={classes.moves} aria-label="Moves of the game">
      {steps.map(({ move }, i) => (
        <Fragment key={i}>
          {(i === 0 || move.turn === "white") && <span>{moveNumber(startFen, i)}</span>}
          {i === 0 && move.turn === "black" && <span />}
          <button
            type="button"
            aria-current={i === ply - 1 ? "step" : undefined}
            onClick={() => onSelect(i)}
          >
            {verdicts && <Sign label={verdicts[i].label} />}
            {move.san}
          </button>
        </Fragment>
      ))}
    </nav>
  );
}

function Why({
  game,
  steps,
  ply,
  label,
  looks,
  explanation,
  preview,
  onPreview,
}: {
  game: Game;
  steps: LineStep[];
  ply: number;
  label: Label;
  looks: Parameters<typeof askWhy>[4];
  explanation: Explanation;
  preview: Preview | null;
  onPreview: (preview: Preview | null) => void;
}) {
  const { move, mine } = steps[ply];
  const rival = colorName(opposite(game.me));
  const poor = isPoor(label);
  const { summary, own, before, after, next, better, accepts } = explanation;

  return (
    <Stack gap="md">
      <Divider />
      {summary.map((sentence) => (
        <Text key={sentence}>{sentence}</Text>
      ))}
      <Text fz="sm" c="dimmed">
        Before: {before}
        <br />
        After: {after}
      </Text>

      {!poor && (
        <div>
          <Text fw={600} mb="xs">
            What {move.san} does
          </Text>
          <Points points={own} />
        </div>
      )}
      {accepts && <Accepted game={game} step={accepts} mine={mine} />}
      {next && (
        <BranchView
          title={
            poor
              ? mine
                ? `${rival} answers with ${next.steps[0].move.san}`
                : `You can answer with ${next.steps[0].move.san}`
              : "How it goes on"
          }
          branch={next}
          startFen={game.startFen}
          from={ply + 1}
          detail={poor}
          preview={preview}
          onPreview={onPreview}
        />
      )}
      {better && poor && (
        <BranchView
          title={`Better was ${better.steps[0].move.san}`}
          branch={better}
          startFen={game.startFen}
          from={ply}
          detail
          preview={preview}
          onPreview={onPreview}
        />
      )}
      <AskClaude
        game={game}
        steps={steps}
        ply={ply}
        label={label}
        looks={looks}
        explanation={explanation}
      />
    </Stack>
  );
}

/** What happens to someone who takes the offered piece. */
function Accepted({ game, step, mine }: { game: Game; step: LineStep; mine: boolean }) {
  const engine = findStockfish(useAtomValue(enginesAtom) ?? []);
  const { data } = useAnalysis(engine, step.move.fenAfter);
  const taker = mine ? colorName(opposite(game.me)) : "you";
  const reply = data?.sanMoves[0];
  return (
    <Text>
      If {taker} {mine ? "takes" : "take"} with <b>{step.move.san}</b>
      {reply ? (
        <>
          , {mine ? "you play" : `${colorName(opposite(game.me))} plays`} <b>{reply}</b>.
        </>
      ) : (
        "..."
      )}
    </Text>
  );
}

function BranchView({
  title,
  branch,
  startFen,
  from,
  detail,
  preview,
  onPreview,
}: {
  title: string;
  branch: Branch;
  startFen: string;
  /** The ply of its first move. */
  from: number;
  detail: boolean;
  preview: Preview | null;
  onPreview: (preview: Preview | null) => void;
}) {
  const active = preview?.branch === branch ? preview : null;
  const { steps } = branch;
  return (
    <Stack gap="xs">
      <Group justify="space-between" wrap="nowrap">
        <Text fw={600}>{title}</Text>
        <Button
          variant="light"
          size="compact-sm"
          leftSection={<IconPlayerPlay size={14} />}
          onClick={() => {
            playMoveSound(steps[0].move.san);
            onPreview({ branch, at: 0, playing: steps.length > 1 });
          }}
        >
          Show me
        </Button>
      </Group>
      {detail && <Points points={branch.points} small />}
      {branch.result && <Text>{branch.result}</Text>}
      <div className={trainer.strip}>
        {steps.map(({ move, mine }, i) => (
          <Fragment key={i}>
            {(i === 0 || move.turn === "white") && (
              <span className={trainer.number}>{moveNumber(startFen, from + i)}</span>
            )}
            <button
              type="button"
              data-mine={mine || undefined}
              aria-current={active?.at === i ? "step" : undefined}
              onClick={() => {
                playMoveSound(move.san);
                onPreview({ branch, at: i, playing: false });
              }}
            >
              {move.san}
            </button>
          </Fragment>
        ))}
      </div>
      {active && (
        <Button variant="subtle" size="compact-sm" onClick={() => onPreview(null)}>
          Back to the game position
        </Button>
      )}
    </Stack>
  );
}

function AskClaude(props: {
  game: Game;
  steps: LineStep[];
  ply: number;
  label: Label;
  looks: Parameters<typeof askWhy>[4];
  explanation: Explanation;
}) {
  const { game, steps, ply, label, looks, explanation } = props;
  const model = useAtomValue(modelAtom);
  const [asked, setAsked] = useState(false);
  const { data, error, isValidating, mutate } = useSWRImmutable(
    asked && ["review-why", model, game.id, ply],
    () => askWhy(game, steps, ply, label, looks, explanation, model),
    { shouldRetryOnError: false },
  );

  if (!asked) {
    return (
      <Button
        variant="default"
        leftSection={<IconSparkles size={18} />}
        onClick={() => setAsked(true)}
      >
        Explain it in more words
      </Button>
    );
  }
  return (
    <div className={trainer.guideNote} aria-live="polite">
      <Group justify="space-between" wrap="nowrap" mb="xs">
        <Text fz="sm" fw={600}>
          In Claude's words
        </Text>
        <ModelSelect />
      </Group>
      {data ? (
        <Text fz="sm" className={trainer.note}>
          {data}
        </Text>
      ) : isValidating ? (
        <Group gap="xs">
          <Loader size={14} />
          <Text fz="sm" c="dimmed">
            Claude is writing...
          </Text>
        </Group>
      ) : (
        <Group justify="space-between" wrap="nowrap">
          <Text fz="sm">
            That didn't work: {error instanceof Error ? error.message : String(error)}
          </Text>
          <Button size="xs" variant="default" onClick={() => mutate()}>
            Try again
          </Button>
        </Group>
      )}
    </div>
  );
}
