export const NAV = [
  { to: "/", label: "学习总览", n: "01" },
  { to: "/learn/$lessonId", params: { lessonId: "day1" }, label: "课程", n: "02", match: "/learn" },
  { to: "/review", label: "复习", n: "03" },
  { to: "/lab", label: "实验室", n: "04" },
  { to: "/workbench", label: "模型工作台", n: "05" },
  { to: "/assessment", label: "独立复现", n: "06" },
  { to: "/references", label: "参考资料", n: "07" },
] as const;

/** 页脚的数据核对日期（YYYY-MM-DD）：课程中的参数、公式与来源最后一次核对的日期。 */
export const DATA_CHECKED = "2026-11-29";
