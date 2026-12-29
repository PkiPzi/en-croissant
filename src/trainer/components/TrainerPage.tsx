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
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconFileImport, IconTargetArrow } from "@tabler/icons-react";
import { open } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import type { Color } from "chessops";
import dayjs from "dayjs";
import { useMemo, useState } from "react";
import ConfirmModal from "@/components/common/ConfirmModal";
import { buildLines, type Chapter, defaultChapters, guideName, parseGuide } from "../guide";
import { type Deck, deckStats } from "../schedule";
import {
  addGuide,
  deleteGuide,
  type Guide,
  loadDeck,
  refreshDeck,
  setChapters,
  useDeck,
  useGuides,
} from "../store";
import { Drill } from "./Drill";

type Draft = { name: string; color: Color; pgn: string; chapters: Chapter[] };

export default function TrainerPage() {
  const { data: guides } = useGuides();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [session, setSession] = useState<{ guide: Guide; deck: Deck } | null>(null);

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

  if (session) {
    return (
      <Drill
        guide={session.guide}
        deck={session.deck}
        onExit={() => {
          refreshDeck(session.guide.id);
          setSession(null);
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
                Import an annotated PGN, such as a Lichess study. The trainer plays the opponent's
                moves from it and asks you for yours.
              </Text>
              {importButton}
            </Stack>
          </Paper>
        )}

        {guides?.map((guide) => (
          <GuideCard
            key={guide.id}
            guide={guide}
            onStart={async () => setSession({ guide, deck: await loadDeck(guide.id) })}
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

function GuideCard({ guide, onStart }: { guide: Guide; onStart: () => void }) {
  const { data } = useDeck(guide.id);
  const [choosing, setChoosing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const lines = useMemo(
    () => buildLines(guide.chapters, guide.selected, guide.color),
    [guide.chapters, guide.selected, guide.color],
  );
  if (!data) return null;

  const stats = deckStats(lines, data.deck, data.now);
  const seen = stats.total - stats.fresh;
  const ready = stats.due + stats.fresh;

  return (
    <Paper withBorder p="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <div>
            <Title order={4}>{guide.name}</Title>
            <Text fz="sm" c="dimmed">
              You play {guide.color === "white" ? "White" : "Black"}. {guide.selected.length} of{" "}
              {guide.chapters.length} chapters, {lines.length} lines.
            </Text>
          </div>
          <Button
            leftSection={<IconTargetArrow size={18} />}
            disabled={ready === 0}
            onClick={onStart}
          >
            Practise
          </Button>
        </Group>

        <div>
          <Progress value={stats.total ? (seen / stats.total) * 100 : 0} aria-label="Moves seen" />
          <Text fz="sm" c="dimmed" mt={6}>
            {seen} of {stats.total} moves seen, {stats.due} due for review.
            {ready === 0 && stats.nextDue
              ? ` Next review ${dayjs(stats.nextDue).format("D MMM, HH:mm")}.`
              : ""}
          </Text>
        </div>

        <Group gap="xs">
          <Button variant="default" size="xs" onClick={() => setChoosing((v) => !v)}>
            {choosing ? "Hide chapters" : "Choose chapters"}
          </Button>
          <Button variant="subtle" color="red" size="xs" onClick={() => setDeleting(true)}>
            Delete
          </Button>
        </Group>

        <Collapse expanded={choosing}>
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
    setChapters(
      guide.id,
      [...next].sort((a, b) => a - b),
    );
  };
  const groups = Map.groupBy(guide.chapters, (chapter) => chapter.group);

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
    </Stack>
  );
}
