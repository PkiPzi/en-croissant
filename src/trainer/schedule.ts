import { type Card, createEmptyCard, fsrs, generatorParameters, Rating } from "ts-fsrs";
import { type Line, lineCards } from "./guide";

/** Cards seen at least once, by card id. A card that is not here is new. */
export type Deck = Record<string, Card>;

const scheduler = fsrs(generatorParameters({ enable_fuzz: true }));

export const isDue = (card: Card, now: Date) => new Date(card.due) <= now;

export function review(card: Card | undefined, correct: boolean, now: Date): Card {
    const rating = correct ? Rating.Good : Rating.Again;
    return scheduler.repeat(card ?? createEmptyCard(now), now)[rating].card;
}

export type DeckStats = { total: number; fresh: number; due: number; nextDue: Date | null };

export function deckStats(lines: Line[], deck: Deck, now: Date): DeckStats {
    const ids = new Set(lines.flatMap(lineCards));
    const stats: DeckStats = { total: ids.size, fresh: 0, due: 0, nextDue: null };
    for (const id of ids) {
        const card = deck[id];
        if (!card) stats.fresh++;
        else if (isDue(card, now)) stats.due++;
        else {
            const due = new Date(card.due);
            if (!stats.nextDue || due < stats.nextDue) stats.nextDue = due;
        }
    }
    return stats;
}

/**
 * The next line to play: the most overdue position first, then new positions in
 * the guide's order, then positions missed earlier in this session.
 */
export function nextLine(lines: Line[], deck: Deck, missed: Set<string>, now: Date): Line | null {
    let overdue: { line: Line; due: number } | null = null;
    let fresh: Line | null = null;
    let retry: Line | null = null;
    for (const line of lines) {
        for (const id of lineCards(line)) {
            const card = deck[id];
            if (!card) fresh ??= line;
            else if (isDue(card, now)) {
                const due = new Date(card.due).getTime();
                if (!overdue || due < overdue.due) overdue = { line, due };
            }
            if (missed.has(id)) retry ??= line;
        }
    }
    return overdue?.line ?? fresh ?? retry;
}
