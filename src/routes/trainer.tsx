import { createFileRoute } from "@tanstack/react-router";
import TrainerPage from "@/trainer/components/TrainerPage";

export const Route = createFileRoute("/trainer")({
  component: TrainerPage,
});
