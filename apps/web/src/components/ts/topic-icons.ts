import {
  Blocks,
  ChartColumn,
  Grid3x3,
  type LucideIcon,
  MessageSquareText,
  Microscope,
  Repeat,
  Route,
  ScanEye,
  Sigma,
  TrendingDown,
} from "lucide-react";
import type { LabId } from "@/content/types";

/**
 * 课程与实验的图标（Lucide 1.71.0）。同一主题的课程和它的主实验用同一个图标，
 * 与颜色一样表示“同一个对象”：Day 3 与 Causal Attention Lab 都是 scan-eye。
 */
export const LESSON_ICON: Record<string, LucideIcon> = {
  prep: Sigma,
  day1: Grid3x3,
  day2: MessageSquareText,
  day3: ScanEye,
  day4: Route,
  day5: Repeat,
  day6: Blocks,
  day7: Microscope,
};

export const LAB_ICON: Record<LabId, LucideIcon> = {
  tensor: Grid3x3,
  gradient: TrendingDown,
  softmax: ChartColumn,
  attention: ScanEye,
  moe: Route,
  loop: Repeat,
  architecture: Blocks,
  ablation: Microscope,
};
