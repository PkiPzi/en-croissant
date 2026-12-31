import type { Color } from "chessops";
import { makeSquare, opposite } from "chessops/util";
import {
    type Fact,
    factsOf,
    kingStuck,
    material,
    type Placed,
    piecesOut,
    position,
    winnable,
} from "./facts";
import { type Line, positionKey } from "./guide";

/** `why` is the general idea behind it, told once per lesson. */
export type Point = { kind: Fact["kind"] | "quiet"; text: string; why?: string };

const MAX_POINTS = 4;
const colorName = (color: Color) => (color === "white" ? "White" : "Black");
const ROLE = { N: "Knight", B: "Bishop", R: "Rook", Q: "Queen", K: "King" } as const;

/** "Nf3" as a beginner would say it: "Knight to f3". */
export function sayMove(san: string): string {
    if (san.startsWith("O-O-O")) return "Castle on the queen's side";
    if (san.startsWith("O-O")) return "Castle on the king's side";
    const role = ROLE[san[0] as keyof typeof ROLE] ?? "Pawn";
    const to = san.match(/[a-h][1-8]/g)!.at(-1);
    const promotes = /=([NBRQ])/.exec(san)?.[1] as keyof typeof ROLE | undefined;
    return `${role} ${san.includes("x") ? "takes on" : "to"} ${to}${
        promotes ? ` and becomes a ${ROLE[promotes].toLowerCase()}` : ""
    }`;
}

type Teller = "The guide" | "Stockfish";

/** @param answered whether the line goes on to show my next move */
function sentence(fact: Fact, mover: Color, me: Color, answered: boolean, teller: Teller): Point {
    const mine = mover === me;
    const rival = colorName(opposite(me));
    const the = ({ role, color, square }: Placed) =>
        `${color === me ? "your" : `${rival}'s`} ${role} on ${square}`;
    const both = (pieces: Placed[]) => pieces.map(the).join(" and ");
    const { kind } = fact;

    switch (fact.kind) {
        case "mate":
            return { kind, text: "Checkmate. The king is attacked and has no way out." };
        case "mistake":
            return {
                kind,
                text: `This is marked as a ${fact.slight ? "weaker move" : "mistake"}.${
                    !mine && answered ? " Watch how you answer it." : ""
                }`,
            };
        case "check":
            return {
                kind,
                text: mine
                    ? `Gives check, so ${rival} has to answer that before anything else.`
                    : "Gives check, so you have to answer that first.",
            };
        case "castles":
            return mine
                ? {
                      kind,
                      text: "Your king moves to safety and your rook comes towards the centre.",
                  }
                : { kind, text: `${rival}'s king moves to safety.` };
        case "captures": {
            const passing = fact.passing ? " in passing (en passant)" : "";
            const text = `${fact.back ? "Takes back" : "Takes"} ${the(fact.piece)}${passing}.`;
            return { kind, text: fact.safe ? `${text} Nothing can take it in return.` : text };
        }
        case "threatens": {
            const verb = fact.uncovered ? "Uncovers an attack on" : "Threatens to win";
            return fact.pieces.length > 1
                ? {
                      kind,
                      text: `Attacks two things at once: ${both(fact.pieces)}.`,
                      why: mine ? `${rival} can usually save only one of them.` : undefined,
                  }
                : {
                      kind,
                      text: `${verb} ${both(fact.pieces)}.`,
                      why: mine ? `A threat makes ${rival} react to you.` : undefined,
                  };
        }
        case "pins":
            return {
                kind,
                text: `Pins ${the(fact.piece)}: stepping out of the way would expose the king.`,
            };
        case "sacrifices": {
            const taker = mine ? rival : "You";
            if (fact.reply) {
                const answer = `${mine ? "you" : rival} can take ${the(fact.reply)}`;
                return { kind, text: `${taker} can take ${the(fact.piece)}, but then ${answer}.` };
            }
            if (!mine) return { kind, text: `You can take ${the(fact.piece)}.` };
            return {
                kind,
                text: `Gives up ${the(fact.piece)}: ${rival} can take it. ${
                    answered
                        ? "The next moves show what you get for it."
                        : `${teller} accepts that.`
                }`,
            };
        }
        case "leaves":
            return mine
                ? { kind, text: `The price: ${the(fact.piece)} can be taken.` }
                : { kind, text: `It leaves ${the(fact.piece)} open to capture.` };
        case "protects":
            return fact.guarded
                ? { kind, text: `Protects ${the(fact.piece)}, which was under attack.` }
                : { kind, text: `${upper(the(fact.piece))} is no longer in danger.` };
        case "saves":
            return {
                kind,
                text: `Moves ${mine ? "your" : `${rival}'s`} ${fact.piece.role} out of danger.`,
            };
        case "develops":
            return {
                kind,
                text: `Brings ${mine ? "your" : `${rival}'s`} ${fact.piece.role} into the game.`,
                why: mine ? "Pieces do nothing on their starting squares." : undefined,
            };
        case "centre":
            return {
                kind,
                text: mine
                    ? "Puts your pawn in the centre."
                    : `Puts ${rival}'s pawn in the centre.`,
                why: mine
                    ? `Centre pawns give your pieces room and take squares away from ${rival}'s.`
                    : undefined,
            };
        case "opens":
            return { kind, text: `Opens the way for ${both(fact.pieces)}.` };
        case "weak-point":
            return {
                kind,
                text: `Points at ${fact.square}, ${
                    mine ? `which only ${rival}'s king guards.` : "which only your king guards."
                }`,
                why: mine ? "That makes it a natural target early in the game." : undefined,
            };
        case "clears-castling":
            return { kind, text: `Clears the way for ${mine ? "you" : rival} to castle.` };
        case "ends-castling":
            return {
                kind,
                text: mine ? "You can't castle after this." : `${rival} can't castle any more.`,
            };
        case "gambit": {
            const pawns = fact.pawns === 1 ? "a pawn" : "two pawns";
            return mine
                ? {
                      kind,
                      text: `You're ${pawns} down for now. In return, you have ${count(fact.out)} out and ${rival} has ${fact.theirs || "none"}.`,
                  }
                : {
                      kind,
                      text: `${rival} is ${pawns} down, with ${count(fact.out)} out to your ${fact.theirs}.`,
                  };
        }
    }
}

const upper = (text: string) => text[0].toUpperCase() + text.slice(1);
const count = (pieces: number) => `${pieces} ${pieces === 1 ? "piece" : "pieces"}`;

/** What to say about each move of a line. Ideas already told are not repeated. */
export function explainLine(
    line: Line,
    me: Color,
    from = 0,
    teller: Teller = "The guide",
): Point[][] {
    const told = new Set<string>();
    return line.steps.map(({ move, mine }, i) => {
        const taught = i >= from;
        const facts = factsOf(move, line.steps[i - 1]?.move ?? null).filter((fact) => {
            // These stay true for many moves, so they are said once.
            if (fact.kind === "gambit" || fact.kind === "weak-point") return !told.has(fact.kind);
            // A pawn the opponent has left hanging for a while is no news.
            return fact.kind !== "leaves" || mine || fact.fresh || fact.piece.role !== "pawn";
        });
        if (facts.length === 0) {
            return [{ kind: "quiet", text: "A quiet move: no capture, check or new threat." }];
        }
        const answered = line.steps.slice(i + 1).some((step) => step.mine);
        return facts.slice(0, MAX_POINTS).map((fact) => {
            const { why, ...point } = sentence(fact, move.turn, me, answered, teller);
            const first = !told.has(fact.kind);
            if (taught && mine) told.add(fact.kind);
            return why && first ? { ...point, why } : point;
        });
    });
}

/** Where a line leaves me, in a few plain sentences. */
export function outcome(line: Line, me: Color): string[] {
    const pos = position(line.steps.at(-1)!.move.fenAfter);
    const them = opposite(me);
    const rival = colorName(them);
    if (pos.isCheckmate()) {
        return [pos.turn === me ? "You get checkmated." : "It ends with you giving checkmate."];
    }
    const points: string[] = [];
    const lead = material(pos, me);
    // Their own captures come first when it is their turn, so only then is mine a threat.
    const free = pos.turn === me || winnable(pos, them).size === 0;
    const [target] = free ? winnable(pos, me).keys() : [];
    const pawns = Math.abs(lead) === 1 ? "a pawn" : `material worth ${Math.abs(lead)} pawns`;
    const balance =
        lead === 0 ? "Material is even" : `You are ${lead > 0 ? "ahead" : "behind"} by ${pawns}`;
    const join = lead < 0 ? ", but" : " and";
    const threat =
        target === undefined
            ? ""
            : `${join} you ${pos.turn === me ? "can" : "threaten to"} win ${rival}'s ${
                  pos.board.get(target)!.role
              } on ${makeSquare(target)}`;
    points.push(`${balance}${threat}.`);

    const out = piecesOut(pos, me);
    const theirs = piecesOut(pos, them);
    if (out > theirs) {
        points.push(`You have ${count(out)} in the game, ${rival} has ${theirs || "none"}.`);
    }
    if (kingStuck(pos, them)) points.push(`${rival}'s king is stuck in the middle.`);
    return points;
}

export const lineId = (line: Line) =>
    [positionKey(line.startFen), ...line.steps.map((step) => step.move.san)].join(" ");

/** How many opening moves of this line were already taught in other lines. */
export function taughtMoves(line: Line, learned: Line[]): number {
    const sans = line.steps.map((step) => step.move.san);
    let known = 0;
    for (const other of learned) {
        if (other.startFen !== line.startFen) continue;
        let same = 0;
        while (same < sans.length && other.steps[same]?.move.san === sans[same]) same++;
        known = Math.max(known, same);
    }
    return known < sans.length ? known : 0;
}

/** The move that sets a line apart from the others in its chapter, if there are others. */
export function branchPly(line: Line, lines: Line[]): number | null {
    let ply: number | null = null;
    for (const other of lines) {
        if (other === line || other.chapter !== line.chapter) continue;
        let same = 0;
        while (
            same < line.steps.length &&
            other.steps[same]?.move.san === line.steps[same].move.san
        ) {
            same++;
        }
        if (same < line.steps.length) ply = Math.max(ply ?? 0, same);
    }
    return ply;
}
