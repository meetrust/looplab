/*
 * Tight Surface · surface engine — the one implementation of the surface rules.
 *
 * Plain browser JavaScript with no imports. Evaluating this file installs
 * globalThis.TightSurfaceSurfaceEngine and returns its version, so every adapter executes the same
 * bytes: tools/page_check.py and tools/check_components.py (Python Playwright) and the pinned copy
 * that LoopLab vendors (TypeScript Playwright). Rules, options and the result schema are documented
 * in tools/surface/README.md; tools/surface/fixtures.json is the shared contract both adapters run.
 *
 * Stages, all inside one scan root:
 *   1 classify   every candidate box: participating surface, excluded (with a reason) or unclassified
 *   2 overlap    any two non-nested surfaces whose visible boxes intersect on both axes (surface-overlap)
 *   3 adjacency  nearest neighbour above and to the left: touching, too close, focus-unsafe
 *                (surface-gap, surface-inline-gap)
 *   4 contract   containers that declare data-ts-gap realise exactly that gap; declared values respect
 *                the floor of what they space; tokens, roles and required surfaces are valid (surface-contract)
 *   5 focus      items of a declared control list sit further apart than a focus ring reaches (surface-focus)
 * Nested scopes (dialogs, [data-ts-scope]) are scanned as their own roots and reported in `scopes`.
 */
(() => {
  "use strict";

  const SCHEMA_VERSION = 2;
  const ENGINE_VERSION = "1.1.0";
  const RULESET_VERSION = "3";
  const EPS = 1; // geometry tolerance in CSS px: |gap| <= EPS is touching; a declared target t accepts [t - EPS, t + EPS]
  const FLOOR_EPS = 0.1; // a floor (sp-5, sp-2) only absorbs layout-unit rounding (1/64px per edge), so 7px never passes an 8px floor
  const RING_WIDTH = 2; // Tight Surface principle 5
  const RING_OFFSET = 3;
  const REACH = RING_WIDTH + RING_OFFSET; // a focus ring reaches 5px past the box; neighbours need clearance > REACH
  const MIN_W = 120; // inferred (undeclared) surfaces only
  const MIN_H = 32;
  const SPACE_TOKENS = ["sp-1", "sp-2", "sp-3", "sp-4", "sp-5", "sp-6", "sp-7", "sp-8", "sp-9"];
  const REQUIRED_TOKENS = ["sp-2", "sp-3", "sp-4", "sp-5"];
  const FALLBACK_TOKENS = { "sp-1": 4, "sp-2": 8, "sp-3": 12, "sp-4": 16, "sp-5": 24, "sp-6": 32, "sp-7": 48, "sp-8": 64, "sp-9": 96 };
  const SURFACE_TYPES = ["card", "figure", "note", "code", "drill", "table", "panel", "tile", "stat", "callout", "custom"];
  const ROLES = ["chip", "control", "control-list", "marks", "decoration"];

  const CONTROL =
    'button, input, select, textarea, summary, label, option, [role="button"], [role="radio"], [role="checkbox"], [role="tab"], [role="switch"], [role="option"], [role="slider"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="spinbutton"], [role="combobox"], [role="searchbox"], [role="textbox"]';
  const CONTROL_GROUP = '[role="tablist"], [role="toolbar"], [role="radiogroup"], [role="menubar"], [role="menu"], [role="listbox"]';
  const TABLE = "table, thead, tbody, tfoot, tr, td, th, caption, colgroup, col";
  // Tight Surface's own fixed-height components (bundle.css). Product classes never belong here.
  const TS_CHIP = ".lvl, .rel, .tk, .st, .k-chip, .specs > div";
  const TS_CONTROL = ".btn, .act, .fbtn, .copy";
  const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"]';
  const SCOPE = DIALOG + ", [data-ts-scope]";
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "BR", "WBR", "LINK", "META", "HEAD", "TITLE"]);
  const REPLACED = "img, svg, canvas, video, iframe, object, embed, input, select, textarea, progress, meter";
  const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

  const CS = (el) => getComputedStyle(el);
  const num = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };
  const r2 = (n) => Math.round(n * 100) / 100;
  const roundedRect = (rect) => Object.fromEntries(Object.entries(rect).map(([edge, value]) => [edge, r2(value)]));

  // ---- colour: the alpha a computed colour is drawn with; null when the browser cannot parse it
  let ctx2d = null;
  const alphaCache = new Map();
  const parseAlpha = (s) => (s.endsWith("%") ? parseFloat(s) / 100 : parseFloat(s));
  function colorAlpha(c) {
    if (alphaCache.has(c)) return alphaCache.get(c);
    let a = null;
    const m = /^rgba?\(\s*([^)]*)\)$/i.exec(c);
    if (c === "transparent") a = 0;
    else if (m) {
      const parts = m[1].split(/[\s,/]+/).filter(Boolean);
      a = parts.length >= 4 ? parseAlpha(parts[3]) : 1;
    } else {
      // Any syntax the browser itself parses (oklch, lab, color(display-p3 ...), color-mix results):
      // paint one pixel and read its alpha. An unparseable value leaves fillStyle unchanged from both sentinels.
      if (!ctx2d) {
        const cv = document.createElement("canvas");
        cv.width = 1;
        cv.height = 1;
        ctx2d = cv.getContext("2d", { willReadFrequently: true });
      }
      const accepted = ["rgb(1, 2, 3)", "rgb(4, 5, 6)"].some((sentinel) => {
        ctx2d.fillStyle = sentinel;
        const before = ctx2d.fillStyle;
        ctx2d.fillStyle = c;
        return ctx2d.fillStyle !== before;
      });
      if (accepted) {
        ctx2d.fillStyle = c;
        ctx2d.clearRect(0, 0, 1, 1);
        ctx2d.fillRect(0, 0, 1, 1);
        a = ctx2d.getImageData(0, 0, 1, 1).data[3] / 255;
      }
    }
    if (a !== null && !Number.isFinite(a)) a = null;
    alphaCache.set(c, a);
    return a;
  }

  // ---- tokens: resolved through a probe element, so rem / calc values work as well as px
  function readTokens(mode) {
    const rs = CS(document.documentElement);
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;height:0;overflow:hidden;";
    document.documentElement.appendChild(probe);
    const tokens = {};
    const missing = [];
    for (const name of SPACE_TOKENS) {
      const raw = rs.getPropertyValue("--" + name).trim();
      if (!raw) {
        missing.push(name);
        continue;
      }
      probe.style.width = `var(--${name})`;
      const px = parseFloat(CS(probe).width);
      if (Number.isFinite(px) && px > 0) tokens[name] = px;
      else missing.push(name);
    }
    probe.remove();
    const blocking = missing.filter((n) => REQUIRED_TOKENS.includes(n));
    if (mode === "fallback") {
      for (const n of missing) tokens[n] = FALLBACK_TOKENS[n];
      return { tokens, missing, blocking: [] };
    }
    return { tokens, missing, blocking };
  }

  // ---- visibility: is the element painted at all (not whether it is in the viewport)
  function hiddenReason(el, opts) {
    for (let d = el.closest("details"); d; d = d.parentElement ? d.parentElement.closest("details") : null) {
      if (d !== el && !d.open) {
        const s = d.querySelector(":scope > summary");
        if (!s || !s.contains(el)) return "folded";
      }
    }
    if (!opts.forceVisibilityFallback && typeof el.checkVisibility === "function") {
      return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ? null : "hidden";
    }
    for (let e = el; e; e = e.parentElement) {
      const c = CS(e);
      if (c.display === "none") return "hidden";
      if (num(c.opacity) === 0 && c.opacity !== "") return "hidden";
      if (e !== el && c.contentVisibility === "hidden") return "hidden";
    }
    return CS(el).visibility === "visible" ? null : "hidden";
  }

  // ---- geometry: raw border box and the part left after ancestors that clip (overflow hidden / clip, contain: paint).
  // Scroll containers (auto / scroll) do not clip: their content can be scrolled into view.
  function boxes(el, b = el.getBoundingClientRect(), clipContents = false) {
    const sx = window.scrollX;
    const sy = window.scrollY;
    const raw = { left: b.left + sx, top: b.top + sy, right: b.right + sx, bottom: b.bottom + sy };
    const vis = { ...raw };
    const clips = [];
    let pos = CS(el).position;
    let escaping = !clipContents && (pos === "absolute" || pos === "fixed");
    for (let a = clipContents ? el : el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const c = CS(a);
      if (escaping) {
        // Positioned boxes escape clips between themselves and their containing block.
        const capturesFixed = c.transform !== "none" || /paint|layout|strict|content/.test(c.contain);
        if (!capturesFixed && (pos === "fixed" || c.position === "static")) continue;
        escaping = false;
      }
      const paint = /paint|strict|content/.test(c.contain);
      const hx = paint || c.overflowX === "hidden" || c.overflowX === "clip";
      const hy = paint || c.overflowY === "hidden" || c.overflowY === "clip";
      if (hx || hy) {
        const ab = a.getBoundingClientRect();
        const rect = {
          left: ab.left + sx + num(c.borderLeftWidth), right: ab.right + sx - num(c.borderRightWidth),
          top: ab.top + sy + num(c.borderTopWidth), bottom: ab.bottom + sy - num(c.borderBottomWidth),
        };
        const axes = [];
        if (hx && (vis.left < rect.left || vis.right > rect.right)) {
          vis.left = Math.max(vis.left, rect.left);
          vis.right = Math.min(vis.right, rect.right);
          axes.push("inline");
        }
        if (hy && (vis.top < rect.top || vis.bottom > rect.bottom)) {
          vis.top = Math.max(vis.top, rect.top);
          vis.bottom = Math.min(vis.bottom, rect.bottom);
          axes.push("block");
        }
        if (axes.length) clips.push({ el: a, rect, axes });
      }
      if (c.position === "absolute" || c.position === "fixed") {
        pos = c.position;
        escaping = true;
      }
    }
    const empty = vis.right - vis.left <= 0 || vis.bottom - vis.top <= 0;
    const partial = !empty && (vis.left !== raw.left || vis.top !== raw.top || vis.right !== raw.right || vis.bottom !== raw.bottom);
    return { raw, vis, empty, partial, clips };
  }

  function unsupportedGeometry(el, root) {
    for (let e = el; e && e !== root.parentElement; e = e.parentElement) {
      const c = CS(e);
      if (c.clipPath && c.clipPath !== "none") return "clip-path";
      if (c.maskImage && c.maskImage !== "none") return "mask";
      if (c.transform && c.transform !== "none") {
        const m = /matrix\(([^)]+)\)/.exec(c.transform);
        if (!m) return "transform";
        const [a, b, cc, d] = m[1].split(",").map(Number);
        if (Math.abs(b) > 1e-6 || Math.abs(cc) > 1e-6 || a < 0 || d < 0) return "transform";
      }
    }
    return null;
  }

  function borderSide(c, side) {
    const prefix = "border" + side[0].toUpperCase() + side.slice(1);
    const width = num(c[prefix + "Width"]);
    const style = c[prefix + "Style"];
    const color = c[prefix + "Color"];
    const alpha = width > 0 && style !== "none" && style !== "hidden" ? colorAlpha(color) : 0;
    return { side, width, style, color, alpha };
  }

  function borderEvidence(c) {
    const sides = ["top", "bottom", "left", "right"].map((side) => borderSide(c, side));
    const ev = Object.fromEntries(sides.map(({ side, alpha }) => [side, alpha === null ? null : alpha > 0]));
    ev.unknown = sides.some(({ alpha }) => alpha === null);
    return ev;
  }

  // ---- ids: a path of :nth-child steps from the scan root, plus a human label
  function pathOf(el, root) {
    if (el === root) return ":root";
    const parts = [];
    for (let e = el; e && e !== root; e = e.parentElement) {
      let i = 1;
      for (let s = e.previousElementSibling; s; s = s.previousElementSibling) i++;
      parts.unshift(`${e.tagName.toLowerCase()}:nth-child(${i})`);
    }
    return parts.join(" > ");
  }
  function documentSelector(el) {
    const path = pathOf(el, document.documentElement);
    return path === ":root" ? "html" : "html > " + path;
  }

  function scopeOf(el) {
    return { id: documentSelector(el), tag: el.tagName.toLowerCase(), role: el.getAttribute("role") };
  }

  function geometryRecords(g) {
    const clips = g.clips.map(({ el, axes, rect }) => ({ selector: documentSelector(el), axes, rect: roundedRect(rect) }));
    return { rawRect: roundedRect(g.raw), rect: g.empty ? null : roundedRect(g.vis), clipper: clips[0] || null, clips };
  }

  function visibleScope(el, opts) {
    return !(el.matches("dialog") && !el.open) && !hiddenReason(el, opts);
  }

  function labelOf(el) {
    const l = el.getAttribute("data-ts-label");
    if (l) return l;
    const t = (el.textContent || "").replace(/\s+/g, " ").trim();
    return t.length > 32 ? t.slice(0, 32) + "…" : t;
  }

  function overlap1(a0, a1, b0, b1) {
    return Math.min(a1, b1) - Math.max(a0, b0);
  }

  // ---- the pure verdict, exported for boundary tests.
  // relation: independent | repeat | nested (surfaces) or control (items of a declared control list)
  function gapFloor(relation, axis, tokens) {
    if (relation === "repeat" || relation === "nested") return tokens["sp-2"];
    return relation === "independent" && axis === "block" ? tokens["sp-5"] : null;
  }

  function judge(input, tokensIn) {
    const tokens = tokensIn || FALLBACK_TOKENS;
    const { gap, relation, axis, focusable } = input;
    if (relation === "control") {
      if (gap < -EPS) return { verdict: "overlap", need: REACH, rule: "surface-focus" };
      return gap > REACH ? { verdict: "ok", need: REACH, rule: "surface-focus" } : { verdict: "focus-unsafe", need: REACH, rule: "surface-focus" };
    }
    const need = gapFloor(relation, axis, tokens);
    if (gap < -EPS) return { verdict: "overlap", need, rule: axis === "inline" ? "surface-inline-gap" : "surface-gap" };
    if (Math.abs(gap) <= EPS) return { verdict: "touching", need, rule: axis === "inline" ? "surface-inline-gap" : "surface-gap" };
    if (need !== null && gap < need - FLOOR_EPS) return { verdict: "too-close", need, rule: axis === "inline" ? "surface-inline-gap" : "surface-gap" };
    if (focusable && !(gap > REACH)) return { verdict: "focus-unsafe", need: REACH, rule: "surface-focus" };
    return { verdict: "ok", need, rule: axis === "inline" ? "surface-inline-gap" : "surface-gap" };
  }

  function judgeDeclaredGap({ gap, target, floor = null }) {
    if (!Number.isFinite(target) || target <= 0) return { verdict: "illegal-target", minimum: null, maximum: null };
    const minimum = floor === null ? target - EPS : Math.max(target - EPS, floor - FLOOR_EPS);
    const maximum = target + EPS;
    let verdict = "ok";
    if (floor !== null && target < floor) verdict = "declared-below-floor";
    else if (!Number.isFinite(gap) || gap < target - EPS || gap > maximum) verdict = "gap-mismatch";
    else if (gap < minimum) verdict = "too-close";
    return { verdict, minimum, maximum };
  }

  function parseGap(value) {
    const names = value.trim().split(/\s+/).filter(Boolean);
    if (names.length < 1 || names.length > 2 || !names.every((n) => SPACE_TOKENS.includes(n))) return null;
    return { row: names[0], column: names[1] || names[0] };
  }

  // ---- one scope
  function scanScope(root, opts, tokens, dispositions) {
    const issues = [];
    const diagnostics = [];
    const candidates = [];
    const surfaces = [];
    const excluded = [];
    const unclassified = [];
    const nested = [];
    const byEl = new Map();
    const nodes = new Map([[":root", root]]);
    const scope = scopeOf(root);
    const executedRules = new Set();
    const idOf = (el) => {
      const id = pathOf(el, root);
      nodes.set(id, el);
      return id;
    };
    const nodeRecord = (el) => ({ id: idOf(el), selector: documentSelector(el), label: labelOf(el) });
    const locate = (record) => {
      const el = nodes.get(record.b || record.surface || record.container);
      return { ...record, scopeId: scope.id, nodeSelector: el ? documentSelector(el) : scope.id };
    };
    const issue = (o) => issues.push(locate(o));
    const warn = (o) => diagnostics.push(locate(o));

    const inOtherScope = (el) => {
      for (let e = el; e && e !== root; e = e.parentElement) if (e.matches(SCOPE)) return e;
      return null;
    };
    const layered = (el) => {
      for (let e = el; e && e !== root; e = e.parentElement) {
        const p = CS(e).position;
        if (p === "absolute" || p === "fixed") return true;
      }
      return false;
    };

    // 1 classify
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(el) {
        if (SKIP_TAGS.has(el.tagName) || (el.closest("svg") && el.tagName.toLowerCase() !== "svg")) {
          return NodeFilter.FILTER_REJECT;
        }
        if (el.matches(SCOPE)) {
          if (visibleScope(el, opts)) nested.push(el);
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let el = walker.nextNode(); el; el = walker.nextNode()) {
      const declared = el.getAttribute("data-ts-surface");
      const role = el.getAttribute("data-ts-role");
      const c = CS(el);
      const ev = borderEvidence(c);
      const bgA = colorAlpha(c.backgroundColor);
      const rect = el.getBoundingClientRect();
      const big = rect.width >= MIN_W && rect.height >= MIN_H;
      const knownTs = el.matches(TS_CHIP) || el.matches(TS_CONTROL);
      const bordered = ev.top !== false && ev.bottom !== false && (ev.top || ev.bottom);
      const isCandidate = declared !== null || role !== null || knownTs || bordered || (bgA > 0 && big);
      if (!isCandidate) continue;
      const entry = { el, ...nodeRecord(el) };
      candidates.push(entry);
      executedRules.add("surface-classification");
      const exclude = (reason) => {
        entry.reason = reason;
        excluded.push(entry);
      };
      const conflict = (what) =>
        warn({ ruleId: "surface-classification", severity: "WARN", verdict: "conflict", surface: entry.id, label: entry.label, message: what });

      if (role !== null && !ROLES.includes(role)) {
        issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "invalid-role", surface: entry.id, label: entry.label, message: `data-ts-role="${role}" 不是已知角色（${ROLES.join(" / ")}）` });
      }
      if (declared !== null && declared !== "none" && !SURFACE_TYPES.includes(declared)) {
        issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "invalid-type", surface: entry.id, label: entry.label, message: `data-ts-surface="${declared}" 不是已知类型（${SURFACE_TYPES.join(" / ")}）` });
      }
      const hr = hiddenReason(el, opts);
      if (hr) {
        exclude(hr);
        continue;
      }
      if (declared === "none") {
        exclude("declared-none");
        continue;
      }
      const marks = el.parentElement && el.parentElement.closest('[data-ts-role="marks"]');
      const controlList = el.parentElement;
      const controlRow = controlList?.matches('[data-ts-role="control-list"]') && root.contains(controlList);
      const ctrl = el.matches(CONTROL) || !!(el.parentElement && el.parentElement.closest(CONTROL)) || el.matches(TS_CONTROL);
      let reason = null;
      if (role === "chip" || role === "control" || role === "decoration" || role === "marks") reason = "role-" + role;
      else if (role === "control-list") reason = "role-control-list";
      else if (marks && root.contains(marks)) reason = "chart-mark";
      else if (controlRow) reason = "control-row";
      else if (ctrl) reason = "control";
      else if (el.matches(CONTROL_GROUP)) reason = "control-group";
      else if (el.matches(TABLE)) reason = "table-internal";
      else if (el.matches(TS_CHIP)) reason = "chip";
      if (reason && declared !== null) {
        conflict(`声明为表面（data-ts-surface="${declared}"），但同时是 ${reason}；按 ${reason} 处理`);
      }
      if (reason) {
        exclude(reason);
        continue;
      }
      if (rect.width <= 0 || rect.height <= 0) {
        exclude("zero-size");
        continue;
      }
      const g = boxes(el, rect);
      entry.geometry = g;
      if (g.empty) {
        exclude("clipped");
        continue;
      }
      let source = null;
      if (declared !== null) source = "declared";
      else if (layered(el)) {
        exclude("layer");
        continue;
      } else if (c.display === "inline") {
        exclude("inline");
        continue;
      } else if (ev.unknown) {
        entry.reason = "unknown-color";
        unclassified.push(entry);
        continue;
      } else if (ev.top && ev.bottom && (ev.left || ev.right) && big) source = "inferred";
      else if (ev.top && ev.bottom && big) {
        entry.reason = "top-bottom-border-only";
        unclassified.push(entry);
        continue;
      } else if (bgA > 0 && big && !(ev.top || ev.bottom || ev.left || ev.right)) {
        // a link or other focusable element drawn only by its fill is a control state (current TOC item, hover), not a card
        if (el.matches(FOCUSABLE)) {
          exclude("interactive-fill");
          continue;
        }
        entry.reason = "background-only";
        unclassified.push(entry);
        continue;
      } else {
        exclude(big ? "partial-border" : "too-small");
        continue;
      }
      const s = {
        el,
        id: entry.id,
        selector: entry.selector,
        label: entry.label,
        source,
        type: declared !== null ? declared : null,
        geometry: g,
        raw: g.raw,
        vis: g.vis,
        partial: g.partial,
        focusable: el.matches(FOCUSABLE),
      };
      const geo = unsupportedGeometry(el, root);
      if (geo) warn({ ruleId: "surface-classification", severity: "WARN", verdict: "unsupported-geometry", surface: s.id, label: s.label, message: `${geo}：按边框盒近似测量` });
      surfaces.push(s);
      byEl.set(el, s);
    }

    // structure: outer surface, repeat group
    const outerOf = (el) => {
      for (let e = el.parentElement; e && e !== root; e = e.parentElement) if (byEl.has(e)) return byEl.get(e);
      return null;
    };
    const surfaceBetween = (from, to) => {
      for (let e = from.parentElement; e && e !== to; e = e.parentElement) if (byEl.has(e)) return true;
      return false;
    };
    const listMembers = new Map();
    for (const s of surfaces) {
      s.outer = outerOf(s.el);
      const outerEl = s.outer ? s.outer.el : root;
      s.group = null;
      const g = s.el.parentElement?.matches("[data-ts-repeat-group]") ? s.el.parentElement : null;
      const li = s.el.closest("li");
      const list = li && li.parentElement && /^(UL|OL)$/.test(li.parentElement.tagName) ? li.parentElement : null;
      const candidatesOwners = [];
      if (g && (g === outerEl || outerEl.contains(g)) && !surfaceBetween(s.el, g)) candidatesOwners.push({ owner: g, source: "declared" });
      if (list && (list === outerEl || outerEl.contains(list)) && !surfaceBetween(s.el, list)) {
        candidatesOwners.push({ owner: list, source: "list" });
        if (!listMembers.has(li)) listMembers.set(li, []);
        listMembers.get(li).push(s);
      }
      candidatesOwners.sort((a, b) => (a.owner.contains(b.owner) ? 1 : b.owner.contains(a.owner) ? -1 : 0));
      const own = candidatesOwners[0];
      if (own) {
        const kind = own.source === "declared" ? s.type : s.type || "list-item";
        if (kind === null) {
          warn({ ruleId: "surface-contract", severity: "WARN", verdict: "untyped-repeat-member", surface: s.id, label: s.label, message: "data-ts-repeat-group 的成员需要 data-ts-surface 类型，未声明时按独立表面判定" });
        } else s.group = { owner: own.owner, source: own.source, kind, id: idOf(own.owner) };
      }
    }
    for (const [li, members] of listMembers) {
      if (members.length < 2) continue;
      warn({ ruleId: "surface-contract", severity: "WARN", verdict: "ambiguous-list-member", surface: idOf(li), label: labelOf(li), members: members.map((s) => nodeRecord(s.el)), message: "同一个 li 包含多个根表面，无法确认原生列表的重复成员" });
    }
    const sameRepeat = (a, b) => !!(a.group && b.group && a.group.owner === b.group.owner && a.group.kind === b.group.kind && a.outer === b.outer);
    const contains = (a, b) => a.el.contains(b.el) || b.el.contains(a.el);

    // text and replaced content, to tell directly adjacent surfaces from ones with content between them
    const contentBoxes = [];
    {
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let t = tw.nextNode(); t; t = tw.nextNode()) {
        if (!t.data.trim()) continue;
        const p = t.parentElement;
        if (!p || inOtherScope(p) || hiddenReason(p, opts)) continue;
        range.selectNodeContents(t);
        for (const rect of range.getClientRects()) {
          const box = boxes(p, rect, true);
          if (!box.empty) contentBoxes.push({ node: t, ...box.vis });
        }
      }
      for (const el of root.querySelectorAll(REPLACED)) {
        if (inOtherScope(el) || hiddenReason(el, opts)) continue;
        const box = boxes(el);
        if (!box.empty) contentBoxes.push({ node: el, ...box.vis });
      }
    }
    const between = (a, b, axis) => {
      const band =
        axis === "block"
          ? { left: Math.max(a.vis.left, b.vis.left), right: Math.min(a.vis.right, b.vis.right), top: a.vis.bottom, bottom: b.vis.top }
          : { left: a.vis.right, right: b.vis.left, top: Math.max(a.vis.top, b.vis.top), bottom: Math.min(a.vis.bottom, b.vis.bottom) };
      for (const cb of contentBoxes) {
        if (a.el.contains(cb.node) || b.el.contains(cb.node)) continue;
        if (overlap1(cb.left, cb.right, band.left, band.right) > EPS && overlap1(cb.top, cb.bottom, band.top, band.bottom) > EPS) return true;
      }
      return false;
    };

    const pairs = [];
    const pairKey = (a, b) => [a.id, b.id].sort().join(" | ");
    const overlapped = new Set();
    const layoutChildren = (parent) => [...parent.children].filter((el) => {
      if (SKIP_TAGS.has(el.tagName) || el.matches("dialog:not([open])")) return false;
      const position = CS(el).position;
      if (position === "absolute" || position === "fixed") return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    const flowChildren = (parent) => layoutChildren(parent).filter((el) => !hiddenReason(el, opts));
    const attachments = new Map();
    const attachedMembers = (parent) => {
      if (!attachments.has(parent)) {
        const style = CS(parent);
        const flex = style.display.includes("flex");
        const flowAxis = flex ? (/^row/.test(style.flexDirection) ? "inline" : "block") : style.display.includes("grid") ? null : "block";
        const members = layoutChildren(parent).map((el) => ({ el, raw: boxes(el).raw, order: flex ? num(CS(el).order) : 0 }));
        members.sort((a, b) => a.order - b.order);
        attachments.set(parent, { flowAxis, members });
      }
      return attachments.get(parent);
    };
    const facingBorder = (surface, side, start, end, size) => {
      const style = CS(surface.el);
      const evidence = borderSide(style, side);
      let layoutSize = num(style[size]);
      if (style.boxSizing !== "border-box") {
        for (const edge of [start, end]) {
          const property = edge[0].toUpperCase() + edge.slice(1);
          layoutSize += num(style["padding" + property]) + num(style["border" + property + "Width"]);
        }
      }
      const scale = layoutSize > 0 ? (surface.raw[end] - surface.raw[start]) / layoutSize : 1;
      const width = evidence.width * scale;
      const from = side === start ? surface.raw[start] : surface.raw[end] - width;
      const to = side === start ? surface.raw[start] + width : surface.raw[end];
      const visibleWidth = evidence.alpha > 0 ? Math.max(0, overlap1(from, to, surface.vis[start], surface.vis[end])) : 0;
      return { ...evidence, visibleWidth };
    };
    const attachedOnAxis = (a, b, parent, axis) => {
      const block = axis === "block";
      const [start, end, crossStart, crossEnd, size] = block ? ["top", "bottom", "left", "right", "height"] : ["left", "right", "top", "bottom", "width"];
      if (a.vis[start] > b.vis[start]) [a, b] = [b, a];
      if (a.vis[start] >= b.vis[start] || a.vis[end] >= b.vis[end]) return null;
      const gap = b.vis[start] - a.vis[end];
      if (gap > EPS) return null;
      const projectionStart = Math.max(a.vis[crossStart], b.vis[crossStart]);
      const projectionEnd = Math.min(a.vis[crossEnd], b.vis[crossEnd]);
      const shorter = Math.min(a.vis[crossEnd] - a.vis[crossStart], b.vis[crossEnd] - b.vis[crossStart]);
      const projectionRatio = (projectionEnd - projectionStart) / shorter;
      if (projectionRatio < 0.5) return null;
      const { flowAxis, members } = attachedMembers(parent);
      const ai = members.findIndex(({ el }) => el === a.el);
      const bi = members.findIndex(({ el }) => el === b.el);
      if (ai < 0 || bi < 0) return null;
      const intervenes = ({ raw }, i) => {
        if (i === ai || i === bi || overlap1(raw[crossStart], raw[crossEnd], projectionStart, projectionEnd) <= 0) return false;
        if (axis === flowAxis && i > Math.min(ai, bi) && i < Math.max(ai, bi)) return true;
        if (raw[start] > a.vis[start] && raw[start] < b.vis[start]) return true;
        return raw[start] < Math.max(a.vis[end], b.vis[start]) && raw[end] > Math.min(a.vis[end], b.vis[start]);
      };
      if (members.some(intervenes)) return null;
      const facingBorders = { a: facingBorder(a, end, start, end, size), b: facingBorder(b, start, start, end, size) };
      const allowedOverlap = Math.max(facingBorders.a.visibleWidth, facingBorders.b.visibleWidth);
      const overlap = Math.max(0, -gap);
      if (!(allowedOverlap > 0) || overlap > allowedOverlap + 1e-6) return null;
      return {
        a, b, gap,
        evidence: { axis, gap, overlap, projectionRatio, containerSelector: documentSelector(parent), aSelector: a.selector, bSelector: b.selector, facingBorders },
      };
    };
    const attachedSeam = (a, b) => {
      const parent = a.el.parentElement;
      if (!parent || parent !== b.el.parentElement || !parent.hasAttribute("data-surface-attached")) return null;
      // A replacement border image cannot be established from the computed border color and width.
      if ([a, b].some(({ el }) => CS(el).borderImageSource !== "none")) return null;
      const block = attachedOnAxis(a, b, parent, "block");
      const inline = attachedOnAxis(a, b, parent, "inline");
      return block && inline ? null : block || inline;
    };
    const exemptions = [];
    const recordSeam = (key, seam) => exemptions.push({ pairId: key, a: seam.a.id, b: seam.b.id, kind: "attached-seam", ...seam.evidence });
    const focusIssue = (a, b, key, axis, gap) => issue({
      ruleId: "surface-focus", severity: "FAIL", verdict: "focus-unsafe", pairId: key, a: a.id, b: b.id, aLabel: a.label, bLabel: b.label, axis, gap: r2(gap), actualGap: gap, need: REACH,
      message: `与 ${a.label || a.id} 只隔 ${r2(gap)}px，可聚焦表面之间要大于焦点环外伸的 ${REACH}px`,
    });
    const focusUnsafe = (a, b, gap) => {
      if (!a.focusable && !b.focusable) return false;
      executedRules.add("surface-focus");
      return !(gap > REACH);
    };

    // 2 overlap: every pair of non-nested surfaces, on both axes
    for (let i = 0; i < surfaces.length; i++) {
      for (let j = i + 1; j < surfaces.length; j++) {
        let a = surfaces[i];
        let b = surfaces[j];
        if (contains(a, b)) continue;
        executedRules.add("surface-overlap");
        const ox = overlap1(a.vis.left, a.vis.right, b.vis.left, b.vis.right);
        const oy = overlap1(a.vis.top, a.vis.bottom, b.vis.top, b.vis.bottom);
        if (!(ox > EPS && oy > EPS)) continue;
        if (b.vis.top < a.vis.top || (b.vis.top === a.vis.top && b.vis.left < a.vis.left)) [a, b] = [b, a];
        const key = pairKey(a, b);
        const seam = attachedSeam(a, b);
        overlapped.add(key);
        if (seam) {
          recordSeam(key, seam);
          if (focusUnsafe(seam.a, seam.b, seam.gap)) focusIssue(seam.a, seam.b, key, seam.evidence.axis, seam.gap);
          continue;
        }
        const p = { pairId: key, a: a.id, b: b.id, aLabel: a.label, bLabel: b.label, aSelector: a.selector, bSelector: b.selector, axis: "2d", relation: sameRepeat(a, b) ? "repeat" : a.outer === b.outer ? (a.outer ? "nested" : "independent") : "cross", gap: r2(-Math.min(ox, oy)), overlapX: r2(ox), overlapY: r2(oy), need: null, ruleId: "surface-overlap", verdict: "overlap" };
        pairs.push(p);
        issue({ ruleId: "surface-overlap", severity: "FAIL", verdict: "overlap", pairId: key, a: a.id, b: b.id, aLabel: a.label, bLabel: b.label, overlapX: p.overlapX, overlapY: p.overlapY, message: `与 ${a.label || a.id} 重叠 ${r2(ox)} × ${r2(oy)}px：两块独立表面不能叠在一起` });
      }
    }

    const rowsOf = (kids, rectOf = (el) => el.getBoundingClientRect()) => {
      const items = kids.map((k) => {
        const { left, top, right, bottom } = rectOf(k);
        return { k, left, top, right, bottom };
      });
      items.sort((x, y) => x.top - y.top || x.left - y.left);
      const rows = [];
      for (const it of items) {
        const row = rows.find((r) => overlap1(r.top, r.bottom, it.top, it.bottom) >= Math.min(r.bottom - r.top, it.bottom - it.top) / 2);
        if (row) {
          row.items.push(it);
          row.top = Math.min(row.top, it.top);
          row.bottom = Math.max(row.bottom, it.bottom);
        } else rows.push({ items: [it], top: it.top, bottom: it.bottom });
      }
      rows.sort((x, y) => x.top - y.top);
      for (const r of rows) r.items.sort((x, y) => x.left - y.left);
      return rows;
    };
    const declarations = [];
    const declaredGaps = new Map();
    const layoutPair = (x, y, axis) => [axis, x, y].join(" | ");
    let declaredContainers = 0;
    let missingDeclaredToken = false;
    for (const cont of [root, ...root.querySelectorAll("[data-ts-gap]")]) {
      if (!cont.hasAttribute("data-ts-gap") || inOtherScope(cont) || hiddenReason(cont, opts)) continue;
      declaredContainers++;
      executedRules.add("surface-contract");
      const id = idOf(cont);
      const raw = cont.getAttribute("data-ts-gap");
      const spec = parseGap(raw);
      if (!spec) {
        issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "illegal-token", container: id, message: `data-ts-gap="${raw}" 只能取 sp-1 … sp-9（一个值，或“行 列”两个值）` });
        continue;
      }
      const rowGap = tokens[spec.row];
      const colGap = tokens[spec.column];
      if (rowGap === undefined || colGap === undefined) {
        missingDeclaredToken = true;
        issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "token-missing", container: id, message: `页面没有定义 --${rowGap === undefined ? spec.row : spec.column}` });
        continue;
      }
      const declaration = { id, raw, spec, floors: {}, measurements: [] };
      declarations.push(declaration);
      const measure = (gap, expected, x, y, axis) => {
        const measurement = { declaration, gap, expected, x, y, axis };
        declaration.measurements.push(measurement);
        return measurement;
      };
      const rows = rowsOf(layoutChildren(cont));
      for (let i = 1; i < rows.length; i++) {
        const prev = rows[i - 1];
        const cur = rows[i];
        const leading = prev.items.filter((item) => item.bottom === prev.bottom);
        const trailing = cur.items.filter((item) => item.top === cur.top);
        const measurement = measure(cur.top - prev.bottom, rowGap, leading.at(-1).k, trailing[0].k, "block");
        // Only the direct children at the measured row edges can share this interval.
        for (const x of leading) {
          for (const y of trailing) declaredGaps.set(layoutPair(idOf(x.k), idOf(y.k), "block"), { ...measurement, x: x.k, y: y.k });
        }
      }
      for (const { items } of rows) {
        for (let i = 1; i < items.length; i++) {
          const x = items[i - 1];
          const y = items[i];
          declaredGaps.set(layoutPair(idOf(x.k), idOf(y.k), "inline"), measure(y.left - x.right, colGap, x.k, y.k, "inline"));
        }
      }
    }

    // 3 adjacency: nearest neighbour above (block) and to the left (inline), within one outer surface
    const relationOf = (a, b) => (sameRepeat(a, b) ? "repeat" : a.outer ? "nested" : "independent");
    for (const axis of ["block", "inline"]) {
      for (const b of surfaces) {
        let best = null;
        for (const a of surfaces) {
          if (a === b || a.outer !== b.outer || contains(a, b) || overlapped.has(pairKey(a, b))) continue;
          if (axis === "block") {
            if (!(a.vis.top < b.vis.top && a.vis.bottom <= b.vis.top + EPS)) continue;
            const ov = overlap1(a.vis.left, a.vis.right, b.vis.left, b.vis.right);
            if (!(ov > 0 && ov >= Math.min(a.vis.right - a.vis.left, b.vis.right - b.vis.left) / 2)) continue;
            if (!best || a.vis.bottom > best.vis.bottom) best = a;
          } else {
            if (!(a.vis.left < b.vis.left && a.vis.right <= b.vis.left + EPS)) continue;
            const ov = overlap1(a.vis.top, a.vis.bottom, b.vis.top, b.vis.bottom);
            if (!(ov > 0 && ov >= Math.min(a.vis.bottom - a.vis.top, b.vis.bottom - b.vis.top) / 2)) continue;
            if (!best || a.vis.right > best.vis.right) best = a;
          }
        }
        if (!best) continue;
        const a = best;
        const gap = axis === "block" ? b.vis.top - a.vis.bottom : b.vis.left - a.vis.right;
        const key = pairKey(a, b);
        const relation = relationOf(a, b);
        const p = {
          pairId: key,
          a: a.id,
          b: b.id,
          aLabel: a.label,
          bLabel: b.label,
          axis,
          relation,
          gap: r2(gap),
          overlapX: r2(overlap1(a.vis.left, a.vis.right, b.vis.left, b.vis.right)),
          overlapY: r2(overlap1(a.vis.top, a.vis.bottom, b.vis.top, b.vis.bottom)),
          need: null,
          ruleId: axis === "block" ? "surface-gap" : "surface-inline-gap",
          verdict: "ok",
          aSelector: a.selector,
          bSelector: b.selector,
          actualGap: gap,
        };
        executedRules.add(p.ruleId);
        pairs.push(p);
        if (gap > EPS && between(a, b, axis)) {
          p.verdict = "separated";
          continue;
        }
        const unsafe = focusUnsafe(a, b, gap);
        if (unsafe) focusIssue(a, b, key, axis, gap);

        // Match the exact direct layout children, axis and measured interval before merging.
        const measurement = declaredGaps.get(layoutPair(a.id, b.id, axis));
        let declared = null;
        if (measurement?.x === a.el && measurement.y === b.el && Math.abs(measurement.gap - gap) < 1e-6) {
          const { declaration, expected } = measurement;
          const floor = gapFloor(relation, axis, tokens);
          if (floor !== null) declaration.floors[axis] = Math.max(declaration.floors[axis] || 0, floor);
          declared = judgeDeclaredGap({ gap, target: expected, floor });
          p.container = declaration.id;
          p.declaration = { target: expected, floor, ...declared };
        }
        const seam = Math.abs(gap) <= EPS ? attachedSeam(a, b) : null;
        if (seam?.evidence.axis === axis) {
          p.verdict = "attached-seam";
          recordSeam(key, seam);
          continue;
        }
        const j = judge({ gap, relation, axis, focusable: false }, tokens);
        if (declared && j.verdict !== "touching" && j.verdict !== "overlap" && declared.verdict !== "too-close") {
          p.verdict = unsafe ? "focus-unsafe" : "declared";
          p.need = unsafe ? REACH : measurement.expected;
          if (unsafe) p.ruleId = "surface-focus";
          continue;
        }
        p.need = unsafe && j.verdict === "ok" ? REACH : j.need;
        p.verdict = unsafe && j.verdict === "ok" ? "focus-unsafe" : j.verdict;
        p.ruleId = unsafe && j.verdict === "ok" ? "surface-focus" : j.rule;
        if (j.verdict !== "ok") {
          const what = relation === "repeat" ? "同一组重复项" : relation === "nested" ? "表面内部" : axis === "block" ? "页面一级的不同表面" : "并排的表面";
          const side = axis === "block" ? "上方" : "左侧";
          const msg = j.verdict === "touching"
            ? `与${side}的 ${a.label || a.id} 边框相接（间距 ${r2(gap)}px）：放进同一个布局容器，由它的 gap 提供间距`
            : `与${side}的 ${a.label || a.id} 只隔 ${r2(gap)}px，${what}至少 ${j.need}px`;
          issue({ ruleId: j.rule, severity: "FAIL", verdict: j.verdict, pairId: key, a: a.id, b: b.id, aLabel: a.label, bLabel: b.label, axis, gap: r2(gap), need: j.need, message: msg });
        }
      }
    }

    // 4 contract: compare measured layout gaps with their declared target.
    for (const { id, raw, spec, floors, measurements } of declarations) {
      for (const [axis, need] of Object.entries(floors)) {
        const expected = tokens[axis === "block" ? spec.row : spec.column];
        if (expected < need) issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "declared-below-floor", container: id, axis, expected, need, message: `声明的 ${raw} 小于该方向表面的间距下限 ${need}px` });
      }
      for (const { gap, expected, x, y, axis } of measurements) {
        if (judgeDeclaredGap({ gap, target: expected }).verdict === "gap-mismatch") {
          const token = axis === "block" ? spec.row : spec.column;
          issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "gap-mismatch", container: id, a: idOf(x), b: idOf(y), aLabel: labelOf(x), bLabel: labelOf(y), axis, gap: r2(gap), expected, message: `容器声明 ${token}（${expected}px），实际 ${r2(gap)}px` });
        }
      }
    }

    // 5 focus: visible direct row geometry of declared control lists.
    const controlPairs = [];
    const controlLists = '[data-ts-role="control-list"]';
    for (const list of [root, ...root.querySelectorAll(controlLists)]) {
      if (!list.matches(controlLists) || inOtherScope(list) || hiddenReason(list, opts)) continue;
      const visibleRows = new Map();
      for (const child of flowChildren(list)) {
        const geometry = boxes(child);
        if (!geometry.empty) visibleRows.set(child, geometry.vis);
      }
      const rows = rowsOf([...visibleRows.keys()], (el) => visibleRows.get(el));
      const container = idOf(list);
      const containerSelector = documentSelector(list);
      const check = (gap, x, y, axis) => {
        const { verdict } = judge({ gap, relation: "control" }, tokens);
        const a = nodeRecord(x.k);
        const b = nodeRecord(y.k);
        const pair = {
          pairId: [a.id, b.id].sort().join(" | "), ruleId: "surface-focus", relation: "control", verdict,
          scopeId: scope.id, axis, gap, need: REACH, container, containerSelector,
          a: a.id, b: b.id, aSelector: a.selector, bSelector: b.selector, aLabel: a.label, bLabel: b.label,
          aRect: roundedRect(visibleRows.get(x.k)), bRect: roundedRect(visibleRows.get(y.k)),
        };
        controlPairs.push(pair);
        executedRules.add("surface-focus");
        if (verdict !== "ok") {
          issue({ ...pair, severity: "FAIL", verdict: "focus-unsafe", gap: r2(gap), message: `控件列表相邻两项只隔 ${r2(gap)}px，要大于焦点环外伸的 ${REACH}px` });
        }
      };
      for (let i = 1; i < rows.length; i++) {
        const prev = rows[i - 1];
        const cur = rows[i];
        check(cur.top - prev.bottom, prev.items.findLast((item) => item.bottom === prev.bottom), cur.items.find((item) => item.top === cur.top), "block");
      }
      for (const { items } of rows) {
        for (let i = 1; i < items.length; i++) check(items[i].left - items[i - 1].right, items[i - 1], items[i], "inline");
      }
    }

    if (dispositions) {
      for (const s of surfaces) dispositions.set(s.el, null);
      for (const e of excluded) dispositions.set(e.el, e.reason);
      for (const e of unclassified) dispositions.set(e.el, e.reason);
    }

    for (const u of unclassified) {
      warn({ ruleId: "surface-classification", severity: "WARN", verdict: "unclassified", surface: u.id, label: u.label, reason: u.reason, message: `候选未分类（${u.reason}）：用 data-ts-surface 声明类型，或 data-ts-surface="none" / data-ts-role 说明它不是独立表面` });
    }

    const strip = (e) => ({ id: e.id, selector: e.selector, label: e.label, reason: e.reason, ...(e.geometry && geometryRecords(e.geometry)) });
    const byReason = {};
    for (const e of excluded) byReason[e.reason] = (byReason[e.reason] || 0) + 1;
    const res = {
      scope,
      coverage: {
        candidates: candidates.length,
        surfaces: surfaces.map((s) => ({
          id: s.id,
          selector: s.selector,
          label: s.label,
          source: s.source,
          type: s.type,
          outer: s.outer ? s.outer.id : null,
          group: s.group ? { id: s.group.id, source: s.group.source, kind: s.group.kind } : null,
          ...geometryRecords(s.geometry),
          partial: s.partial,
          focusable: s.focusable,
        })),
        excluded: excluded.map(strip),
        excludedByReason: byReason,
        unclassified: unclassified.map(strip),
        requiredMissing: [],
        pairCount: pairs.length,
        controlPairCount: controlPairs.length,
        declaredContainers,
        executedRules: [...executedRules].sort(),
      },
      pairs,
      controlPairs,
      exemptions,
      issues,
      diagnostics,
      scopes: [],
    };
    if (missingDeclaredToken) {
      res.status = "blocked";
      res.statusReason = "tokens-missing";
    } else if (issues.length) res.status = "fail";
    else if (diagnostics.length) res.status = "review";
    else res.status = surfaces.length >= 2 || declaredContainers || controlPairs.length ? "pass" : "not-applicable";
    res.scopeStatus = res.status;
    return { res, nested };
  }

  function checkRequired(res, roots, scopes, opts, dispositions) {
    const scopeFor = (el) => {
      for (let e = el; e; e = e.parentElement) if (scopes.has(e)) return scopes.get(e).scope.id;
      return res.scope.id;
    };
    const missing = (selector, reason, el) => {
      const nodeSelector = el ? documentSelector(el) : null;
      const scopeId = scopeFor(el);
      res.coverage.requiredMissing.push({ selector, reason, nodeSelector, scopeId });
      res.issues.push({
        ruleId: "surface-contract", severity: "FAIL", verdict: "required-missing",
        selector: nodeSelector || selector, nodeSelector, scopeId, label: el ? labelOf(el) : undefined,
        message: `应当参与检查的表面 ${selector} 没有参与（${reason}）`,
      });
    };
    for (const selector of new Set(opts.required)) {
      let matches;
      try {
        matches = roots.flatMap((root) => [...(root.matches(selector) ? [root] : []), ...root.querySelectorAll(selector)]);
      } catch {
        res.issues.push({ ruleId: "surface-contract", severity: "FAIL", verdict: "invalid-required", scopeId: res.scope.id, nodeSelector: null, message: `required 选择器无效：${selector}` });
        continue;
      }
      if (!matches.length) missing(selector, "not-found", null);
      for (const el of matches) {
        const reason = dispositions.get(el);
        if (reason !== null) missing(selector, reason || hiddenReason(el, opts) || "not-a-surface", el);
      }
    }
    res.coverage.executedRules = [...new Set([...res.coverage.executedRules, "surface-contract"])].sort();
    if (res.status !== "blocked") {
      if (res.issues.length) res.status = "fail";
      else if (res.status === "not-applicable") res.status = "pass";
    }
    res.scopeStatus = res.status;
  }

  function scan(options) {
    const opts = Object.assign({ root: null, mode: "strict", required: [], forceVisibilityFallback: false }, options || {});
    const head = { schemaVersion: SCHEMA_VERSION, engineVersion: ENGINE_VERSION, ruleSetVersion: RULESET_VERSION, mode: opts.mode, options: { root: opts.root, required: opts.required, forceVisibilityFallback: !!opts.forceVisibilityFallback }, constants: { eps: EPS, floorEps: FLOOR_EPS, focusReach: REACH, minWidth: MIN_W, minHeight: MIN_H } };
    const blocked = (why, msg) => Object.assign(head, {
      status: "blocked", scopeStatus: "blocked", statusReason: why,
      issues: [{ ruleId: "surface-contract", severity: "FAIL", verdict: why, nodeSelector: head.scope?.id || null, scopeId: head.scope?.id || null, message: msg }],
      diagnostics: [], pairs: [], controlPairs: [], exemptions: [], scopes: [], coverage: null,
    });
    if (opts.mode !== "strict" && opts.mode !== "fallback") return blocked("invalid-options", `mode 只能是 strict 或 fallback，收到 ${opts.mode}`);
    if (!Array.isArray(opts.required) || opts.required.some((s) => typeof s !== "string" || !s.trim())) return blocked("invalid-options", "required 必须是非空 CSS 选择器组成的数组");
    if (opts.root == null || (typeof opts.root === "string" && !opts.root.trim())) return blocked("root-required", "必须显式传入扫描根（root 选择器），不会自动退回 body");
    if (typeof opts.root !== "string") return blocked("invalid-options", "root 必须是 CSS 选择器字符串");
    let root = null;
    try {
      root = document.querySelector(opts.root);
    } catch {
      return blocked("invalid-options", `root 选择器无效：${opts.root}`);
    }
    if (!root) return blocked("root-missing", `页面上没有 ${opts.root}`);
    head.scope = scopeOf(root);
    const t = readTokens(opts.mode);
    if (t.blocking.length) return blocked("tokens-missing", `页面缺少间距 Token：${t.blocking.map((n) => "--" + n).join("、")}`);
    const portals = [];
    if (opts.root === "main") {
      for (const el of document.querySelectorAll(DIALOG)) {
        if (root.contains(el) || el.contains(root) || portals.some((portal) => portal.contains(el))) continue;
        if (visibleScope(el, opts)) portals.push(el);
      }
    }

    const dispositions = opts.required.length ? new Map() : null;
    const main = scanScope(root, opts, t.tokens, dispositions);
    const scopes = new Map([[root, main.res]]);
    const jobs = [...main.nested, ...portals].map((el) => ({ el, parent: main.res }));
    for (const job of jobs) {
      const { res, nested } = scanScope(job.el, opts, t.tokens, dispositions);
      job.res = res;
      scopes.set(job.el, res);
      job.parent.scopes.push(res);
      for (const el of nested) jobs.push({ el, parent: res });
    }
    if (dispositions) checkRequired(main.res, [root, ...portals], scopes, opts, dispositions);
    const order = ["not-applicable", "pass", "review", "fail", "blocked"];
    for (let i = jobs.length - 1; i >= 0; i--) {
      const { res, parent } = jobs[i];
      if (order.indexOf(res.status) > order.indexOf(parent.status)) {
        parent.status = res.status;
        if (res.statusReason) parent.statusReason = res.statusReason;
      }
    }
    return Object.assign(head, { tokens: t.tokens, tokensMissing: t.missing }, main.res);
  }

  // Comparable form for the shared contract: ids replaced by labels, numbers rounded, stable order.
  function normalize(result) {
    const round = (n) => (typeof n === "number" ? Math.round(n * 10) / 10 : n);
    const one = (r) => {
      if (!r.coverage) return { status: r.status, statusReason: r.statusReason || null, issues: (r.issues || []).map((i) => i.ruleId + ":" + i.verdict) };
      const lab = new Map(r.coverage.surfaces.map((s) => [s.id, s.label]));
      const L = (id) => (lab.has(id) ? lab.get(id) : id);
      const sortBy = (arr, f) => arr.slice().sort((x, y) => (f(x) < f(y) ? -1 : f(x) > f(y) ? 1 : 0));
      return {
        status: r.status,
        surfaces: sortBy(r.coverage.surfaces.map((s) => ({ label: s.label, source: s.source, type: s.type, group: s.group ? s.group.kind : null })), (s) => s.label + s.source),
        excluded: sortBy(r.coverage.excluded.map((e) => ({ label: e.label, reason: e.reason })), (e) => e.label + e.reason),
        unclassified: sortBy(r.coverage.unclassified.map((e) => ({ label: e.label, reason: e.reason })), (e) => e.label + e.reason),
        pairs: sortBy(r.pairs.map((p) => ({ a: L(p.a), b: L(p.b), axis: p.axis, relation: p.relation, gap: round(p.gap), need: p.need, verdict: p.verdict })), (p) => p.axis + p.a + p.b),
        issues: sortBy(r.issues.map((i) => ({ ruleId: i.ruleId, verdict: i.verdict, a: i.aLabel !== undefined ? i.aLabel : i.a ? L(i.a) : null, b: i.bLabel !== undefined ? i.bLabel : i.b ? L(i.b) : null })), (i) => i.ruleId + i.verdict + i.a + i.b),
        diagnostics: sortBy(r.diagnostics.map((d) => ({ ruleId: d.ruleId, verdict: d.verdict, label: d.label || null, reason: d.reason || null })), (d) => d.ruleId + d.verdict + d.label),
        scopes: r.scopes.map(one),
      };
    };
    return Object.assign({ mode: result.mode }, one(result));
  }

  const api = {
    schemaVersion: SCHEMA_VERSION,
    engineVersion: ENGINE_VERSION,
    ruleSetVersion: RULESET_VERSION,
    constants: { eps: EPS, floorEps: FLOOR_EPS, focusReach: REACH, ringWidth: RING_WIDTH, ringOffset: RING_OFFSET, minWidth: MIN_W, minHeight: MIN_H, surfaceTypes: SURFACE_TYPES, roles: ROLES },
    scan,
    judge,
    judgeDeclaredGap,
    normalize,
    colorAlpha,
  };
  globalThis.TightSurfaceSurfaceEngine = api;
  return ENGINE_VERSION;
})();
