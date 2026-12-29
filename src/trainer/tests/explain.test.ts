import { describe, expect, test } from "vitest";
import { branchPly, explainLine, lineId, outcome, sayMove, taughtMoves } from "../explain";
import { factsOf } from "../facts";
import { buildLines, type GuideMove, type Line, parseGuide } from "../guide";
import { STUDY } from "./fixture";

/** A line from bare moves; only the rules of chess decide what is said about it. */
function lineOf(moves: string, fen?: string, color: "white" | "black" = "white"): Line {
    const setup = fen ? `[SetUp "1"]\n[FEN "${fen}"]\n\n` : "";
    return buildLines(parseGuide(`${setup}${moves} *`), [0], color)[0];
}
const lastFacts = (line: Line) => {
    const [previous, move] = [null, ...line.steps.map((s) => s.move)].slice(-2) as [
        GuideMove | null,
        GuideMove,
    ];
    return factsOf(move, previous);
};
const kinds = (line: Line) => lastFacts(line).map((fact) => fact.kind);

describe("facts about a move", () => {
    test("a first pawn move takes the centre and opens lines", () => {
        expect(kinds(lineOf("1. e4"))).toEqual(["centre", "opens"]);
    });

    test("an attack on an unguarded pawn is a threat, guarding it ends that", () => {
        expect(lastFacts(lineOf("1. e4 e5 2. Nf3"))[0]).toMatchObject({
            kind: "threatens",
            pieces: [{ role: "pawn", square: "e5" }],
        });
        expect(lastFacts(lineOf("1. e4 e5 2. Nf3 Nc6"))[0]).toMatchObject({
            kind: "protects",
            piece: { square: "e5" },
            guarded: true,
        });
    });

    test("a piece that can simply be taken threatens nothing", () => {
        // The bishop attacks the rook on a8, but the pawn on c6 takes it.
        const line = lineOf("1. Bd5", "r3k3/8/2p5/8/8/1B6/8/4K3 w - - 0 1");
        expect(lastFacts(line)[0]).toMatchObject({ kind: "sacrifices", reply: null });
        expect(kinds(line)).not.toContain("threatens");
    });

    test("a piece that is only bait says what it wins in return", () => {
        // Taking the knight uncovers the queens, and Black's is unguarded.
        const line = lineOf("1. Nc3", "4k3/8/8/3q4/3p4/8/8/1N1QK3 w - - 0 1");
        expect(lastFacts(line)[0]).toMatchObject({
            kind: "sacrifices",
            piece: { square: "c3" },
            reply: { role: "queen", square: "d5" },
        });
        expect(kinds(line)).toContain("threatens");
    });

    test("pins, en passant and mate", () => {
        expect(kinds(lineOf("1. Re1", "4k3/8/8/8/4n3/8/8/R5K1 w - - 0 1"))).toContain("pins");
        expect(lastFacts(lineOf("1. exd6", "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1"))[0]).toMatchObject({
            kind: "captures",
            passing: true,
            piece: { square: "d5" },
        });
        expect(kinds(lineOf("1. f3 e5 2. g4 Qh4#", undefined, "black"))).toEqual(["mate"]);
    });

    test("the king guarding f7 alone is only a target while a pawn stands there", () => {
        expect(kinds(lineOf("1. e4 e5 2. Bc4"))).toContain("weak-point");
        expect(kinds(lineOf("1. Bc4", "8/5k2/8/8/8/8/8/4KB2 w - - 0 1"))).not.toContain(
            "weak-point",
        );
    });
});

describe("telling it", () => {
    test("moves are said in words", () => {
        expect(sayMove("Nf3")).toBe("Knight to f3");
        expect(sayMove("exd4")).toBe("Pawn takes on d4");
        expect(sayMove("Qxd8+")).toBe("Queen takes on d8");
        expect(sayMove("O-O")).toBe("Castle on the king's side");
        expect(sayMove("e8=Q+")).toBe("Pawn to e8 and becomes a queen");
    });

    test("sides are named from my point of view, and an idea is explained once", () => {
        const white = explainLine(lineOf("1. e4 e5 2. Nf3 Nc6 3. Bc4"), "white");
        expect(white[1][0].text).toBe("Puts Black's pawn in the centre.");
        expect(white[2].find((p) => p.kind === "develops")?.why).toBeTruthy();
        expect(white[4].find((p) => p.kind === "develops")?.why).toBeUndefined();
        const black = explainLine(lineOf("1. e4 e5", undefined, "black"), "black");
        expect(black[0][0].text).toBe("Puts White's pawn in the centre.");
    });

    test("every move gets something to say", () => {
        const chapters = parseGuide(STUDY);
        for (const color of ["white", "black"] as const) {
            for (const line of buildLines(
                chapters,
                chapters.map((c) => c.index),
                color,
            )) {
                for (const points of explainLine(line, color)) expect(points).not.toHaveLength(0);
                expect(outcome(line, color)).not.toHaveLength(0);
            }
        }
    });

    test("the outcome counts material and sees mate", () => {
        expect(outcome(lineOf("1. e4 d5 2. exd5"), "white")[0]).toContain("ahead by a pawn");
        expect(outcome(lineOf("1. f3 e5 2. g4 Qh4#", undefined, "black"), "black")).toEqual([
            "It ends with you giving checkmate.",
        ]);
    });
});

describe("lessons", () => {
    const lines = buildLines(parseGuide(STUDY), [0], "white");

    test("moves taught in an earlier line are skipped", () => {
        expect(taughtMoves(lines[1], [])).toBe(0);
        expect(taughtMoves(lines[1], [lines[0]])).toBe(3);
        expect(taughtMoves(lines[0], [lines[0]])).toBe(0);
    });

    test("lines of one chapter are told apart by where they part", () => {
        expect(branchPly(lines[0], lines)).toBe(3);
        expect(branchPly(lines[0], [lines[0]])).toBeNull();
        expect(lineId(lines[0])).not.toBe(lineId(lines[1]));
    });
});
