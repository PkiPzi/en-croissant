import type { Color } from "chessops";
import type { ScoreValue } from "@/bindings";
import { formatScore, getWinChance, normalizeScore } from "@/utils/score";
import { type GuideMove, isBad, type LineStep } from "./guide";

export type Judgement =
    | { kind: "correct" }
    /** Also a good move in this guide, just not the one this line continues with. */
    | { kind: "other"; move: GuideMove }
    | { kind: "wrong"; note: GuideMove | null };

/** @param elsewhere every move the guide gives for me in this position, in any chapter */
export function judge(step: LineStep, san: string, elsewhere: GuideMove[]): Judgement {
    if (san === step.move.san) return { kind: "correct" };
    const known = [...step.others, ...elsewhere].filter((move) => move.san === san);
    const good = known.find((move) => !isBad(move));
    return good ? { kind: "other", move: good } : { kind: "wrong", note: known[0] ?? null };
}

export type Evaluated = { san: string; score: ScoreValue };
export type Comparison = { played: Evaluated; guide: Evaluated; best: Evaluated };

/** Scores are from White's side, as the app stores them; this turns them to mine. */
const mine = (score: ScoreValue, color: Color): ScoreValue =>
    color === "white" ? score : { ...score, value: -score.value };

/** White's winning chance in percent. */
export const whiteChance = (score: ScoreValue): number =>
    score.type === "mate" ? (score.value > 0 ? 100 : 0) : getWinChance(score.value);

export const scoreText = (score: ScoreValue, color: Color) => formatScore(mine(score, color), 1);

/** One plain sentence comparing my move with the guide's. */
export function compareText({ played, guide }: Comparison, color: Color): string {
    const p = mine(played.score, color);
    const g = mine(guide.score, color);
    if (p.type === "mate" && p.value < 0) {
        return `${played.san} lets your opponent force checkmate.`;
    }
    if (g.type === "mate" && g.value > 0 && !(p.type === "mate" && p.value > 0)) {
        return `${guide.san} forces checkmate. ${played.san} misses it.`;
    }
    if (p.type === "mate" || g.type === "mate") {
        return `${played.san} is also strong, but this guide plays ${guide.san}.`;
    }
    const loss = (normalizeScore(g, "white") - normalizeScore(p, "white")) / 100;
    // Engine scores wobble by about this much from one search to the next.
    if (loss < 0.2) {
        return `Stockfish thinks ${played.san} is about as good. It just isn't this guide's move.`;
    }
    const pawns = loss.toFixed(1);
    return `${played.san} is worse than ${guide.san} by about ${pawns} ${pawns === "1.0" ? "pawn" : "pawns"}.`;
}

export type Grade = { kind: "fine" | "slip" | "mistake"; pawns: number };

/**
 * How much a move costs the side that played it. Judged by winning chances, since
 * a pawn means a lot in a level game and nothing when already winning.
 * @param best the score with the move it is compared to, from White's side
 */
export function gradeMove(best: ScoreValue, played: ScoreValue, mover: Color): Grade {
    const before = normalizeScore(best, mover);
    const after = normalizeScore(played, mover);
    const lost = getWinChance(before) - getWinChance(after);
    // Measured: ordinary opening moves cost up to 2.9 here, dubious ones 4.2 or more.
    const kind = lost < 3.5 ? "fine" : lost < 10 ? "slip" : "mistake";
    return { kind, pawns: Math.max(0, before - after) / 100 };
}

const pawnsText = (pawns: number) =>
    pawns >= 9.5
        ? "the game"
        : `about ${pawns.toFixed(1)} ${pawns.toFixed(1) === "1.0" ? "pawn" : "pawns"}`;

export const costText = (grade: Grade) => pawnsText(grade.pawns);

/** Who is better, in words a beginner can use. */
export function standing(score: ScoreValue, me: Color): string {
    const s = mine(score, me);
    if (s.type === "mate") {
        const moves = `${Math.abs(s.value)} ${Math.abs(s.value) === 1 ? "move" : "moves"}`;
        return s.value > 0
            ? `You can force checkmate in ${moves}.`
            : `Your opponent can force checkmate in ${moves}.`;
    }
    const pawns = s.value / 100;
    const size = Math.abs(pawns);
    if (size < 0.5) return "The game is about even.";
    const much = size < 1.5 ? "a little" : size < 3 ? "clearly" : "much";
    return `You are ${much} ${pawns > 0 ? "better" : "worse"} (${scoreText(score, me)}).`;
}
