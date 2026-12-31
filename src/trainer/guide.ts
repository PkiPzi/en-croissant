import type { Color } from "chessops";
import { Chess, type Position } from "chessops/chess";
import { INITIAL_FEN, makeFen } from "chessops/fen";
import {
    type Node,
    type PgnNodeData,
    parseComment,
    parsePgn,
    startingPosition,
} from "chessops/pgn";
import { makeSan, parseSan } from "chessops/san";
import { makeUci } from "chessops/util";

/** One move of the guide, with everything its author wrote about it. */
export type GuideMove = {
    san: string;
    uci: string;
    turn: Color;
    fenBefore: string;
    fenAfter: string;
    nags: number[];
    comment: string;
    children: GuideMove[];
};

export type Chapter = {
    index: number;
    name: string;
    /** Text before the first colon when several chapters share it, e.g. "Basics". */
    group: string | null;
    /** The side the chapter is taught from, when the PGN says so. */
    orientation: Color | null;
    startFen: string;
    intro: string;
    moves: GuideMove[];
    /** Moves the parser had to stop at, e.g. null moves. */
    skipped: string[];
    /** Set for a lesson the trainer added: its id, and the opponent's move it is about. */
    extra?: { id: number; ply: number };
};

export type LineStep = {
    move: GuideMove;
    mine: boolean;
    /** Other moves the guide gives for me here, good and bad. */
    others: GuideMove[];
};

export type Line = {
    chapter: number;
    startFen: string;
    steps: LineStep[];
};

const BAD_NAGS = new Set([2, 4, 6]); // ? ?? ?!
const NAG_TEXT: Record<number, string> = { 1: "!", 2: "?", 3: "!!", 4: "??", 5: "!?", 6: "?!" };

export const isBad = (move: GuideMove) => move.nags.some((nag) => BAD_NAGS.has(nag));

export const nagText = (move: GuideMove) => move.nags.map((nag) => NAG_TEXT[nag] ?? "").join("");

/** A position without its move counters, so transpositions count as the same position. */
export const positionKey = (fen: string) => fen.split(" ").slice(0, 4).join(" ");

/** "3." or "3..." counted from the first move shown. */
export function moveNumber(startFen: string, ply: number) {
    const fields = startFen.split(" ");
    const half = (Number(fields[5]) - 1) * 2 + (fields[1] === "b" ? 1 : 0) + ply;
    return `${Math.floor(half / 2) + 1}${half % 2 === 0 ? "." : "..."}`;
}

/** Chapters can teach different moves in one position, so a card is a position plus its move. */
export const cardId = (move: GuideMove) => `${positionKey(move.fenBefore)}|${move.san}`;

const commentText = (comments: string[] = []) =>
    comments
        .map((comment) => parseComment(comment).text.trim())
        .filter(Boolean)
        .join("\n");

function convert(node: Node<PgnNodeData>, pos: Position, skipped: string[]): GuideMove[] {
    const moves: GuideMove[] = [];
    for (const child of node.children) {
        const move = parseSan(pos, child.data.san);
        if (!move) {
            skipped.push(child.data.san);
            continue;
        }
        const next = pos.clone();
        next.play(move);
        moves.push({
            san: makeSan(pos, move),
            uci: makeUci(move),
            turn: pos.turn,
            fenBefore: makeFen(pos.toSetup()),
            fenAfter: makeFen(next.toSetup()),
            nags: child.data.nags ?? [],
            comment: commentText([
                ...(child.data.startingComments ?? []),
                ...(child.data.comments ?? []),
            ]),
            children: convert(child, next, skipped),
        });
    }
    return moves;
}

export function parseGuide(pgn: string): Chapter[] {
    const chapters: Chapter[] = [];
    for (const game of parsePgn(pgn)) {
        if (game.moves.children.length === 0) continue;
        const start = startingPosition(game.headers);
        if (start.isErr || !(start.value instanceof Chess)) continue;
        const skipped: string[] = [];
        const orientation = game.headers.get("Orientation")?.toLowerCase();
        const index = chapters.length;
        chapters.push({
            index,
            name:
                game.headers.get("ChapterName") ?? game.headers.get("Event") ?? `Part ${index + 1}`,
            group: null,
            orientation: orientation === "white" || orientation === "black" ? orientation : null,
            startFen: makeFen(start.value.toSetup()),
            intro: commentText(game.comments),
            moves: convert(game.moves, start.value, skipped),
            skipped,
        });
    }

    const prefix = (name: string) => /^([^:]{1,30}):\s/.exec(name)?.[1] ?? null;
    const counts = new Map<string, number>();
    for (const { name } of chapters) {
        const group = prefix(name);
        if (group) counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    for (const chapter of chapters) {
        const group = prefix(chapter.name);
        if (group && counts.get(group)! > 1 && counts.size > 1) chapter.group = group;
    }
    return chapters;
}

/** The guide's own chapters, then the lessons the trainer added to it. */
export function withExtras(chapters: Chapter[], extras: { id: number; pgn: string }[]): Chapter[] {
    const added = extras.flatMap(({ id, pgn }) =>
        parseGuide(pgn).map((chapter) => ({
            ...chapter,
            group: null,
            extra: { id, ply: Number(/^\[Ply "(\d+)"\]/m.exec(pgn)?.[1] ?? 0) },
        })),
    );
    return [...chapters, ...added].map((chapter, index) => ({ ...chapter, index }));
}

/** The name Lichess gives a study, or the first game's event. */
export function guideName(pgn: string): string | null {
    const header = (tag: string) => new RegExp(`^\\[${tag} "(.+)"\\]`, "m").exec(pgn)?.[1];
    return header("StudyName") ?? header("Event") ?? null;
}

/**
 * Start small: the first group of chapters, and only those taught from my side.
 * A chapter taught from the other side shows how to beat the moves I would drill.
 */
export function defaultChapters(chapters: Chapter[], color: Color): number[] {
    const mySide = chapters.filter((c) => c.orientation === null || c.orientation === color);
    const usable = mySide.length > 0 ? mySide : chapters;
    const groups = new Set(usable.map((c) => c.group));
    // Guide order, not my side's order: "Basics" may start with the other side's chapters.
    const group = chapters.find((c) => c.group !== null && groups.has(c.group))?.group;
    return usable.filter((c) => !group || c.group === group).map((c) => c.index);
}

/** Shortest way through the whole guide from the starting position to each position. */
function routesFromStart(chapters: Chapter[]): Map<string, GuideMove[]> {
    const from = new Map<string, GuideMove[]>();
    const collect = (moves: GuideMove[]) => {
        for (const move of moves) {
            const key = positionKey(move.fenBefore);
            from.set(key, [...(from.get(key) ?? []), move]);
            collect(move.children);
        }
    };
    for (const chapter of chapters) collect(chapter.moves);

    const start = positionKey(INITIAL_FEN);
    const routes = new Map<string, GuideMove[]>([[start, []]]);
    const queue = [start];
    for (const key of queue) {
        for (const move of from.get(key) ?? []) {
            const next = positionKey(move.fenAfter);
            if (routes.has(next)) continue;
            routes.set(next, [...routes.get(key)!, move]);
            queue.push(next);
        }
    }
    return routes;
}

/**
 * Every line to drill: my side always plays the guide's first good move, the
 * opponent plays everything the guide covers, including mistakes to punish.
 */
export function buildLines(chapters: Chapter[], selected: number[], color: Color): Line[] {
    const routes = routesFromStart(chapters);
    const lines: Line[] = [];

    const walk = (moves: GuideMove[], steps: LineStep[], add: (steps: LineStep[]) => void) => {
        const mine = moves[0]?.turn === color;
        const next = mine ? moves.filter((move) => !isBad(move)).slice(0, 1) : moves;
        if (next.length === 0) {
            if (steps.some((step) => step.mine)) add(steps);
            return;
        }
        for (const move of next) {
            const others = mine ? moves.filter((other) => other !== move) : [];
            walk(move.children, [...steps, { move, mine, others }], add);
        }
    };

    for (const index of selected) {
        const chapter = chapters[index];
        if (!chapter) continue;
        const route = routes.get(positionKey(chapter.startFen));
        const lead = (route ?? []).map((move) => ({
            move,
            mine: move.turn === color,
            others: [],
        }));
        walk(chapter.moves, lead, (steps) =>
            lines.push({
                chapter: index,
                startFen: route ? INITIAL_FEN : chapter.startFen,
                steps,
            }),
        );
    }
    return lines;
}

export const lineCards = (line: Line) =>
    line.steps.filter((step) => step.mine).map((step) => cardId(step.move));

/** Every move the guide gives my side, by position. Chapters taught against me are left out. */
export function myMoves(chapters: Chapter[], color: Color): Map<string, GuideMove[]> {
    const byPosition = new Map<string, GuideMove[]>();
    const collect = (moves: GuideMove[]) => {
        for (const move of moves) {
            if (move.turn === color) {
                const key = positionKey(move.fenBefore);
                byPosition.set(key, [...(byPosition.get(key) ?? []), move]);
            }
            collect(move.children);
        }
    };
    for (const chapter of chapters) {
        if (chapter.orientation === null || chapter.orientation === color) collect(chapter.moves);
    }
    return byPosition;
}
