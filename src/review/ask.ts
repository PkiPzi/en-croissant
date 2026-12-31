import type { Color } from "chessops";
import { commands } from "@/bindings";
import type { LineStep } from "@/trainer/guide";
import { movesText, sentenceFilter } from "@/trainer/web";
import { unwrap } from "@/utils/unwrap";
import { type Branch, colorName, type Explanation } from "./explain";
import { type Label, LABELS, type Look } from "./judge";

const SCHEMA = {
    type: "object",
    properties: { explanation: { type: "string" } },
    required: ["explanation"],
};

const SYSTEM = `You explain one move of a chess game to the beginner who played the game.
Write three to five short, plain sentences, speaking to them as "you". Explain any chess term you use.
Say why the move is good or bad, and end with one lesson they can use in other games.
Use only the facts given, which come from Stockfish and the board. Do not add moves, threats or numbers of your own.`;

const branchText = (title: string, branch: Branch | null) =>
    branch && [
        `${title}: ${branch.steps.map(({ move }) => move.san).join(" ")}`,
        ...branch.points.map((point) => `- first move: ${point.text}`),
        branch.result && `- in the end: ${branch.result}`,
    ];

/** A longer explanation in Claude's words, from the facts already worked out. */
export async function askWhy(
    game: { id: string; me: Color; startFen: string },
    steps: LineStep[],
    ply: number,
    label: Label,
    looks: Look[],
    explanation: Explanation,
    model: string,
): Promise<string> {
    const { move, mine } = steps[ply];
    const prompt = [
        `The learner plays ${colorName(game.me)}.`,
        `Moves so far: ${movesText(game.startFen, steps.slice(0, ply + 1))}`,
        `Position before the move (FEN): ${move.fenBefore}`,
        `The move to explain: ${move.san}, played by ${mine ? "the learner" : "the opponent"}. It ${LABELS[label].says}.`,
        ...explanation.summary,
        ...explanation.own.map((point) => `- the move: ${point.text}`),
        `Before the move: ${explanation.before} After it: ${explanation.after}`,
        ...(branchText("Expected next moves", explanation.next) || []),
        ...(branchText("Better was", explanation.better) || []),
    ]
        .filter(Boolean)
        .join("\n");
    const answer = unwrap(
        await commands.trainerAskClaude(
            `why|${model}|${game.id}|${ply}`,
            model,
            SYSTEM,
            prompt,
            JSON.stringify(SCHEMA),
            false,
        ),
    );
    const known = [looks[ply].line, [move.san, ...looks[ply + 1].line]];
    const { explanation: text } = JSON.parse(answer) as { explanation: string };
    const kept = sentenceFilter(move.fenBefore, known, steps.slice(0, ply + 1))(text);
    if (kept === "") throw new Error("Claude's answer named moves that aren't possible here.");
    return kept;
}
