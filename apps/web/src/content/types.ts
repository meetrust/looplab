/**
 * 课程内容模型：内容文件只写数据，展示交给 components/lesson。
 * 行内文本使用受控标记（见 components/ts/inline.tsx）：`代码`、$公式$、**加粗**、[文字](链接)。
 */
import type { DataColor } from "@/components/ts/primitives";

export type LabId = "tensor" | "gradient" | "softmax" | "attention" | "moe" | "loop" | "architecture" | "ablation";

/** 统一教学节奏的七个阶段 */
export type Stage = "intuition" | "math" | "shapes" | "code" | "lab" | "implement" | "verify";

export const STAGES: { id: Stage; title: string; eyebrow: string }[] = [
  { id: "intuition", title: "问题与直觉", eyebrow: "INTUITION" },
  { id: "math", title: "数学定义与手写推导", eyebrow: "DERIVATION" },
  { id: "shapes", title: "Tensor 形状跟踪", eyebrow: "SHAPES" },
  { id: "code", title: "PyTorch 代码", eyebrow: "CODE" },
  { id: "lab", title: "可操作实验", eyebrow: "LAB" },
  { id: "implement", title: "独立实现", eyebrow: "IMPLEMENT" },
  { id: "verify", title: "验收测试", eyebrow: "VERIFY" },
];

/** 代码来源：直接从仓库 python/ 目录按 region 截取，保证展示的就是被测试的代码 */
export type CodeSource = { py: string; region?: string } | { text: string };

export type Block =
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[]; ordered?: boolean }
  | { kind: "math"; tex: string; label?: string }
  | { kind: "code"; source: CodeSource; lang?: "python" | "bash" | "text" | "json"; title?: string }
  | { kind: "pair"; left: Block[]; right: Block[] }
  | { kind: "shapes"; caption?: string; rows: { name: string; shape: string; note: string }[] }
  | { kind: "table"; caption?: string; head: string[]; rows: string[][] }
  | { kind: "note"; tone?: "info" | "warn" | "good"; title: string; text: string }
  | { kind: "lab"; id: LabId; note?: string }
  | { kind: "drill"; id: string; type: "derive" | "implement" | "explain"; title: string; prompt: string; hints: string[]; answer: Block[] }
  | { kind: "predict"; id: string; question: string; options: string[]; correct: number; explain: string };

export interface LessonSection {
  stage: Stage;
  /** 可选副标题，例如“缩放点积与因果掩码” */
  title?: string;
  blocks: Block[];
}

export interface Lesson {
  id: string;
  day: number;
  /** 课程路径中的颜色（每课固定，同一对象在所有图中颜色一致） */
  c: DataColor;
  eyebrow: string;
  title: string;
  short: string;
  summary: string;
  minutes: number;
  optional?: boolean;
  prerequisites: string[];
  goals: string[];
  deliverable: string;
  sections: LessonSection[];
  mistakes: { myth: string; fact: string }[];
  criteria: { id: string; text: string }[];
  exercise: { file: string; test: string; command: string };
  references: string[];
}
