import type { Color, Role } from "chessops";
import { makeSan } from "chessops/san";
import { opposite } from "chessops/util";
import { playOut, stepOf } from "@/trainer/detour";
import { explainLine, type Point } from "@/trainer/explain";
import { captureOn, position, VALUE, winnable } from "@/trainer/facts";
import type { LineStep } from "@/trainer/guide";
import { costText, gradeMove, standing } from "@/trainer/verdict";
import { isPoor, type Label, type Look, mateFor, offered } from "./judge";

const LINE_PLIES = 10;
const ROLES: Role[] = ["queen", "rook", "bishop", "knight", "pawn"];
export const colorName = (color: Color) => (color === "white" ? "White" : "Black");

export type Branch = {
    steps: LineStep[];
    /** What the first move does. */
    points: Point[];
    /** What the line wins or loses. */
    result: string | null;
};

export type Explanation = {
    /** One or two sentences: what it costs, or why it is good. */
    summary: string[];
    /** What the move itself does. */
    own: Point[];
    before: string;
    after: string;
    /** The opponent's best answer to a poor move, or how a good one goes on. */
    next: Branch | null;
    /** What Stockfish would have played, when that is something else. */
    better: Branch | null;
    /** The capture a sacrifice invites. */
    accepts: LineStep | null;
};

const pieces = (roles: Role[]) => {
    const names = ROLES.flatMap((role) => {
        const n = roles.filter((other) => other === role).length;
        return n === 0 ? [] : [n === 1 ? `a ${role}` : `${n} ${role}s`];
    });
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
};

function missing(from: string, to: string, color: Color): Role[] {
    const [a, b] = [position(from).board, position(to).board];
    return ROLES.flatMap((role) => {
        const gone = a.pieces(color, role).size() - b.pieces(color, role).size();
        return Array<Role>(Math.max(0, gone)).fill(role);
    });
}

/** Which pieces a line wins or loses for me, read where the captures have ended. */
export function balance(
    fenBefore: string,
    steps: LineStep[],
    me: Color,
): { text: string; good: boolean } | null {
    const quiet = steps.findLast(({ move }) => {
        const pos = position(move.fenAfter);
        return !pos.isCheck() && winnable(pos, pos.turn).size === 0;
    });
    if (!quiet) return null;
    const mine = missing(fenBefore, quiet.move.fenAfter, me);
    const theirs = missing(fenBefore, quiet.move.fenAfter, opposite(me));
    // Equal trades say nothing, so a knight for a bishop is left out.
    for (const role of [...mine]) {
        const same = theirs.findIndex((other) => VALUE[other] === VALUE[role]);
        if (same < 0) continue;
        theirs.splice(same, 1);
        mine.splice(mine.indexOf(role), 1);
    }
    const worth = (roles: Role[]) => roles.reduce((sum, role) => sum + VALUE[role], 0);
    if (worth(mine) === worth(theirs)) return null;
    const lose = worth(mine) > worth(theirs);
    const [gone, got] = lose ? [mine, theirs] : [theirs, mine];
    const price = got.length > 0 ? ` for ${pieces(got)}` : "";
    return { text: `You ${lose ? "lose" : "win"} ${pieces(gone)}${price}.`, good: !lose };
}

/** Everything the board and Stockfish can say about why a move is good or bad. */
export function explainMove(
    startFen: string,
    steps: LineStep[],
    ply: number,
    label: Label,
    looks: Look[],
    me: Color,
): Explanation {
    const { move } = steps[ply];
    const mover = move.turn;
    const mine = mover === me;
    const rival = colorName(opposite(me));
    const [who, foe] = mine ? ["you", rival] : [rival, "you"];
    const [before, after] = [looks[ply], looks[ply + 1]];
    const poor = isPoor(label);

    /** The line Stockfish expects after these moves, judged from before the move in question. */
    const branch = (base: LineStep[], sans: string[], good: boolean): Branch | null => {
        if (sans.length === 0) return null;
        const all = playOut([], startFen, base, sans.slice(0, LINE_PLIES), me);
        const line = all.slice(base.length);
        // One move earlier shows whether the first one takes something back.
        const from = Math.max(0, base.length - 1);
        const told = { chapter: 0, startFen, steps: all.slice(from) };
        const result = balance(move.fenBefore, all.slice(ply), me);
        return {
            steps: line,
            points: explainLine(told, me, 0, "Stockfish")[base.length - from].filter(
                (point) => point.kind !== "quiet",
            ),
            // Material going the other way is not what makes the move good or bad.
            result: result?.good === good ? result.text : null,
        };
    };

    const other = before.line[0] !== undefined && before.line[0] !== move.san;
    const next = branch(steps.slice(0, ply + 1), after.line, poor ? !mine : mine);
    const better = other ? branch(steps.slice(0, ply), before.line, mine) : null;

    const summary: string[] = [];
    const mates = mateFor(after.score, mover);
    const mated = mateFor(after.score, opposite(mover));
    const missed = mateFor(before.score, mover);
    const inMoves = (n: number) => `${n} ${n === 1 ? "move" : "moves"}`;
    const upper = (text: string) => text[0].toUpperCase() + text.slice(1);
    const over = position(move.fenAfter).isCheckmate();
    if (poor) {
        if (missed !== null && mates === null) {
            summary.push(`${upper(who)} could have forced checkmate in ${inMoves(missed)}.`);
        }
        if (mated !== null && mateFor(before.score, opposite(mover)) === null) {
            summary.push(`It lets ${foe} force checkmate in ${inMoves(mated)}.`);
        }
        if (summary.length === 0) {
            const cost = costText(gradeMove(before.score, after.score, mover));
            summary.push(`It costs ${who} ${cost}.`);
        }
        const forced = missed !== null || mated !== null;
        const hurts = next?.points.some(({ kind }) => kind === "captures" || kind === "threatens");
        if (mine && !forced && !hurts && !next?.result && !better?.result) {
            summary.push("No piece is lost by force. Your position just gets worse.");
        }
        if (label === "miss") {
            const slip = steps[ply - 1]?.move.san;
            if (missed === null && slip) {
                summary.push(
                    `${slip} was a mistake by ${foe}, and this move doesn't make use of it.`,
                );
            }
        }
    } else {
        if (mates !== null && !over) {
            summary.push(`${upper(who)} can now force checkmate in ${inMoves(mates)}.`);
        }
        if (label === "brilliant") {
            const square = offered(move)!;
            const role = position(move.fenAfter).board.get(square)!.role;
            summary.push(
                mine
                    ? `You offer your ${role}, and it works: taking it doesn't help ${foe}.`
                    : `${rival} offers a ${role}, and it works: taking it doesn't help you.`,
            );
        }
        if ((label === "brilliant" || label === "great") && before.second) {
            const gap = gradeMove(before.score, before.second.score, mover);
            if (gap.pawns >= 0.5) {
                summary.push(
                    label === "great"
                        ? `It is the only good move here. The next best, ${before.second.san}, is worse by ${costText(gap)}.`
                        : `The next best move, ${before.second.san}, is worse by ${costText(gap)}.`,
                );
            }
        }
    }

    const square = label === "brilliant" ? offered(move) : null;
    const pos = position(move.fenAfter);
    const capture = square === null ? null : captureOn(pos, square);
    return {
        summary,
        own: explainLine(
            { chapter: 0, startFen, steps: steps.slice(Math.max(0, ply - 1), ply + 1) },
            me,
            0,
            "Stockfish",
        ).at(-1)!,
        before: standing(before.score, me),
        after: over ? "Checkmate." : standing(after.score, me),
        next,
        better,
        accepts: capture && stepOf([], move.fenAfter, makeSan(pos, capture), me),
    };
}
