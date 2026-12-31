import type { Color } from "chessops";
import { useState } from "react";
import type { ScoreValue } from "@/bindings";
import { formatScore } from "@/utils/score";
import { whiteChance } from "../verdict";
import classes from "./Trainer.module.css";

/** Who is winning, next to the board. The app's own bar only works inside an analysis tab. */
export function EvalBar({ score, orientation }: { score: ScoreValue | null; orientation: Color }) {
  // The last score stays until Stockfish has the next one.
  const [kept, setKept] = useState(score);
  if (score && score !== kept) setKept(score);
  const shown = score ?? kept;

  const white = shown ? whiteChance(shown) : 50;
  const ahead = white >= 50 ? "white" : "black";
  const label = shown ? formatScore(shown, 1) : "";
  return (
    <div
      className={classes.evalBar}
      data-turned={orientation === "black" || undefined}
      role="img"
      aria-label={shown ? `Evaluation ${label}` : "Evaluation not ready"}
      title={label}
    >
      <div style={{ height: `${white}%` }} />
      <span data-side={ahead} data-top={ahead !== orientation || undefined}>
        {label.replace(/^[+-]/, "")}
      </span>
    </div>
  );
}
