import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { enginesAtom } from "@/state/atoms";
import { playSound } from "@/utils/sound";
import { compareMoves, findStockfish } from "./engine";
import { buildLines, type GuideMove, myMoves, positionKey } from "./guide";
import type { Deck } from "./schedule";
import { createSession } from "./session";
import { type Guide, saveReview } from "./store";
import { type Comparison, type Judgement, judge } from "./verdict";

const REPLY_MS = 500;
const KNOWN_MOVE_MS = 250;

export type Answer = Judgement & {
    san: string;
    uci: string;
    comparison: Comparison | "thinking" | "failed" | "no-engine" | null;
};

export type StepResult = "right" | "missed";

const begin = (next: ReturnType<ReturnType<typeof createSession>["next"]>) => ({
    ...next,
    ply: 0,
    answer: null as Answer | null,
    shown: false,
    results: {} as Record<number, StepResult>,
});

export function useDrill(guide: Guide, initialDeck: Deck) {
    const lines = useMemo(
        () => buildLines(guide.chapters, guide.selected, guide.color),
        [guide.chapters, guide.selected, guide.color],
    );
    const known = useMemo(
        () => myMoves(guide.chapters, guide.color),
        [guide.chapters, guide.color],
    );
    const engine = findStockfish(useAtomValue(enginesAtom) ?? []);

    const search = useRef<AbortController | null>(null);
    const [session] = useState(() => createSession(lines, initialDeck));
    const [state, setState] = useState(() => begin(session.next()));
    const [totals, setTotals] = useState({ right: 0, missed: 0 });
    const { line, ply, askFrom } = state;
    const step = line?.steps[ply] ?? null;
    const myTurn = step !== null && step.mine && ply >= askFrom;

    const advance = useCallback((move: GuideMove, result?: StepResult) => {
        search.current?.abort();
        const { san } = move;
        playSound(san.includes("x"), san.includes("+"), san.startsWith("O-O"), san.includes("#"));
        setState((prev) => ({
            ...prev,
            ply: prev.ply + 1,
            answer: null,
            shown: false,
            results: result ? { [prev.ply]: result, ...prev.results } : prev.results,
        }));
    }, []);

    useEffect(() => {
        if (!step || myTurn) return;
        const timer = setTimeout(() => advance(step.move), step.mine ? KNOWN_MOVE_MS : REPLY_MS);
        return () => clearTimeout(timer);
    }, [step, myTurn, advance]);

    useEffect(() => () => search.current?.abort(), []);

    const grade = (move: GuideMove, played: string, correct: boolean) => {
        const { id, card } = session.grade(move, correct);
        setTotals((t) => (correct ? { ...t, right: t.right + 1 } : { ...t, missed: t.missed + 1 }));
        // A failed save shows its own notification.
        saveReview(guide.id, id, card, played, correct).catch(() => {});
    };

    const miss = (played: string) => {
        // One miss per position and line, however many tries it takes.
        if (!step || state.results[ply] === "missed") return;
        grade(step.move, played, false);
    };

    const play = (san: string, uci: string) => {
        if (!step || !myTurn) return;
        const elsewhere = known.get(positionKey(step.move.fenBefore)) ?? [];
        const judgement = judge(step, san, elsewhere);

        if (judgement.kind === "correct") {
            const firstTry = state.results[ply] !== "missed";
            if (firstTry && session.needsAnswer(step.move)) grade(step.move, san, true);
            advance(step.move, "right");
            return;
        }

        search.current?.abort();
        const answer = { ...judgement, san, uci };
        if (judgement.kind === "other") {
            setState((prev) => ({ ...prev, answer: { ...answer, comparison: null } }));
            return;
        }

        miss(san);
        const show = (comparison: Answer["comparison"]) =>
            setState((prev) => ({
                ...prev,
                answer: { ...answer, comparison },
                results: { ...prev.results, [prev.ply]: "missed" },
            }));
        if (!engine) {
            show("no-engine");
            return;
        }
        show("thinking");
        const controller = new AbortController();
        search.current = controller;
        compareMoves(engine, step.move.fenBefore, san, step.move.san, controller.signal)
            .then((comparison) => !controller.signal.aborted && show(comparison))
            .catch(() => !controller.signal.aborted && show("failed"));
    };

    /** Giving up counts as a miss, so the position comes back soon. */
    const showMove = () => {
        if (!step || !myTurn) return;
        miss("");
        setState((prev) => ({
            ...prev,
            shown: true,
            results: { ...prev.results, [prev.ply]: "missed" },
        }));
    };

    const goOn = () => {
        search.current?.abort();
        setState(begin(session.next()));
    };

    return { ...state, step, myTurn, totals, lines, play, showMove, goOn };
}
