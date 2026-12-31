import { makeFen } from "chessops/fen";
import { makeSanAndPlay, parseSan } from "chessops/san";
import useSWRImmutable from "swr/immutable";
import { events, type GoMode, type ScoreValue } from "@/bindings";
import { positionFromFen } from "@/utils/chessops";
import { type Engine, getBestMoves, type LocalEngine } from "@/utils/engines";
import type { Comparison } from "./verdict";

/** Keeps the trainer's engine process apart from those of the analysis tabs. */
const TAB = "trainer";
const THINK_MS = 1000;
const GO: GoMode = { t: "Time", c: THINK_MS };

/** Half the logical cores, less one, so the interface stays smooth. */
export const threads = Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2) - 1);

export function findStockfish(engines: Engine[]): LocalEngine | null {
    const local = engines.filter((engine) => engine.type === "local");
    return local.find((engine) => /stockfish/i.test(engine.name)) ?? local[0] ?? null;
}

export type Search = { score: ScoreValue; sanMoves: string[] };

async function search(engine: LocalEngine, fen: string): Promise<Search> {
    const [pos] = positionFromFen(fen);
    if (!pos) throw new Error("Invalid position");
    if (pos.isEnd()) {
        const winner = pos.outcome()?.winner;
        const score: ScoreValue = winner
            ? { type: "mate", value: winner === "white" ? 1 : -1 }
            : { type: "cp", value: 0 };
        return { score, sanMoves: [] };
    }

    let finish = () => {};
    try {
        return await new Promise<Search>((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error("Stockfish did not answer")),
                THINK_MS + 15_000,
            );
            const listening = events.bestMovesPayload.listen(({ payload }) => {
                if (payload.tab !== TAB || payload.engine !== engine.id || payload.fen !== fen) {
                    return;
                }
                const [best] = payload.bestLines;
                if (payload.progress >= 100 && best) {
                    resolve({ score: best.score.value, sanMoves: best.sanMoves });
                }
            });
            finish = () => {
                clearTimeout(timer);
                listening.then((unlisten) => unlisten());
            };
            // The first call only returns once the engine process ends, so the
            // answer is taken from the events and this is watched for errors.
            listening
                .then(() =>
                    getBestMoves(engine, TAB, GO, {
                        fen,
                        moves: [],
                        extraOptions: [
                            { name: "Threads", value: `${threads}` },
                            { name: "Hash", value: "64" },
                            { name: "MultiPV", value: "1" },
                        ],
                    }),
                )
                .catch(reject);
        });
    } finally {
        finish();
    }
}

function fenAfter(fen: string, san: string): string {
    const pos = positionFromFen(fen)[0]!;
    makeSanAndPlay(pos, parseSan(pos, san)!);
    return makeFen(pos.toSetup());
}

// One engine process, so comparisons wait for each other.
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(run: () => Promise<T>): Promise<T> {
    const result = queue.then(run);
    queue = result.catch(() => {});
    return result;
}

/** Stockfish's view of a position: the score from White's side and the moves it expects. */
export const analyse = (engine: LocalEngine, fen: string): Promise<Search> =>
    enqueue(() => search(engine, fen));

/** The same, kept for as long as the app runs. */
export const useAnalysis = (engine: LocalEngine | null, fen: string | null) =>
    useSWRImmutable(engine && fen && ["trainer-analysis", engine.id, fen], () =>
        analyse(engine!, fen!),
    );

/** Scores my move, the guide's move and Stockfish's own choice from one position. */
export function compareMoves(
    engine: LocalEngine,
    fen: string,
    played: string,
    guide: string,
    signal: AbortSignal,
): Promise<Comparison> {
    return enqueue(async () => {
        const evaluate = async (san: string) => {
            signal.throwIfAborted();
            return { san, score: (await search(engine, fenAfter(fen, san))).score };
        };
        const playedResult = await evaluate(played);
        const guideResult = await evaluate(guide);
        signal.throwIfAborted();
        const own = await search(engine, fen);
        const san = own.sanMoves[0];
        // Reuse the score already shown rather than a second, slightly different one.
        const best = [guideResult, playedResult].find((result) => result.san === san) ?? {
            san,
            score: own.score,
        };
        return { played: playedResult, guide: guideResult, best };
    });
}
