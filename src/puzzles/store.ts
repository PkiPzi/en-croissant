import useSWR, { mutate } from "swr";
import type { Card } from "ts-fsrs";
import { commands } from "@/bindings";
import { isDue, review } from "@/trainer/schedule";
import { getPuzzleDatabases } from "@/utils/puzzles";
import { unwrap } from "@/utils/unwrap";
import { newRating, type Puzzle, ratingRange, START_RATING, usable } from "./puzzle";

type Missed = { puzzle: Puzzle; card: Card };
export type Progress = { rating: number; tried: number; solved: number; missed: Missed[] };

const PROGRESS = "puzzle-progress";
/** Remembered for this long means known, so the puzzle stops coming back. */
const KNOWN_DAYS = 21;

const loadProgress = async (): Promise<Progress> => {
    const { rating, missed, ...counts } = unwrap(await commands.trainerPuzzles());
    return {
        ...counts,
        rating: rating ?? START_RATING,
        missed: missed.map((saved) => JSON.parse(saved)),
    };
};

/** Read again now and then, so missed puzzles show up as soon as they are due. */
export const useProgress = () => useSWR(PROGRESS, loadProgress, { refreshInterval: 30_000 });

export const dueNow = ({ missed }: Progress) =>
    missed.filter(({ card }) => isDue(card, new Date())).map(({ puzzle }) => puzzle);

/** The biggest puzzle file, or null when none is installed. */
export const usePuzzleFile = () =>
    useSWR("puzzle-file", async () => {
        const files = await getPuzzleDatabases();
        return files.sort((a, b) => b.puzzleCount - a.puzzleCount)[0]?.path ?? null;
    });

/** A new puzzle around my level. */
export async function findPuzzle(
    file: string,
    rating: number,
    topic: string | null,
): Promise<Puzzle> {
    let problem = "";
    for (let wider = 0; wider < 5; wider++) {
        const [from, to] = ratingRange(rating, wider);
        for (let pick = 0; pick < 5; pick++) {
            const found = await commands.getPuzzle(file, from, to, topic);
            if (found.status === "error") {
                problem = found.error;
                break;
            }
            const { id, fen, moves, rating: level } = found.data;
            const puzzle = { id, fen, moves, rating: level };
            if (usable(puzzle)) return puzzle;
        }
    }
    throw new Error(problem || "No puzzle found.");
}

export const themesOf = async (file: string, puzzle: number) =>
    unwrap(await commands.getThemesForPuzzle(file, puzzle));

/** Saves the first answer to a puzzle, and returns my rating after it. */
export async function saveAnswer(puzzle: Puzzle, correct: boolean): Promise<number> {
    // Read from disk: the copy on screen may be behind.
    const now = await loadProgress();
    const known = now.missed.find((missed) => missed.puzzle.id === puzzle.id);
    // Trying a missed puzzle again says nothing new about my level.
    const rating = known ? null : newRating(now.rating, puzzle.rating, correct, now.tried);
    const card = known || !correct ? review(known?.card, correct, new Date()) : null;
    const again =
        card && card.scheduled_days < KNOWN_DAYS ? JSON.stringify({ puzzle, card }) : null;
    unwrap(await commands.trainerSavePuzzle(puzzle.id, correct, rating, again));
    await mutate(PROGRESS);
    return rating ?? now.rating;
}
