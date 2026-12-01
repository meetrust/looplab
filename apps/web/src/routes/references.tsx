import { createFileRoute } from "@tanstack/react-router";
import { Atlas } from "@/components/shell/atlas";
import { Eyebrow, Note, ResourceLink, SectionHead, StatusChip } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { CHECKED, GLOSSARY, REFERENCES } from "@/content/references";
import { ArrowUpRight } from "lucide-react";

export const Route = createFileRoute("/references")({
  head: () => ({ meta: [{ title: "参考资料 · LoopLab" }] }),
  component: References,
});

const STATUS = { verified: ["ok", "已核验"], partial: ["v", "部分核验"], "title-only": ["bad", "仅取得标题"] } as const;

function References() {
  return (
    <Atlas>
      <section className="page-head">
        <Eyebrow>SOURCES</Eyebrow>
        <h1>参考资料</h1>
        <p className="lede">
          每条来源写明：核验状态、本项目用它做什么、原文确实支持的结论，以及哪些是本项目自己的教学简化或实现选择。无法核验的内容不作为事实使用。核验日期{" "}
          {CHECKED}。
        </p>
      </section>
      <section aria-labelledby="ref-h">
        <SectionHead idx="01" title="论文、官方文档与来源状态" meta="REFERENCES" id="ref-h" />
        <div className="stack lg" data-ts-gap="sp-5">
          {REFERENCES.map((r) => (
            <article key={r.id} className="card" data-ts-surface="card" aria-labelledby={`ref-${r.id}`}>
              <div className="row between">
                <span className="row">
                  <span className="tk" style={{ "--c": "var(--l1)" } as React.CSSProperties}>
                    {r.kind}
                  </span>
                  <StatusChip tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</StatusChip>
                </span>
                <span className="faint num" style={{ fontSize: "var(--fs-2xs)" }}>
                  核验 {r.checked}
                </span>
              </div>
              <h3 id={`ref-${r.id}`}>{r.title}</h3>
              <p className="dim">
                {r.authors} · {r.year}
              </p>
              <dl className="specs">
                <div>
                  <dt>用途</dt>
                  <dd>{r.use}</dd>
                </div>
              </dl>
              <p>
                <b>原文支持：</b>
                {r.supports}
              </p>
              {r.ours && (
                <p>
                  <b>本项目选择：</b>
                  {r.ours}
                </p>
              )}
              <div className="card-foot">
                <ResourceLink
                  href={r.url}
                  title={`打开原文：${r.kind}`}
                  sub={r.url.replace(/^https:\/\//, "")}
                  icon={<ArrowUpRight className="i" aria-hidden="true" />}
                />
              </div>
            </article>
          ))}
          {/* 提醒与资料卡同属这个列表容器：由 .stack.lg 统一提供 sp-5 间距，不在 Note 上加外边距 */}
          <Note tone="warn" title="关于 GLM-5.4">
            官方博客页面可以访问，但正文由脚本渲染，核验时只取得标题。课程中所有关于循环结构的内容都来自上面可核验的通用原理与本项目自己的实现，不代表
            GLM-5.4 的真实设计，也不据此推测其他闭源模型。
          </Note>
        </div>
      </section>
      <section aria-labelledby="glossary-h">
        <SectionHead idx="02" title="术语表" meta="GLOSSARY" id="glossary-h" />
        <ScrollRegion className="tbl sticky-first" label="术语表：术语、英文与含义">
          <table>
            <thead>
              <tr>
                <th scope="col">术语</th>
                <th scope="col">英文</th>
                <th scope="col">本课程中的含义</th>
              </tr>
            </thead>
            <tbody>
              {GLOSSARY.map((g) => (
                <tr key={g.term}>
                  <th scope="row">{g.term}</th>
                  <td>{g.en}</td>
                  <td>{g.def}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      </section>
    </Atlas>
  );
}
