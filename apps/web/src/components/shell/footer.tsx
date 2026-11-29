import { DATA_CHECKED } from "./nav-items";

export function Footer() {
  return (
    <footer className="foot">
      <div className="foot-in">
        <p>
          数据核对 {DATA_CHECKED}。参数量以 PyTorch 实际计数为准，FLOPs
          为只计矩阵乘法的估算；实验数值由浏览器本地确定性计算得出，真实训练结果来自 Python 工程导出，未测指标标为“未测”。
        </p>
        <p>
          与《大模型可视化学习指南》《斯坦福 AI 课程地图》《大模型 Attention 架构与技术路线对照》同一设计系列（Tight Surface）。代码
          MIT，课程文本 CC BY 4.0。
        </p>
      </div>
    </footer>
  );
}
