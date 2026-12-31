import type { Color } from "chessops";
import { makeFen } from "chessops/fen";
import { makeSan, parseSan } from "chessops/san";
import { makeUci } from "chessops/util";
import { position } from "./facts";
import {
    type Chapter,
    type GuideMove,
    isBad,
    type Line,
    type LineStep,
    positionKey,
} from "./guide";

type Entry = { chapter: Chapter; moves: GuideMove[] };

const indexes = new WeakMap<Chapter[], Map<string, Entry[]>>();

/** What the guide plays from each position, whichever chapter or move order leads there. */
export function entriesAt(chapters: Chapter[], fen: string): Entry[] {
    let index = indexes.get(chapters);
    if (!index) {
        const built = new Map<string, Entry[]>();
        const collect = (chapter: Chapter, moves: GuideMove[]) => {
            if (moves.length === 0) return;
            const key = positionKey(moves[0].fenBefore);
            built.set(key, [...(built.get(key) ?? []), { chapter, moves }]);
            for (const move of moves) collect(chapter, move.children);
        };
        for (const chapter of chapters) collect(chapter, chapter.moves);
        indexes.set(chapters, built);
        index = built;
    }
    return index.get(positionKey(fen)) ?? [];
}

/** A move played on the board, with the guide's notes when it has any. */
export function stepOf(chapters: Chapter[], fen: string, san: string, me: Color): LineStep {
    const known = entriesAt(chapters, fen)
        .flatMap((entry) => entry.moves)
        .filter((move) => move.san === san);
    const move = known.find((m) => m.comment) ?? known[0] ?? bareMove(fen, san);
    return { move, mine: move.turn === me, others: [] };
}

function bareMove(fen: string, san: string): GuideMove {
    const pos = position(fen);
    const move = parseSan(pos, san);
    if (!move) throw new Error(`${san} is not possible here`);
    const next = pos.clone();
    next.play(move);
    return {
        san: makeSan(pos, move),
        uci: makeUci(move),
        turn: pos.turn,
        fenBefore: fen,
        fenAfter: makeFen(next.toSetup()),
        nags: [],
        comment: "",
        children: [],
    };
}

/** Follows one chapter down: my first good move, the opponent's main one. */
function follow(moves: GuideMove[], me: Color): LineStep[] {
    const mine = moves[0]?.turn === me;
    const move = mine ? moves.find((m) => !isBad(m)) : moves[0];
    if (!move) return [];
    const others = mine ? moves.filter((other) => other !== move) : [];
    return [{ move, mine, others }, ...follow(move.children, me)];
}

/**
 * The lesson that goes on from these moves, if the guide has one: a line I am
 * learning that starts with them, or any chapter that reaches the same position.
 */
export function continueFrom(
    { chapters, selected, color }: { chapters: Chapter[]; selected: number[]; color: Color },
    lines: Line[],
    current: Line,
    steps: LineStep[],
): Line | null {
    const teaches = (rest: LineStep[]) => rest.some((step) => step.mine);
    const same = lines.find(
        (line) =>
            line.startFen === current.startFen &&
            teaches(line.steps.slice(steps.length)) &&
            steps.every((step, i) => line.steps[i]?.move.san === step.move.san),
    );
    if (same) return same;

    const rank = (chapter: Chapter) => {
        if (chapter.index === current.chapter) return 0;
        if (selected.includes(chapter.index)) return 1;
        // Chapters taught from the other side show how to beat my moves, so they teach me nothing.
        return chapter.orientation === null || chapter.orientation === color ? 2 : null;
    };
    const found = entriesAt(chapters, steps.at(-1)!.move.fenAfter)
        .map(({ chapter, moves }) => ({ chapter, rank: rank(chapter), rest: follow(moves, color) }))
        .filter((entry) => entry.rank !== null && teaches(entry.rest))
        .sort((a, b) => a.rank! - b.rank!)[0];
    return (
        (found && {
            chapter: found.chapter.index,
            startFen: current.startFen,
            steps: [...steps, ...found.rest],
        }) ??
        null
    );
}

/** Where a lesson stands: the moves on the board and the line they follow. */
export type Path = {
    line: Line;
    steps: LineStep[];
    /** The first move not in the line. From there Stockfish leads. */
    left: number | null;
    /** The line was left with a mistake of mine, so the guide's lessons no longer fit. */
    mistake: boolean;
    /** The first move this lesson explains. */
    from: number;
    /** The lesson another move led away from. */
    origin: Pick<Path, "line" | "steps" | "from"> | null;
};

/**
 * Where these moves lead, the last one just played: on along the line, into
 * another lesson, or off the guide. Null when my own new move must be judged first.
 */
export function advance(
    guide: Parameters<typeof continueFrom>[0],
    lines: Line[],
    path: Path,
    steps: LineStep[],
): Path | null {
    const at = steps.length - 1;
    const { move, mine } = steps[at];
    if (path.left === null && path.line.steps[at]?.move.san === move.san) return { ...path, steps };

    if (!path.mistake && !(mine && isBad(move))) {
        const line = continueFrom(guide, lines, path.line, steps);
        if (line) {
            const origin = path.origin ?? {
                line: path.line,
                steps: path.steps.slice(0, path.left ?? undefined),
                from: path.from,
            };
            const back = line === origin.line;
            return {
                line,
                steps,
                left: null,
                mistake: false,
                from: back ? origin.from : at,
                origin: back ? null : origin,
            };
        }
    }
    if (path.left !== null) return { ...path, steps, left: Math.min(path.left, at) };
    return mine ? null : { ...path, steps, left: at };
}

/** Takes moves back, and returns to the line once every move off it is gone. */
export function rewind(path: Path, ply: number): Path {
    const off = path.left !== null && ply > path.left;
    const source = path.left === null ? path.line.steps : path.steps;
    return {
        ...path,
        steps: source.slice(0, ply),
        left: off ? path.left : null,
        mistake: off && path.mistake,
    };
}

/** The moves with Stockfish's expected ones added. */
export function playOut(
    chapters: Chapter[],
    startFen: string,
    steps: LineStep[],
    sans: string[],
    me: Color,
): LineStep[] {
    const all = [...steps];
    for (const san of sans) {
        all.push(stepOf(chapters, all.at(-1)?.move.fenAfter ?? startFen, san, me));
    }
    return all;
}
