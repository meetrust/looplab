import { REFERENCE_CONFIG } from "@looplab/core";
import { ArrowDown, Repeat } from "lucide-react";
import { useState } from "react";
import { NumberRoll } from "@/components/ts/number-roll";
import { colorVar, Figure } from "@/components/ts/primitives";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { referenceStages } from "./reference-stages";

type Mode = "stored" | "exec";

const fmt = (n: number) => n.toLocaleString("en-US");

/** 首页标志性图形：同一个参考模型，“存了多少参数”与“每个 token 算了多少参数”不是一回事。 */
export function ParamFlowFigure() {
  const [mode, setMode] = useState<Mode>("stored");
  const { stages, stored, exec } = referenceStages();
  const c = REFERENCE_CONFIG;
  const max = Math.max(...stages.flatMap((s) => [s.stored, s.exec]));
  const total = mode === "stored" ? stored : exec;
  return (
    <Figure
      fig="FIG.01"
      title="参考模型：参数存在哪里，计算花在哪里"
      hint="切换口径看稀疏专家与循环核心的作用"
      labelledBy="flow-fig"
      className="flow-fig"
      foot={
        <span className="mono flow-cfg">
          {[`d = ${c.d}`, `E = ${c.E}`, `k = ${c.k}`, `f = ${c.f}`, `T = ${c.T}`, `V = ${c.vocab}`].map((t) => (
            <span key={t}>{t}</span>
          ))}
        </span>
      }
    >
      <div className="flow-mode">
        <span id="flow-mode-l">统计口径</span>
        <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
          <TabsList aria-labelledby="flow-mode-l" size="sm">
            <TabsTrigger value="stored">存储的参数</TabsTrigger>
            <TabsTrigger value="exec">每 token 执行</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <p className="flow-end">
        <ArrowDown className="i" aria-hidden="true" />
        输入 token
      </p>
      <ol className="flow" aria-label={mode === "stored" ? "各段存储的参数" : "各段每 token 执行的参数"}>
        {stages.map((s, i) => {
          const v = mode === "stored" ? s.stored : s.exec;
          return (
            <li
              key={s.id}
              className="flow-row"
              style={{ ...colorVar(s.c), "--i": i } as React.CSSProperties}
              data-loop={s.loop || undefined}
            >
              <span className="flow-name">
                <b>
                  {s.name}
                  {s.loop && <Repeat className="i" aria-hidden="true" />}
                </b>
                <small>{s.note}</small>
              </span>
              <span className="flow-bar" aria-hidden="true">
                <span style={{ "--v": (v / max) * 100 } as React.CSSProperties} />
              </span>
              <NumberRoll className="flow-num" value={fmt(v)} />
            </li>
          );
        })}
      </ol>
      <p className="flow-end">
        <ArrowDown className="i" aria-hidden="true" />
        下一个 token 的 logits
      </p>
      <p className="flow-total">
        <span>{mode === "stored" ? "合计（PyTorch 计数）" : "合计（每 token）"}</span>
        <NumberRoll value={fmt(total)} />
      </p>
      <p className="flow-take">
        {mode === "stored"
          ? `Core 的 ${c.core} 个 Block 只存一份参数，却要算 ${c.T} 遍；${c.prelude + c.core + c.coda} 个独立 Block 撑起 ${c.prelude + c.core * c.T + c.coda} 层有效深度。`
          : `每个 Block 的 FFN 只激活 ${c.k} / ${c.E} 个专家，所以 Prelude 与 Coda 变小；Core 循环 ${c.T} 遍，所以变大。`}
      </p>
    </Figure>
  );
}
