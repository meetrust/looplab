/** Tight Surface P2 raw schema 2. Scope-relative IDs are distinct from document selectors. */
export type SurfaceStatus = "pass" | "fail" | "review" | "blocked" | "not-applicable";
type SurfaceMode = "strict" | "fallback";
type SurfaceAxis = "block" | "inline";

export interface SurfaceScanOptions {
  root: string | null;
  mode?: SurfaceMode;
  required?: string[];
  forceVisibilityFallback?: boolean;
}

export interface SurfaceRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface SurfaceClip {
  selector: string;
  axes: SurfaceAxis[];
  rect: SurfaceRect;
}

interface SurfaceGeometry {
  rawRect: SurfaceRect;
  rect: SurfaceRect | null;
  clipper: SurfaceClip | null;
  clips: SurfaceClip[];
}

interface SurfaceNode {
  id: string;
  selector: string;
  label: string;
}

export interface SurfaceInstance extends SurfaceNode, SurfaceGeometry {
  rect: SurfaceRect;
  source: "declared" | "inferred";
  type: string | null;
  outer: string | null;
  group: { id: string; source: "declared" | "list"; kind: string } | null;
  partial: boolean;
  focusable: boolean;
}

interface SurfaceDisposition extends SurfaceNode, Partial<SurfaceGeometry> {
  reason: string;
}

export interface SurfaceRequiredMissing {
  selector: string;
  reason: string;
  nodeSelector: string | null;
  scopeId: string;
}

export interface SurfaceCoverage {
  candidates: number;
  surfaces: SurfaceInstance[];
  excluded: SurfaceDisposition[];
  excludedByReason: Record<string, number>;
  unclassified: SurfaceDisposition[];
  requiredMissing: SurfaceRequiredMissing[];
  pairCount: number;
  controlPairCount: number;
  declaredContainers: number;
  executedRules: string[];
}

interface SurfacePairIdentity {
  pairId: string;
  a: string;
  b: string;
  aSelector: string;
  bSelector: string;
}

export interface SurfacePair extends SurfacePairIdentity {
  aLabel: string;
  bLabel: string;
  axis: SurfaceAxis | "2d";
  relation: "repeat" | "nested" | "independent" | "cross";
  gap: number;
  actualGap?: number;
  overlapX: number;
  overlapY: number;
  need: number | null;
  ruleId: string;
  verdict: string;
  container?: string;
  declaration?: {
    target: number;
    floor: number | null;
    verdict: string;
    minimum: number | null;
    maximum: number | null;
  };
}

export interface SurfaceControlPair extends SurfacePairIdentity {
  aLabel: string;
  bLabel: string;
  aRect: SurfaceRect;
  bRect: SurfaceRect;
  ruleId: "surface-focus";
  relation: "control";
  verdict: "ok" | "focus-unsafe" | "overlap";
  scopeId: string;
  axis: SurfaceAxis;
  gap: number;
  need: number;
  container: string;
  containerSelector: string;
}

interface SurfaceBorder {
  side: "top" | "bottom" | "left" | "right";
  width: number;
  style: string;
  color: string;
  alpha: number | null;
  visibleWidth: number;
}

export interface SurfaceExemption extends SurfacePairIdentity {
  kind: "attached-seam";
  axis: SurfaceAxis;
  gap: number;
  overlap: number;
  projectionRatio: number;
  containerSelector: string;
  facingBorders: { a: SurfaceBorder; b: SurfaceBorder };
}

export interface SurfaceIssue {
  ruleId: string;
  severity: "WARN" | "FAIL";
  verdict: string;
  scopeId: string | null;
  nodeSelector: string | null;
  message: string;
  label?: string;
  reason?: string;
  selector?: string;
  surface?: string;
  container?: string;
  containerSelector?: string;
  axis?: SurfaceAxis;
  pairId?: string;
  a?: string;
  b?: string;
  aSelector?: string;
  bSelector?: string;
  aLabel?: string;
  bLabel?: string;
  aRect?: SurfaceRect;
  bRect?: SurfaceRect;
  gap?: number;
  actualGap?: number;
  overlapX?: number;
  overlapY?: number;
  expected?: number;
  need?: number | null;
}

interface SurfaceScopeData {
  status: SurfaceStatus;
  scopeStatus: SurfaceStatus;
  statusReason?: string;
  pairs: SurfacePair[];
  controlPairs: SurfaceControlPair[];
  exemptions: SurfaceExemption[];
  issues: SurfaceIssue[];
  diagnostics: SurfaceIssue[];
  scopes: SurfaceScanScope[];
}

export interface SurfaceScanScope extends SurfaceScopeData {
  scope: { id: string; tag: string; role: string | null };
  coverage: SurfaceCoverage;
}

export interface SurfaceScanResult extends SurfaceScopeData {
  schemaVersion: 2;
  engineVersion: string;
  ruleSetVersion: string;
  mode: SurfaceMode;
  options: Required<Omit<SurfaceScanOptions, "mode">>;
  scope?: SurfaceScanScope["scope"];
  coverage: SurfaceCoverage | null;
  constants: { eps: number; floorEps: number; focusReach: number; minWidth: number; minHeight: number };
  tokens?: Record<string, number>;
  tokensMissing?: string[];
}
