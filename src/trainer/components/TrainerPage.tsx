import {
  Badge,
  Button,
  Checkbox,
  Collapse,
  Group,
  Modal,
  Paper,
  Progress,
  ScrollArea,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconCircleCheck, IconFileImport, IconSchool, IconTargetArrow } from "@tabler/icons-react";
import { open } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import type { Color } from "chessops";
import dayjs from "dayjs";
import { useAtomValue } from "jotai";
import { useMemo, useState } from "react";
import ConfirmModal from "@/components/common/ConfirmModal";
import { enginesAtom } from "@/state/atoms";
import { lineId } from "../explain";
import {
  buildLines,
  cardId,
  type Chapter,
  defaultChapters,
  guideName,
  type Line,
  parseGuide,
} from "../guide";
import { findStockfish } from "../engine";
import { addLesson } from "../extra";
import { useGameDatabase } from "../popular";
import { type Deck, deckStats } from "../schedule";
import {
  addGuide,
  deleteExtra,
  deleteGuide,
  finishLesson,
  type Guide,
  loadDeck,
  loadLearned,
  refreshDeck,
  setChapters,
  useDeck,
  useGuides,
} from "../store";
import { Drill } from "./Drill";
import { branchText, Lesson } from "./Lesson";
import { PopularOverview } from "./PopularMoves";
import classes from "./Trainer.module.css";

/** `again`: a lesson learned before. The next one is then simply the next in the list. */
type Activity =
  | { mode: "learn"; line: Line; again: boolean }
  /** Right after a lesson: the moves it taught, from memory. */
  | { mode: "check"; line: Line; again: boolean; ask: string[] }
  | { mode: "practise" };

type Session = {
  guide: Guide;
  lines: Line[];
  deck: Deck;
  learned: Set<string>;
  activity: Activity;
};

type Draft = { name: string; color: Color; pgn: string; chapters: Chapter[] };

export default function TrainerPage() {
  const { data: guides } = useGuides();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const engine = findStockfish(useAtomValue(enginesAtom) ?? []);
  const database = useGameDatabase();

  async function chooseFile() {
    const path = await open({ filters: [{ name: "PGN file", extensions: ["pgn"] }] });
    if (!path) return;
    try {
      const pgn = await readTextFile(path);
      const chapters = parseGuide(pgn);
      if (chapters.length === 0) throw new Error("This file has no chess moves in it.");
      setDraft({
        name: guideName(pgn) ?? "My guide",
        color: chapters.find((c) => c.orientation)?.orientation ?? "white",
        pgn,
        chapters,
      });
    } catch (error) {
      notifications.show({
        color: "red",
        title: "Couldn't import the guide",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async function start(guide: Guide, lines: Line[], activity: Activity) {
    const [deck, learned] = await Promise.all([loadDeck(guide.id), loadLearned(guide.id)]);
    setSession({ guide, lines, deck, learned, activity });
  }

  if (session) {
    const { guide, lines, deck, learned, activity } = session;
    const exit = () => {
      refreshDeck(guide.id);
      setSession(null);
    };
    const learnedLines = lines.filter((line) => learned.has(lineId(line)));
    if (activity.mode === "practise") {
      return <Drill guide={guide} lines={learnedLines} deck={deck} onExit={exit} />;
    }

    const { line, again } = activity;
    const nextAfter = (done: Line) => {
      const next = again
        ? lines[lines.indexOf(lines.includes(done) ? done : line) + 1]
        : lines.find((other) => other !== done && !learned.has(lineId(other)));
      if (!next) return null;
      return () =>
        start(guide, lines, { mode: "learn", line: next, again: learned.has(lineId(next)) });
    };
    if (activity.mode === "check") {
      return (
        <Drill
          guide={guide}
          lines={[line]}
          deck={deck}
          ask={activity.ask}
          onNext={nextAfter(line)}
          onExit={exit}
        />
      );
    }
    return (
      <Lesson
        key={lineId(line)}
        guide={guide}
        lines={lines}
        line={line}
        again={again}
        learned={learnedLines.filter((other) => other !== line)}
        onFinish={(done) => {
          setSession({ ...session, learned: new Set(learned).add(lineId(done)) });
          finishLesson(guide.id, lineId(done)).catch((error) =>
            notifications.show({
              color: "red",
              title: "Couldn't save the lesson",
              message: String(error),
            }),
          );
        }}
        onPractise={(done, from) => {
          const mine = done.steps.filter((step) => step.mine);
          const taught = done.steps.slice(from).filter((step) => step.mine);
          const ask = (taught.length > 0 ? taught : mine).map((step) => cardId(step.move));
          start(guide, lines, { mode: "check", line: done, again, ask });
        }}
        nextAfter={nextAfter}
        onExit={exit}
        onAdd={async (startFen, steps, signal, onMove) => {
          if (!engine || !database) throw new Error("This needs Stockfish and a game database.");
          const others = (guides ?? []).filter((other) => other.id !== guide.id);
          const request = { startFen, steps, signal, onMove };
          const updated = await addLesson({ engine, database }, guide, others, request);
          const added = {
            guide: updated,
            lines: buildLines(updated.chapters, updated.selected, updated.color),
          };
          setSession((now) => {
            if (!now || now.activity.mode === "practise") return now;
            const id = lineId(now.activity.line);
            const line = added.lines.find((other) => lineId(other) === id) ?? now.activity.line;
            return { ...now, ...added, activity: { ...now.activity, line } };
          });
          return added;
        }}
      />
    );
  }

  const importButton = (
    <Button leftSection={<IconFileImport size={18} />} onClick={chooseFile}>
      Import a PGN guide
    </Button>
  );

  return (
    <ScrollArea h="100%">
      <Stack maw="52rem" mx="auto" p="xl" gap="lg">
        <Group justify="space-between">
          <Title order={2}>Opening trainer</Title>
          {guides && guides.length > 0 && importButton}
        </Group>

        {guides?.length === 0 && (
          <Paper withBorder p="xl">
            <Stack align="flex-start">
              <Text>
                Import an annotated PGN, such as a Lichess study. It teaches you each line move by
                move, then asks you to play it from memory.
              </Text>
              {importButton}
            </Stack>
          </Paper>
        )}

        {guides?.map((guide) => (
          <GuideCard
            key={guide.id}
            guide={guide}
            otherGuides={guides.filter((other) => other !== guide)}
            onStart={(lines, activity) => start(guide, lines, activity)}
          />
        ))}
      </Stack>

      <Modal opened={draft !== null} onClose={() => setDraft(null)} title="Import a guide">
        {draft && (
          <Stack>
            <TextInput
              label="Name"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.currentTarget.value })}
            />
            <div>
              <Text fz="sm" fw={500} mb={4}>
                I play
              </Text>
              <SegmentedControl
                fullWidth
                value={draft.color}
                onChange={(color) => setDraft({ ...draft, color: color as Color })}
                data={[
                  { value: "white", label: "White" },
                  { value: "black", label: "Black" },
                ]}
              />
            </div>
            <Text fz="sm" c="dimmed">
              {describeStart(draft)}
            </Text>
            <Button
              disabled={draft.name.trim() === ""}
              onClick={async () => {
                const { name, color, pgn, chapters } = draft;
                await addGuide(name.trim(), color, pgn, defaultChapters(chapters, color));
                setDraft(null);
              }}
            >
              Import
            </Button>
          </Stack>
        )}
      </Modal>
    </ScrollArea>
  );
}

function describeStart({ chapters, color }: Draft) {
  const start = defaultChapters(chapters, color);
  if (start.length === chapters.length) {
    return `${chapters.length} ${chapters.length === 1 ? "chapter" : "chapters"} found.`;
  }
  const group = chapters[start[0]].group;
  return `${chapters.length} chapters found. You'll start with ${start.length}${
    group ? ` from "${group}"` : ""
  } and can add more later.`;
}

type Part = "lessons" | "popular" | "chapters";

function GuideCard({
  guide,
  otherGuides,
  onStart,
}: {
  guide: Guide;
  otherGuides: Guide[];
  onStart: (lines: Line[], activity: Activity) => void;
}) {
  const { data } = useDeck(guide.id);
  const [open, setOpen] = useState<Part | null>(null);
  const [deleting, setDeleting] = useState(false);
  const lines = useMemo(
    () => buildLines(guide.chapters, guide.selected, guide.color),
    [guide.chapters, guide.selected, guide.color],
  );
  if (!data) return null;

  const extras = guide.chapters.filter((chapter) => chapter.extra).length;
  const isLearned = (line: Line) => data.learned.has(lineId(line));
  const learned = lines.filter(isLearned);
  const upcoming = lines.find((line) => !isLearned(line));
  const stats = deckStats(learned, data.deck, data.now);
  const ready = stats.due + stats.fresh;
  const learn = (line: Line) => onStart(lines, { mode: "learn", line, again: isLearned(line) });
  const toggle = (part: Part) => setOpen(open === part ? null : part);

  return (
    <Paper withBorder p="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <div>
            <Title order={4}>{guide.name}</Title>
            <Text fz="sm" c="dimmed">
              You play {guide.color === "white" ? "White" : "Black"}.{" "}
              {guide.selected.length - extras} of {guide.chapters.length - extras} chapters
              {extras > 0 && ` and ${extras} added ${extras === 1 ? "lesson" : "lessons"}`},{" "}
              {lines.length} lines.
            </Text>
          </div>
          <Group gap="xs" wrap="nowrap">
            {lines.length > 0 && (
              <Button
                variant={ready > 0 ? "default" : "filled"}
                leftSection={<IconSchool size={18} />}
                onClick={() => learn(upcoming ?? lines[0])}
              >
                {!upcoming
                  ? "Study again"
                  : learned.length === 0
                    ? "Start learning"
                    : "Learn next line"}
              </Button>
            )}
            <Button
              variant={ready > 0 ? "filled" : "default"}
              leftSection={<IconTargetArrow size={18} />}
              disabled={ready === 0}
              onClick={() => onStart(lines, { mode: "practise" })}
            >
              Practise
            </Button>
          </Group>
        </Group>

        <div>
          <Progress
            value={lines.length ? (learned.length / lines.length) * 100 : 0}
            aria-label="Lines learned"
          />
          <Text fz="sm" c="dimmed" mt={6}>
            {learned.length} of {lines.length} lines learned.{" "}
            {lines.length === 0
              ? "Choose a chapter to start."
              : learned.length === 0
                ? "Learn a line first, then practise it."
                : ready > 0
                  ? `${ready} ${ready === 1 ? "move" : "moves"} ready to practise.`
                  : stats.nextDue
                    ? `Next practice ${dayjs(stats.nextDue).format("D MMM, HH:mm")}.`
                    : ""}
            {learned.length > 0 &&
              !upcoming &&
              " For new lines, see Popular moves or choose more chapters."}
          </Text>
        </div>

        <Group gap="xs">
          <Button variant="default" size="xs" onClick={() => toggle("lessons")}>
            {open === "lessons" ? "Hide lessons" : "All lessons"}
          </Button>
          <Button variant="default" size="xs" onClick={() => toggle("popular")}>
            {open === "popular" ? "Hide popular moves" : "Popular moves"}
          </Button>
          <Button variant="default" size="xs" onClick={() => toggle("chapters")}>
            {open === "chapters" ? "Hide chapters" : "Choose chapters"}
          </Button>
          <Button variant="subtle" color="red" size="xs" onClick={() => setDeleting(true)}>
            Delete
          </Button>
        </Group>

        <Collapse expanded={open === "lessons"}>
          {lines.map((line, i) => (
            <UnstyledButton
              key={lineId(line)}
              className={classes.lessonRow}
              onClick={() => learn(line)}
            >
              <Text fz="sm" c="dimmed" ta="right">
                {i + 1}
              </Text>
              <Text fz="sm">
                {guide.chapters[line.chapter].name}{" "}
                <Text span inherit c="dimmed">
                  {branchText(line, lines)}
                </Text>
              </Text>
              {isLearned(line) && (
                <Text fz="xs" c="green" className={classes.learned}>
                  <IconCircleCheck size={16} /> Learned
                </Text>
              )}
              <Text fz="xs" c="blue" className={classes.action}>
                {isLearned(line) ? "Study again" : "Learn"}
              </Text>
            </UnstyledButton>
          ))}
        </Collapse>
        {/* Only while open: it searches the game database. */}
        {open === "popular" && (
          <PopularOverview
            guide={guide}
            otherGuides={otherGuides}
            lines={lines}
            learned={data.learned}
            onLearn={learn}
          />
        )}
        <Collapse expanded={open === "chapters"}>
          <ChapterList guide={guide} />
        </Collapse>
      </Stack>

      <ConfirmModal
        title="Delete this guide?"
        description={`"${guide.name}" and its practice history will be removed from the trainer. Your PGN file is not touched.`}
        opened={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={() => deleteGuide(guide.id)}
        confirmLabel="Delete"
      />
    </Paper>
  );
}

function ChapterList({ guide }: { guide: Guide }) {
  const selected = new Set(guide.selected);
  const save = (chapters: Chapter[], on: boolean) => {
    const next = new Set(selected);
    for (const { index } of chapters) {
      if (on) next.add(index);
      else next.delete(index);
    }
    setChapters(guide, [...next]);
  };
  const extras = guide.chapters.filter((chapter) => chapter.extra);
  const groups = Map.groupBy(
    guide.chapters.filter((chapter) => !chapter.extra),
    (chapter) => chapter.group,
  );

  return (
    <Stack gap="lg">
      {[...groups].map(([group, chapters]) => {
        const on = chapters.filter((c) => selected.has(c.index)).length;
        return (
          <Stack key={group ?? ""} gap={6}>
            <Checkbox
              fw={600}
              label={group ?? (groups.size > 1 ? "Other chapters" : "All chapters")}
              checked={on === chapters.length}
              indeterminate={on > 0 && on < chapters.length}
              onChange={(e) => save(chapters, e.currentTarget.checked)}
            />
            {chapters.map((chapter) => (
              <Group key={chapter.index} gap="xs" pl="lg" wrap="nowrap">
                <Checkbox
                  size="xs"
                  label={group ? chapter.name.slice(group.length + 1).trim() : chapter.name}
                  checked={selected.has(chapter.index)}
                  onChange={(e) => save([chapter], e.currentTarget.checked)}
                />
                {chapter.orientation && chapter.orientation !== guide.color && (
                  <Badge size="xs" variant="light" color="gray">
                    Taught from {chapter.orientation === "white" ? "White" : "Black"}'s side
                  </Badge>
                )}
                {chapter.skipped.length > 0 && (
                  <Badge size="xs" variant="light" color="yellow">
                    {chapter.skipped.length} unreadable
                  </Badge>
                )}
              </Group>
            ))}
          </Stack>
        );
      })}
      {extras.length > 0 && (
        <Stack gap={6}>
          <Text fz="sm" fw={600}>
            Added lessons
          </Text>
          {extras.map(({ index, name, extra }) => (
            <Group key={index} gap="xs" pl="lg" justify="space-between" wrap="nowrap">
              <Text fz="sm">{name}</Text>
              <Button
                variant="subtle"
                color="red"
                size="compact-xs"
                onClick={() => deleteExtra(extra!.id)}
              >
                Remove
              </Button>
            </Group>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
