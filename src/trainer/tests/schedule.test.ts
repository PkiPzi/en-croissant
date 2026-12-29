import { expect, test } from "vitest";
import { buildLines, lineCards, parseGuide } from "../guide";
import { type Deck, deckStats, isDue, nextLine, review } from "../schedule";
import { STUDY } from "./fixture";

const lines = buildLines(parseGuide(STUDY), [0], "white");
const now = new Date("2027-01-01T10:00:00Z");
const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
const [mainLine, sideLine] = lines;

test("a miss comes back sooner than a correct answer", () => {
    const missed = review(undefined, false, now);
    const known = review(undefined, true, now);
    expect(new Date(missed.due) < new Date(known.due)).toBe(true);
    // Cards are stored as JSON, so dates arrive as strings.
    const stored = JSON.parse(JSON.stringify(missed));
    expect(isDue(stored, now)).toBe(false);
    expect(isDue(stored, later(15))).toBe(true);
    expect(review(stored, true, later(15)).reps).toBe(2);
});

test("due positions come first, then new ones, then this session's misses", () => {
    expect(nextLine(lines, {}, new Set(), now)).toBe(mainLine);

    const deck: Deck = {};
    for (const id of lineCards(mainLine)) deck[id] = review(undefined, true, now);
    expect(nextLine(lines, deck, new Set(), now)).toBe(sideLine);

    const last = lineCards(sideLine).at(-1)!;
    deck[last] = review(undefined, false, now);
    expect(nextLine(lines, deck, new Set(), now)).toBeNull();
    expect(nextLine(lines, deck, new Set([last]), now)).toBe(sideLine);
    expect(nextLine(lines, deck, new Set(), later(2))).toBe(sideLine);
});

test("counts each position once", () => {
    const deck: Deck = { [lineCards(mainLine)[0]]: review(undefined, false, now) };
    expect(deckStats(lines, deck, now)).toMatchObject({ total: 4, fresh: 3, due: 0 });
    expect(deckStats(lines, deck, later(15))).toMatchObject({ fresh: 3, due: 1, nextDue: null });
});
