import type { Page } from "../apps/web/node_modules/@playwright/test";
import type { SurfaceScanOptions, SurfaceScanResult } from "../apps/web/tests/e2e/surface-engine.types";

export const engineSha256: string;
export const surfaceEnginePath: string;
export function installSurfaceEngine(page: Page): Promise<void>;
export function runSurfaceEngine(
  page: Page,
  options: SurfaceScanOptions,
  config?: { normalize?: boolean; forceVisibilityFallback?: boolean },
): Promise<{ raw: SurfaceScanResult; normalized: unknown }>;
