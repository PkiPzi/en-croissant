import type { Key } from "@lichess-org/chessground/types";

export type Arrow = { san: string; uci: string; brush?: string };

/** From and to squares as drawn. chessops writes castling as the king taking its rook. */
export function moveSquares({ san, uci }: Pick<Arrow, "san" | "uci">): [Key, Key] {
    const from = uci.slice(0, 2);
    const rank = from[1];
    if (san.startsWith("O-O-O")) return [from as Key, `c${rank}` as Key];
    if (san.startsWith("O-O")) return [from as Key, `g${rank}` as Key];
    return [from as Key, uci.slice(2, 4) as Key];
}
