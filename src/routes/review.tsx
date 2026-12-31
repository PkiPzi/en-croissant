import { createFileRoute } from "@tanstack/react-router";
import ReviewPage from "@/review/components/ReviewPage";

export const Route = createFileRoute("/review")({
  component: ReviewPage,
});
