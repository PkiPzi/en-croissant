import { type Color, parseUci } from "chessops";
import { makeSan } from "chessops/san";
import { opposite } from "chessops/util";
import { stepOf } from "@/trainer/detour";
import { position } from "@/trainer/facts";
import type { Line, LineStep } from "@/trainer/guide";

export type Puzzle = {
    id: number;
    fen: string;
    /** In UCI, starting with the opponent's move that gives me the chance. */
    moves: string;
    rating: number;
};

/** Where everybody starts, until the first puzzles show more. */
export const START_RATING = 1000;
const LOWEST = 400;
const HIGHEST = 3300;

/** The puzzle as a line of play: the opponent's move, my answer, and so on. */
export function lineOf({ fen, moves }: Puzzle): { line: Line; me: Color } {
    const me = opposite(position(fen).turn);
    const steps: LineStep[] = [];
    for (const uci of moves.split(" ")) {
        const before = steps.at(-1)?.move.fenAfter ?? fen;
        const move = parseUci(uci);
        if (!move) throw new Error(`Unreadable move in the puzzle: ${uci}`);
        steps.push(stepOf([], before, makeSan(position(before), move), me));
    }
    return { line: { chapter: 0, startFen: fen, steps }, me };
}

// shortcut: the board always promotes to a queen, so puzzles that need another piece are left
// out (1 in 5,000). Allow them once the board has a picker.
export const usable = ({ moves }: Puzzle) =>
    !moves.split(" ").some((uci, i) => i % 2 === 1 && /[nbr]$/.test(uci.slice(4)));

/** My rating after a puzzle. The first few move it a lot, to find my level quickly. */
export function newRating(mine: number, puzzle: number, correct: boolean, tried: number): number {
    const expected = 1 / (1 + 10 ** ((puzzle - mine) / 400));
    const step = tried < 10 ? 80 : 24;
    const next = Math.round(mine + step * ((correct ? 1 : 0) - expected));
    return Math.min(HIGHEST, Math.max(LOWEST, next));
}

/** Ratings to pick from: mostly within reach. Wider each time nothing was found. */
export const ratingRange = (mine: number, wider = 0): [number, number] => [
    Math.max(0, mine - 150 * 2 ** wider),
    mine + 100 * 2 ** wider,
];

/** Whether a move solves this step. Another checkmate is as good as the one in the puzzle. */
export const solves = (step: LineStep, played: LineStep) =>
    played.move.san === step.move.san || position(played.move.fenAfter).isCheckmate();
