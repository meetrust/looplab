import { expect, type Page, type TestInfo } from "@playwright/test";
import { engineSha256, runSurfaceEngine } from "../../../../tools/surface-runtime.mjs";
import { settleAnimations } from "./helpers";
import type { SurfaceScanResult, SurfaceStatus } from "./surface-engine.types";

export type Expansion = {
  initialEligible: number;
  eligibleCount: number;
  expandedCount: number;
  remainingEligible: string[];
  intentionalExclusions: number;
  processed: string[];
};

type ProductScanOptions = {
  stateId: string;
  root?: string;
  required?: string[];
  proof?: string;
  allowNA?: Record<string, string>;
  expectedTheme?: "night" | "day";
  expansion?: Expansion;
  soft?: boolean;
};

const statusOrder: SurfaceStatus[] = ["pass", "not-applicable", "review", "fail", "blocked"];

export function surfaceGate(raw: SurfaceScanResult, allowNA: Record<string, string> = {}) {
  function visit(r: SurfaceScanResult | SurfaceScanResult["scopes"][number], parentId: string | null = null) {
    const id = r.scope?.id ?? null;
    const reason = allowNA[id ?? ""] ?? (parentId === null ? allowNA[raw.options.root ?? ""] : undefined);
    const coverage = r.coverage;
    const notApplicableEvidence =
      r.scopeStatus === "not-applicable" &&
      reason?.trim() &&
      coverage &&
      coverage.surfaces.length <= 1 &&
      coverage.pairCount === 0 &&
      coverage.controlPairCount === 0 &&
      coverage.declaredContainers === 0 &&
      coverage.requiredMissing.length === 0
        ? { reason, candidateCount: coverage.candidates, surfaceCount: coverage.surfaces.length, executedRules: coverage.executedRules }
        : null;
    scopes.push({
      id,
      parentId,
      status: r.scopeStatus,
      aggregateStatus: r.status,
      notApplicableEvidence,
      gatePassed: r.scopeStatus === "pass" || Boolean(notApplicableEvidence),
      findings: [...r.issues, ...r.diagnostics].map((i) => ({
        rule: i.ruleId,
        verdict: i.verdict,
        at: i.nodeSelector,
        a: i.aLabel,
        b: i.bLabel,
        gap: i.gap,
        need: i.need,
        reason: i.reason,
        message: i.message,
      })),
    });
    for (const child of r.scopes) visit(child, id);
  }
  const scopes: Array<{
    id: string | null;
    parentId: string | null;
    status: SurfaceStatus;
    aggregateStatus: SurfaceStatus;
    notApplicableEvidence: { reason: string; candidateCount: number; surfaceCount: number; executedRules: string[] } | null;
    gatePassed: boolean;
    findings: unknown[];
  }> = [];
  visit(raw);
  const reason =
    raw.mode !== "strict" ? "strict-mode-required" : raw.options.forceVisibilityFallback ? "visibility-fallback-requested" : null;
  const status = reason
    ? "blocked"
    : scopes.reduce<SurfaceStatus>(
        (worst, scope) => (statusOrder.indexOf(scope.status) > statusOrder.indexOf(worst) ? scope.status : worst),
        "pass",
      );
  return { status, reason, gatePassed: !reason && scopes.every((scope) => scope.gatePassed), scopes };
}

async function capture(page: Page, opts: ProductScanOptions, info?: TestInfo) {
  const root = opts.root ?? "main";
  const required = opts.required ?? [];
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => document.fonts.ready);
  await settleAnimations(page);
  const { raw } = await runSurfaceEngine(page, { root, mode: "strict", required });
  const gate = surfaceGate(raw, opts.allowNA);
  const allScopes = [raw, ...raw.scopes];
  for (let i = 1; i < allScopes.length; i++) allScopes.push(...allScopes[i]!.scopes);
  const classified = allScopes.flatMap((s) => (s.coverage?.surfaces ?? []).map(({ selector }) => ({ selector, scopeId: s.scope?.id })));
  const candidateSelectors = allScopes.flatMap(({ coverage }) =>
    coverage ? [...coverage.surfaces, ...coverage.excluded, ...coverage.unclassified].map(({ selector }) => selector) : [],
  );
  const actual = await page.evaluate(
    ({ classified, required, candidateSelectors }) => {
      const participants = classified.map((p) => ({ ...p, el: document.querySelector(p.selector) }));
      return {
        theme: document.documentElement.getAttribute("data-theme"),
        dpr: devicePixelRatio,
        title: document.title,
        candidates: Object.fromEntries(
          [...new Set(candidateSelectors)].flatMap((selector) => {
            const el = document.querySelector(selector);
            if (!el) return [];
            const style = getComputedStyle(el);
            return [
              [
                selector,
                {
                  tag: el.localName,
                  classes: [...el.classList],
                  ariaRole: el.getAttribute("role"),
                  surface: el.getAttribute("data-ts-surface"),
                  role: el.getAttribute("data-ts-role"),
                  background: style.backgroundColor,
                  position: style.position,
                  display: style.display,
                  borders: [style.borderTop, style.borderRight, style.borderBottom, style.borderLeft],
                },
              ],
            ];
          }),
        ),
        required: required.map((selector) => {
          try {
            const matches = [...document.querySelectorAll(selector)];
            return {
              selector,
              documentMatches: matches.length,
              participants: participants
                .filter((p) => p.el && matches.includes(p.el))
                .map(({ selector, scopeId }) => ({ selector, scopeId })),
            };
          } catch {
            return { selector, invalid: true };
          }
        }),
      };
    },
    { classified, required, candidateSelectors: info ? candidateSelectors : [] },
  );
  const productTheme = actual.theme === null ? "night" : actual.theme;
  const themeMismatch = opts.expectedTheme !== undefined && productTheme !== opts.expectedTheme;
  const expansionIncomplete = Boolean(opts.expansion?.remainingEligible.length);
  const gatePassed = gate.gatePassed && !themeMismatch && !expansionIncomplete;
  const status = themeMismatch || expansionIncomplete ? "blocked" : gate.status;
  const reason = themeMismatch ? "theme-mismatch" : expansionIncomplete ? "expand-incomplete" : gate.reason;
  if (info) {
    const browser = page.context().browser();
    await info.attach(`surface-${opts.stateId}`, {
      body: JSON.stringify({
        stateId: opts.stateId,
        proof: opts.proof ?? null,
        route: new URL(page.url()).pathname,
        expectedTheme: opts.expectedTheme,
        ...actual,
        productTheme,
        viewport: page.viewportSize(),
        browser: { name: browser?.browserType().name(), version: browser?.version() },
        engineSha256,
        expansion: opts.expansion ?? null,
        status,
        reason,
        gatePassed,
        scopes: gate.scopes,
        raw,
      }),
      contentType: "application/json",
    });
  }
  return { raw, gatePassed, status, reason, scopes: gate.scopes };
}

export async function scanSurfaceGaps(page: Page, opts: ProductScanOptions, info?: TestInfo) {
  return (await capture(page, opts, info)).raw;
}

export async function assertSurfaceGaps(page: Page, opts: ProductScanOptions, info?: TestInfo) {
  const result = await capture(page, opts, info);
  const message = `${opts.stateId}: ${result.status} ${result.reason ?? ""}\n${JSON.stringify(
    result.scopes.filter((s) => !s.gatePassed),
    null,
    2,
  )}`;
  if (!result.gatePassed && info && process.env.SURFACE_SCREENSHOTS) {
    await info.attach(`surface-failure-${opts.stateId}`, { body: await page.screenshot(), contentType: "image/png" });
  }
  (opts.soft ? expect.soft(result.gatePassed, message) : expect(result.gatePassed, message)).toBe(true);
  return result.raw;
}

/** A successful click must remove the current expansion step or change its identity. */
export async function expandAll(page: Page): Promise<Expansion> {
  return page.evaluate(async () => {
    const selector = "main details:not([open]) > summary:first-of-type, main button[data-surface-expand]:not([disabled])";
    const key = (el: Element) => el.getAttribute("data-surface-expand") ?? "details";
    const describe = (el: Element) => `${key(el)} ${el.textContent?.trim().replace(/\s+/g, " ").slice(0, 100) ?? ""}`;
    const eligible = () =>
      [...document.querySelectorAll<HTMLElement>(selector)].filter(
        (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible",
      );
    const initialEligible = eligible().length;
    const visited = new Map<HTMLElement, Set<string>>();
    const processed: string[] = [];
    for (let item = eligible()[0]; item; item = eligible()[0]) {
      const step = key(item);
      const steps = visited.get(item) ?? new Set<string>();
      // The timeout is a failure guard for controls that keep replacing themselves while staying closed.
      if (steps.has(step) || processed.length >= 1000) break;
      steps.add(step);
      visited.set(item, steps);
      const label = describe(item);
      item.click();
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (eligible().includes(item) && key(item) === step) break;
      processed.push(label);
    }
    const remainingEligible = eligible().map(describe);
    return {
      initialEligible,
      eligibleCount: processed.length + remainingEligible.length,
      expandedCount: processed.length,
      processed,
      remainingEligible,
      intentionalExclusions: document.querySelectorAll(selector).length - remainingEligible.length,
    };
  });
}
