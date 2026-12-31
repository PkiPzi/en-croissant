import type { Color } from "chessops";
import { INITIAL_FEN } from "chessops/fen";
import { expect, test, vi } from "vitest";
import { stepOf } from "../detour";
import type { Search } from "../engine";
import { buildSteps, writeExtra } from "../extra";
import { position } from "../facts";
import { buildLines, type LineStep, parseGuide, withExtras } from "../guide";
import { coverOf, likeliestSpots, type Popular } from "../popular";
import type { Guide } from "../store";
import { STUDY } from "./fixture";

vi.mock("@/state/atoms", () => ({ referenceDbAtom: {}, enginesAtom: {} }));

const chapters = parseGuide(STUDY);
const guide: Guide = { id: 1, name: "Test", color: "white", chapters, selected: [0] };
const lines = buildLines(chapters, [0], "white");

const after = (...sans: string[]) => {
    const steps: LineStep[] = [];
    for (const san of sans) {
        steps.push(stepOf([], steps.at(-1)?.move.fenAfter ?? INITIAL_FEN, san, "white"));
    }
    return steps;
};
const fenAfter = (...sans: string[]) => after(...sans).at(-1)!.move.fenAfter;
const games = (moves: Record<string, number>): Popular => {
    const total = Object.values(moves).reduce((a, b) => a + b, 0);
    return {
        games: total,
        below: null,
        moves: Object.entries(moves).map(([san, n]) => ({ san, games: n, share: n / total })),
    };
};
/** Looks positions up in a table. Anything else was never played. */
const table = (entries: [string, Popular][]) => {
    const known = new Map(entries);
    return async (fen: string) => known.get(fen) ?? games({});
};
const sansOf = (steps: LineStep[]) => steps.map((step) => step.move.san).join(" ");

test("the positions met most often come first, also where a line stops", async () => {
    const lookup = vi.fn(
        table([
            [fenAfter("e4"), games({ e5: 60, c5: 40 })],
            [fenAfter("e4", "e5", "Nf3"), games({ Nc6: 75, d6: 25 })],
            [fenAfter("e4", "e5", "Nf3", "Nc6", "Bc4"), games({ Bc5: 10 })],
            [fenAfter("e4", "e5", "Nf3", "d6", "d4"), games({ exd4: 10 })],
        ]),
    );
    const { spots, more } = await likeliestSpots(lines, "white", 3, lookup);
    expect(spots.map((spot) => [sansOf(spot.steps), spot.reach])).toEqual([
        ["e4", 1],
        ["e4 e5 Nf3", 0.6],
        ["e4 e5 Nf3 Nc6 Bc4", 0.6 * 0.75],
    ]);
    expect(more).toBe(true);
    expect(lookup).toHaveBeenCalledTimes(3);
    const all = await likeliestSpots(lines, "white", 99, lookup);
    expect(all.spots).toHaveLength(4);
    expect(all.more).toBe(false);
});

test("with Black the first position is the start of the game", async () => {
    const [chapter] = parseGuide("1. e4 c5 2. Nf3 d6 *");
    const black = buildLines([chapter], [0], "black");
    const { spots } = await likeliestSpots(
        black,
        "black",
        9,
        table([
            [INITIAL_FEN, games({ e4: 50, d4: 50 })],
            [fenAfter("e4", "c5"), games({ Nf3: 10 })],
        ]),
    );
    expect(spots.map((spot) => [sansOf(spot.steps), spot.reach])).toEqual([
        ["", 1],
        ["e4 c5", 0.5],
    ]);
});

test("a popular move is in my lessons, in another chapter or nowhere", () => {
    const cover = (...sans: string[]) =>
        coverOf(guide, lines, INITIAL_FEN, after(...sans.slice(0, -1)), sans.at(-1)!).in;
    expect(cover("e4", "e5", "Nf3", "d6")).toBe("lessons");
    expect(cover("e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6")).toBe("chapter");
    expect(cover("e4", "c5")).toBe("nothing");
});

const cp = (value: number, ...sanMoves: string[]): Search => ({
    score: { type: "cp", value },
    sanMoves,
});

/** Stockfish likes the first legal move, unless the table says something else. */
const engine = (entries: [string, Search][]) => {
    const known = new Map(entries);
    return async (fen: string) => {
        const found = known.get(fen);
        if (found) return found;
        const { pos, san } = firstMove(fen);
        return pos.isEnd() ? cp(0) : cp(0, san);
    };
};
function firstMove(fen: string) {
    const pos = position(fen);
    const quiet = pos.turn === "white" ? ["a3", "a4", "a5", "a6"] : ["h6", "h5", "h4", "h3"];
    const san = quiet.find((move) => {
        try {
            stepOf([], fen, move, "white");
            return true;
        } catch {
            return false;
        }
    });
    return { pos, san: san ?? "Nf3" };
}

const sicilian = after("e4", "c5");
const sicilianFen = sicilian[1].move.fenAfter;
const request = { startFen: INITIAL_FEN, steps: sicilian, me: "white" as Color };
const nobody = async () => games({});

test("my moves are the usual ones when they are sound, else Stockfish's", async () => {
    const played = table([[sicilianFen, games({ f4: 80, Nf3: 60 })]]);
    const sound = engine([[sicilianFen, cp(30, "Nc3")]]);
    const steps = await buildSteps(
        { analyse: sound, popular: nobody, played, chapters: [] },
        request,
    );
    expect(steps[2].move.san).toBe("f4");
    expect(steps.filter((step) => step.mine)).toHaveLength(1 + 5);
    expect(steps.at(-1)!.mine).toBe(true);

    const f4 = fenAfter("e4", "c5", "f4");
    const nf3 = fenAfter("e4", "c5", "Nf3");
    const poor = (nf3Score: number) =>
        buildSteps(
            {
                analyse: engine([
                    [sicilianFen, cp(30, "Nc3")],
                    [f4, cp(-200, "d5")],
                    [nf3, cp(nf3Score, "d6")],
                ]),
                popular: nobody,
                played,
                chapters: [],
            },
            request,
        );
    expect((await poor(25))[2].move.san).toBe("Nf3");
    expect((await poor(-200))[2].move.san).toBe("Nc3");
});

test("a move from another guide of mine wins, with its note and source", async () => {
    const [other] = parseGuide(
        '[Event "Other"]\n\n1. e4 c5 2. d3 { Quiet start } (2. c3 { Also }) *',
    );
    const steps = await buildSteps(
        {
            analyse: engine([]),
            popular: table([[fenAfter("e4", "c5", "d3"), games({ e5: 50 })]]),
            played: table([[sicilianFen, games({ Nf3: 90 })]]),
            chapters: [{ chapter: other, from: "Other" }],
        },
        request,
    );
    expect(sansOf(steps.slice(0, 4))).toBe("e4 c5 d3 e5");
    expect(steps[2].move.comment).toBe("Quiet start (Other)");
});

test("a mistake of the opponent is marked, whichever side they play", async () => {
    const before = sicilian[1].move.fenBefore;
    const build = (score: number) =>
        buildSteps(
            {
                analyse: engine([
                    [before, cp(20, "e5")],
                    [sicilianFen, cp(score, "Nf3")],
                ]),
                popular: nobody,
                played: nobody,
                chapters: [],
            },
            request,
        );
    expect((await build(300))[1].move.nags).toEqual([2]);
    expect((await build(30))[1].move.nags).toEqual([]);
});

test("stopping ends the work", async () => {
    const control = new AbortController();
    const work = buildSteps(
        { analyse: engine([]), popular: nobody, played: nobody, chapters: [] },
        { ...request, signal: control.signal, onMove: (done) => done === 1 && control.abort() },
    );
    await expect(work).rejects.toThrow();
});

test("an added lesson joins the guide and is always selected", async () => {
    const steps = after("e4", "c5", "Nf3", "d6", "d4");
    steps[1] = { ...steps[1], move: { ...steps[1].move, nags: [2] } };
    steps[2] = { ...steps[2], move: { ...steps[2].move, comment: "A {note}" } };
    const pgn = writeExtra("Against 1... c5", INITIAL_FEN, steps, 1);
    const all = withExtras(chapters, [{ id: 7, pgn }]);
    const extra = all.at(-1)!;
    expect(all).toHaveLength(chapters.length + 1);
    expect(extra).toMatchObject({
        index: chapters.length,
        name: "Against 1... c5",
        orientation: "white",
        extra: { id: 7, ply: 1 },
    });
    const selected = [0, extra.index];
    const added = { ...guide, chapters: all, selected };
    const more = buildLines(all, selected, "white");
    expect(more).toHaveLength(lines.length + 1);
    const last = more.at(-1)!;
    expect(sansOf(last.steps)).toBe("e4 c5 Nf3 d6 d4");
    expect(last.steps[1].move.nags).toEqual([2]);
    expect(last.steps[2].move.comment).toContain("note");
    expect(coverOf(added, more, INITIAL_FEN, after("e4"), "c5")).toEqual({
        in: "lessons",
        line: last,
    });
});
