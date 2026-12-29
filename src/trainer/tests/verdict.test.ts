import { expect, test } from "vitest";
import { buildLines, parseGuide } from "../guide";
import { compareText, judge, scoreText } from "../verdict";
import { STUDY } from "./fixture";

const chapters = parseGuide(STUDY);
const step = buildLines(chapters, [0], "white")[0].steps[2]; // expects Nf3
const cp = (san: string, value: number) => ({ san, score: { type: "cp" as const, value } });
const mate = (san: string, value: number) => ({ san, score: { type: "mate" as const, value } });

test("tells the line's move, the guide's other moves and mistakes apart", () => {
    expect(judge(step, "Nf3", []).kind).toBe("correct");
    expect(judge(step, "Bc4", [])).toMatchObject({ kind: "other", move: { san: "Bc4" } });
    expect(judge(step, "Qh5", [])).toMatchObject({ kind: "wrong", note: { comment: "Too early" } });
    expect(judge(step, "a3", [])).toEqual({ kind: "wrong", note: null });
});

test("compares moves from my side of the board", () => {
    const best = cp("x", 0);
    const white = { played: cp("a3", -10), guide: cp("Nf3", 40), best };
    expect(compareText(white, "white")).toBe("a3 is worse than Nf3 by about 0.5 pawns.");
    // White's score going up is bad news for Black.
    const black = { played: cp("a6", 150), guide: cp("Nf6", 50), best };
    expect(compareText(black, "black")).toBe("a6 is worse than Nf6 by about 1.0 pawn.");
    expect(scoreText({ type: "cp", value: 150 }, "black")).toBe("-1.5");
});

test("does not call an equal or better move worse", () => {
    const c = { played: cp("d4", 45), guide: cp("Nf3", 30), best: cp("d4", 45) };
    expect(compareText(c, "white")).toContain("about as good");
});

test("explains checkmates in words", () => {
    const best = cp("x", 0);
    expect(compareText({ played: mate("f3", -2), guide: cp("e4", 30), best }, "white")).toBe(
        "f3 lets your opponent force checkmate.",
    );
    expect(compareText({ played: cp("a3", 90), guide: mate("Qf7#", 1), best }, "white")).toBe(
        "Qf7# forces checkmate. a3 misses it.",
    );
    expect(compareText({ played: mate("g5", 2), guide: cp("e5", 0), best }, "black")).toContain(
        "lets your opponent",
    );
});
