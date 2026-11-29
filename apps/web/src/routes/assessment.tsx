import { createFileRoute } from "@tanstack/react-router";
import { Atlas } from "@/components/shell/atlas";
import { Inline } from "@/components/ts/inline";
import { Eyebrow, Note, SectionHead, StatusChip } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import { CLOSED_BOOK, DEFENSE, PASS_LINE, REBUILD, RUBRIC, SELF_CHECK } from "@/content/assessment";
import { update, useProgress } from "@/lib/progress";

export const Route = createFileRoute("/assessment")({
  head: () => ({ meta: [{ title: "独立复现与能力评估 · LoopLab" }] }),
  component: Assessment,
});

function Assessment() {
  const p = useProgress();
  const scores = p.assessment.scores;
  const total = RUBRIC.reduce((a, r) => a + Math.min(r.points, scores[r.id] ?? 0), 0);
  const rebuilt = REBUILD.filter((r) => p.assessment.rebuilt[r.id]).length;
  const passed = total >= PASS_LINE && rebuilt === REBUILD.length;
  return (
    <Atlas>
      <section className="page-head">
        <Eyebrow>INDEPENDENT REPRODUCTION</Eyebrow>
        <h1>独立复现与能力评估</h1>
        <p className="lede">
          结业标准不是看完了多少页，而是能否闭卷重建核心模块并解释设计取舍。本页所有分数都是你的自评，用来对照评分规则找差距；它不是老师验证过的成绩。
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

      <section aria-labelledby="as-rubric-h">
        <SectionHead
          idx="03"
          title="评分规则与自评"
          sub={`总分 100，建议结业线 ${PASS_LINE} 分，并且必须完成全部关键模块重建。`}
          meta="RUBRIC"
          id="as-rubric-h"
        />
        <div className="stack">
          {RUBRIC.map((r) => (
            <div key={r.id} className="card" style={{ padding: "var(--sp-4)" }}>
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
          <div className="card" role="status">
            <div className="row between">
              <div className="stack" style={{ gap: 4 }}>
                <span className="badge-self">自评 · 非教师验证成绩</span>
                <span className="score-big">
                  {total}
                  <span className="faint" style={{ fontSize: "var(--fs-lg)" }}>
                    {" "}
                    / 100
                  </span>
                </span>
              </div>
              <div className="stack" style={{ gap: 6, alignItems: "flex-end" }}>
                {total >= PASS_LINE ? (
                  <StatusChip tone="ok">{`达到建议结业线 ${PASS_LINE}`}</StatusChip>
                ) : (
                  <StatusChip tone="no">{`距建议结业线还差 ${PASS_LINE - total} 分`}</StatusChip>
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
                ? "两项条件都满足（自评）。建议找同学或导师按答辩题现场提问，把自评变成他评。"
                : "结业需要同时满足：自评总分不低于建议线，以及四个关键模块独立重建。"}
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="as-self-h">
        <SectionHead idx="04" title="自检清单" meta="SELF CHECK" id="as-self-h" />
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
        <SectionHead idx="05" title="结业答辩题" sub="每题先口述两分钟，再展开要点对照。" meta="DEFENSE" id="as-defense-h" />
        <div className="stack">
          {DEFENSE.map((d, i) => (
            <details key={i} className="drill">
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
      </section>
    </Atlas>
  );
}
