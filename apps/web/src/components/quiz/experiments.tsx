import { softmax } from "@looplab/core";
import { useMemo } from "react";
import { Switch } from "@/components/ui/switch";
import { causalChangedRows } from "@/content/items/experiments";
import type { Experiment } from "@/content/items/types";

/** 内嵌实验的状态：温度实验记当前 τ；因果实验记修改的位置（1 起）与掩码开关 */
export type ExperimentState = { tau: number } | { pos: number | null; causal: boolean };

export function initialState(e: Experiment): ExperimentState {
  return e.kind === "softmax-temp" ? { tau: 1 } : { pos: null, causal: true };
}

export function reachedTarget(e: Experiment, s: ExperimentState): boolean {
  if (e.kind === "softmax-temp") return "tau" in s && s.tau === e.target;
  return "pos" in s && s.pos === e.target && s.causal;
}

/** 预测–实验–解释题的内嵌实验。disabled：预测还没锁定，或题目已核对。 */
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
  return experiment.kind === "softmax-temp" ? (
    <SoftmaxTemp e={experiment} tau={"tau" in state ? state.tau : 1} onTau={(tau) => onChange({ tau })} disabled={disabled} uid={uid} />
  ) : (
    <CausalChange
      e={experiment}
      pos={"pos" in state ? state.pos : null}
      causal={"causal" in state ? state.causal : true}
      onChange={(pos, causal) => onChange({ pos, causal })}
      disabled={disabled}
      uid={uid}
    />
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
    <div className="xp" data-target={e.target}>
      <div className="xp-row">
        <span className="xp-l" id={`${uid}-tau`}>
          温度
        </span>
        <span className="xp-seg" role="group" aria-labelledby={`${uid}-tau`}>
          {e.taus.map((t) => (
            <button key={t} type="button" className="fbtn" aria-pressed={t === tau} disabled={disabled} onClick={() => onTau(t)}>
              {`τ = ${t}`}
            </button>
          ))}
        </span>
      </div>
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
    <div className="xp" data-target={e.target}>
      <div className="xp-row">
        <span className="xp-l" id={`${uid}-pos`}>
          修改第几个 token
        </span>
        <span className="xp-seg" role="group" aria-labelledby={`${uid}-pos`}>
          {Array.from({ length: e.n }, (_, i) => i + 1).map((k) => (
            <button key={k} type="button" className="fbtn" aria-pressed={k === pos} disabled={disabled} onClick={() => onChange(k, causal)}>
              {k}
            </button>
          ))}
        </span>
      </div>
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
