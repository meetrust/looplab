import { createFileRoute, notFound } from "@tanstack/react-router";
import { LessonPage } from "@/components/lesson/lesson-page";
import { lessonById } from "@/content/lessons";

export const Route = createFileRoute("/learn/$lessonId")({
  loader: ({ params }) => {
    const lesson = lessonById(params.lessonId);
    if (!lesson) throw notFound();
    return { id: lesson.id, title: lesson.title };
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "课程"} · LoopLab` }] }),
  component: LessonRoute,
});

function LessonRoute() {
  const { id } = Route.useLoaderData();
  return <LessonPage lesson={lessonById(id)!} />;
}
