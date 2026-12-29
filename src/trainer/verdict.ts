import type { Color } from "chessops";
import type { ScoreValue } from "@/bindings";
import { formatScore, normalizeScore } from "@/utils/score";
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
