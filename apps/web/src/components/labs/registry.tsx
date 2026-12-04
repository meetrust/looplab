import type { ComponentType } from "react";
import type { LabId } from "@/content/types";
import { AblationLab } from "./ablation-lab";
import { ArchitectureLab } from "./architecture-lab";
import { AttentionLab } from "./attention-lab";
import { GradientLab } from "./gradient-lab";
import { LoopLab } from "./loop-lab";
import { MoeLab } from "./moe-lab";
import { SoftmaxLab } from "./softmax-lab";
import { TensorLab } from "./tensor-lab";

export const LAB_COMPONENTS: Record<LabId, ComponentType> = {
  tensor: TensorLab,
  gradient: GradientLab,
  softmax: SoftmaxLab,
  attention: AttentionLab,
  moe: MoeLab,
  loop: LoopLab,
  architecture: ArchitectureLab,
  ablation: AblationLab,
};

export function LabView({ id, embedded }: { id: LabId; embedded?: boolean }) {
  if (id === "ablation" && embedded) return <AblationLab resultHeading="h3" />;
  const C = LAB_COMPONENTS[id];
  return <C />;
}
