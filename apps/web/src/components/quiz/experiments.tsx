import { broadcastAlign, formatDims, gradAfterBackwards, loopExpertUsage, numel, softmax, standardError } from "@looplab/core";
import { Fragment, useMemo } from "react";
import { Switch } from "@/components/ui/switch";
import { causalChangedRows, loopTrajectory, moeBalance, sub } from "@/content/items/experiments";
import type { Experiment } from "@/content/items/types";
import { Inline } from "@/components/ts/inline";
import { TeX } from "@/components/ts/math";

/**
 * 内嵌实验的状态：温度实验记 τ；因果实验记修改的位置（1 起）与掩码；负载实验记偏向专家 1 的 token 数；门控实验记 β 与 T；
 * 广播实验记 b 的形状（shapes 的下标）；累加实验记 backward 次数与是否清零；专家实验记 T 与路由方式；种子实验记种子数
 */
export type ExperimentState =
  | { tau: number }
  | { pos: number | null; causal: boolean }
  | { m: number }
  | { beta: number; T: number }
  | { shape: number }
  | { calls: number; zeroGrad: boolean }
  | { T: number; routing: Routing }
  | { S: number };
type Routing = "same" | "rotate";
const ROUTINGS: Routing[] = ["same", "rotate"];

export function initialState(e: Experiment): ExperimentState {
  switch (e.kind) {
    case "softmax-temp":
      return { tau: 1 };
    case "causal-change":
      return { pos: null, causal: true };
    case "moe-balance":
      return { m: e.skews[0]! };
    case "loop-gate":
      return { beta: 1, T: 1 };
    case "broadcast":
      return { shape: e.target === 0 ? 1 : 0 };
    case "grad-accum":
      return { calls: e.Ns[0]!, zeroGrad: false };
    case "loop-experts":
      return { T: e.Ts[0]!, routing: "same" };
    case "seed-se":
      return { S: e.Ss[0]! };
  }
}

/** 题目要求到达的状态（核对后实验停在这里） */
export function targetState(e: Experiment): ExperimentState {
  switch (e.kind) {
    case "softmax-temp":
      return { tau: e.target };
    case "causal-change":
      return { pos: e.target, causal: true };
    case "moe-balance":
      return { m: e.target };
    case "loop-gate":
      return { ...e.target };
    case "broadcast":
      return { shape: e.target };
    case "grad-accum":
      return { ...e.target };
    case "loop-experts":
      return { ...e.target };
    case "seed-se":
      return { S: e.target };
  }
}

export function reachedTarget(e: Experiment, s: ExperimentState): boolean {
  switch (e.kind) {
    case "softmax-temp":
      return "tau" in s && s.tau === e.target;
    case "causal-change":
      return "pos" in s && s.pos === e.target && s.causal;
    case "moe-balance":
      return "m" in s && s.m === e.target;
    case "loop-gate":
      return "beta" in s && s.beta === e.target.beta && s.T === e.target.T;
    case "broadcast":
      return "shape" in s && s.shape === e.target;
    case "grad-accum":
      return "calls" in s && s.calls === e.target.calls && s.zeroGrad === e.target.zeroGrad;
    case "loop-experts":
      return "routing" in s && s.T === e.target.T && s.routing === e.target.routing;
    case "seed-se":
      return "S" in s && s.S === e.target;
  }
}

/**
 * 预测–实验–解释题的内嵌实验。disabled：预测还没锁定，或题目已核对。
 * 属于目标状态的按钮带 data-goal，便于端到端测试定位；对读者没有额外含义。
 */
export function ExperimentView({
  experiment,
  state,
  onChange,
  disabled,
  uid,
}: {
  experiment: Experiment;
  state: ExperimentState;
  onChange: (s: ExperimentState) => void;
  disabled: boolean;
  uid: string;
}) {
  switch (experiment.kind) {
    case "softmax-temp":
      return (
        <SoftmaxTemp e={experiment} tau={"tau" in state ? state.tau : 1} onTau={(tau) => onChange({ tau })} disabled={disabled} uid={uid} />
      );
    case "causal-change":
      return (
        <CausalChange
          e={experiment}
          pos={"pos" in state ? state.pos : null}
          causal={"causal" in state ? state.causal : true}
          onChange={(pos, causal) => onChange({ pos, causal })}
          disabled={disabled}
          uid={uid}
        />
      );
    case "moe-balance":
      return (
        <MoeBalance
          e={experiment}
          m={"m" in state ? state.m : experiment.skews[0]!}
          onM={(m) => onChange({ m })}
          disabled={disabled}
          uid={uid}
        />
      );
    case "loop-gate":
      return (
        <LoopGate
          e={experiment}
          beta={"beta" in state ? state.beta : 1}
          T={"T" in state ? state.T : 1}
          onChange={(beta, T) => onChange({ beta, T })}
          disabled={disabled}
          uid={uid}
        />
      );
    case "broadcast":
      return (
        <Broadcast
          e={experiment}
          shape={"shape" in state ? state.shape : 0}
          onShape={(shape) => onChange({ shape })}
          disabled={disabled}
          uid={uid}
        />
      );
    case "grad-accum":
      return (
        <GradAccum
          e={experiment}
          calls={"calls" in state ? state.calls : experiment.Ns[0]!}
          zeroGrad={"zeroGrad" in state ? state.zeroGrad : false}
          onChange={(calls, zeroGrad) => onChange({ calls, zeroGrad })}
          disabled={disabled}
          uid={uid}
        />
      );
    case "loop-experts":
      return (
        <LoopExperts
          e={experiment}
          T={"routing" in state ? state.T : experiment.Ts[0]!}
          routing={"routing" in state ? state.routing : "same"}
          onChange={(T, routing) => onChange({ T, routing })}
          disabled={disabled}
          uid={uid}
        />
      );
    case "seed-se":
      return (
        <SeedSe e={experiment} S={"S" in state ? state.S : experiment.Ss[0]!} onS={(S) => onChange({ S })} disabled={disabled} uid={uid} />
      );
  }
}

/** 一组分段按钮（.fbtn + aria-pressed） */
function Seg({
  uid,
  id,
  label,
  values,
  value,
  goal,
  text,
  onPick,
  disabled,
}: {
  uid: string;
  id: string;
  label: string;
  values: number[];
  value: number | null;
  goal: number | null;
  text: (v: number) => string;
  onPick: (v: number) => void;
  disabled: boolean;
}) {
  return (
    <div className="xp-row">
      <span className="xp-l" id={`${uid}-${id}`}>
        {label}
      </span>
      <span className="xp-seg" role="group" aria-labelledby={`${uid}-${id}`}>
        {values.map((v) => (
          <button
            key={v}
            type="button"
            className="fbtn"
            aria-pressed={v === value}
            data-goal={v === goal || undefined}
            disabled={disabled}
            onClick={() => onPick(v)}
          >
            {text(v)}
          </button>
        ))}
      </span>
    </div>
  );
}

function SoftmaxTemp({
  e,
  tau,
  onTau,
  disabled,
  uid,
}: {
  e: Extract<Experiment, { kind: "softmax-temp" }>;
  tau: number;
  onTau: (t: number) => void;
  disabled: boolean;
  uid: string;
}) {
  const p = softmax(e.logits, tau);
  return (
    <div className="xp">
      <Seg
        uid={uid}
        id="tau"
        label="温度"
        values={e.taus}
        value={tau}
        goal={e.target}
        text={(t) => `τ = ${t}`}
        onPick={onTau}
        disabled={disabled}
      />
      <ul className="xp-bars" aria-label={`τ = ${tau} 时的概率`}>
        {e.logits.map((z, i) => (
          <li key={i}>
            <span className="mono xp-k">{`z = ${z}`}</span>
            <span className="xp-bar" aria-hidden="true">
              <span style={{ "--v": p[i]! * 100 } as React.CSSProperties} />
            </span>
            <span className="mono xp-v">{p[i]!.toFixed(3)}</span>
          </li>
        ))}
      </ul>
      <p className="xp-read">
        最大概率 <b className="mono">{Math.max(...p).toFixed(2)}</b>
      </p>
    </div>
  );
}

function CausalChange({
  e,
  pos,
  causal,
  onChange,
  disabled,
  uid,
}: {
  e: Extract<Experiment, { kind: "causal-change" }>;
  pos: number | null;
  causal: boolean;
  onChange: (pos: number | null, causal: boolean) => void;
  disabled: boolean;
  uid: string;
}) {
  const changed = useMemo(() => (pos === null ? null : causalChangedRows(e.n, pos, causal)), [e.n, pos, causal]);
  const count = changed?.filter(Boolean).length ?? 0;
  return (
    <div className="xp">
      <Seg
        uid={uid}
        id="pos"
        label="修改第几个 token"
        values={Array.from({ length: e.n }, (_, i) => i + 1)}
        value={pos}
        goal={e.target}
        text={String}
        onPick={(k) => onChange(k, causal)}
        disabled={disabled}
      />
      <div className="xp-row">
        <label className="xp-switch">
          <Switch checked={causal} disabled={disabled} onCheckedChange={(v) => onChange(pos, Boolean(v))} />
          因果掩码
        </label>
      </div>
      <ol className="xp-rows" aria-label="每一行输出是否改变">
        {Array.from({ length: e.n }, (_, i) => (
          <li key={i} data-state={changed ? (changed[i] ? "changed" : "same") : undefined}>
            <span className="mono">{`第 ${i + 1} 行`}</span>
            <span>{changed ? (changed[i] ? "改变" : "不变") : "—"}</span>
          </li>
        ))}
      </ol>
      <p className="xp-read">
        {changed ? (
          <>
            改变的行：<b className="mono">{`${count} / ${e.n}`}</b>
          </>
        ) : (
          "先选一个要修改的 token。"
        )}
      </p>
    </div>
  );
}

const two = (v: number) => v.toFixed(2);

function MoeBalance({
  e,
  m,
  onM,
  disabled,
  uid,
}: {
  e: Extract<Experiment, { kind: "moe-balance" }>;
  m: number;
  onM: (m: number) => void;
  disabled: boolean;
  uid: string;
}) {
  const r = useMemo(() => moeBalance(e.N, e.E, e.pTop, m), [e.N, e.E, e.pTop, m]);
  const uniform = e.N / e.E;
  return (
    <div className="xp">
      <Seg
        uid={uid}
        id="m"
        label="路由到专家 1 的 token 数"
        values={e.skews}
        value={m}
        goal={e.target}
        text={(v) => (v === uniform ? `${v}（均匀）` : String(v))}
        onPick={onM}
        disabled={disabled}
      />
      <ul className="xp-bars xp-wide" aria-label={`${m} 个 token 路由到专家 1 时每个专家的负载`}>
        {r.f.map((f, i) => (
          <li key={i}>
            <span className="mono xp-k">{`E${i + 1} · ${r.counts[i]} 个`}</span>
            <span className="xp-bar" aria-hidden="true">
              <span style={{ "--v": f * 100 } as React.CSSProperties} />
            </span>
            <span className="mono xp-v">
              {`f ${two(f)} · `}
              <TeX tex="\bar p" /> {two(r.pBar[i]!)}
            </span>
          </li>
        ))}
      </ul>
      <p className="xp-read">
        <Inline text="负载均衡损失 $L_{\text{balance}} = E\sum_e f_e\bar p_e$ =" /> <b className="mono">{two(r.balanceLoss)}</b>
      </p>
    </div>
  );
}

function LoopGate({
  e,
  beta,
  T,
  onChange,
  disabled,
  uid,
}: {
  e: Extract<Experiment, { kind: "loop-gate" }>;
  beta: number;
  T: number;
  onChange: (beta: number, T: number) => void;
  disabled: boolean;
  uid: string;
}) {
  const s = loopTrajectory(e.a, e.s0, beta, T);
  const top = Math.max(...s.map(Math.abs), 1e-9);
  return (
    <div className="xp">
      <Seg
        uid={uid}
        id="beta"
        label="门控 β"
        values={e.betas}
        value={beta}
        goal={e.target.beta}
        text={(b) => `β = ${b}`}
        onPick={(b) => onChange(b, T)}
        disabled={disabled}
      />
      <Seg
        uid={uid}
        id="T"
        label="轮数 T"
        values={e.Ts}
        value={T}
        goal={e.target.T}
        text={(t) => `T = ${t}`}
        onPick={(t) => onChange(beta, t)}
        disabled={disabled}
      />
      <ul className="xp-bars" aria-label={`β = ${beta}、T = ${T} 时每一轮的状态`}>
        {s.map((v, r) => (
          <li key={r}>
            <span className="mono xp-k">{`S${sub(r)}`}</span>
            <span className="xp-bar" aria-hidden="true">
              <span style={{ "--v": (Math.abs(v) / top) * 100 } as React.CSSProperties} />
            </span>
            <span className="mono xp-v">{two(v)}</span>
          </li>
        ))}
      </ul>
      <p className="xp-read">
        <Inline text={`核心 $R(s) = ${e.a}s$ 执行了 ${T} 次，$S_{${T}}$ =`} /> <b className="mono">{two(s.at(-1)!)}</b>
      </p>
    </div>
  );
}

const AXIS_RULE = {
  equal: "相等",
  "stretch-a": "扩展",
  "stretch-b": "扩展",
  "pad-a": "补 1 后扩展",
  "pad-b": "补 1 后扩展",
  mismatch: "冲突",
} as const;

function Broadcast({
  e,
  shape,
  onShape,
  disabled,
  uid,
}: {
  e: Extract<Experiment, { kind: "broadcast" }>;
  shape: number;
  onShape: (i: number) => void;
  disabled: boolean;
  uid: string;
}) {
  const b = e.shapes[shape]!;
  const r = useMemo(() => broadcastAlign(e.a, b), [e.a, b]);
  const rank = r.axes.length;
  // 一格：数字 + 可见的规则说明（不只靠颜色）
  const cell = (v: number | null, side: "a" | "b", rule: (typeof r.axes)[number]["rule"], out: number | null) => {
    const padded = (side === "a" && rule === "pad-a") || (side === "b" && rule === "pad-b");
    const stretched = padded || (side === "a" && rule === "stretch-a") || (side === "b" && rule === "stretch-b");
    const shown = padded ? 1 : v!;
    return (
      <td data-rule={padded ? "pad" : stretched ? "stretch" : rule === "mismatch" ? "mismatch" : "keep"}>
        {stretched && out !== null ? `${shown} → ${out}` : shown}
        {padded && <span className="sr-only">（左边补的 1）</span>}
      </td>
    );
  };
  return (
    <div className="xp">
      <Seg
        uid={uid}
        id="shape"
        label={`${e.bName} 的形状`}
        values={e.shapes.map((_, i) => i)}
        value={shape}
        goal={e.target}
        text={(i) => formatDims(e.shapes[i]!)}
        onPick={onShape}
        disabled={disabled}
      />
      <table className="xp-bc" aria-label={`${e.aName} ${formatDims(e.a)} 与 ${e.bName} ${formatDims(b)} 从最后一维对齐`}>
        <thead>
          <tr>
            <td />
            {r.axes.map((_, i) => (
              <th key={i} scope="col">{`倒数第 ${rank - i} 维`}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" className="mono">
              {e.aName}
            </th>
            {r.axes.map((x, i) => (
              <Fragment key={i}>{cell(x.a, "a", x.rule, x.out)}</Fragment>
            ))}
          </tr>
          <tr>
            <th scope="row" className="mono">
              {e.bName}
            </th>
            {r.axes.map((x, i) => (
              <Fragment key={i}>{cell(x.b, "b", x.rule, x.out)}</Fragment>
            ))}
          </tr>
          <tr>
            <th scope="row">结果</th>
            {r.axes.map((x, i) => (
              <td key={i} data-rule={x.rule === "mismatch" ? "mismatch" : "out"}>
                {x.out ?? "✕"}
                <span className="xp-rule">{AXIS_RULE[x.rule]}</span>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="xp-read">
        {r.shape ? (
          <>
            {`${e.aName} − ${e.bName} 的形状 ${formatDims(r.shape)}，共 `}
            <b className="mono">{numel(r.shape)}</b>
            {" 个元素"}
          </>
        ) : (
          r.error
        )}
      </p>
    </div>
  );
}

function GradAccum({
  e,
  calls,
  zeroGrad,
  onChange,
  disabled,
  uid,
}: {
  e: Extract<Experiment, { kind: "grad-accum" }>;
  calls: number;
  zeroGrad: boolean;
  onChange: (calls: number, zeroGrad: boolean) => void;
  disabled: boolean;
  uid: string;
}) {
  const input = { w: e.w, b: e.b, x: e.x, y: e.y };
  const grads = gradAfterBackwards(input, calls, zeroGrad);
  const top = Math.max(...gradAfterBackwards(input, Math.max(...e.Ns), false).map(Math.abs), 1e-9);
  return (
    <div className="xp">
      <Seg
        uid={uid}
        id="calls"
        label="调用 backward() 的次数"
        values={e.Ns}
        value={calls}
        goal={e.target.calls}
        text={String}
        onPick={(n) => onChange(n, zeroGrad)}
        disabled={disabled}
      />
      <div className="xp-row">
        <label className="xp-switch">
          <Switch checked={zeroGrad} disabled={disabled} onCheckedChange={(v) => onChange(calls, Boolean(v))} />
          每次之前 zero_grad()
        </label>
      </div>
      <ul className="xp-bars xp-wide" aria-label={`${calls} 次 backward 之后每一次的 w.grad`}>
        {grads.map((g, i) => (
          <li key={i}>
            <span className="mono xp-k">{`第 ${i + 1} 次后`}</span>
            <span className="xp-bar" aria-hidden="true">
              <span style={{ "--v": (Math.abs(g) / top) * 100 } as React.CSSProperties} />
            </span>
            <span className="mono xp-v">{`w.grad = ${g}`}</span>
          </li>
        ))}
      </ul>
      <p className="xp-read">
        {`一次 backward 的梯度是 ${grads[0]}；${calls} 次之后 `}
        <span className="mono">w.grad</span> = <b className="mono">{grads.at(-1)}</b>
      </p>
    </div>
  );
}

function LoopExperts({
  e,
  T,
  routing,
  onChange,
  disabled,
  uid,
}: {
  e: Extract<Experiment, { kind: "loop-experts" }>;
  T: number;
  routing: Routing;
  onChange: (T: number, routing: Routing) => void;
  disabled: boolean;
  uid: string;
}) {
  const u = useMemo(() => loopExpertUsage(e.E, e.k, T, routing), [e.E, e.k, T, routing]);
  const name = (i: number) => `E${i + 1}`;
  return (
    <div className="xp">
      <Seg
        uid={uid}
        id="T"
        label="轮数 T"
        values={e.Ts}
        value={T}
        goal={e.target.T}
        text={(t) => `T = ${t}`}
        onPick={(t) => onChange(t, routing)}
        disabled={disabled}
      />
      <Seg
        uid={uid}
        id="routing"
        label="路由（合成演示）"
        values={[0, 1]}
        value={ROUTINGS.indexOf(routing)}
        goal={ROUTINGS.indexOf(e.target.routing)}
        text={(i) => (i === 0 ? "每轮相同" : "每轮轮换")}
        onPick={(i) => onChange(T, ROUTINGS[i]!)}
        disabled={disabled}
      />
      <ol className="xp-rounds" aria-label={`T = ${T} 时每一轮选中的专家`}>
        {u.rounds.map((sel, r) => (
          <li key={r} aria-label={`第 ${r + 1} 轮选中 ${sel.map(name).join("、")}`}>
            <span className="mono xp-k" aria-hidden="true">{`第 ${r + 1} 轮`}</span>
            <span className="xp-ex" aria-hidden="true">
              {Array.from({ length: e.E }, (_, i) => (
                <span key={i} data-on={sel.includes(i) || undefined}>
                  {name(i)}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ol>
      <p className="xp-read">
        {`每轮只算 ${e.k} 个专家；${T} 轮里一共用到 `}
        <b className="mono">{u.distinct}</b>
        {` 个不同专家（共 ${e.E} 个，全部常驻存储）`}
      </p>
    </div>
  );
}

function SeedSe({
  e,
  S,
  onS,
  disabled,
  uid,
}: {
  e: Extract<Experiment, { kind: "seed-se" }>;
  S: number;
  onS: (S: number) => void;
  disabled: boolean;
  uid: string;
}) {
  const se = (n: number) => standardError(e.sigma, n);
  const top = se(Math.min(...e.Ss));
  return (
    <div className="xp">
      <Seg
        uid={uid}
        id="S"
        label="种子数 S"
        values={e.Ss}
        value={S}
        goal={e.target}
        text={(n) => `S = ${n}`}
        onPick={onS}
        disabled={disabled}
      />
      <ul className="xp-bars xp-wide" aria-label={`σ = ${e.sigma} 时各个种子数下均值的标准误`}>
        {e.Ss.map((n) => (
          <li key={n} data-on={n === S || undefined}>
            <span className="mono xp-k">{`S = ${n}`}</span>
            <span className="xp-bar" aria-hidden="true">
              <span style={{ "--v": (se(n) / top) * 100 } as React.CSSProperties} />
            </span>
            <span className="mono xp-v">{`σ/√S = ${se(n).toFixed(3)}`}</span>
          </li>
        ))}
      </ul>
      <p className="xp-read">
        {`S = ${S} 时均值的标准误 = `}
        <b className="mono">{se(S).toFixed(3)}</b>
        {`，是 S = ${e.Ss[0]} 时的 ${dec(se(S) / se(e.Ss[0]!))}`}
      </p>
    </div>
  );
}

/** 比值写成最多两位小数，去掉多余的 0：0.50 → 0.5 */
const dec = (v: number) => String(Number(v.toFixed(2)));
