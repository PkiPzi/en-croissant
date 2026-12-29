import type { Card } from "ts-fsrs";
import { cardId, type GuideMove, type Line } from "./guide";
import { type Deck, deckStats, isDue, nextLine, review } from "./schedule";

/** One sitting: the deck as it changes, and what still has to be answered: `ask`, then misses. */
export function createSession(lines: Line[], saved: Deck, ask: string[] = []) {
    const deck: Deck = { ...saved };
    const missed = new Set(ask);

    const needsAnswer = (move: GuideMove) => {
        const card = deck[cardId(move)];
        return !card || isDue(card, new Date()) || missed.has(cardId(move));
    };

    return {
        needsAnswer,
        /** The line to play next, or when to come back if nothing is left. */
        next() {
            const now = new Date();
            const line = nextLine(lines, deck, missed, now);
            return {
                line,
                // Moves I already know are played for me, up to the first one to answer.
                askFrom: line?.steps.findIndex((s) => s.mine && needsAnswer(s.move)) ?? 0,
                nextDue: line ? null : deckStats(lines, deck, now).nextDue,
            };
        },
        grade(move: GuideMove, correct: boolean): { id: string; card: Card } {
            const id = cardId(move);
            const card = review(deck[id], correct, new Date());
            deck[id] = card;
            if (correct) missed.delete(id);
            else missed.add(id);
            return { id, card };
        },
    };
}
