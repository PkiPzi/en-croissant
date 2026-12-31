import { AreaChart } from "@mantine/charts";
import { Group, Paper, Text } from "@mantine/core";
import type { Color } from "chessops";
import { type LineStep, moveNumber } from "@/trainer/guide";
import { whiteChance } from "@/trainer/verdict";
import { isKey, type Label, LABELS, type Look, type Verdict } from "../judge";
import classes from "./Review.module.css";

type Point = { ply: number; White: number; Black: number; name: string; label: Label | null };

/** Winning chances over the whole game. A click goes to that move. */
export function WinChart({
  startFen,
  steps,
  looks,
  verdicts,
  ply,
  me,
  onSelect,
}: {
  startFen: string;
  steps: LineStep[];
  looks: Look[];
  verdicts: Verdict[];
  ply: number;
  me: Color;
  onSelect: (ply: number) => void;
}) {
  const data: Point[] = looks.map(({ score }, i) => {
    const white = whiteChance(score);
    return {
      ply: i,
      White: white,
      Black: 100 - white,
      name: i === 0 ? "Start" : `${moveNumber(startFen, i - 1)} ${steps[i - 1].move.san}`,
      label: i === 0 ? null : verdicts[i - 1].label,
    };
  });
  const mine = (point: Point) => Math.round(me === "white" ? point.White : point.Black);
  const now = mine(data[ply]);

  return (
    <div>
      <Group justify="space-between" mb={6}>
        <Text fz="sm" fw={600}>
          Winning chances
        </Text>
        <Text fz="sm">
          You <b>{now}%</b>, opponent <b>{100 - now}%</b>
        </Text>
      </Group>
      <AreaChart
        className={classes.chart}
        h={96}
        data={data}
        dataKey="ply"
        type="stacked"
        curveType="linear"
        series={[
          { name: "White", color: "#f0f0f0" },
          { name: "Black", color: "#3a3a3a" },
        ]}
        withXAxis={false}
        withYAxis={false}
        yAxisProps={{ domain: [0, 100] }}
        withGradient={false}
        fillOpacity={1}
        strokeWidth={0}
        gridAxis="none"
        referenceLines={[
          { y: 50, color: "gray.6", strokeDasharray: "4 4" },
          { x: ply, color: "blue.6", strokeWidth: 2 },
        ]}
        areaChartProps={{
          margin: { top: 0, right: 0, bottom: 0, left: 0 },
          onClick: ({ activeLabel }) => activeLabel !== undefined && onSelect(Number(activeLabel)),
        }}
        areaProps={(series) => ({
          isAnimationActive: false,
          activeDot: false,
          dot: series.name === "White" ? <KeyDot /> : false,
        })}
        tooltipProps={{
          content: ({ active, payload }) => {
            const point = payload?.[0]?.payload as Point | undefined;
            if (!active || !point) return null;
            return (
              <Paper px="sm" py={6} withBorder shadow="md">
                <Text fz="sm" fw={600}>
                  {point.name}
                  {point.label && `: ${LABELS[point.label].name}`}
                </Text>
                <Text fz="sm">
                  You {mine(point)}%, opponent {100 - mine(point)}%
                </Text>
              </Paper>
            );
          },
        }}
      />
    </div>
  );
}

/** Marks the moves worth a look. */
function KeyDot({ cx, cy, payload }: { cx?: number; cy?: number; payload?: Point }) {
  if (!payload?.label || !isKey(payload.label)) return null;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={4}
      fill={LABELS[payload.label].color}
      stroke="var(--mantine-color-body)"
      strokeWidth={1.5}
      pointerEvents="none"
    />
  );
}
