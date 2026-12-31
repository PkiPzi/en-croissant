import { createFileRoute } from "@tanstack/react-router";
import PuzzlesPage from "@/puzzles/components/PuzzlesPage";

export const Route = createFileRoute("/puzzles")({
  component: PuzzlesPage,
});
