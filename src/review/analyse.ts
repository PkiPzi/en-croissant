import { Channel } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import { commands, type MoveAnalysis } from "@/bindings";
import { playOut } from "@/trainer/detour";
import { threads } from "@/trainer/engine";
import { position } from "@/trainer/facts";
import type { LineStep } from "@/trainer/guide";
import type { LocalEngine } from "@/utils/engines";
import { unwrap } from "@/utils/unwrap";
import type { Game } from "./games";
import type { Look } from "./judge";

/** Per position. A game of 40 moves takes about half a minute. */
const THINK_MS = 400;
const BOOK_PLIES = 30;
const KEPT_MOVES = 12;

export const stepsOf = (game: Game): LineStep[] =>
    playOut([], game.startFen, [], game.sans, game.me);

type Saved = { looks: Look[]; book: number };
export type Review = Saved & { steps: LineStep[] };

function toLooks(steps: LineStep[], results: MoveAnalysis[]): Look[] {
    const looks: Look[] = [];
    for (let i = 0; i <= steps.length; i++) {
        const [best, second] = results[i]?.best ?? [];
        if (best) {
            looks.push({
                score: best.score.value,
                line: best.sanMoves.slice(0, KEPT_MOVES),
                second: second ? { san: second.sanMoves[0], score: second.score.value } : null,
            });
            continue;
        }
        // Only a finished game has a position Stockfish does not look at.
        const winner = i > 0 && position(steps[i - 1].move.fenAfter).outcome()?.winner;
        const score = winner
            ? { type: "mate" as const, value: winner === "white" ? 1 : -1 }
            : { type: "cp" as const, value: 0 };
        looks.push({ score, line: [], second: null });
    }
    return looks;
}

/** How many moves from the start lead to a named opening position. */
async function bookMoves(steps: LineStep[]): Promise<number> {
    const names = await Promise.all(
        steps.slice(0, BOOK_PLIES).map(({ move }) => commands.getOpeningFromFen(move.fenAfter)),
    );
    return names.findLastIndex((name) => name.status === "ok") + 1;
}

/** The saved review of a game, or a new one as soon as there is an engine to make it. */
export function useReview(game: Game, engine: LocalEngine | null) {
    const steps = useMemo(() => stepsOf(game), [game]);
    const [saved, setSaved] = useState<Saved | null | "loading">("loading");
    const [done, setDone] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        commands.trainerGameReview(game.id).then((result) => {
            setSaved(result.status === "ok" && result.data ? JSON.parse(result.data) : null);
        });
    }, [game.id]);

    const enginePath = saved === null ? engine?.path : undefined;
    useEffect(() => {
        if (!enginePath) return;
        const id = `review_${crypto.randomUUID()}`;
        let stopped = false;
        const channel = new Channel<[number, MoveAnalysis]>();
        channel.onmessage = ([index]) => !stopped && setDone(index);

        async function run(path: string) {
            const results = unwrap(
                await commands.analyzeGame(
                    id,
                    path,
                    { t: "Time", c: THINK_MS },
                    {
                        fen: game.startFen,
                        moves: steps.map(({ move }) => move.uci),
                        annotateNovelties: false,
                        referenceDb: null,
                        reversed: false,
                    },
                    [
                        { name: "Threads", value: `${threads}` },
                        { name: "Hash", value: "64" },
                    ],
                    channel,
                ),
            );
            const review = { looks: toLooks(steps, results), book: await bookMoves(steps) };
            if (stopped) return;
            setSaved(review);
            unwrap(await commands.trainerSaveGameReview(game.id, JSON.stringify(review)));
        }
        run(enginePath)
            .catch((e) => !stopped && setError(e instanceof Error ? e.message : String(e)))
            .finally(() => commands.clearProgress(id));
        return () => {
            stopped = true;
            commands.cancelAnalysis(id);
        };
    }, [enginePath, game, steps, attempt]);

    return {
        steps,
        review: saved !== "loading" && saved !== null ? saved : null,
        loading: saved === "loading",
        done,
        error,
        retry: () => {
            setError(null);
            setDone(0);
            setAttempt((n) => n + 1);
        },
    };
}
