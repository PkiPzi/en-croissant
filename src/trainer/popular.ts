import type { Color } from "chessops";
import { useAtomValue } from "jotai";
import useSWRImmutable from "swr/immutable";
import { referenceDbAtom } from "@/state/atoms";
import { getDatabases, searchPosition } from "@/utils/db";
import { continueFrom, stepOf } from "./detour";
import { position } from "./facts";
import { type Line, type LineStep, positionKey } from "./guide";
import type { Guide } from "./store";

export type PopularMove = { san: string; games: number; share: number };
export type Popular = {
    games: number;
    /** Only games where both players were rated below this. Null for all games. */
    below: number | null;
    moves: PopularMove[];
};

/** How many of the opponent's moves are worth knowing in one position. */
export const TOP = 4;
/** Games by weaker players are closer to what I will meet, if there are enough of them. */
const LEVELS = [1600, 2000, null];
const ENOUGH = 200;

/** What was played in a position, most often first. */
export async function movesPlayed(
    database: string,
    fen: string,
    below: number | null,
): Promise<Popular> {
    const range: [number, number] | null = below === null ? null : [0, below - 1];
    const [found] = await searchPosition(
        {
            path: database,
            position: { fen, type_: "exact" },
            ...(range && { range1: range, range2: range, sides: "WhiteBlack" }),
        },
        "trainer",
    );
    // "*" stands for games that ended here.
    const moves = found.filter(({ move }) => move !== "*");
    const games = moves.reduce((sum, { total }) => sum + total, 0);
    return {
        games,
        below,
        moves: moves
            .map(({ move, total }) => ({ san: move, games: total, share: total / games }))
            .sort((a, b) => b.games - a.games),
    };
}

/** What players near my level play here. */
export async function popularMoves(database: string, fen: string): Promise<Popular> {
    let found: Popular = { games: 0, below: null, moves: [] };
    for (const below of LEVELS) {
        found = await movesPlayed(database, fen, below);
        if (found.games >= ENOUGH) break;
    }
    return found;
}

/** The game database chosen in the app, or else the biggest one. Null when there is none. */
export function useGameDatabase() {
    const chosen = useAtomValue(referenceDbAtom);
    const { data } = useSWRImmutable(["trainer-database", chosen], async () => {
        if (chosen) return chosen;
        const all = (await getDatabases()).filter((db) => db.type === "success");
        return all.sort((a, b) => b.game_count - a.game_count)[0]?.file ?? null;
    });
    return data;
}

export const usePopular = (database: string | null | undefined, fen: string | null) =>
    useSWRImmutable(database && fen && ["trainer-popular", database, positionKey(fen)], () =>
        popularMoves(database!, fen!),
    );

/** Whether a move of the opponent is taught: in my lessons, in a chapter I left out, or nowhere. */
export type Cover = { in: "lessons" | "chapter"; line: Line } | { in: "nothing"; line: null };

export function coverOf(
    guide: Guide,
    lines: Line[],
    startFen: string,
    before: LineStep[],
    san: string,
): Cover {
    const fen = before.at(-1)?.move.fenAfter ?? startFen;
    const steps = [...before, stepOf(guide.chapters, fen, san, guide.color)];
    const line = continueFrom(guide, lines, { chapter: -1, startFen, steps }, steps);
    if (!line) return { in: "nothing", line: null };
    return { in: guide.selected.includes(line.chapter) ? "lessons" : "chapter", line };
}

/** A position of my lessons where the opponent has to move. */
export type Spot = {
    startFen: string;
    steps: LineStep[];
    /** How often it comes up when I play my moves, from 0 to 1. */
    reach: number;
    popular: Popular;
};

const fenOf = (startFen: string, steps: LineStep[]) => steps.at(-1)?.move.fenAfter ?? startFen;

/** Every position where the opponent moves, including where a line stops. */
function opponentTurns(lines: Line[], me: Color) {
    const turns = new Map<string, { startFen: string; steps: LineStep[] }>();
    for (const { startFen, steps } of lines) {
        for (let ply = 0; ply <= steps.length; ply++) {
            const before = steps.slice(0, ply);
            const pos = position(fenOf(startFen, before));
            const key = positionKey(fenOf(startFen, before));
            if (pos.turn !== me && !pos.isEnd() && !turns.has(key)) {
                turns.set(key, { startFen, steps: before });
            }
        }
    }
    return turns;
}

/**
 * The positions I will meet most often. A position never comes up more often than the
 * one before it, so going on from the likeliest each time finds them in order, and only
 * those are looked up.
 */
export async function likeliestSpots(
    lines: Line[],
    me: Color,
    count: number,
    popular: (fen: string) => Promise<Popular>,
): Promise<{ spots: Spot[]; more: boolean }> {
    const waiting = opponentTurns(lines, me);
    const seen = new Map<string, Spot>();
    const spots: Spot[] = [];

    const reachOf = ({ startFen, steps }: { startFen: string; steps: LineStep[] }) => {
        if (steps.length < 2) return 1;
        const parent = seen.get(positionKey(fenOf(startFen, steps.slice(0, -2))));
        if (!parent) return null;
        const { san } = steps.at(-2)!.move;
        const share = parent.popular.moves.find((move) => move.san === san)?.share ?? 0;
        return parent.reach * share;
    };

    while (spots.length < count) {
        let next: { key: string; reach: number } | null = null;
        for (const [key, turn] of waiting) {
            const reach = reachOf(turn);
            if (reach !== null && (!next || reach > next.reach)) next = { key, reach };
        }
        // Nobody plays the moves that lead to the rest.
        if (!next || next.reach === 0) return { spots, more: false };
        const turn = waiting.get(next.key)!;
        waiting.delete(next.key);
        const spot = {
            ...turn,
            reach: next.reach,
            popular: await popular(fenOf(turn.startFen, turn.steps)),
        };
        seen.set(next.key, spot);
        if (spot.popular.moves.length > 0) spots.push(spot);
    }
    return { spots, more: waiting.size > 0 };
}

export const shareText = (share: number) =>
    share < 0.01 ? "under 1%" : `${Math.round(share * 100)}%`;
