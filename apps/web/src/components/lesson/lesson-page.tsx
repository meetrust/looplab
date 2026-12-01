import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, BookOpenCheck, Check, Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Brand } from "@/components/shell/site-nav";
import { Checkpoint, pts } from "@/components/quiz/checkpoint";
import { Footer } from "@/components/shell/footer";
import { NAV } from "@/components/shell/nav-items";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { CodeBlock } from "@/components/ts/code";
import { Inline } from "@/components/ts/inline";
import { BackToTop, colorVar, Eyebrow, SectionHead, StatusChip } from "@/components/ts/primitives";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { latestRun } from "@/content/items/checkpoint";
import { LESSONS, neighbors } from "@/content/lessons";
import { refById } from "@/content/references";
import { type Lesson, STAGES } from "@/content/types";
import { ensureMastery, lessonMastery, update, useProgress } from "@/lib/progress";
import { Blocks } from "./blocks";

const pad = (n: number) => String(n).padStart(2, "0");
export const sectionId = (stage: string) => `s-${stage}`;

function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    const els = ids.map((id) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setActive(vis[0].target.id);
      },
      { rootMargin: "-20% 0px -65% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids.join("|")]);
  return active;
}

export function LessonPage({ lesson }: { lesson: Lesson }) {
  const p = useProgress();
  const read = p.reading[lesson.id] ?? [];
  const mastery = lessonMastery(p, lesson.id);
  const [drawer, setDrawer] = useState(false);
  const { prev, next } = neighbors(lesson.id);
  const extra = ["mistakes", "checkpoint", "criteria", "exercise", "references"];
  const sectionIds = [...lesson.sections.map((s) => sectionId(s.stage)), ...extra.map((e) => `s-${e}`)];
  const active = useActiveSection(sectionIds);

  useEffect(() => {
    update((d) => {
      d.last = { lesson: lesson.id };
    });
    setDrawer(false);
  }, [lesson.id]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);

  const criteriaDone = lesson.criteria.filter((c) => mastery.criteria[c.id]).length;
  const run = latestRun(p, lesson.id);
  const stageTitle = (stage: string) => STAGES.find((s) => s.id === stage)!;

  return (
    <div className="hb ts-grid-bg">
      <a className="skip" href="#main">
        跳到正文
      </a>
      <aside className="toc hb-toc" data-open={drawer} aria-label="课程目录">
        <div className="row between">
          <Brand />
          <Button className="nav-menu" size="icon" aria-label="关闭目录" onClick={() => setDrawer(false)}>
            <X aria-hidden="true" />
          </Button>
        </div>
        <nav className="toc-group toc-global" aria-label="主导航">
          <ol>
            {NAV.map((it) => (
              <li key={it.label}>
                <Link to={it.to} params={"params" in it ? it.params : undefined} className={it.label === "课程" ? "active" : undefined}>
                  <span className="n">{it.n}</span>
                  {it.label}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
        <nav className="toc-group" aria-label="课程列表">
          <p className="toc-label">COURSE</p>
          <ol>
            {LESSONS.map((l) => (
              <li key={l.id}>
                <Link
                  to="/learn/$lessonId"
                  params={{ lessonId: l.id }}
                  className={l.id === lesson.id ? "active" : undefined}
                  aria-current={l.id === lesson.id ? "page" : undefined}
                >
                  <span className="n">{pad(l.day)}</span>
                  {l.short}
                </Link>
                {l.id === lesson.id && (
                  <ol className="sub" aria-label="本课章节">
                    {[
                      ...lesson.sections.map((s) => ({ id: sectionId(s.stage), t: stageTitle(s.stage).title })),
                      { id: "s-mistakes", t: "常见误区" },
                      { id: "s-checkpoint", t: "关卡测验" },
                      { id: "s-criteria", t: "完成标准" },
                      { id: "s-exercise", t: "练习文件" },
                      { id: "s-references", t: "参考来源" },
                    ].map((s) => (
                      <li key={s.id}>
                        <a
                          href={`#${s.id}`}
                          className={active === s.id ? "active" : undefined}
                          style={colorVar(lesson.c)}
                          onClick={() => setDrawer(false)}
                        >
                          {s.t}
                        </a>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ol>
        </nav>
        <div className="toc-meta">
          <div>
            浏览：{read.length} / {lesson.sections.length} 节
          </div>
          <div>关卡：{run ? `${pts(run.points)} / ${run.max} 分` : "未做"}</div>
          <div>
            掌握自评：{criteriaDone} / {lesson.criteria.length} 项
          </div>
        </div>
      </aside>
      <button
        type="button"
        className="drawer-scrim"
        data-open={drawer}
        aria-label="关闭目录"
        tabIndex={-1}
        onClick={() => setDrawer(false)}
      />
      <div className="hb-main">
        <div className="hb-bar">
          <Button aria-expanded={drawer} onClick={() => setDrawer(true)}>
            <Menu aria-hidden="true" />
            课程目录
          </Button>
          <ThemeToggle />
        </div>
        <main id="main" className="hb-content">
          <header className="lesson-head">
            <Eyebrow>{lesson.eyebrow}</Eyebrow>
            <h1>{lesson.title}</h1>
            <p className="lede">{lesson.summary}</p>
            <dl className="specs">
              <div>
                <dt>预计</dt>
                <dd>{(lesson.minutes / 60).toFixed(1)} h 有效学习</dd>
              </div>
              <div>
                <dt>交付</dt>
                <dd>
                  <Inline text={lesson.deliverable} />
                </dd>
              </div>
              {lesson.optional && (
                <div>
                  <dt>类型</dt>
                  <dd>可选预备模块</dd>
                </div>
              )}
            </dl>
            <div className="grid two">
              <div className="card">
                <h2 className="card-title">学习目标</h2>
                <ol className="goal-list">
                  {lesson.goals.map((g, i) => (
                    <li key={i}>
                      <span className="n">{pad(i + 1)}</span>
                      <span>
                        <Inline text={g} />
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="card">
                <h2 className="card-title">先修知识</h2>
                <ul className="blk-list">
                  {lesson.prerequisites.map((t) => (
                    <li key={t}>
                      <Inline text={t} />
                    </li>
                  ))}
                </ul>
                <p>不强制按顺序学习：缺哪块就先去对应课程或首页的预备诊断补上。</p>
              </div>
            </div>
          </header>

          {lesson.sections.map((s, i) => {
            const st = stageTitle(s.stage);
            const id = sectionId(s.stage);
            const done = read.includes(s.stage);
            return (
              <section key={s.stage} className="lesson-sec" aria-labelledby={`${id}-h`} id={id}>
                <SectionHead
                  idx={pad(i + 1)}
                  title={st.title}
                  sub={s.title ? <Inline text={s.title} /> : undefined}
                  meta={st.eyebrow}
                  id={`${id}-h`}
                />
                <Blocks blocks={s.blocks} lessonId={lesson.id} />
                <div className="status-line">
                  <Button
                    size="sm"
                    variant={done ? "ghost" : "default"}
                    aria-pressed={done}
                    onClick={() =>
                      update((d) => {
                        const list = new Set(d.reading[lesson.id] ?? []);
                        if (list.has(s.stage)) list.delete(s.stage);
                        else list.add(s.stage);
                        d.reading[lesson.id] = [...list];
                        d.last = { lesson: lesson.id, section: s.stage };
                      })
                    }
                  >
                    <BookOpenCheck aria-hidden="true" />
                    {done ? "已读，取消标记" : "标记本节已读"}
                  </Button>
                  <span>浏览记录只表示读过，不代表掌握。</span>
                </div>
              </section>
            );
          })}

          <section className="lesson-sec" id="s-mistakes" aria-labelledby="s-mistakes-h">
            <SectionHead idx={pad(lesson.sections.length + 1)} title="常见误区" meta="PITFALLS" id="s-mistakes-h" />
            <div className="myths" data-ts-repeat-group="lesson-myths" data-ts-gap="sp-3">
              {lesson.mistakes.map((m, i) => (
                <div key={i} className="calib-card" data-ts-surface="card">
                  <span className="tag">MYTH {pad(i + 1)}</span>
                  <p className="myth">
                    <span className="sr-only">误区：</span>
                    <Inline text={m.myth} />
                  </p>
                  <p className="fact">
                    <span className="sr-only">事实：</span>
                    <Inline text={m.fact} />
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section className="lesson-sec" id="s-checkpoint" aria-labelledby="s-checkpoint-h">
            <SectionHead
              idx={pad(lesson.sections.length + 2)}
              title="关卡测验"
              sub="本课 8 道题换一组数字再考一次：交卷后按难度级和误区给出结果，并计入首页的掌握度。不计时，也不锁下一课。"
              meta="CHECKPOINT"
              id="s-checkpoint-h"
            />
            <Checkpoint lesson={lesson.id} />
          </section>

          <section className="lesson-sec" id="s-criteria" aria-labelledby="s-criteria-h">
            <SectionHead idx={pad(lesson.sections.length + 3)} title="完成标准（能力自评）" meta="MASTERY" id="s-criteria-h" />
            <p className="blk-p">逐条对照自评。这里记录的是你自己的判断，不是老师验证过的成绩；结业前在“独立复现”页闭卷重建核心模块。</p>
            <ul className="checklist">
              {lesson.criteria.map((c) => (
                <li key={c.id}>
                  <label>
                    <Checkbox
                      checked={!!mastery.criteria[c.id]}
                      onCheckedChange={(v) =>
                        update((d) => {
                          ensureMastery(d, lesson.id).criteria[c.id] = !!v;
                        })
                      }
                    />
                    <span>
                      <Inline text={c.text} />
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="status-line">
              {criteriaDone === lesson.criteria.length ? (
                <StatusChip tone="ok">自评全部达成</StatusChip>
              ) : (
                <StatusChip tone="no">{`自评 ${criteriaDone} / ${lesson.criteria.length}`}</StatusChip>
              )}
            </div>
          </section>

          <section className="lesson-sec" id="s-exercise" aria-labelledby="s-exercise-h">
            <SectionHead idx={pad(lesson.sections.length + 4)} title="练习文件与运行方式" meta="EXERCISE" id="s-exercise-h" />
            <p className="blk-p">
              练习模板 <code>{lesson.exercise.file}</code> 保留函数签名、形状注释与待实现的函数体；验收测试{" "}
              <code>{lesson.exercise.test}</code> 默认针对你的练习文件运行。参考答案在 <code>python/solutions/</code>
              ，需要时显式打开，不会自动展开。
            </p>
            <CodeBlock
              lang="bash"
              title="终端"
              code={`cd python\nuv sync\n${lesson.exercise.command}\n# 核对参考答案能通过同一组测试：\nLOOPLAB_TARGET=solutions ${lesson.exercise.command}`}
            />
          </section>

          <section className="lesson-sec" id="s-references" aria-labelledby="s-references-h">
            <SectionHead idx={pad(lesson.sections.length + 5)} title="参考来源" meta="SOURCES" id="s-references-h" />
            <ul className="blk-list">
              {lesson.references.map((r) => {
                const ref = refById(r);
                if (!ref) return null;
                return (
                  <li key={r}>
                    <a href={ref.url} target="_blank" rel="noopener">
                      {ref.title}
                    </a>
                    <span className="dim">
                      {" "}
                      · {ref.authors} · {ref.year} · {ref.use}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <nav className="pager" aria-label="前后课程">
            {prev ? (
              <Link className="btn" to="/learn/$lessonId" params={{ lessonId: prev.id }}>
                <span className="ic">
                  <ArrowLeft className="i" aria-hidden="true" />
                </span>
                <span className="lbl">
                  上一课：{prev.short}
                  <small>{prev.eyebrow}</small>
                </span>
              </Link>
            ) : (
              <span className="btn off" aria-disabled="true">
                <span className="lbl">已是第一课</span>
              </span>
            )}
            {next ? (
              <Link className="btn next" to="/learn/$lessonId" params={{ lessonId: next.id }}>
                <span className="lbl" style={{ marginLeft: "auto" }}>
                  下一课：{next.short}
                  <small>{next.eyebrow}</small>
                </span>
                <span className="ic">
                  <ArrowRight className="i" aria-hidden="true" />
                </span>
              </Link>
            ) : (
              <Link className="btn next" to="/assessment">
                <span className="lbl" style={{ marginLeft: "auto" }}>
                  进入独立复现
                  <small>闭卷重建与能力评估</small>
                </span>
                <span className="ic">
                  <Check className="i" aria-hidden="true" />
                </span>
              </Link>
            )}
          </nav>
        </main>
        <Footer />
      </div>
      <BackToTop />
    </div>
  );
}
