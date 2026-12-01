/** 实验室共用部件：外框、数值滑杆、矩阵编辑器 / 显示、概率条、键值读数、错误框。 */
import { formatNumber, type Matrix } from "@looplab/core";
import { RotateCcw } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { MathBlock } from "@/components/ts/math";
import { Figure } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { labById } from "@/content/labs";
import type { LabId } from "@/content/types";

export function LabFrame({ id, children, onReset, extra }: { id: LabId; children: ReactNode; onReset: () => void; extra?: ReactNode }) {
  const meta = labById(id)!;
  const titleId = useId();
  return (
    <Figure
      className="lab"
      fig={`LAB.0${meta.no}`}
      title={meta.title}
      hint={`数值实时计算 · 对应 Python：${meta.python}`}
      labelledBy={titleId}
      foot={
        <>
          <span>同一计算状态同时驱动数字与图形；默认值可手算或由 fixtures 核验。</span>
          <span className="row" style={{ marginLeft: "auto" }}>
            {extra}
            <Button size="sm" onClick={onReset}>
              <RotateCcw aria-hidden="true" />
              恢复默认值
            </Button>
          </span>
        </>
      }
    >
      <div className="formula-strip">
        <MathBlock tex={meta.formula} label="FORMULA" />
      </div>
      {children}
    </Figure>
  );
}

/** 数值参数：滑杆 + 26px 数字框，两者共享同一状态；标签可见。 */
export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 0.1,
  digits = 2,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  digits?: number;
}) {
  const id = useId();
  const labelId = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(Number(value.toFixed(6)))), [value]);
  const invalid = text.trim() === "" || !Number.isFinite(Number(text));
  return (
    <div className="field">
      <div className="field-head">
        <label className="cn-label" htmlFor={id} id={labelId}>
          {label}
        </label>
        <output htmlFor={id}>{formatNumber(value, digits)}</output>
      </div>
      <div className="field-row">
        <Slider
          value={Math.min(max, Math.max(min, value))}
          min={min}
          max={max}
          step={step}
          onValueChange={(v) => onChange(Array.isArray(v) ? v[0]! : v)}
          labelledBy={labelId}
        />
        <input
          id={id}
          className="cn-input"
          inputMode="decimal"
          value={text}
          aria-invalid={invalid}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value.trim() !== "" && Number.isFinite(v)) onChange(v);
          }}
        />
      </div>
    </div>
  );
}

export function IntField({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
}) {
  return <NumberField label={label} value={value} onChange={(v) => onChange(Math.round(v))} min={min} max={max} step={1} digits={0} />;
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch-row">
      <Switch checked={checked} onCheckedChange={onChange} />
      <span>{label}</span>
    </label>
  );
}

/** 矩阵编辑器：每格 26px 数字框，非法输入标红但不覆盖状态。
 *  每格的可访问名称由可见的矩阵名、行标题、列标题组合而成（aria-labelledby），不只靠 aria-label。 */
export function MatrixEditor({
  name,
  value,
  onChange,
  rowLabels,
  colLabels,
}: {
  name: string;
  value: Matrix;
  onChange: (m: Matrix) => void;
  rowLabels?: string[];
  colLabels?: string[];
}) {
  const [draft, setDraft] = useState(() => value.map((r) => r.map(String)));
  const uid = useId();
  useEffect(() => setDraft(value.map((r) => r.map((v) => String(Number(v.toFixed(6)))))), [value]);
  const rows = rowLabels ?? value.map((_, i) => `r${i + 1}`);
  const cols = colLabels ?? (value[0] ?? []).map((_, j) => `c${j + 1}`);
  return (
    <div className="mat-block">
      <span className="mat-title">
        <b id={`${uid}-name`}>{name}</b>
        <span>
          ({value.length}, {value[0]?.length ?? 0})
        </span>
      </span>
      <ScrollRegion className="mat-wrap" label={`矩阵 ${name} 编辑区`}>
        <table className="mat">
          <thead>
            <tr>
              <th>
                <span className="sr-only">行 / 列</span>
              </th>
              {cols.map((c, j) => (
                <th key={c} scope="col" id={`${uid}-c${j}`}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {draft.map((row, i) => (
              <tr key={i}>
                <th scope="row" id={`${uid}-r${i}`}>
                  {rows[i]}
                </th>
                {row.map((cell, j) => {
                  const bad = cell.trim() === "" || !Number.isFinite(Number(cell));
                  return (
                    <td key={j}>
                      <input
                        aria-labelledby={`${uid}-name ${uid}-r${i} ${uid}-c${j}`}
                        inputMode="decimal"
                        value={cell}
                        aria-invalid={bad}
                        onChange={(e) => {
                          const next = draft.map((r) => r.slice());
                          next[i]![j] = e.target.value;
                          setDraft(next);
                          const v = Number(e.target.value);
                          if (e.target.value.trim() !== "" && Number.isFinite(v)) {
                            const m = value.map((r) => r.slice());
                            m[i]![j] = v;
                            onChange(m);
                          }
                        }}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
    </div>
  );
}

export function heatClass(v: number, max = 1): string {
  if (!Number.isFinite(v) || max <= 0) return "";
  const t = Math.min(1, Math.abs(v) / max);
  return `h${Math.min(5, 1 + Math.floor(t * 5))}`;
}

/** 只读矩阵：可选热力着色、掩码、变化高亮。 */
export function MatrixView({
  name,
  value,
  digits = 3,
  heat,
  masked,
  changedRows,
  rowLabels,
  colLabels,
  note,
}: {
  name: string;
  value: Matrix;
  digits?: number;
  heat?: number;
  masked?: (i: number, j: number) => boolean;
  changedRows?: boolean[];
  rowLabels?: string[];
  colLabels?: string[];
  note?: string;
}) {
  return (
    <div className="mat-block">
      <span className="mat-title">
        <b>{name}</b>
        <span>
          ({value.length}, {value[0]?.length ?? 0}){note ? ` · ${note}` : ""}
        </span>
      </span>
      <ScrollRegion className="mat-wrap" label={`矩阵 ${name}`}>
        <table className="mat">
          {colLabels && (
            <thead>
              <tr>
                {rowLabels && (
                  <th>
                    <span className="sr-only">行 / 列</span>
                  </th>
                )}
                {colLabels.map((c) => (
                  <th key={c} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {value.map((row, i) => (
              <tr key={i}>
                {rowLabels && <th scope="row">{rowLabels[i]}</th>}
                {row.map((v, j) => {
                  const m = masked?.(i, j);
                  return (
                    <td key={j}>
                      <span
                        className={`cell ${m ? "masked" : heat !== undefined ? heatClass(v, heat) : ""} ${changedRows?.[i] ? "changed" : ""}`}
                      >
                        {m ? "掩码" : formatNumber(v, digits)}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
    </div>
  );
}

export function HeatKey({ label }: { label: string }) {
  return (
    <span className="heat-key">
      <span>{label}</span>
      {[1, 2, 3, 4, 5].map((n) => (
        <i key={n} className={`h${n}`} aria-hidden="true" />
      ))}
      <span>低 → 高（5 级等分）</span>
    </span>
  );
}

export function Bars({
  items,
  digits = 3,
  max = 1,
  label,
}: {
  items: { name: string; value: number; c?: string; mark?: boolean; display?: string }[];
  digits?: number;
  max?: number;
  label: string;
}) {
  return (
    <ul className="bars compact" aria-label={label}>
      {items.map((it, i) => (
        <li key={it.name} data-mark={it.mark ? "true" : undefined} style={{ "--c": it.c ?? "var(--l1)", "--i": i } as React.CSSProperties}>
          <span className="nm">{it.name}</span>
          <span className="tr" role="img" aria-label={`${it.name}：${it.display ?? formatNumber(it.value, digits)}`}>
            <span style={{ "--v": Math.max(0, Math.min(100, (it.value / max) * 100)).toFixed(2) } as React.CSSProperties} />
          </span>
          <span className="vl">{it.display ?? formatNumber(it.value, digits)}</span>
        </li>
      ))}
    </ul>
  );
}

export function KV({ items }: { items: { k: string; v: ReactNode; unit?: string }[] }) {
  return (
    <dl className="kv">
      {items.map((it) => (
        <div key={it.k}>
          <dt>{it.k}</dt>
          <dd>
            {it.v}
            {it.unit && <small>{it.unit}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ErrorBox({ error }: { error: string }) {
  return (
    <div className="err" role="alert" data-ts-surface="note">
      <b>无法计算：</b>
      {error}
    </div>
  );
}

/** 把可能抛错的计算包成 {ok, value | error}，界面据此显示结果或错误。 */
export function attempt<T>(fn: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export const fmt = formatNumber;
