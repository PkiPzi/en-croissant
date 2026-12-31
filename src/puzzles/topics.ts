/** `id` is the name Lichess gives the theme. */
export type Topic = { id: string; name: string; idea: string };

export const TOPIC_GROUPS: { name: string; topics: Topic[] }[] = [
    {
        name: "Checkmate",
        topics: [
            { id: "mateIn1", name: "Mate in 1", idea: "One move ends the game." },
            {
                id: "mateIn2",
                name: "Mate in 2",
                idea: "Your first move leaves no way to stop checkmate on the next.",
            },
            {
                id: "backRankMate",
                name: "Back rank mate",
                idea: "The king is shut in behind its own pawns, so a rook or queen on the last row mates.",
            },
            {
                id: "smotheredMate",
                name: "Smothered mate",
                idea: "The king is boxed in by its own pieces, and a knight mates it.",
            },
        ],
    },
    {
        name: "Winning pieces",
        topics: [
            {
                id: "hangingPiece",
                name: "Free piece",
                idea: "A piece is not protected well enough, so you can simply take it.",
            },
            { id: "fork", name: "Fork", idea: "One piece attacks two things at once." },
            {
                id: "pin",
                name: "Pin",
                idea: "A piece can't move away without giving up something better behind it.",
            },
            {
                id: "skewer",
                name: "Skewer",
                idea: "A valuable piece is attacked and has to move, and you take what stood behind it.",
            },
            {
                id: "discoveredAttack",
                name: "Discovered attack",
                idea: "One piece steps aside and uncovers an attack by the piece behind it.",
            },
            {
                id: "trappedPiece",
                name: "Trapped piece",
                idea: "A piece has no safe square left to go to.",
            },
            {
                id: "deflection",
                name: "Deflection",
                idea: "A defender is forced away from what it protects.",
            },
            {
                id: "sacrifice",
                name: "Sacrifice",
                idea: "You give something up to get more back soon after.",
            },
        ],
    },
    {
        name: "Part of the game",
        topics: [
            { id: "opening", name: "Opening", idea: "The chance comes in the first moves." },
            {
                id: "attackingF2F7",
                name: "Attack on f7 or f2",
                idea: "The target is the pawn that only the king protects at the start.",
            },
            { id: "endgame", name: "Endgame", idea: "Few pieces are left on the board." },
        ],
    },
];

const BY_ID = new Map(TOPIC_GROUPS.flatMap(({ topics }) => topics).map((t) => [t.id, t]));

export const topicOf = (id: string) => BY_ID.get(id);
