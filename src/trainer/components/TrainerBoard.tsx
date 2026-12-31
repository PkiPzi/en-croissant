"use no memo"; // The board must be re-set after a rejected move, even when its props look the same.
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color } from "chessops";
import { chessgroundDests } from "chessops/compat";
import { makeSan } from "chessops/san";
import { makeUci, parseSquare } from "chessops/util";
import { useAtomValue } from "jotai";
import type { ScoreValue } from "@/bindings";
import { Chessground } from "@/chessground/Chessground";
import { moveHighlightAtom, showCoordinatesAtom, showDestsAtom } from "@/state/atoms";
import { positionFromFen } from "@/utils/chessops";
import { type Arrow, moveSquares } from "../arrows";
import { EvalBar } from "./EvalBar";
import classes from "./Trainer.module.css";

export function TrainerBoard({
  fen,
  orientation,
  lastMove,
  canMove,
  arrows,
  onMove,
  reply = null,
  onReplace,
  badge,
  score,
}: {
  fen: string;
  orientation: Color;
  lastMove: Arrow | null;
  canMove: boolean;
  arrows: Arrow[];
  onMove: (san: string, uci: string) => void;
  /** The opponent's last move. Moving one of their pieces plays something else instead. */
  reply?: (Arrow & { fenBefore: string }) | null;
  onReplace?: (san: string) => void;
  /** A sign on the square the last move went to, such as "??". */
  badge?: { text: string; fill: string } | null;
  /** Shows the evaluation bar. Null while Stockfish has no answer yet. */
  score?: ScoreValue | null;
}) {
  const showDests = useAtomValue(showDestsAtom);
  const moveHighlight = useAtomValue(moveHighlightAtom);
  const showCoordinates = useAtomValue(showCoordinatesAtom);
  const [pos] = positionFromFen(fen);
  if (!pos) return null;

  const before = canMove && reply ? positionFromFen(reply.fenBefore)[0] : null;
  const [origin, moved] = reply ? moveSquares(reply) : [];
  const dests = canMove ? chessgroundDests(pos) : new Map();
  if (before) {
    for (const [from, to] of chessgroundDests(before)) {
      // The piece that just moved is picked up from where it stands now.
      if (from === origin)
        dests.set(
          moved!,
          to.filter((key) => key !== moved),
        );
      else dests.set(from, to);
    }
  }

  const shapes: DrawShape[] = arrows.map((arrow) => {
    const [orig, dest] = moveSquares(arrow);
    // From a square to itself: a ring around the piece.
    return { orig, dest: dest === orig ? undefined : dest, brush: arrow.brush };
  });

  if (badge && lastMove) shapes.push({ orig: moveSquares(lastMove)[1], label: badge });

  return (
    <div className={classes.boardArea} data-bar={score !== undefined || undefined}>
      {score !== undefined && <EvalBar score={score} orientation={orientation} />}
      <div className={classes.board}>
        <Chessground
          fen={fen}
          orientation={orientation}
          turnColor={pos.turn}
          check={pos.isCheck()}
          lastMove={lastMove ? moveSquares(lastMove) : []}
          highlight={{ lastMove: moveHighlight, check: true }}
          coordinates={showCoordinates !== "no"}
          coordinatesOnSquares={showCoordinates === "all"}
          premovable={{ enabled: false }}
          drawable={{ enabled: false, autoShapes: shapes }}
          movable={{
            free: false,
            color: canMove ? (before ? "both" : pos.turn) : undefined,
            dests,
            showDests,
            events: {
              after(orig, dest) {
                const replaces =
                  before !== null && pos.board.get(parseSquare(orig)!)?.color === before.turn;
                const played = replaces ? before : pos;
                const from = parseSquare(replaces && orig === moved ? origin! : orig)!;
                const to = parseSquare(dest)!;
                // shortcut: always promotes to a queen, add a picker if a guide underpromotes
                const promotes =
                  played.board.get(from)?.role === "pawn" && (dest[1] === "8" || dest[1] === "1");
                const move = { from, to, promotion: promotes ? ("queen" as const) : undefined };
                if (replaces) onReplace?.(makeSan(played, move));
                else onMove(makeSan(played, move), makeUci(move));
              },
            },
          }}
        />
      </div>
    </div>
  );
}
