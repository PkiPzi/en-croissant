import type { Color } from "chessops";
import useSWR, { mutate } from "swr";
import { commands } from "@/bindings";
import { unwrap } from "@/utils/unwrap";
import { type Chapter, parseGuide, withExtras } from "./guide";
import type { Deck } from "./schedule";

export type Guide = {
    id: number;
    name: string;
    color: Color;
    chapters: Chapter[];
    /** The chapters to learn from. Lessons the trainer added always count. */
    selected: number[];
};

const GUIDES = "trainer-guides";
const deckKey = (guide: number) => ["trainer-deck", guide] as const;

const loadGuides = async () =>
    unwrap(await commands.trainerGuides()).map((guide): Guide => {
        const chapters = withExtras(parseGuide(guide.pgn), guide.extras);
        const extras = chapters.filter((chapter) => chapter.extra).map((chapter) => chapter.index);
        return {
            id: guide.id,
            name: guide.name,
            color: guide.color as Color,
            chapters,
            selected: [...(JSON.parse(guide.chapters) as number[]), ...extras],
        };
    });

export const useGuides = () => useSWR(GUIDES, loadGuides);

export async function loadDeck(guide: number): Promise<Deck> {
    const cards = unwrap(await commands.trainerCards(guide));
    return Object.fromEntries(Object.entries(cards).map(([id, card]) => [id, JSON.parse(card!)]));
}

/** The ids of the lines whose lesson was finished. */
export const loadLearned = async (guide: number) =>
    new Set(unwrap(await commands.trainerLessons(guide)));

export async function finishLesson(guide: number, line: string) {
    unwrap(await commands.trainerFinishLesson(guide, line));
}

/** Reloaded now and then so positions show up as soon as they fall due. */
export const useDeck = (guide: number) =>
    useSWR(
        deckKey(guide),
        async () => ({
            deck: await loadDeck(guide),
            learned: await loadLearned(guide),
            now: new Date(),
        }),
        { refreshInterval: 30_000 },
    );

export const refreshDeck = (guide: number) => mutate(deckKey(guide));

export async function addGuide(name: string, color: Color, pgn: string, selected: number[]) {
    unwrap(await commands.trainerAddGuide(name, color, pgn, JSON.stringify(selected)));
    await mutate(GUIDES);
}

export async function setChapters(guide: Guide, selected: number[]) {
    const own = selected.filter((index) => !guide.chapters[index]?.extra).sort((a, b) => a - b);
    unwrap(await commands.trainerSetChapters(guide.id, JSON.stringify(own)));
    await mutate(GUIDES);
}

/** Adds a lesson and returns the guide with it. */
export async function addExtra(guide: number, pgn: string): Promise<Guide> {
    unwrap(await commands.trainerAddExtra(guide, pgn));
    const guides = await loadGuides();
    await mutate(GUIDES, guides, { revalidate: false });
    return guides.find(({ id }) => id === guide)!;
}

export async function deleteExtra(extra: number) {
    unwrap(await commands.trainerDeleteExtra(extra));
    await mutate(GUIDES);
}

export async function deleteGuide(guide: number) {
    unwrap(await commands.trainerDeleteGuide(guide));
    await mutate(GUIDES);
}

export async function saveReview(
    guide: number,
    id: string,
    card: Deck[string],
    played: string,
    correct: boolean,
) {
    unwrap(await commands.trainerSaveReview(guide, id, JSON.stringify(card), played, correct));
}
