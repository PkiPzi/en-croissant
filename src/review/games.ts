import { fetch } from "@tauri-apps/plugin-http";
import type { Color } from "chessops";
import { INITIAL_FEN, makeFen } from "chessops/fen";
import { parsePgn, startingPosition } from "chessops/pgn";
import { apiHeaders } from "@/utils/http";

export type Player = { name: string; rating: number | null };

export type Game = {
    /** The site and its id for the game. */
    id: string;
    site: "Lichess" | "Chess.com";
    url: string;
    me: Color;
    white: Player;
    black: Player;
    result: "won" | "lost" | "drawn";
    speed: string;
    opening: string;
    date: number;
    startFen: string;
    sans: string[];
};

export type Accounts = { lichess: string; chesscom: string };

const resultFor = (me: Color, winner: Color | null) =>
    winner === null ? "drawn" : winner === me ? "won" : "lost";

async function get(url: string, account: string, headers?: Record<string, string>) {
    const response = await fetch(url, { headers: apiHeaders(headers) });
    if (response.status === 404) throw new Error(`There is no player called "${account}".`);
    if (response.status === 429) throw new Error("Too many requests. Try again in a minute.");
    if (!response.ok) throw new Error(`The site answered with an error (${response.status}).`);
    return response;
}

type LichessPlayer = { user?: { name: string }; rating?: number; aiLevel?: number };
type LichessGame = {
    id: string;
    variant: string;
    speed: string;
    createdAt: number;
    winner?: Color;
    initialFen?: string;
    moves?: string;
    opening?: { name: string };
    players: Record<Color, LichessPlayer>;
};

export function readLichess(line: string, account: string): Game | null {
    const game = JSON.parse(line) as LichessGame;
    if (game.variant !== "standard" && game.variant !== "fromPosition") return null;
    const player = ({ user, rating, aiLevel }: LichessPlayer): Player => ({
        name: user?.name ?? (aiLevel ? `Stockfish level ${aiLevel}` : "Anonymous"),
        rating: rating ?? null,
    });
    const { white, black } = game.players;
    const me = white.user?.name.toLowerCase() === account.toLowerCase() ? "white" : "black";
    return {
        id: `lichess:${game.id}`,
        site: "Lichess",
        url: `https://lichess.org/${game.id}`,
        me,
        white: player(white),
        black: player(black),
        result: resultFor(me, game.winner ?? null),
        speed: game.speed,
        opening: game.opening?.name ?? "",
        date: game.createdAt,
        startFen: game.initialFen ?? INITIAL_FEN,
        sans: game.moves ? game.moves.split(" ") : [],
    };
}

async function lichessGames(account: string, count: number): Promise<Game[]> {
    const query = `max=${count}&opening=true&finished=true`;
    const url = `https://lichess.org/api/games/user/${encodeURIComponent(account)}?${query}`;
    const response = await get(url, account, { Accept: "application/x-ndjson" });
    return (await response.text())
        .split("\n")
        .filter((line) => line.trim() !== "")
        .flatMap((line) => readLichess(line, account) ?? []);
}

type ChessComPlayer = { username: string; rating: number; result: string };
type ChessComGame = {
    url: string;
    pgn?: string;
    rules: string;
    time_class: string;
    end_time: number;
    eco?: string;
    white: ChessComPlayer;
    black: ChessComPlayer;
};

export function readChessCom(game: ChessComGame, account: string): Game | null {
    const [parsed] = game.rules === "chess" && game.pgn ? parsePgn(game.pgn) : [];
    if (!parsed) return null;
    const start = startingPosition(parsed.headers);
    if (start.isErr) return null;
    const player = ({ username, rating }: ChessComPlayer) => ({ name: username, rating });
    const me = game.white.username.toLowerCase() === account.toLowerCase() ? "white" : "black";
    const winner =
        game.white.result === "win" ? "white" : game.black.result === "win" ? "black" : null;
    // ".../openings/Scotch-Game-3...exd4-4.Nxd4": the name ends where the moves begin.
    const slug = game.eco?.split("/").at(-1) ?? "";
    return {
        id: `chesscom:${game.url.split("/").at(-1)}`,
        site: "Chess.com",
        url: game.url,
        me,
        white: player(game.white),
        black: player(game.black),
        result: resultFor(me, winner),
        speed: game.time_class,
        opening: slug.replace(/-\d.*$/, "").replaceAll("-", " "),
        date: game.end_time * 1000,
        startFen: makeFen(start.value.toSetup()),
        sans: [...parsed.moves.mainline()].map((move) => move.san),
    };
}

async function chessComGames(account: string, count: number): Promise<Game[]> {
    const url = `https://api.chess.com/pub/player/${encodeURIComponent(account.toLowerCase())}/games/archives`;
    const { archives } = (await (await get(url, account)).json()) as { archives: string[] };
    const games: Game[] = [];
    // One archive per month, oldest first.
    for (const archive of archives.reverse()) {
        const month = (await (await get(archive, account)).json()) as { games: ChessComGame[] };
        games.push(...month.games.reverse().flatMap((game) => readChessCom(game, account) ?? []));
        if (games.length >= count) break;
    }
    return games.slice(0, count);
}

export type GameList = { games: Game[]; errors: string[] };

/** The latest games on both sites, newest first. One site failing does not hide the other. */
export async function recentGames(accounts: Accounts, count: number): Promise<GameList> {
    const sources = [
        { site: "Lichess", account: accounts.lichess, load: lichessGames },
        { site: "Chess.com", account: accounts.chesscom, load: chessComGames },
    ].filter(({ account }) => account !== "");
    const results = await Promise.allSettled(
        sources.map(({ account, load }) => load(account, count)),
    );
    return {
        games: results
            .flatMap((result) => (result.status === "fulfilled" ? result.value : []))
            .filter((game) => game.sans.length > 1)
            .sort((a, b) => b.date - a.date),
        errors: results.flatMap((result, i) =>
            result.status === "rejected"
                ? `${sources[i].site}: ${result.reason instanceof Error ? result.reason.message : result.reason}`
                : [],
        ),
    };
}
