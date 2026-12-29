import { INITIAL_FEN } from "chessops/fen";
import { describe, expect, test } from "vitest";
import {
    buildLines,
    cardId,
    defaultChapters,
    guideName,
    type Line,
    lineCards,
    myMoves,
    nagText,
    parseGuide,
    positionKey,
} from "../guide";
import { STUDY } from "./fixture";

const chapters = parseGuide(STUDY);
const sans = (line: Line) => line.steps.map((step) => step.move.san).join(" ");

describe("reading a guide", () => {
    test("keeps names, groups, variations, comments and symbols", () => {
        expect(guideName(STUDY)).toBe("Test Study");
        expect(chapters.map((c) => c.group)).toEqual([
            "Basics",
            "Basics",
            "Basics",
            "Advanced",
            "Advanced",
        ]);
        expect(chapters[0].intro).toBe("Intro text");
        const [e4] = chapters[0].moves;
        expect(e4.comment).toBe("Note on e4");
        const [nf3, qh5, bc4] = e4.children[0].children;
        expect([nf3.san, nagText(nf3)]).toEqual(["Nf3", "!"]);
        expect([qh5.san, nagText(qh5), qh5.comment]).toEqual(["Qh5", "?!", "Too early"]);
        expect(bc4.comment).toBe("Also good");
        // Arrows and circles are not part of the text.
        expect(nf3.children[0].children[0].comment).toBe("Note on Bc4");
    });

    test("stops at a null move instead of misplacing the moves after it", () => {
        expect(chapters[4].moves[0].children).toEqual([]);
        expect(chapters[4].skipped).toEqual(["--"]);
    });

    test("starts with the first group taught from my side", () => {
        expect(defaultChapters(chapters, "white")).toEqual([0, 1, 2]);
        expect(defaultChapters(chapters, "black")).toEqual([3]);

        const [basics, , , advanced] = chapters;
        const mixed = [basics, advanced, { ...basics, index: 5, orientation: "black" as const }];
        expect(defaultChapters(mixed, "black")).toEqual([5]);
    });
});

describe("drill lines", () => {
    test("my side plays one good move, the opponent plays everything", () => {
        expect(buildLines(chapters, [0], "white").map(sans)).toEqual([
            "e4 e5 Nf3 Nc6 Bc4",
            "e4 e5 Nf3 d6 d4",
        ]);
    });

    test("a chapter that starts mid-opening is joined back to move one", () => {
        const [line] = buildLines(chapters, [1], "white");
        expect(line.startFen).toBe(INITIAL_FEN);
        expect(sans(line)).toBe("e4 e5 Nf3 Nc6 Bc4 Nf6 d3");
    });

    test("a chapter the guide never leads to starts from its own position", () => {
        const fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
        const [line] = buildLines(
            parseGuide(`[SetUp "1"]\n[FEN "${fen}"]\n\n1. e4 Ke7 2. e5 *`),
            [0],
            "white",
        );
        expect([line.startFen, sans(line)]).toEqual([fen, "e4 Ke7 e5"]);
    });

    test("cards are shared between lines but split when chapters disagree", () => {
        const [a] = buildLines(chapters, [1], "white");
        const [b] = buildLines(chapters, [2], "white");
        expect(lineCards(a).slice(0, 3)).toEqual(lineCards(b).slice(0, 3));
        const [d3, castle] = [a.steps.at(-1)!.move, b.steps.at(-1)!.move];
        expect(positionKey(d3.fenBefore)).toBe(positionKey(castle.fenBefore));
        expect(cardId(d3)).not.toBe(cardId(castle));
        expect(
            myMoves(chapters, "white")
                .get(positionKey(d3.fenBefore))!
                .map((m) => m.san),
        ).toEqual(["d3", "O-O"]);
    });
});
