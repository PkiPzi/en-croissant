import type { Color, NormalMove, Piece, Role, Square } from "chessops";
import { attacks, between } from "chessops/attacks";
import type { Position } from "chessops/chess";
import { SquareSet } from "chessops/squareSet";
import { makeSquare, opposite, parseSquare, parseUci } from "chessops/util";
import { positionFromFen } from "@/utils/chessops";
import { type GuideMove, isBad } from "./guide";

export type Placed = { role: Role; color: Color; square: string };

/** Things that are true of a move, worked out from the board and never guessed. */
export type Fact =
    | { kind: "mate" | "check" | "castles" | "centre" | "clears-castling" | "ends-castling" }
    | { kind: "mistake"; slight: boolean }
    | { kind: "captures"; piece: Placed; back: boolean; safe: boolean; passing: boolean }
    /** Taking these next would win material. */
    | { kind: "threatens"; pieces: Placed[]; uncovered: boolean }
    | { kind: "pins"; piece: Placed }
    /** The piece that just moved can be taken for more than it won. `reply`: what that lets me take. */
    | { kind: "sacrifices"; piece: Placed; reply: Placed | null }
    /** Something else can be taken. `fresh`: it could not be before this move. */
    | { kind: "leaves"; piece: Placed; fresh: boolean }
    /** Was under attack and no longer is. `guarded`: because the moved piece guards it. */
    | { kind: "protects"; piece: Placed; guarded: boolean }
    | { kind: "saves"; piece: Placed }
    | { kind: "develops"; piece: Placed }
    | { kind: "opens"; pieces: Placed[] }
    | { kind: "weak-point"; square: string }
    | { kind: "gambit"; pawns: number; out: number; theirs: number };

export const VALUE: Record<Role, number> = {
    pawn: 1,
    knight: 3,
    bishop: 3,
    rook: 5,
    queen: 9,
    king: 100,
};
const CENTRE = new Set(["d4", "e4", "d5", "e5"]);
const HOME: Record<Color, Partial<Record<Role, string[]>>> = {
    white: { knight: ["b1", "g1"], bishop: ["c1", "f1"] },
    black: { knight: ["b8", "g8"], bishop: ["c8", "f8"] },
};

const place = (piece: Piece, square: Square): Placed => ({
    role: piece.role,
    color: piece.color,
    square: makeSquare(square),
});

const isHome = ({ role, color, square }: Placed) => HOME[color][role]?.includes(square) ?? false;

export function position(fen: string): Position {
    const [pos] = positionFromFen(fen);
    if (!pos) throw new Error("Invalid position in the guide");
    return pos;
}

function withTurn(pos: Position, turn: Color): Position {
    if (pos.turn === turn) return pos;
    const next = pos.clone();
    next.turn = turn;
    next.epSquare = undefined;
    return next;
}

/** How the side to move takes on this square with its cheapest piece. */
export function captureOn(pos: Position, square: Square): NormalMove | null {
    let cheapest: { from: Square; role: Role } | null = null;
    for (const from of pos.board[pos.turn]) {
        const piece = pos.board.get(from)!;
        if (cheapest && VALUE[piece.role] >= VALUE[cheapest.role]) continue;
        if (!attacks(piece, from, pos.board.occupied).has(square)) continue;
        if (pos.dests(from).has(square)) cheapest = { from, role: piece.role };
    }
    if (!cheapest) return null;
    const promotes = cheapest.role === "pawn" && (square < 8 || square >= 56);
    return { from: cheapest.from, to: square, promotion: promotes ? "queen" : undefined };
}

function takeOn(pos: Position, square: Square): Position | null {
    const move = captureOn(pos, square);
    if (!move) return null;
    const next = pos.clone();
    next.play(move);
    return next;
}

/** What the side to move wins, in pawns, by starting captures on this square. */
export function exchange(pos: Position, square: Square): number {
    const target = pos.board.get(square);
    if (!target || target.color === pos.turn || target.role === "king") return 0;
    const next = takeOn(pos, square);
    return next ? Math.max(0, VALUE[target.role] - exchange(next, square)) : 0;
}

/** Pieces this side could win right now if it were to move, most valuable first. */
export function winnable(pos: Position, by: Color): Map<Square, number> {
    const view = withTurn(pos, by);
    const gains = [...view.board[opposite(by)]]
        .map((square) => [square, exchange(view, square)] as const)
        .filter(([, gain]) => gain > 0)
        .sort((a, b) => b[1] - a[1]);
    return new Map(gains);
}

function pinned(pos: Position, by: Color): Set<Square> {
    const king = pos.board.kingOf(opposite(by));
    const found = new Set<Square>();
    if (king === undefined) return found;
    for (const from of pos.board[by]) {
        const piece = pos.board.get(from)!;
        if (!["bishop", "rook", "queen"].includes(piece.role)) continue;
        if (!attacks(piece, from, SquareSet.empty()).has(king)) continue;
        const blockers = between(from, king).intersect(pos.board.occupied);
        const only = blockers.singleSquare();
        if (only !== undefined && pos.board[opposite(by)].has(only)) found.add(only);
    }
    return found;
}

const canCastleNow = (pos: Position, color: Color) =>
    (["a", "h"] as const).some(
        (side) =>
            pos.castles.rook[color][side] !== undefined &&
            pos.castles.path[color][side].intersect(pos.board.occupied).isEmpty(),
    );

const mayCastle = (pos: Position, color: Color) =>
    pos.castles.rook[color].a !== undefined || pos.castles.rook[color].h !== undefined;

/** Material from this side's point of view, in pawns. */
export function material(pos: Position, color: Color): number {
    let sum = 0;
    for (const [, piece] of pos.board) {
        if (piece.role !== "king")
            sum += piece.color === color ? VALUE[piece.role] : -VALUE[piece.role];
    }
    return sum;
}

/** Knights and bishops that have left their starting squares. */
export function piecesOut(pos: Position, color: Color): number {
    let out = 0;
    for (const square of pos.board[color]) {
        const piece = place(pos.board.get(square)!, square);
        if ((piece.role === "knight" || piece.role === "bishop") && !isHome(piece)) out++;
    }
    return out;
}

/** The king is still in the middle and may never castle. */
export function kingStuck(pos: Position, color: Color): boolean {
    const king = pos.board.kingOf(color);
    if (king === undefined || mayCastle(pos, color)) return false;
    return "def".includes(makeSquare(king)[0]);
}

/** The fact sheet of one move, most important first. */
export function factsOf(move: GuideMove, previous: GuideMove | null): Fact[] {
    const before = position(move.fenBefore);
    const after = position(move.fenAfter);
    const me = move.turn;
    const them = opposite(me);
    if (after.isCheckmate()) return [{ kind: "mate" }];

    const { from, to } = parseUci(move.uci) as { from: Square; to: Square };
    const castles = move.san.startsWith("O-O");
    const moved = castles ? null : after.board.get(to)!;
    const piece = moved && place(moved, to);
    const takenAt = !move.san.includes("x")
        ? null
        : before.board.get(to)
          ? to
          : (parseSquare(makeSquare(to)[0] + makeSquare(from)[1]) as Square);
    const taken = takenAt === null ? null : before.board.get(takenAt)!;
    const facts: Fact[] = [];

    if (isBad(move))
        facts.push({ kind: "mistake", slight: !move.nags.some((nag) => nag === 2 || nag === 4) });
    if (castles) facts.push({ kind: "castles" });
    if (taken && takenAt !== null) {
        const retaking = [...after.board[them]].some((square) => after.dests(square).has(to));
        facts.push({
            kind: "captures",
            piece: place(taken, takenAt),
            back:
                previous !== null &&
                previous.san.includes("x") &&
                previous.uci.slice(2, 4) === makeSquare(to),
            safe: !retaking,
            passing: takenAt !== to,
        });
    }
    if (after.isCheck()) facts.push({ kind: "check" });

    // What they can win from me now, and could have won before.
    const losing = winnable(after, them);
    const wasLosing = winnable(before, them);
    const loss = losing.get(to) ?? 0;
    const won = taken ? VALUE[taken.role] : 0;
    // If they take the moved piece, can I win at least as much in return?
    const taking = loss > 0 ? takeOn(after, to) : null;
    const answers = taking ? winnable(taking, me) : null;
    const [answer] = answers ?? [];
    const reply = taking && answer && answer[1] >= loss - won ? answer[0] : null;
    if (piece && loss > won) {
        facts.push({
            kind: "sacrifices",
            piece,
            reply: reply === null ? null : place(taking!.board.get(reply)!, reply),
        });
    }

    const could = winnable(before, me);
    const hits = (square: Square) =>
        moved !== null && attacks(moved, to, after.board.occupied).has(square);
    const threats = [...winnable(after, me)].filter(
        ([square, gain]) =>
            gain > (could.get(square) ?? 0) &&
            // If the moved piece can be taken, the threat has to survive that.
            (answers === null || answers.has(square)) &&
            // Leaving check frees every other piece to capture again; that is not a new threat.
            (!before.isCheck() || hits(square)),
    );
    if (threats.length > 0) {
        facts.push({
            kind: "threatens",
            pieces: threats.slice(0, 2).map(([square]) => place(after.board.get(square)!, square)),
            uncovered: moved !== null && !threats.some(([square]) => hits(square)),
        });
    }

    const oldPins = pinned(before, me);
    for (const square of pinned(after, me)) {
        if (!oldPins.has(square)) {
            facts.push({ kind: "pins", piece: place(after.board.get(square)!, square) });
        }
    }

    if (piece && !taken && wasLosing.has(from) && !losing.has(to))
        facts.push({ kind: "saves", piece });
    // Around a check most captures are illegal for a moment, which protects nothing.
    if (!after.isCheck() && !before.isCheck()) {
        for (const square of wasLosing.keys()) {
            if (square === from || !after.board[me].has(square) || losing.has(square)) continue;
            facts.push({
                kind: "protects",
                piece: place(after.board.get(square)!, square),
                guarded: hits(square),
            });
            break;
        }
    }

    if (piece && isHome({ ...piece, square: makeSquare(from) }) && !isHome(piece)) {
        facts.push({ kind: "develops", piece });
    }
    if (piece?.role === "pawn" && CENTRE.has(piece.square)) facts.push({ kind: "centre" });

    const weak = parseSquare(me === "white" ? "f7" : "f2") as Square;
    const target = after.board.get(weak);
    if (
        moved &&
        moved.role !== "pawn" &&
        loss === 0 &&
        target?.color === them &&
        target.role === "pawn" &&
        hits(weak) &&
        guards(after, weak, them).join() === "king" &&
        !attacks(moved, from, before.board.occupied).has(weak)
    ) {
        facts.push({ kind: "weak-point", square: makeSquare(weak) });
    }

    const opened = [...after.board[me]].filter((square) => {
        const slider = after.board.get(square)!;
        if (square === to || (slider.role !== "bishop" && slider.role !== "queen")) return false;
        const reach = (pos: Position) =>
            attacks(slider, square, pos.board.occupied).diff(pos.board[me]).size();
        return reach(before) === 0 && reach(after) > 0;
    });
    if (opened.length > 0) {
        facts.push({ kind: "opens", pieces: opened.map((s) => place(after.board.get(s)!, s)) });
    }

    if (!castles && canCastleNow(after, me) && !canCastleNow(before, me)) {
        facts.push({ kind: "clears-castling" });
    }
    if (!castles && mayCastle(before, me) && !mayCastle(after, me)) {
        facts.push({ kind: "ends-castling" });
    }

    const left = [...losing.keys()].find((square) => square !== to);
    if (left !== undefined) {
        facts.push({
            kind: "leaves",
            piece: place(after.board.get(left)!, left),
            fresh: !wasLosing.has(left),
        });
    }

    const down = -material(after, me);
    const out = piecesOut(after, me);
    const theirs = piecesOut(after, them);
    if ((down === 1 || down === 2) && out > theirs) {
        facts.push({ kind: "gambit", pawns: down, out, theirs });
    }
    return facts;
}

/** The kinds of piece that guard a square of their own side. */
function guards(pos: Position, square: Square, color: Color): Role[] {
    return [...pos.board[color]]
        .filter((from) => attacks(pos.board.get(from)!, from, pos.board.occupied).has(square))
        .map((from) => pos.board.get(from)!.role);
}
