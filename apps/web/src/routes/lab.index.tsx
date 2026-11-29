import { createFileRoute, Link } from "@tanstack/react-router";
import { Atlas } from "@/components/shell/atlas";
import { TeX } from "@/components/ts/math";
import { colorVar, Eyebrow, IconTile, SectionHead } from "@/components/ts/primitives";
import { LAB_ICON } from "@/components/ts/topic-icons";
import { LABS } from "@/content/labs";
import { lessonById } from "@/content/lessons";

export const Route = createFileRoute("/lab/")({
  head: () => ({ meta: [{ title: "实验室 · LoopLab" }] }),
  component: LabIndex,
});

function LabIndex() {
  return (
    <Atlas>
      <section className="page-head">
        <Eyebrow>LABORATORY</Eyebrow>
        <h1>实验室</h1>
        <p className="lede">
          每个实验都有默认输入、可编辑参数、即时数值、对应公式与一键恢复。图形与数字由同一个计算状态驱动，没有写死的结果；默认值可以手算，或由
          Python 生成的 fixtures 核验。
        </p>
      </section>
      <section aria-labelledby="lab-list-h">
        <SectionHead idx="01" title="实验目录与目标" meta="CATALOG" id="lab-list-h" />
        <ul className="lab-grid4">
          {LABS.map((lab) => {
            const lesson = lessonById(lab.lesson);
            return (
              <li key={lab.id} style={{ display: "contents" }}>
                <Link to="/lab/$experimentId" params={{ experimentId: lab.id }} className="lab-card" style={colorVar(lab.c)}>
                  <span className="lab-top">
                    <IconTile icon={LAB_ICON[lab.id]} c={lab.c} />
                    <span className="no">{String(lab.no).padStart(2, "0")}</span>
                  </span>
                  <h3>{lab.title}</h3>
                  <p>{lab.goal}</p>
                  <p className="dim">
                    <TeX tex={lab.formula} />
                  </p>
                  <span className="meta">
                    <span className="tk" style={colorVar(lab.c)}>
                      {lab.eyebrow}
                    </span>
                    {lesson && <span className="rel" style={colorVar(lesson.c)}>{`配套 ${lesson.eyebrow.split(" · ")[0]}`}</span>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </Atlas>
  );
}
