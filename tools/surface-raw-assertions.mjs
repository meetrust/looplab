// Consumer equivalents of the fixed P2 surface_raw_assertions.py checks.
const attachedCases = new Set([
  "p2-attached-visible-semi-transparent",
  "p2-attached-visible-perceptual-color",
  "p2-attached-inline-reverse",
  "p2-attached-projection-at-half",
]);

export async function verifyRaw(page, fixture, result) {
  const failures = [];
  const selectors = [];
  const check = (condition, message) => {
    if (!condition) failures.push(`raw ${message}`);
  };
  const selects = (selector, expected, what) => selectors.push({ selector, expected, what });
  const number = (actual, expected, what) => {
    check(typeof actual === "number" && Math.abs(actual - expected) <= 0.02, `${what} was ${actual}, expected ${expected}`);
  };
  const requiredGeometry = (scope, item, expected, what) => {
    selects(item.nodeSelector, expected, what);
    check(item.scopeId === scope.scope?.id, `${what} has the wrong scope`);
  };
  const statuses = ["not-applicable", "pass", "review", "fail", "blocked"];
  const scopes = new Set();
  const inspectScope = (raw) => {
    check(statuses.includes(raw.scopeStatus), `invalid local scope status ${raw.scopeStatus}`);
    const localStatus = statuses.indexOf(raw.scopeStatus);
    const aggregate = Math.max(localStatus, ...raw.scopes.map(inspectScope));
    check(raw.status === statuses[aggregate], `wrong aggregate status for ${raw.scope?.id}`);
    if (raw.scope) {
      check(!scopes.has(raw.scope.id), `repeated scope ${raw.scope.id}`);
      scopes.add(raw.scope.id);
      selects(raw.scope.id, raw.scope.id, "scope identity");
    }
    if (raw.coverage) {
      check(raw.coverage.pairCount === raw.pairs.length, "pair count differs from raw evidence");
      check(raw.coverage.controlPairCount === raw.controlPairs.length, "control pair count differs from raw evidence");
    }
    return aggregate;
  };
  inspectScope(result);
  check(result.options.root === fixture.options.root, "input selector changed");
  if (result.scope) selects(result.scope.id, fixture.options.root, "first matching scan root");

  const { id } = fixture;
  const coverage = result.coverage ?? {};
  if (id === "new-vis-partial-clip") {
    const surface = (coverage.surfaces ?? []).find((item) => item.label === "P1") ?? {};
    selects(surface.selector, "main > div:first-child > .card", "clipped surface");
    selects(surface.clipper?.selector, "main > div:first-child", "clipping ancestor");
    number(surface.rawRect?.bottom, 80, "raw border-box bottom");
    number(surface.rect?.bottom, 56, "visible box bottom");
    number(surface.clipper?.rect?.bottom, 56, "clip rect bottom");
    check(surface.partial && surface.clips?.length === 1, "partial clip evidence missing");
  } else if (id === "new-required-all-visible-matches") {
    selects(result.scope?.id, "main", "main scope");
    const missing = coverage.requiredMissing ?? [];
    const expectations = [
      ["hidden", "main > .must[hidden]"],
      ["declared-none", "main > .must[data-ts-surface=none]"],
    ];
    for (const [reason, expected] of expectations) {
      const item = missing.find((entry) => entry.reason === reason) ?? {};
      check(item.selector === ".must", "Required input selector lost");
      requiredGeometry(result, item, expected, `Required ${reason} omission`);
    }
    check(missing.length === 2, "wrong Required omission count");
    check(new Set(missing.map((entry) => entry.nodeSelector)).size === 2, "Required omissions merged distinct nodes");
  } else if (id === "new-portal-native-modal" || id === "new-required-across-nested-scope" || id === "new-required-portal-member") {
    check(result.scopes.length === 1, "missing child scope");
    const child = result.scopes[0] ?? {};
    const expected = {
      "new-portal-native-modal": "body > dialog#portal",
      "new-required-across-nested-scope": "main > section[data-ts-scope]",
      "new-required-portal-member": 'body > [role="alertdialog"]',
    }[id];
    selects(result.scope?.id, "main", "main scope");
    selects(child.scope?.id, expected, "Portal or nested scope");
    const members = child.coverage?.surfaces ?? [];
    check(members.length === 2, "unexpected scoped surface coverage");
    if (members.length) selects(members[0].selector, `${expected} .card`, "scoped surface");
    if (id === "new-portal-native-modal") {
      check(
        result.scopeStatus === "pass" && result.status === "fail" && child.scopeStatus === "fail",
        "Portal failure must aggregate without changing the main scope status",
      );
      const issues = child.issues ?? [];
      check(issues.length === 1, "expected one Portal issue");
      if (issues.length) requiredGeometry(child, issues[0], `${expected} .note`, "Portal warning");
    } else {
      check(coverage.requiredMissing?.length === 0, "Required members were lost across scopes");
    }
  } else if (attachedCases.has(id)) {
    const seams = result.exemptions;
    check(seams.length === 1, "expected one proven Attached seam");
    const seam = seams[0] ?? {};
    const inline = id === "p2-attached-visible-perceptual-color" || id === "p2-attached-inline-reverse";
    const reverse = id === "p2-attached-inline-reverse";
    check(seam.axis === (inline ? "inline" : "block"), "wrong Attached axis");
    number(seam.overlap, 2, "Attached overlap");
    number(seam.projectionRatio, id === "p2-attached-projection-at-half" ? 0.5 : 1, "Attached projection ratio");
    selects(seam.containerSelector, "main > [data-surface-attached]", "Attached container");
    selects(seam.aSelector, `main > div > :nth-child(${reverse ? 2 : 1})`, "leading seam member");
    selects(seam.bSelector, `main > div > :nth-child(${reverse ? 1 : 2})`, "trailing seam member");
    const a = seam.facingBorders?.a ?? {};
    const b = seam.facingBorders?.b ?? {};
    check(a.side === (inline ? "right" : "bottom") && b.side === (inline ? "left" : "top"), "wrong facing border sides");
    number(Math.max(a.visibleWidth ?? 0, b.visibleWidth ?? 0), 2, "visible facing border width");
    if (id === "p2-attached-visible-semi-transparent") {
      number(a.alpha, 0.35, "visible facing border alpha");
      number(b.alpha, 0, "transparent facing border alpha");
    }
  } else if (id === "p2-control-inline-duplicate-labels" || id === "new-control-list-5") {
    const inline = id === "p2-control-inline-duplicate-labels";
    const pairs = result.controlPairs;
    check(pairs.length === 1, "expected one executed control pair");
    check(coverage.executedRules?.includes("surface-focus"), "executed rule surface-focus is missing");
    const pair = pairs[0] ?? {};
    check(pair.axis === (inline ? "inline" : "block"), "wrong control axis");
    check(pair.verdict === (inline ? "ok" : "focus-unsafe"), "wrong control verdict");
    number(pair.gap, inline ? 6 : 5, "control gap");
    if (inline) check(pair.aLabel === "Action" && pair.bLabel === "Action", "duplicate control labels lost");
    selects(pair.aSelector, inline ? "#first" : "main li:first-child", "first control row");
    selects(pair.bSelector, inline ? "#second" : "main li:last-child", "second control row");
  } else if (id === "p2-ambiguous-native-li") {
    const diagnostic = result.diagnostics.find((item) => item.verdict === "ambiguous-list-member") ?? {};
    requiredGeometry(result, diagnostic, "main li:first-child", "ambiguous native list member");
  } else if (id === "new-three-layer") {
    const overlap = result.pairs.filter((pair) => pair.ruleId === "surface-overlap");
    check(overlap.length === 3 && new Set(overlap.map((pair) => pair.pairId)).size === 3, "all three overlaps need unique pair identities");
    for (const pair of overlap) {
      const a = coverage.surfaces?.find((item) => item.id === pair.a);
      const b = coverage.surfaces?.find((item) => item.id === pair.b);
      check(pair.aSelector === a?.selector && pair.bSelector === b?.selector, "overlap does not refer to participating instances");
      number(pair.overlapX, 608, `${pair.aLabel}-${pair.bLabel} inline intersection`);
      number(pair.overlapY, `${pair.aLabel}${pair.bLabel}` === "AB" ? 74 : 64, `${pair.aLabel}-${pair.bLabel} block intersection`);
    }
  } else if (id === "zipm-variant_repeat" || id === "zipm-separate_groups") {
    const repeat = id === "zipm-variant_repeat";
    const members = coverage.surfaces ?? [];
    check(
      members.every((surface) => surface.group?.source === "declared" && surface.group.kind === "card"),
      "declared repeat group identity missing",
    );
    check(new Set(members.map((item) => item.group?.id)).size === (repeat ? 1 : 2), "wrong count of distinct group owners");
    for (const pair of result.pairs) {
      check(pair.relation === (repeat ? "repeat" : "independent"), "wrong spacing relation");
      number(repeat ? pair.declaration?.floor : pair.need, repeat ? 8 : 24, "semantic spacing threshold");
    }
  }

  const matches = await page.evaluate(
    (checks) =>
      checks.map(({ selector, expected }) => {
        if (!selector || !expected) return false;
        const nodes = document.querySelectorAll(selector);
        return nodes.length === 1 && nodes[0] === document.querySelector(expected);
      }),
    selectors,
  );
  selectors.forEach(({ selector, expected, what }, index) => {
    check(matches[index], `${what} does not uniquely resolve ${expected}: ${selector}`);
  });
  return failures;
}
