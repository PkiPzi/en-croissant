import { expect, test } from "vitest";
import { stepOf } from "@/trainer/detour";
import { lineOf, newRating, ratingRange, solves, usable } from "../puzzle";

// Black has let White castle and then mate on the back rank. Made up for this test.
const castles = {
    id: 1,
    fen: "6k1/p4ppp/8/8/8/8/5PPP/R3K2R b KQ - 0 1",
    moves: "a7a6 e1g1 a6a5 a1e1",
    rating: 900,
};

test("a puzzle becomes a line that starts with the opponent's move", () => {
    const { line, me } = lineOf(castles);
    expect(me).toBe("white");
    expect(line.steps.map((step) => [step.move.san, step.mine])).toEqual([
        ["a6", false],
        ["O-O", true],
        ["a5", false],
        ["Rae1", true],
    ]);
});

test("only the puzzle's move solves it, or any other checkmate", () => {
    const { line } = lineOf({
        id: 2,
        fen: "6k1/p4ppp/8/8/8/8/5PPP/RR4K1 b - - 0 1",
        moves: "a7a6 a1a6",
        rating: 900,
    });
    const step = line.steps[1];
    const play = (fen: string, san: string) => stepOf([], fen, san, "white");
    expect(solves(step, play(step.move.fenBefore, "Rxa6"))).toBe(true);
    expect(solves(step, play(step.move.fenBefore, "h3"))).toBe(false);
    expect(solves(step, play(step.move.fenBefore, "Rb8#"))).toBe(true);
});

test("puzzles that need a knight, bishop or rook from a pawn are left out", () => {
    const puzzle = (moves: string) => ({ ...castles, moves });
    expect(usable(puzzle("a2a3 b7b8q"))).toBe(true);
    expect(usable(puzzle("a2a1n b7b8"))).toBe(true);
    expect(usable(puzzle("a2a3 b7b8n"))).toBe(false);
});

test("the rating follows the results, quickly at first", () => {
    expect(newRating(1000, 1000, true, 0)).toBe(1040);
    expect(newRating(1000, 1000, false, 0)).toBe(960);
    expect(newRating(1000, 1000, true, 10)).toBe(1012);
    expect(newRating(1000, 1400, false, 10)).toBeGreaterThan(newRating(1000, 1000, false, 10));
    expect(newRating(405, 400, false, 0)).toBe(400);
    expect(ratingRange(1000)).toEqual([850, 1100]);
    expect(ratingRange(500, 2)).toEqual([0, 900]);
});
