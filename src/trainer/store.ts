import type { Color } from "chessops";
import useSWR, { mutate } from "swr";
import { commands } from "@/bindings";
import { unwrap } from "@/utils/unwrap";
import { type Chapter, parseGuide } from "./guide";
import type { Deck } from "./schedule";

export type Guide = {
    id: number;
    name: string;
    color: Color;
    chapters: Chapter[];
    selected: number[];
};

const GUIDES = "trainer-guides";
const deckKey = (guide: number) => ["trainer-deck", guide] as const;

export const useGuides = () =>
    useSWR(GUIDES, async () =>
        unwrap(await commands.trainerGuides()).map((guide): Guide => ({
            id: guide.id,
            name: guide.name,
            color: guide.color as Color,
            chapters: parseGuide(guide.pgn),
            selected: JSON.parse(guide.chapters),
        })),
    );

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

export async function setChapters(guide: number, selected: number[]) {
    unwrap(await commands.trainerSetChapters(guide, JSON.stringify(selected)));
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
