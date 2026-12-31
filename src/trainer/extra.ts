import type { Color } from "chessops";
import { INITIAL_FEN } from "chessops/fen";
import { ChildNode, defaultHeaders, makePgn, Node, type PgnNodeData } from "chessops/pgn";
import { commands } from "@/bindings";
import type { LocalEngine } from "@/utils/engines";
import { entriesAt, stepOf } from "./detour";
import { analyse, type Search } from "./engine";
import { position } from "./facts";
import { type Chapter, isBad, type LineStep, moveNumber } from "./guide";
import { movesPlayed, type Popular, popularMoves } from "./popular";
import { addExtra, type Guide } from "./store";
import { gradeMove } from "./verdict";

/** How many of my moves an added lesson teaches after the opponent's move. */
export const MY_MOVES = 5;
/** Below this a "popular" move is only what a few people happened to play. */
const FEW_GAMES = 10;
const MISTAKE = 2;
const DUBIOUS = 6;

type Sources = {
    analyse: (fen: string) => Promise<Search>;
    /** What players near my level answer. */
    popular: (fen: string) => Promise<Popular>;
    /** What everybody plays, strong players included. */
    played: (fen: string) => Promise<Popular>;
    /** Chapters whose moves are preferred for my side, with their notes. */
    chapters: { chapter: Chapter; from: string | null }[];
};

type Request = {
    startFen: string;
    /** The moves so far. The last one is the opponent's, and the lesson is about it. */
    steps: LineStep[];
    me: Color;
    onMove?: (done: number) => void;
    signal?: AbortSignal;
};

/**
 * A line against a move no guide of mine covers. I play what a guide or most players
 * choose if Stockfish finds it sound, else Stockfish's move. The opponent plays what
 * is played most at my level.
 */
export async function buildSteps(
    sources: Sources,
    { startFen, steps: before, me, onMove, signal }: Request,
): Promise<LineStep[]> {
    const steps = [...before];
    const them = before.at(-1)!.move.turn;
    const fen = () => steps.at(-1)?.move.fenAfter ?? startFen;
    const look = (at: string) => {
        signal?.throwIfAborted();
        return sources.analyse(at);
    };

    /** Good guide moves here, else the usual ones. */
    const candidates = async (): Promise<LineStep[]> => {
        const known = sources.chapters.flatMap(({ chapter, from }) =>
            entriesAt([chapter], fen())
                .flatMap((entry) => entry.moves)
                .filter((move) => move.turn === me && !isBad(move))
                .slice(0, 1)
                .map((move) => ({
                    ...move,
                    comment: move.comment && from ? `${move.comment} (${from})` : move.comment,
                })),
        );
        const { moves } = await sources.played(fen());
        const usual = moves
            .filter(({ games, share }) => games >= FEW_GAMES && share >= 0.1)
            .map(({ san }) => stepOf([], fen(), san, me));
        return [...known.map((move) => ({ move, mine: true, others: [] })), ...usual].slice(0, 3);
    };

    let previous = (await look(before.at(-1)!.move.fenBefore)).score;
    for (let done = 0; done < MY_MOVES; done++) {
        onMove?.(done);
        const best = await look(fen());
        // What the opponent's last move cost them, compared with the position before it.
        const { kind } = gradeMove(previous, best.score, them);
        const theirs = steps.at(-1)!;
        const nags = kind === "mistake" ? [MISTAKE] : kind === "slip" ? [DUBIOUS] : [];
        steps[steps.length - 1] = { ...theirs, move: { ...theirs.move, nags } };
        if (best.sanMoves.length === 0) break;

        let mine = stepOf([], fen(), best.sanMoves[0], me);
        previous = best.score;
        for (const option of await candidates()) {
            if (option.move.san !== best.sanMoves[0]) {
                const { score } = await look(option.move.fenAfter);
                if (gradeMove(best.score, score, me).kind !== "fine") continue;
                previous = score;
            }
            mine = option;
            break;
        }
        steps.push(mine);
        if (done === MY_MOVES - 1 || position(fen()).isEnd()) break;

        const usual = (await sources.popular(fen())).moves[0];
        const answer =
            usual && usual.games >= FEW_GAMES ? usual.san : (await look(fen())).sanMoves[0];
        steps.push(stepOf([], fen(), answer, me));
    }
    return steps;
}

/** The lesson as PGN, to be stored with the guide. */
export function writeExtra(name: string, startFen: string, steps: LineStep[], ply: number): string {
    const root = new Node<PgnNodeData>();
    let node: Node<PgnNodeData> = root;
    for (const { move } of steps) {
        const child = new ChildNode<PgnNodeData>({
            san: move.san,
            nags: move.nags,
            comments: move.comment ? [move.comment] : [],
        });
        node.children.push(child);
        node = child;
    }
    const headers = defaultHeaders();
    headers.set("ChapterName", name);
    headers.set("Ply", `${ply}`);
    headers.set("Orientation", steps[ply].move.turn === "white" ? "black" : "white");
    if (startFen !== INITIAL_FEN) {
        headers.set("SetUp", "1");
        headers.set("FEN", startFen);
    }
    return makePgn({ headers, moves: root });
}

/** Builds a lesson against the last of these moves and adds it to the guide. */
export async function addLesson(
    { engine, database }: { engine: LocalEngine; database: string },
    guide: Guide,
    otherGuides: Guide[],
    request: Omit<Request, "me">,
): Promise<Guide> {
    const chapters = [guide, ...otherGuides.filter((other) => other.color === guide.color)].flatMap(
        (source) =>
            source.chapters
                .filter(({ orientation }) => orientation === null || orientation === guide.color)
                .map((chapter) => ({ chapter, from: source === guide ? null : source.name })),
    );
    const { startFen, steps: before, signal } = request;
    const steps = await buildSteps(
        {
            analyse: (fen) => analyse(engine, fen),
            popular: (fen) => popularMoves(database, fen),
            played: (fen) => movesPlayed(database, fen, null),
            chapters,
        },
        { ...request, me: guide.color },
    );
    signal?.throwIfAborted();
    const ply = before.length - 1;
    const opening = await commands.getOpeningFromFens(before.map((step) => step.move.fenAfter));
    const against = `Against ${moveNumber(startFen, ply)} ${before[ply].move.san}`;
    const name = opening.status === "ok" ? `${against} (${opening.data})` : against;
    return addExtra(guide.id, writeExtra(name, startFen, steps, ply));
}
