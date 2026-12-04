import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import legacy from "@/content/data/ablation-vartrack-params.json";
import { AblationLab } from "./ablation-lab";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function paste(raw: string) {
  fireEvent.change(screen.getByLabelText("或粘贴 JSON 文本"), { target: { value: raw } });
  fireEvent.click(screen.getByRole("button", { name: "校验并导入粘贴的 JSON" }));
}

test("V2 真实原件进入生产文件导入路径，来源保持未验证", async () => {
  render(<AblationLab />);
  const base = process.env.LOOPLAB_STUDY_FIXTURES ?? resolve(import.meta.dirname, "../../../public/research/phase-03c");
  const bytes = new Uint8Array(readFileSync(resolve(base, "vartrack-flops-main-1.json")));
  const file = new File([bytes], "vartrack-flops-main-1.json", { type: "application/json" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  fireEvent.change(screen.getByLabelText("导入 Python 导出的 JSON 文件"), { target: { files: [file] } });
  expect(await screen.findByText("外部未验证 · V2")).toBeTruthy();
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

test("外部 V1 单 seed 不获得仓库历史来源，保留 teacher-forced 口径", async () => {
  render(<AblationLab />);
  paste(JSON.stringify({ ...legacy, runs: legacy.runs.slice(0, 1) }));
  expect(await screen.findByText("外部未验证 · V1 legacy")).toBeTruthy();
  expect(screen.queryByText(/每组实际处理 460,800 个位置/)).toBeNull();
  expect(screen.queryByText(/± 0\.0/)).toBeNull();
  expect(screen.getByText(/V1 teacher-forced exact match/, { selector: "caption" })).toBeTruthy();
});

test("拒绝重复键且保留上次有效数据", async () => {
  render(<AblationLab />);
  fireEvent.click(screen.getByRole("button", { name: /载入仓库内置/ }));
  expect(await screen.findByText("监督位置", { selector: "th" })).toBeTruthy();
  paste(JSON.stringify(legacy).replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1'));
  await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/duplicate JSON key|重复 JSON 键/));
  expect(screen.getByText("监督位置", { selector: "th" })).toBeTruthy();
});

test("文件包含损坏的 UTF-8 时保留此前的有效数据", async () => {
  render(<AblationLab />);
  fireEvent.click(screen.getByRole("button", { name: /载入仓库内置/ }));
  expect(await screen.findByText("监督位置", { selector: "th" })).toBeTruthy();
  const raw = JSON.stringify({ ...legacy, description: "?" });
  const encoder = new TextEncoder();
  const bytes = encoder.encode(raw);
  bytes[encoder.encode(raw.slice(0, raw.indexOf('"?"') + 1)).length] = 0xff;
  const file = new File([bytes], "invalid-encoding.json", { type: "application/json" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
  Object.defineProperty(file, "text", { value: async () => new TextDecoder().decode(bytes) });
  fireEvent.change(screen.getByLabelText("导入 Python 导出的 JSON 文件"), { target: { files: [file] } });
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByText("监督位置", { selector: "th" })).toBeTruthy();
});
