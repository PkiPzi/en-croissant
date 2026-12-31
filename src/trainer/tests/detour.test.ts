import { describe, expect, test } from "vitest";
import { advance, continueFrom, type Path, rewind, stepOf } from "../detour";
import { INITIAL_FEN as INITIAL } from "chessops/fen";
import { buildLines, type LineStep, parseGuide } from "../guide";
import { gradeMove, standing } from "../verdict";
import { checkAnswer, movesText } from "../web";
import { STUDY } from "./fixture";

const chapters = parseGuide(STUDY);
const guide = { chapters, selected: [0], color: "white" as const };
const lines = buildLines(chapters, [0], "white");

function play(...sans: string[]): LineStep[] {
    const steps: LineStep[] = [];
    for (const san of sans) {
        steps.push(stepOf(chapters, steps.at(-1)?.move.fenAfter ?? INITIAL, san, "white"));
    }
    return steps;
}
const next = (...sans: string[]) => {
    const line = continueFrom(guide, lines, lines[0], play(...sans));
    return line && line.steps.map((step) => step.move.san).join(" ");
};

describe("leaving the line", () => {
    test("another reply the guide covers opens its lesson", () => {
        expect(continueFrom(guide, lines, lines[0], play("e4", "e5", "Nf3", "d6"))).toBe(lines[1]);
    });

    test("another good move of mine is followed too", () => {
        expect(next("e4", "e5", "Bc4", "Nc6", "Nf3")).toBe("e4 e5 Bc4 Nc6 Nf3 Nf6 d3");
    });

    test("a move the guide does not cover leads nowhere", () => {
        expect(next("e4", "c5")).toBeNull();
        // The guide stops here: nothing left to teach.
        expect(next("e4", "e5", "Nf3", "Nc6", "Bc4", "Be7")).toBeNull();
    });

    test("chapters taught from the other side are not used", () => {
        expect(next("d4")).toBeNull();
    });

    test("the guide's own note comes with the move", () => {
        expect(play("e4")[0].move.comment).toBe("Note on e4");
        expect(play("a3")[0].move.comment).toBe("");
    });
});

describe("a lesson's path", () => {
    const start = (...sans: string[]): Path => ({
        line: lines[0],
        steps: play(...sans),
        left: null,
        mistake: false,
        from: 0,
        origin: null,
    });
    const after = (path: Path, ...sans: string[]) => advance(guide, lines, path, play(...sans));

    test("the line's move stays on the line", () => {
        const path = after(start("e4"), "e4", "e5")!;
        expect(path.line).toBe(lines[0]);
        expect(path.left).toBeNull();
    });

    test("another covered reply opens that lesson, and the first one can be found again", () => {
        const jumped = after(start("e4", "e5", "Nf3", "Nc6"), "e4", "e5", "Nf3", "d6")!;
        expect(jumped.line).toBe(lines[1]);
        expect(jumped.from).toBe(3);
        expect(jumped.origin!.line).toBe(lines[0]);
        const back = after(jumped, "e4", "e5", "Nf3", "Nc6")!;
        expect(back).toMatchObject({ line: lines[0], origin: null, from: 0 });
    });

    test("a reply the guide lacks goes off the guide, and back again", () => {
        const off = after(start("e4", "e5"), "e4", "c5")!;
        expect(off.left).toBe(1);
        const further = after(off, "e4", "c5", "Nf3")!;
        expect(further.left).toBe(1);
        expect(rewind(further, 2)).toMatchObject({ left: 1 });
        const back = rewind(further, 1);
        expect(back.left).toBeNull();
        expect(back.steps.map((step) => step.move.san)).toEqual(["e4"]);
    });

    test("my own unknown move, or one the guide calls bad, is judged first", () => {
        expect(after(start("e4", "e5"), "e4", "e5", "a3")).toBeNull();
        expect(after(start("e4", "e5"), "e4", "e5", "Qh5")).toBeNull();
    });

    test("after a mistake the guide's lessons are not picked up again", () => {
        const off: Path = { ...start("e4", "e5", "Qh5"), left: 2, mistake: true };
        expect(after(off, "e4", "e5", "Qh5", "Nc6")).toMatchObject({ left: 2, mistake: true });
    });
});

describe("judging", () => {
    const cp = (value: number) => ({ type: "cp" as const, value });

    test("the same loss matters less when already winning", () => {
        expect(gradeMove(cp(30), cp(20), "white").kind).toBe("fine");
        expect(gradeMove(cp(30), cp(-120), "white").kind).toBe("mistake");
        expect(gradeMove(cp(900), cp(750), "white").kind).toBe("fine");
        expect(gradeMove(cp(-30), cp(120), "black").kind).toBe("mistake");
        expect(gradeMove(cp(30), { type: "mate", value: -2 }, "white").kind).toBe("mistake");
    });

    test("standing is told from my side", () => {
        expect(standing(cp(20), "white")).toBe("The game is about even.");
        expect(standing(cp(200), "black")).toBe("You are clearly worse (-2.0).");
        expect(standing({ type: "mate", value: -3 }, "black")).toBe(
            "You can force checkmate in 3 moves.",
        );
    });
});

describe("web answers", () => {
    const steps = play("e4", "e5", "Nf3", "d6");
    const fen = steps.at(-1)!.move.fenAfter;
    const check = (idea: string, expected = ["d4", "exd4", "Nxd4"]) =>
        checkAnswer({ name: "", idea, plan: [], trap: "", sources: [] }, fen, [expected], steps)
            .idea;

    test("moves are written with their numbers", () => {
        expect(movesText(INITIAL, steps)).toBe("1. e4 e5 2. Nf3 d6");
    });

    test("possible moves, the expected line and plain squares are kept", () => {
        const good =
            "Play 3. d4 and hit e5. After 3...exd4 take with 4. Nxd4. Then Bc4 and castle.";
        expect(check(good)).toBe(good);
    });

    test("a sentence with an impossible move is dropped", () => {
        expect(check("Take the centre. Then Qxf7 wins at once. Castle early.")).toBe(
            "Take the centre. Castle early.",
        );
    });

    test("a field with no words in it counts as empty", () => {
        expect(check('""')).toBe("");
    });

    test("only web links are kept", () => {
        const sources = [
            { title: "ok", url: "https://example.org" },
            { title: "bad", url: "file:///etc/passwd" },
        ];
        const answer = { name: "", idea: "", plan: [], trap: "", sources };
        expect(checkAnswer(answer, fen, [], steps).sources).toHaveLength(1);
    });
});
