import { createFileRoute } from "@tanstack/react-router";
import { FinalExam, pts } from "@/components/quiz/checkpoint";
import { Atlas } from "@/components/shell/atlas";
import { Inline } from "@/components/ts/inline";
import { Eyebrow, Note, SectionHead, StatusChip } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import { CLOSED_BOOK, DEFENSE, PASS_LINE, REBUILD, RUBRIC, SELF_CHECK } from "@/content/assessment";
import { assessmentTotal, EXAM_KEY, EXAM_WEIGHT, SELF_WEIGHT } from "@/content/items/exam";
import { update, useProgress } from "@/lib/progress";

export const Route = createFileRoute("/assessment")({
  head: () => ({ meta: [{ title: "独立复现与能力评估 · LoopLab" }] }),
  component: Assessment,
});

function Assessment() {
  const p = useProgress();
  const scores = p.assessment.scores;
  const selfRaw = RUBRIC.reduce((a, r) => a + Math.min(r.points, scores[r.id] ?? 0), 0);
  const examRun = p.checkpoints[EXAM_KEY]?.runs.at(-1);
  const t = assessmentTotal(selfRaw, examRun);
  const total = t.total;
  const rebuilt = REBUILD.filter((r) => p.assessment.rebuilt[r.id]).length;
  const passed = total >= PASS_LINE && rebuilt === REBUILD.length;
  return (
    <Atlas>
      <section className="page-head">
        <Eyebrow>INDEPENDENT REPRODUCTION</Eyebrow>
        <h1>独立复现与能力评估</h1>
        <p className="lede">
          结业标准不是看完了多少页，而是能否闭卷重建核心模块并解释设计取舍。本页总分由期末测验（浏览器内自动判分，30 分）与评分规则自评（70
          分）组成，用来对照规则找差距；它不是老师验证过的成绩。
        </p>
      </section>

      <section aria-labelledby="as-closed-h">
        <SectionHead idx="01" title="闭卷核心练习" sub="关掉课程页与参考实现，只用空白文件与测试。" meta="CLOSED BOOK" id="as-closed-h" />
        <ScrollRegion className="tbl" label="闭卷练习表">
          <table>
            <thead>
              <tr>
                <th scope="col">编号</th>
                <th scope="col">任务</th>
                <th scope="col">如何验证</th>
              </tr>
            </thead>
            <tbody>
              {CLOSED_BOOK.map((c) => (
                <tr key={c.id}>
                  <th scope="row">{c.id.toUpperCase()}</th>
                  <td>
                    <Inline text={c.task} />
                  </td>
                  <td>
                    <Inline text={c.check} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      </section>

      <section aria-labelledby="as-rebuild-h">
        <SectionHead
          idx="02"
          title="关键模块独立重建"
          sub="结业的必要条件：四个模块都在不看参考答案的情况下通过练习测试。"
          meta="REBUILD"
          id="as-rebuild-h"
        />
        <ul className="checklist">
          {REBUILD.map((r) => (
            <li key={r.id}>
              <label>
                <Checkbox
                  checked={!!p.assessment.rebuilt[r.id]}
                  onCheckedChange={(v) =>
                    update((d) => {
                      d.assessment.rebuilt[r.id] = !!v;
                    })
                  }
                />
                <span>
                  {r.title}：<code>{r.file}</code>，运行 <code>{r.test}</code> 全部通过
                </span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="as-exam-h">
        <SectionHead
          idx="03"
          title="期末测验"
          sub={`16 道题，每课一道 L3 分析题与一道 L4 迁移题，自动判分后折算为总分里的 ${EXAM_WEIGHT} 分；按最近一次计分。`}
          meta="FINAL EXAM"
          id="as-exam-h"
        />
        <FinalExam />
      </section>

      <section aria-labelledby="as-rubric-h">
        <SectionHead
          idx="04"
          title="评分规则与自评"
          sub={`总分 100 = 期末测验 ${EXAM_WEIGHT} 分 + 自评 ${SELF_WEIGHT} 分（下面满分 100 的自评按比例缩放）。建议结业线 ${PASS_LINE} 分，并且必须完成全部关键模块重建。`}
          meta="RUBRIC"
          id="as-rubric-h"
        />
        <div className="stack lg" data-ts-gap="sp-5">
          <div className="stack" data-ts-repeat-group="assessment-rubric" data-ts-gap="sp-3">
            {RUBRIC.map((r) => (
              <div key={r.id} className="card" data-ts-surface="card" style={{ padding: "var(--sp-4)" }}>
                <div className="rubric-row">
                  <div className="stack" style={{ gap: 4 }}>
                    <h3 id={`rb-${r.id}`}>
                      {r.title} <span className="faint num">· {r.points} 分</span>
                    </h3>
                    <p>
                      <Inline text={r.evidence} />
                    </p>
                  </div>
                  <Slider
                    labelledBy={`rb-${r.id}`}
                    min={0}
                    max={r.points}
                    step={1}
                    value={scores[r.id] ?? 0}
                    onValueChange={(v) =>
                      update((d) => {
                        d.assessment.scores[r.id] = Array.isArray(v) ? v[0]! : (v as number);
                      })
                    }
                  />
                  <output
                    className="num"
                    style={{ fontSize: "var(--fs-lg)", textAlign: "right" }}
                    aria-label={`${r.title}自评 ${scores[r.id] ?? 0} 分`}
                  >
                    {scores[r.id] ?? 0}
                  </output>
                </div>
              </div>
            ))}
          </div>
          <div className="card" role="status" data-ts-surface="card">
            <div className="row between">
              <div className="stack" style={{ gap: 4 }}>
                <span className="badge-self">自评 + 自动判分 · 非教师验证成绩</span>
                <span className="score-big">
                  {pts(total)}
                  <span className="faint" style={{ fontSize: "var(--fs-lg)" }}>
                    {" "}
                    / 100
                  </span>
                </span>
                <span className="as-split">
                  {`期末测验${t.exam === null ? "：未参加" : ` ${pts(t.exam)} / ${EXAM_WEIGHT}`} · 自评 ${selfRaw} / 100 折算 ${pts(t.self)} / ${SELF_WEIGHT}`}
                </span>
              </div>
              <div className="stack" style={{ gap: 6, alignItems: "flex-end" }}>
                {total >= PASS_LINE ? (
                  <StatusChip tone="ok">{`达到建议结业线 ${PASS_LINE}`}</StatusChip>
                ) : (
                  <StatusChip tone="no">{`距建议结业线还差 ${pts(PASS_LINE - total)} 分`}</StatusChip>
                )}
                {rebuilt === REBUILD.length ? (
                  <StatusChip tone="ok">关键模块已全部重建</StatusChip>
                ) : (
                  <StatusChip tone="no">{`关键模块重建 ${rebuilt} / ${REBUILD.length}`}</StatusChip>
                )}
              </div>
            </div>
            <p>
              {passed
                ? "两项条件都满足。建议找同学或导师按答辩题现场提问，把自评变成他评。"
                : `结业需要同时满足：总分不低于建议线，以及四个关键模块独立重建。${t.exam === null ? "还没参加期末测验，这 30 分目前记 0。" : ""}`}
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="as-self-h">
        <SectionHead idx="05" title="自检清单" meta="SELF CHECK" id="as-self-h" />
        <ul className="checklist">
          {SELF_CHECK.map((c) => (
            <li key={c.id}>
              <label>
                <Checkbox
                  checked={!!p.assessment.checklist[c.id]}
                  onCheckedChange={(v) =>
                    update((d) => {
                      d.assessment.checklist[c.id] = !!v;
                    })
                  }
                />
                <span>{c.text}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="as-defense-h">
        <SectionHead idx="06" title="结业答辩题" sub="每题先口述两分钟，再展开要点对照。" meta="DEFENSE" id="as-defense-h" />
        {/* 外层 .stack.lg 管题组与提醒之间的 sp-5；题组内部仍是紧凑的 .stack（sp-3） */}
        <div className="stack lg" data-ts-gap="sp-5">
          <div className="stack" data-ts-repeat-group="defense-questions" data-ts-gap="sp-3">
            {DEFENSE.map((d, i) => (
              <details key={i} className="drill" data-ts-surface="drill">
                <summary style={{ cursor: "pointer", fontWeight: 700, lineHeight: 1.6 }}>
                  <span className="amber num">Q{i + 1}</span> <Inline text={d.q} />
                </summary>
                <ul className="blk-list" style={{ marginTop: 8 }}>
                  {d.points.map((pt) => (
                    <li key={pt}>
                      <Inline text={pt} />
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
          <Note title="关于 AI Review">
            可以把自己的实现交给 AI 做代码审查，但请在独立完成并跑通测试之后；本课程的学习与评估不依赖任何聊天 API。
          </Note>
        </div>
      </section>
    </Atlas>
  );
}
