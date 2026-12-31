import {
  Button,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { IconCircleCheck } from "@tabler/icons-react";
import dayjs from "dayjs";
import { useAtom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { type FormEvent, useState } from "react";
import useSWR from "swr";
import { commands } from "@/bindings";
import { unwrap } from "@/utils/unwrap";
import { type Accounts, type Game, recentGames } from "../games";
import { GameReview } from "./GameReview";
import classes from "./Review.module.css";

const accountsAtom = atomWithStorage<Accounts>(
  "review-accounts",
  { lichess: "", chesscom: "" },
  undefined,
  { getOnInit: true },
);
const PAGE = 30;
const RESULT = { won: "Won", lost: "Lost", drawn: "Draw" };

export default function ReviewPage() {
  const [accounts, setAccounts] = useAtom(accountsAtom);
  const [draft, setDraft] = useState(accounts);
  const [count, setCount] = useState(PAGE);
  const [game, setGame] = useState<Game | null>(null);

  const named = accounts.lichess !== "" || accounts.chesscom !== "";
  const { data, error, isValidating, mutate } = useSWR(
    named && ["review-games", accounts.lichess, accounts.chesscom, count],
    () => recentGames(accounts, count),
    { keepPreviousData: true, revalidateOnFocus: false },
  );
  const reviewed = useSWR(
    "reviewed-games",
    async () => new Set(unwrap(await commands.trainerReviewedGames())),
  );

  if (game) {
    return (
      <GameReview
        key={game.id}
        game={game}
        onExit={() => {
          reviewed.mutate();
          setGame(null);
        }}
      />
    );
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const next = { lichess: draft.lichess.trim(), chesscom: draft.chesscom.trim() };
    setCount(PAGE);
    if (next.lichess === accounts.lichess && next.chesscom === accounts.chesscom) mutate();
    else setAccounts(next);
  }

  return (
    <ScrollArea h="100%">
      <Stack maw="52rem" mx="auto" p="xl" gap="lg">
        <Title order={2}>Game review</Title>

        <Paper withBorder p="lg">
          <form onSubmit={save}>
            <Group align="flex-end">
              <TextInput
                flex={1}
                label="Lichess username"
                value={draft.lichess}
                onChange={(e) => setDraft({ ...draft, lichess: e.currentTarget.value })}
              />
              <TextInput
                flex={1}
                label="Chess.com username"
                value={draft.chesscom}
                onChange={(e) => setDraft({ ...draft, chesscom: e.currentTarget.value })}
              />
              <Button
                type="submit"
                loading={isValidating}
                disabled={draft.lichess.trim() === "" && draft.chesscom.trim() === ""}
              >
                Get my games
              </Button>
            </Group>
          </form>
          <Text fz="sm" c="dimmed" mt="xs">
            One is enough. Only your public games are read, so no password is needed.
          </Text>
        </Paper>

        {error && <Text c="red">Couldn't get your games: {String(error)}</Text>}
        {data?.errors.map((message) => (
          <Text key={message} c="red">
            {message}
          </Text>
        ))}
        {named && !data && !error && (
          <Group gap="sm">
            <Loader size={18} />
            <Text c="dimmed">Getting your games...</Text>
          </Group>
        )}
        {data && data.games.length === 0 && data.errors.length === 0 && (
          <Text c="dimmed">No games found.</Text>
        )}

        {named && data && data.games.length > 0 && (
          <Paper withBorder p="xs">
            {data.games.map((item) => {
              const rival = item.me === "white" ? item.black : item.white;
              return (
                <UnstyledButton
                  key={item.id}
                  className={classes.game}
                  onClick={() => setGame(item)}
                >
                  <span
                    className={classes.piece}
                    data-color={item.me}
                    title={`You had ${item.me}`}
                  />
                  <Text
                    fz="sm"
                    fw={600}
                    c={item.result === "won" ? "green" : item.result === "lost" ? "red" : "dimmed"}
                  >
                    {RESULT[item.result]}
                  </Text>
                  <div className={classes.names}>
                    <Text truncate>
                      {rival.name}{" "}
                      <Text span c="dimmed" fz="sm">
                        {rival.rating}
                      </Text>
                    </Text>
                    <Text fz="sm" c="dimmed" truncate>
                      {item.opening || "Unknown opening"}
                    </Text>
                  </div>
                  <Text fz="xs" c="green" className={classes.reviewed}>
                    {reviewed.data?.has(item.id) && (
                      <>
                        <IconCircleCheck size={16} /> Reviewed
                      </>
                    )}
                  </Text>
                  <div className={classes.when}>
                    <Text fz="sm">{dayjs(item.date).format("D MMM YYYY")}</Text>
                    <Text fz="sm" c="dimmed">
                      {item.site}, {item.speed}
                    </Text>
                  </div>
                </UnstyledButton>
              );
            })}
            <Button
              variant="subtle"
              fullWidth
              mt="xs"
              loading={isValidating}
              onClick={() => setCount(count + PAGE)}
            >
              Show older games
            </Button>
          </Paper>
        )}
      </Stack>
    </ScrollArea>
  );
}
