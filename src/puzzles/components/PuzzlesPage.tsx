import {
  Button,
  Group,
  Paper,
  ScrollArea,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconDownload, IconPlayerPlay, IconRepeat } from "@tabler/icons-react";
import { useState } from "react";
import AddPuzzle from "@/components/puzzles/AddPuzzle";
import type { Puzzle } from "../puzzle";
import { dueNow, findPuzzle, useProgress, usePuzzleFile } from "../store";
import { type Topic, TOPIC_GROUPS } from "../topics";
import classes from "./Puzzles.module.css";
import { PuzzleSolver } from "./PuzzleSolver";

type Session = {
  puzzle: Puzzle;
  topic: Topic | null;
  again: boolean;
  /** My rating when the puzzle began. */
  rating: number;
  /** Counts up, so the same puzzle can start afresh. */
  turn: number;
};

export default function PuzzlesPage() {
  const file = usePuzzleFile();
  const progress = useProgress();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);

  const now = progress.data;
  const due = now ? dueNow(now) : [];

  async function start(topic: Topic | null, again: boolean) {
    if (!file.data || !now || loading) return;
    if (again && due.length === 0) {
      setSession(null);
      return;
    }
    setLoading(true);
    try {
      const puzzle = again ? due[0] : await findPuzzle(file.data, now.rating, topic?.id ?? null);
      const turn = (session?.turn ?? 0) + 1;
      setSession({ puzzle, topic, again, rating: now.rating, turn });
    } catch (error) {
      notifications.show({
        color: "red",
        title: "Couldn't load a puzzle",
        message: error instanceof Error ? error.message : String(error),
      });
    }
    setLoading(false);
  }

  if (session && file.data) {
    return (
      <PuzzleSolver
        key={session.turn}
        puzzle={session.puzzle}
        file={file.data}
        topic={session.topic}
        again={session.again}
        rating={session.rating}
        loading={loading}
        onNext={() => start(session.topic, session.again)}
        onExit={() => setSession(null)}
      />
    );
  }

  const problem = file.error ?? progress.error;
  return (
    <ScrollArea h="100%">
      <Stack maw="52rem" mx="auto" p="xl" gap="lg">
        <Title order={2}>Puzzles</Title>

        {problem && (
          <Text>
            The puzzles couldn't be read:{" "}
            {problem instanceof Error ? problem.message : `${problem}`}
          </Text>
        )}

        {file.data === null && (
          <Paper withBorder p="xl">
            <Stack align="flex-start">
              <Text>
                Practise spotting chances on real positions from Lichess games. Each puzzle is
                picked for your level, and you'll see why the answer works. The puzzles are one
                download of about 325 MB, and then they work offline.
              </Text>
              <Button leftSection={<IconDownload size={18} />} onClick={() => setAdding(true)}>
                Get the puzzles
              </Button>
            </Stack>
          </Paper>
        )}
        {adding && (
          <AddPuzzle
            puzzleDbs={[]}
            opened
            setOpened={setAdding}
            setPuzzleDbs={() => {
              file.mutate();
              setAdding(false);
            }}
          />
        )}

        {file.data && now && (
          <>
            <Paper withBorder p="lg">
              <Group justify="space-between" wrap="nowrap">
                <div>
                  <Title order={4}>Your puzzle rating is {now.rating}</Title>
                  <Text fz="sm" c="dimmed">
                    {now.tried === 0
                      ? "It starts at 1000 and finds your level within a few puzzles."
                      : `${now.solved} of ${now.tried} solved without help.`}
                  </Text>
                </div>
                <Group gap="xs" wrap="nowrap">
                  {due.length > 0 && (
                    <Button
                      variant="default"
                      leftSection={<IconRepeat size={18} />}
                      onClick={() => start(null, true)}
                    >
                      Try {due.length} missed again
                    </Button>
                  )}
                  <Button
                    leftSection={<IconPlayerPlay size={18} />}
                    loading={loading}
                    onClick={() => start(null, false)}
                  >
                    Start
                  </Button>
                </Group>
              </Group>
            </Paper>

            {TOPIC_GROUPS.map(({ name, topics }) => (
              <div key={name}>
                <Title order={5} mb="sm">
                  {name}
                </Title>
                <div className={classes.topics}>
                  {topics.map((topic) => (
                    <UnstyledButton
                      key={topic.id}
                      className={classes.topic}
                      onClick={() => start(topic, false)}
                    >
                      <Text fw={600}>{topic.name}</Text>
                      <Text fz="sm" c="dimmed">
                        {topic.idea}
                      </Text>
                    </UnstyledButton>
                  ))}
                </div>
              </div>
            ))}
          </>
        )}
      </Stack>
    </ScrollArea>
  );
}
