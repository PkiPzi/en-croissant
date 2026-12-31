import { INITIAL_FEN } from "chessops/fen";
import { describe, expect, test } from "vitest";
import type { ScoreValue } from "@/bindings";
import { playOut } from "@/trainer/detour";
import { balance, explainMove } from "../explain";
import { type Game, readChessCom, readLichess } from "../games";
import { gameRating } from "../rating";
import { accuracyOf, judgeGame, type Look } from "../judge";

const cp = (value: number): ScoreValue => ({ type: "cp", value });
const look = (value: number, line = "", second?: [string, number]): Look => ({
    score: cp(value),
    line: line ? line.split(" ") : [],
    second: second ? { san: second[0], score: cp(second[1]) } : null,
});
const play = (sans: string, fen = INITIAL_FEN) => playOut([], fen, [], sans.split(" "), "white");
const labels = (sans: string, looks: Look[], fen?: string, book = 0) =>
    judgeGame(play(sans, fen), looks, book).map(({ label }) => label);

describe("labels", () => {
    test("the size of the loss decides", () => {
        const from = (after: number) => labels("a3", [look(30, "e4 e5"), look(after)])[0];
        expect(from(25)).toBe("excellent");
        expect(from(-10)).toBe("good");
        expect(from(-60)).toBe("inaccuracy");
        expect(from(-130)).toBe("mistake");
        expect(from(-400)).toBe("blunder");
    });

    test("scores are read from the side that moves", () => {
        expect(labels("e4 f6", [look(30, "e4"), look(30, "e5"), look(300)])).toEqual([
            "best",
            "blunder",
        ]);
    });

    test("opening moves are book, unless they lose badly", () => {
        const looks = [look(30, "d4"), look(-10, "c5"), look(300)];
        expect(labels("e4 f6", looks, undefined, 2)).toEqual(["book", "blunder"]);
    });

    test("a piece given up on purpose is brilliant, but not when already winning", () => {
        // The bishop takes a guarded pawn.
        const fen = "6k1/5ppp/8/8/8/3B4/5PPP/6K1 w - - 0 1";
        const second: [string, number] = ["Be4", 50];
        expect(labels("Bxh7+", [look(300, "Bxh7+", second), look(300)], fen)).toEqual([
            "brilliant",
        ]);
        expect(labels("Bxh7+", [look(950, "Bxh7+", ["Be4", 900]), look(950)], fen)).toEqual([
            "best",
        ]);
        // A bishop for two pawns still counts.
        const guarded = "r4rk1/5p2/6p1/7p/8/3B4/2Q2PPP/6K1 w - - 0 1";
        const looks = [look(300, "Bxg6 fxg6 Qxg6+", ["Be4", 20]), look(300, "fxg6 Qxg6+")];
        expect(labels("Bxg6", looks, guarded)).toEqual(["brilliant"]);
        expect(labels("Bxh7+", [look(300, "Be4"), look(-300)], fen)).toEqual(["blunder"]);
    });

    test("the only good move is great, unless it just takes something", () => {
        expect(labels("e4", [look(30, "e4", ["d4", -200]), look(30)])).toEqual(["great"]);
        const fen = "4k3/8/8/3q4/8/2N5/8/4K3 w - - 0 1";
        expect(labels("Nxd5", [look(300, "Nxd5", ["Kd2", -600]), look(300)], fen)).toEqual([
            "best",
        ]);
    });

    test("not using the opponent's mistake is a miss", () => {
        const looks = [look(0, "e4"), look(0, "e5"), look(300, "Nf3"), look(20)];
        expect(labels("e4 f6 a3", looks)[2]).toBe("miss");
    });

    test("one legal move is forced", () => {
        const fen = "7k/8/8/8/8/8/1r6/7K w - - 0 1";
        expect(labels("Kg1", [look(-900, "Kg1"), look(-900)], fen)).toEqual(["forced"]);
    });

    test("accuracy falls with the losses", () => {
        const steps = play("e4 f6 d4");
        const looks = [look(30, "e4"), look(30, "e5"), look(400, "d4"), look(400)];
        const verdicts = judgeGame(steps, looks, 0);
        expect(accuracyOf(steps, verdicts, "white")).toBe(100);
        expect(accuracyOf(steps, verdicts, "black")).toBeLessThan(50);
    });
});

describe("explanations", () => {
    test("material is counted after the captures end, and equal trades are left out", () => {
        const fen = "4k3/8/8/3q4/8/2N5/8/4K3 w - - 0 1";
        expect(balance(fen, play("Nxd5", fen), "white")).toEqual({
            text: "You win a queen.",
            good: true,
        });
        expect(balance(fen, play("Nxd5", fen), "black")).toMatchObject({
            text: "You lose a queen.",
        });
        const trade = play("e4 d5 exd5 Qxd5");
        expect(balance(INITIAL_FEN, trade, "white")).toBeNull();
    });

    test("a blunder names the cost, the answer and the better move", () => {
        const fen = "3qk3/8/8/8/8/2N5/8/4K3 w - - 0 1";
        const steps = play("Nd5", fen);
        const looks = [look(-300, "Ne4"), look(-900, "Qxd5")];
        const why = explainMove(fen, steps, 0, "blunder", looks, "white");
        expect(why.summary[0]).toMatch(/^It costs you/);
        expect(why.next!.steps[0].move.san).toBe("Qxd5");
        expect(why.next!.result).toBe("You lose a knight.");
        expect(why.better!.steps[0].move.san).toBe("Ne4");
        expect(why.accepts).toBeNull();
        expect(why.summary).toHaveLength(1);
    });

    test("material going my way is not shown as the reason a move is bad", () => {
        const fen = "4k3/8/8/3q4/8/2N5/8/4K3 w - - 0 1";
        const looks = [look(900, "Nxd5"), look(300, "Kd8 Nxd5")];
        const why = explainMove(fen, play("Kf2", fen), 0, "mistake", looks, "white");
        expect(why.next!.result).toBeNull();
        expect(why.better!.result).toBe("You win a queen.");
    });

    test("letting the opponent mate is said in so many words", () => {
        const steps = play("f3 e5 g4");
        const looks = [
            look(0, "e4"),
            look(-50, "e5"),
            look(-50, "e4"),
            { score: { type: "mate" as const, value: -1 }, line: ["Qh4#"], second: null },
        ];
        const why = explainMove(INITIAL_FEN, steps, 2, "blunder", looks, "white");
        expect(why.summary).toEqual(["It lets Black force checkmate in 1 move."]);
        expect(why.after).toBe("Your opponent can force checkmate in 1 move.");
    });

    test("a sacrifice shows how it could be taken", () => {
        const fen = "6k1/5ppp/8/8/8/3B4/5PPP/6K1 w - - 0 1";
        const looks = [look(300, "Bxh7+ Kxh7", ["Be4", 50]), look(300, "Kxh7")];
        const why = explainMove(fen, play("Bxh7+", fen), 0, "brilliant", looks, "white");
        expect(why.accepts!.move.san).toBe("Kxh7");
        expect(why.summary[0]).toContain("You offer your bishop");
    });
});

describe("reading games", () => {
    test("Lichess", () => {
        const line = JSON.stringify({
            id: "abcd1234",
            variant: "standard",
            speed: "blitz",
            createdAt: 5,
            winner: "black",
            moves: "e4 e5",
            opening: { name: "Open Game" },
            players: { white: { aiLevel: 3 }, black: { user: { name: "Me" }, rating: 900 } },
        });
        expect(readLichess(line, "me")).toMatchObject({
            id: "lichess:abcd1234",
            me: "black",
            result: "won",
            white: { name: "Stockfish level 3", rating: null },
            sans: ["e4", "e5"],
        });
        expect(readLichess(line.replace("standard", "atomic"), "me")).toBeNull();
    });

    test("Chess.com", () => {
        const game = {
            url: "https://www.chess.com/game/live/42",
            pgn: '[Result "1-0"]\n\n1. e4 {[%clk 0:01:00]} 1... e5 {[%clk 0:01:00]} 1-0',
            rules: "chess",
            time_class: "rapid",
            end_time: 5,
            eco: "https://www.chess.com/openings/Some-Opening-3...exd4-4.Nxd4",
            white: { username: "Me", rating: 900, result: "win" },
            black: { username: "You", rating: 800, result: "resigned" },
        };
        expect(readChessCom(game, "ME")).toMatchObject({
            id: "chesscom:42",
            me: "white",
            result: "won",
            opening: "Some Opening",
            sans: ["e4", "e5"],
        });
        expect(readChessCom({ ...game, rules: "chess960" }, "me")).toBeNull();
    });
});

describe("game rating", () => {
    const game = (speed: string, white: number | null) =>
        ({
            startFen: INITIAL_FEN,
            speed,
            white: { name: "a", rating: white },
            black: { name: "b", rating: 1500 },
        }) as Game;
    /** White loses this many centipawns every move, Black gives them back. */
    const looks = (loss: number, moves = 30) =>
        Array.from({ length: moves * 2 + 1 }, (_, i) => look(i % 2 ? -loss : 0));

    test("starts at the real rating and follows the accuracy", () => {
        const ratings = [0, 30, 60, 120, 300].map(
            (loss) => gameRating(game("blitz", 1000), looks(loss), "white")!.rating,
        );
        expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
        expect(ratings[0]).toBeGreaterThan(1100);
        expect(ratings[4]).toBe(500);
        // 87% is what a blitz player rated 1000 usually reaches.
        const usual = gameRating(game("blitz", 1000), looks(35), "white")!;
        expect(Math.abs(usual.rating - 1000)).toBeLessThan(100);
        expect(usual.betterThan).toBeGreaterThan(30);
        expect(usual.betterThan).toBeLessThan(70);
    });

    test("the same play is worth more in a faster game", () => {
        const at = (speed: string) => gameRating(game(speed, 1800), looks(40), "white")!.betterThan;
        expect(at("bullet")).toBeGreaterThan(at("daily"));
    });

    test("needs a rating and enough moves", () => {
        expect(gameRating(game("rapid", null), looks(30), "white")).toBeNull();
        expect(gameRating(game("rapid", 1000), looks(30, 9), "white")).toBeNull();
        expect(gameRating(game("rapid", 1000), looks(30, 9), "black")).toBeNull();
    });
});
