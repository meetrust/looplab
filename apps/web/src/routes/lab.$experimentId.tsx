import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { ArrowLeft, BookOpen } from "lucide-react";
import { useEffect } from "react";
import { LabView } from "@/components/labs/registry";
import { Atlas } from "@/components/shell/atlas";
import { Eyebrow, Note } from "@/components/ts/primitives";
import { labById, LABS } from "@/content/labs";
import { lessonById } from "@/content/lessons";
import { markLabOpened } from "@/lib/progress";

export const Route = createFileRoute("/lab/$experimentId")({
  loader: ({ params }) => {
    const lab = labById(params.experimentId);
    if (!lab) throw notFound();
    return { id: lab.id, title: lab.title };
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "实验"} · LoopLab` }] }),
  component: LabDetail,
});

function LabDetail() {
  const { id } = Route.useLoaderData();
  const lab = labById(id)!;
  const lesson = lessonById(lab.lesson);
  const i = LABS.findIndex((l) => l.id === id);
  const next = LABS[(i + 1) % LABS.length]!;
  useEffect(() => markLabOpened(lab.id), [lab.id]);
  return (
    <Atlas>
      <section className="page-head">
        <Eyebrow>{`LAB.0${lab.no} · ${lab.eyebrow}`}</Eyebrow>
        <h1>{lab.title}</h1>
        <p className="lede">{lab.goal}</p>
        <div className="btn-row">
          <Link className="act" to="/lab">
            <ArrowLeft aria-hidden="true" />
            返回实验目录
          </Link>
          {lesson && (
            <Link className="act" to="/learn/$lessonId" params={{ lessonId: lesson.id }}>
              <BookOpen aria-hidden="true" />
              {`打开配套课程：${lesson.short}`}
            </Link>
          )}
          <Link className="act ghost" to="/lab/$experimentId" params={{ experimentId: next.id }}>
            {`下一个实验：${next.title}`}
          </Link>
        </div>
      </section>
      <LabView id={lab.id} />
      <Note title="与 Python 参考实现的关系">{`本页数值由 packages/core 的 TypeScript 引擎计算（float64），对应 Python 中的 ${lab.python}。两侧共享 fixtures/ 下的数值样例，CI 中 Vitest 与 pytest 都会核对；真实模型训练只在 Python 工程中进行。`}</Note>
    </Atlas>
  );
}
