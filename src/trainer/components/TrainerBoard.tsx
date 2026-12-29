"use no memo"; // The board must be re-set after a rejected move, even when its props look the same.
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color } from "chessops";
import { chessgroundDests } from "chessops/compat";
import { makeSan } from "chessops/san";
import { makeUci, parseSquare } from "chessops/util";
import { useAtomValue } from "jotai";
import { Chessground } from "@/chessground/Chessground";
import { moveHighlightAtom, showCoordinatesAtom, showDestsAtom } from "@/state/atoms";
import { positionFromFen } from "@/utils/chessops";
import { type Arrow, moveSquares } from "../arrows";
import classes from "./Trainer.module.css";

export function TrainerBoard({
  fen,
  orientation,
  lastMove,
  canMove,
  arrows,
  onMove,
}: {
  fen: string;
  orientation: Color;
  lastMove: Arrow | null;
  canMove: boolean;
  arrows: Arrow[];
  onMove: (san: string, uci: string) => void;
}) {
  const showDests = useAtomValue(showDestsAtom);
  const moveHighlight = useAtomValue(moveHighlightAtom);
  const showCoordinates = useAtomValue(showCoordinatesAtom);
  const [pos] = positionFromFen(fen);
  if (!pos) return null;

  const shapes: DrawShape[] = arrows.map((arrow) => {
    const [orig, dest] = moveSquares(arrow);
    return { orig, dest, brush: arrow.brush };
  });

  return (
    <div className={classes.boardArea}>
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
            color: canMove ? pos.turn : undefined,
            dests: canMove ? chessgroundDests(pos) : new Map(),
            showDests,
            events: {
              after(orig, dest) {
                const from = parseSquare(orig)!;
                const to = parseSquare(dest)!;
                // shortcut: always promotes to a queen, add a picker if a guide underpromotes
                const promotes =
                  pos.board.get(from)?.role === "pawn" && (dest[1] === "8" || dest[1] === "1");
                const move = { from, to, promotion: promotes ? ("queen" as const) : undefined };
                onMove(makeSan(pos, move), makeUci(move));
              },
            },
          }}
        />
      </div>
    </div>
  );
}
