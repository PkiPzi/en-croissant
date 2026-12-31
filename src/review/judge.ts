import type { Color } from "chessops";
import { opposite, parseUci } from "chessops/util";
import type { ScoreValue } from "@/bindings";
import { getAccuracy, getWinChance, normalizeScore } from "@/utils/score";
import { position, VALUE, winnable } from "@/trainer/facts";
import type { GuideMove, LineStep } from "@/trainer/guide";

/** What Stockfish saw in one position. Scores are from White's side. */
export type Look = {
    score: ScoreValue;
    /** The best line, as SAN. */
    line: string[];
    /** The second best move, when there is one. */
    second: { san: string; score: ScoreValue } | null;
};

export const LABELS = {
    brilliant: { name: "Brilliant", sign: "!!", color: "#1baca6", says: "is brilliant" },
    great: { name: "Great", sign: "!", color: "#5b8bb0", says: "is a great move" },
    best: { name: "Best", sign: "★", color: "#6f9a37", says: "is the best move" },
    excellent: { name: "Excellent", sign: "✓", color: "#81a94e", says: "is excellent" },
    good: { name: "Good", sign: "✓", color: "#77915f", says: "is a good move" },
    book: { name: "Book", sign: "B", color: "#a88865", says: "is a known opening move" },
    forced: { name: "Forced", sign: "→", color: "#7a8a91", says: "was the only legal move" },
    inaccuracy: { name: "Inaccuracy", sign: "?!", color: "#d9a520", says: "is an inaccuracy" },
    mistake: { name: "Mistake", sign: "?", color: "#e07b28", says: "is a mistake" },
    miss: { name: "Miss", sign: "✗", color: "#e0605a", says: "misses a chance" },
    blunder: { name: "Blunder", sign: "??", color: "#d0312d", says: "is a blunder" },
} as const;

export type Label = keyof typeof LABELS;
export const isPoor = (label: Label) =>
    ["inaccuracy", "mistake", "miss", "blunder"].includes(label);
/** Moves worth stopping at. */
export const isKey = (label: Label) => isPoor(label) || label === "brilliant" || label === "great";

export type Verdict = { label: Label; accuracy: number };

const winFor = (score: ScoreValue, color: Color) => getWinChance(normalizeScore(score, color));

/** Checkmate in this many moves for this side, or null. */
export function mateFor(score: ScoreValue, color: Color): number | null {
    if (score.type !== "mate") return null;
    const moves = color === "white" ? score.value : -score.value;
    return moves > 0 ? moves : null;
}

/**
 * The square of a piece this move lets the opponent win for more than the move
 * itself took. Whether that is wise is for Stockfish to say.
 */
export function offered(move: GuideMove): number | null {
    const before = position(move.fenBefore);
    const after = position(move.fenAfter);
    const { to } = parseUci(move.uci) as { to: number };
    const taken = move.san.includes("x") ? before.board.get(to) : undefined;
    const won = !move.san.includes("x") ? 0 : taken ? VALUE[taken.role] : VALUE.pawn;
    for (const [square, gain] of winnable(after, opposite(move.turn))) {
        if (after.board.get(square)!.role !== "pawn" && gain > won) return square;
    }
    return null;
}

const legalMoves = (fen: string) => {
    let moves = 0;
    for (const to of position(fen).allDests().values()) moves += to.size();
    return moves;
};

/**
 * Labels every move of a game. The limits are in points of winning chance: a pawn
 * matters in a level game and hardly at all in a won one.
 * @param looks one per position, so one more than there are moves
 * @param book how many moves are known opening theory
 */
export function judgeGame(steps: LineStep[], looks: Look[], book: number): Verdict[] {
    const losses: number[] = [];
    return steps.map(({ move }, i) => {
        const [before, after] = [looks[i], looks[i + 1]];
        const me = move.turn;
        const isBest = before.line[0] === move.san;
        const lost = isBest ? 0 : Math.max(0, winFor(before.score, me) - winFor(after.score, me));
        losses.push(lost);
        const accuracy = isBest ? 100 : getAccuracy(before.score, after.score, me);

        const label = (): Label => {
            if (legalMoves(move.fenBefore) === 1) return "forced";
            if (i < book && lost < 10) return "book";
            const second = before.second && winFor(before.second.score, me);
            const ends = winFor(after.score, me);
            if (lost < 2) {
                const needed = second === null || second < 92;
                if (needed && ends >= 45 && offered(move) !== null) return "brilliant";
                // Taking back, or moving a piece that is under attack, is easy to find.
                const { from } = parseUci(move.uci) as { from: number };
                const obvious =
                    move.san.includes("x") ||
                    winnable(position(move.fenBefore), opposite(me)).has(from);
                const only = second !== null && winFor(before.score, me) - second >= 10;
                if (isBest && only && !obvious) return "great";
                return isBest ? "best" : "excellent";
            }
            const mate = mateFor(before.score, me);
            const chance = i > 0 && losses[i - 1] >= 10 && lost >= 10 && ends >= 40;
            if (chance || (mate !== null && mate <= 5 && !mateFor(after.score, me) && lost < 10)) {
                return "miss";
            }
            return lost < 5 ? "good" : lost < 10 ? "inaccuracy" : lost < 20 ? "mistake" : "blunder";
        };
        return { label: label(), accuracy };
    });
}

/** Mean move accuracy of one side, in percent. */
export function accuracyOf(steps: LineStep[], verdicts: Verdict[], color: Color): number | null {
    const own = verdicts.filter((_, i) => steps[i].move.turn === color);
    if (own.length === 0) return null;
    return own.reduce((sum, { accuracy }) => sum + accuracy, 0) / own.length;
}
