import { createFileRoute } from "@tanstack/react-router";
import { ReviewPage } from "@/components/pages/review";

export const Route = createFileRoute("/review")({
  head: () => ({ meta: [{ title: "今天要复习 · LoopLab" }] }),
  component: ReviewPage,
});
