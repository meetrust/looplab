import { softmax } from "@looplab/core";
import { useMemo } from "react";
import { Switch } from "@/components/ui/switch";
import { causalChangedRows, loopTrajectory, moeBalance, sub } from "@/content/items/experiments";
import type { Experiment } from "@/content/items/types";
import { Inline } from "@/components/ts/inline";
import { TeX } from "@/components/ts/math";

/** 内嵌实验的状态：温度实验记 τ；因果实验记修改的位置（1 起）与掩码；负载实验记偏向专家 1 的 token 数；门控实验记 β 与 T */
export type ExperimentState = { tau: number } | { pos: number | null; causal: boolean } | { m: number } | { beta: number; T: number };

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
