import type { Color } from "chessops";
import { getAccuracy } from "@/utils/score";
import type { Game } from "./games";
import type { Look } from "./judge";

/**
 * How accurate a normal game is, fitted on 63,000 sides of rated Lichess games with
 * computer scores (database.lichess.org, November 2026). With e = sqrt(101 - accuracy):
 * mean e = base + rating * (rating / 1000) + length * ln(moves), and the same for its spread.
 */
const NORMAL = {
    fast: { base: 4.8418, rating: -0.2053, length: -0.253, spread: 1.389, spreadLength: -0.1597 },
    blitz: { base: 4.7695, rating: -0.4313, length: -0.161, spread: 1.3118, spreadLength: -0.169 },
    slow: { base: 5.0493, rating: -0.4843, length: -0.2354, spread: 1.3992, spreadLength: -0.1818 },
};
const MIN_MOVES = 10;
/** Elo's own assumption: how far one game's performance usually lies from the rating. */
const GAME_SPREAD = 200;
const LIMIT = 2.5;

/** Share of a normal distribution below z (Zelen and Severo's approximation). */
function below(z: number): number {
    const t = 1 / (1 + 0.33267 * Math.abs(z));
    const tail =
        (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) *
        (0.4361836 * t - 0.1201676 * t ** 2 + 0.937298 * t ** 3);
    return z > 0 ? 1 - tail : tail;
}

/**
 * What rating one side played like. Accuracy alone says little about a rating (the same
 * player swings more from game to game than 1000 points of rating make up), so this starts
 * at the player's rating and moves by how the game compares with others at that level.
 * @returns null when the rating is unknown or the game too short to tell
 */
export function gameRating(
    game: Game,
    looks: Look[],
    color: Color,
): { rating: number; betterThan: number } | null {
    const { rating } = game[color];
    const first = game.startFen.split(" ")[1] === (color === "white" ? "w" : "b") ? 0 : 1;
    const accuracies: number[] = [];
    for (let i = first; i + 1 < looks.length; i += 2) {
        accuracies.push(getAccuracy(looks[i].score, looks[i + 1].score, color));
    }
    const moves = accuracies.length;
    if (!rating || moves < MIN_MOVES) return null;

    const pace = /bullet/i.test(game.speed) ? "fast" : game.speed === "blitz" ? "blitz" : "slow";
    const normal = NORMAL[pace];
    const accuracy = accuracies.reduce((sum, value) => sum + value, 0) / moves;
    const usual = normal.base + normal.rating * (rating / 1000) + normal.length * Math.log(moves);
    // The spread falls with the length, and the fit has few games of over 100 moves.
    const spread = normal.spread + normal.spreadLength * Math.log(Math.min(moves, 100));
    const z = Math.max(-LIMIT, Math.min(LIMIT, (usual - Math.sqrt(101 - accuracy)) / spread));
    return {
        rating: Math.max(100, Math.round((rating + GAME_SPREAD * z) / 10) * 10),
        betterThan: Math.round(100 * below(z)),
    };
}
