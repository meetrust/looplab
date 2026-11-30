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

  const SCHEMA_VERSION = 1;
  const ENGINE_VERSION = "1.0.0";
  const RULESET_VERSION = "1";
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
  const SCOPE = '[role="dialog"], [role="alertdialog"], [data-ts-scope]';
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "BR", "WBR", "LINK", "META", "HEAD", "TITLE"]);
  const REPLACED = "img, svg, canvas, video, iframe, object, embed, input, select, textarea, progress, meter";
  const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

  const CS = (el) => getComputedStyle(el);
  const num = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };
  const r2 = (n) => Math.round(n * 100) / 100;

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
  function boxes(el) {
    const sx = window.scrollX;
    const sy = window.scrollY;
    const b = el.getBoundingClientRect();
    const raw = { left: b.left + sx, top: b.top + sy, right: b.right + sx, bottom: b.bottom + sy };
    const vis = { ...raw };
    let clipper = null;
    let pos = CS(el).position;
    let escaping = pos === "absolute" || pos === "fixed";
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const c = CS(a);
      if (escaping) {
        // an absolutely positioned box is only clipped from its containing block outwards
        if (pos === "fixed") break;
        if (c.position === "static" && c.transform === "none" && !/paint|layout|strict|content/.test(c.contain)) continue;
        escaping = false;
      }
      const paint = /paint|strict|content/.test(c.contain);
      const hx = paint || c.overflowX === "hidden" || c.overflowX === "clip";
      const hy = paint || c.overflowY === "hidden" || c.overflowY === "clip";
      if (hx || hy) {
        const ab = a.getBoundingClientRect();
        const before = vis.left + "," + vis.top + "," + vis.right + "," + vis.bottom;
        if (hx) {
          vis.left = Math.max(vis.left, ab.left + sx + num(c.borderLeftWidth));
          vis.right = Math.min(vis.right, ab.right + sx - num(c.borderRightWidth));
        }
        if (hy) {
          vis.top = Math.max(vis.top, ab.top + sy + num(c.borderTopWidth));
          vis.bottom = Math.min(vis.bottom, ab.bottom + sy - num(c.borderBottomWidth));
        }
        if (!clipper && before !== vis.left + "," + vis.top + "," + vis.right + "," + vis.bottom) clipper = a;
      }
      if (c.position === "absolute" || c.position === "fixed") {
        pos = c.position;
        escaping = true;
      }
    }
    const empty = vis.right - vis.left <= 0 || vis.bottom - vis.top <= 0;
    const partial = !empty && (vis.left !== raw.left || vis.top !== raw.top || vis.right !== raw.right || vis.bottom !== raw.bottom);
    return { raw, vis, empty, partial, clipper };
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

  function borderEvidence(c) {
    const side = (s) => {
      const w = num(c["border" + s + "Width"]);
      const style = c["border" + s + "Style"];
      if (!(w > 0) || style === "none" || style === "hidden") return false;
      const a = colorAlpha(c["border" + s + "Color"]);
      return a === null ? null : a > 0;
    };
    const ev = { top: side("Top"), bottom: side("Bottom"), left: side("Left"), right: side("Right") };
    ev.unknown = Object.values(ev).some((v) => v === null);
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
  function judge(input, tokensIn) {
    const tokens = tokensIn || FALLBACK_TOKENS;
    const { gap, relation, axis, focusable } = input;
    if (relation === "control") {
      if (gap < -EPS) return { verdict: "overlap", need: REACH, rule: "surface-focus" };
      return gap > REACH ? { verdict: "ok", need: REACH, rule: "surface-focus" } : { verdict: "focus-unsafe", need: REACH, rule: "surface-focus" };
    }
    let need = null;
    if (relation === "repeat" || relation === "nested") need = tokens["sp-2"];
    else if (relation === "independent" && axis === "block") need = tokens["sp-5"];
    if (gap < -EPS) return { verdict: "overlap", need, rule: axis === "inline" ? "surface-inline-gap" : "surface-gap" };
    if (Math.abs(gap) <= EPS) return { verdict: "touching", need, rule: axis === "inline" ? "surface-inline-gap" : "surface-gap" };
    if (need !== null && gap < need - FLOOR_EPS) return { verdict: "too-close", need, rule: axis === "inline" ? "surface-inline-gap" : "surface-gap" };
    if (focusable && !(gap > REACH)) return { verdict: "focus-unsafe", need: REACH, rule: "surface-focus" };
    return { verdict: "ok", need, rule: axis === "inline" ? "surface-inline-gap" : "surface-gap" };
  }

  function parseGap(value) {
    const names = value.trim().split(/\s+/).filter(Boolean);
    if (names.length < 1 || names.length > 2 || !names.every((n) => SPACE_TOKENS.includes(n))) return null;
    return { row: names[0], column: names[1] || names[0] };
  }

  // ---- one scope
  function scanScope(root, opts, tokens, depth, selfPath) {
    const issues = [];
    const diagnostics = [];
    const candidates = [];
    const surfaces = [];
    const excluded = [];
    const unclassified = [];
    const nested = [];
    const byEl = new Map();
    const idOf = (el) => pathOf(el, root);
    const issue = (o) => issues.push(o);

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
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let el = walker.nextNode(); el; el = walker.nextNode()) {
      if (SKIP_TAGS.has(el.tagName)) continue;
      if (el.closest("svg") && el.tagName.toLowerCase() !== "svg") continue;
      const scopeEl = inOtherScope(el);
      if (scopeEl) {
        if (scopeEl === el && !hiddenReason(el, opts)) nested.push(el);
        continue;
      }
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
      const entry = { el, id: idOf(el), label: labelOf(el) };
      candidates.push(entry);
      const exclude = (reason) => {
        entry.reason = reason;
        excluded.push(entry);
      };
      const conflict = (what) =>
        diagnostics.push({ ruleId: "surface-classification", severity: "WARN", verdict: "conflict", surface: entry.id, label: entry.label, message: what });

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
      const controlRow = el.closest('[data-ts-role="control-list"] > *');
      const ctrl = el.matches(CONTROL) || !!(el.parentElement && el.parentElement.closest(CONTROL)) || el.matches(TS_CONTROL);
      let reason = null;
      if (role === "chip" || role === "control" || role === "decoration" || role === "marks") reason = "role-" + role;
      else if (role === "control-list") reason = "role-control-list";
      else if (marks && root.contains(marks)) reason = "chart-mark";
      else if (controlRow && root.contains(controlRow)) reason = "control-row";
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
      const g = boxes(el);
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
        label: entry.label,
        source,
        type: declared !== null ? declared : null,
        raw: g.raw,
        vis: g.vis,
        partial: g.partial,
        focusable: el.matches(FOCUSABLE),
      };
      const geo = unsupportedGeometry(el, root);
      if (geo) diagnostics.push({ ruleId: "surface-classification", severity: "WARN", verdict: "unsupported-geometry", surface: s.id, label: s.label, message: `${geo}：按边框盒近似测量` });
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
    for (const s of surfaces) {
      s.outer = outerOf(s.el);
      const outerEl = s.outer ? s.outer.el : root;
      s.group = null;
      const g = s.el.parentElement && s.el.parentElement.closest("[data-ts-repeat-group]");
      const li = s.el.closest("li");
      const list = li && li.parentElement && /^(UL|OL)$/.test(li.parentElement.tagName) ? li.parentElement : null;
      const candidatesOwners = [];
      if (g && (g === outerEl || outerEl.contains(g)) && !surfaceBetween(s.el, g)) candidatesOwners.push({ owner: g, source: "declared" });
      if (list && (list === outerEl || outerEl.contains(list)) && !surfaceBetween(s.el, list)) candidatesOwners.push({ owner: list, source: "list" });
      candidatesOwners.sort((a, b) => (a.owner.contains(b.owner) ? 1 : b.owner.contains(a.owner) ? -1 : 0));
      const own = candidatesOwners[0];
      if (own) {
        const kind = own.source === "declared" ? s.type : s.type || "list-item";
        if (kind === null) {
          diagnostics.push({ ruleId: "surface-contract", severity: "WARN", verdict: "untyped-repeat-member", surface: s.id, label: s.label, message: "data-ts-repeat-group 的成员需要 data-ts-surface 类型，未声明时按独立表面判定" });
        } else s.group = { owner: own.owner, source: own.source, kind, id: idOf(own.owner) };
      }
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
        const b = range.getBoundingClientRect();
        if (b.width > 0 && b.height > 0) contentBoxes.push({ node: t, left: b.left + scrollX, top: b.top + scrollY, right: b.right + scrollX, bottom: b.bottom + scrollY });
      }
      for (const el of root.querySelectorAll(REPLACED)) {
        if (inOtherScope(el) || hiddenReason(el, opts)) continue;
        const b = el.getBoundingClientRect();
        if (b.width > 0 && b.height > 0) contentBoxes.push({ node: el, left: b.left + scrollX, top: b.top + scrollY, right: b.right + scrollX, bottom: b.bottom + scrollY });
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

    // the container whose direct children separate a and b, when it declares a valid data-ts-gap
    const declaredOwner = (x, y) => {
      let lca = x.parentElement;
      while (lca && !lca.contains(y)) lca = lca.parentElement;
      if (!lca || !lca.hasAttribute("data-ts-gap") || !root.contains(lca) && lca !== root) return null;
      const spec = parseGap(lca.getAttribute("data-ts-gap"));
      if (!spec || tokens[spec.row] === undefined) return null;
      return { id: idOf(lca), expected: tokens[spec.row] };
    };
    const pairs = [];
    const pairKey = (a, b) => [a.id, b.id].sort().join(" | ");
    const overlapped = new Set();
    const attachedSeam = (a, b, small) => {
      const ca = a.el.parentElement;
      if (!ca || ca !== b.el.parentElement || !ca.hasAttribute("data-surface-attached")) return false;
      const bw = Math.max(num(CS(a.el).borderBottomWidth), num(CS(a.el).borderRightWidth), num(CS(b.el).borderTopWidth), num(CS(b.el).borderLeftWidth));
      return small <= bw + 0.01;
    };
    const exemptions = [];

    // 2 overlap: every pair of non-nested surfaces, on both axes
    for (let i = 0; i < surfaces.length; i++) {
      for (let j = i + 1; j < surfaces.length; j++) {
        let a = surfaces[i];
        let b = surfaces[j];
        if (contains(a, b)) continue;
        const ox = overlap1(a.vis.left, a.vis.right, b.vis.left, b.vis.right);
        const oy = overlap1(a.vis.top, a.vis.bottom, b.vis.top, b.vis.bottom);
        if (!(ox > EPS && oy > EPS)) continue;
        if (b.vis.top < a.vis.top || (b.vis.top === a.vis.top && b.vis.left < a.vis.left)) [a, b] = [b, a];
        const key = pairKey(a, b);
        if (attachedSeam(a, b, Math.min(ox, oy))) {
          exemptions.push({ pairId: key, a: a.id, b: b.id, kind: "attached-seam", overlap: r2(Math.min(ox, oy)) });
          continue;
        }
        overlapped.add(key);
        const p = { pairId: key, a: a.id, b: b.id, aLabel: a.label, bLabel: b.label, axis: "2d", relation: sameRepeat(a, b) ? "repeat" : a.outer === b.outer ? (a.outer ? "nested" : "independent") : "cross", gap: r2(-Math.min(ox, oy)), overlapX: r2(ox), overlapY: r2(oy), need: null, ruleId: "surface-overlap", verdict: "overlap" };
        pairs.push(p);
        issue({ ruleId: "surface-overlap", severity: "FAIL", verdict: "overlap", pairId: key, a: a.id, b: b.id, aLabel: a.label, bLabel: b.label, overlapX: p.overlapX, overlapY: p.overlapY, message: `与 ${a.label || a.id} 重叠 ${r2(ox)} × ${r2(oy)}px：两块独立表面不能叠在一起` });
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
        };
        if (Math.abs(gap) <= EPS && attachedSeam(a, b, Math.max(0, -gap))) {
          p.verdict = "attached-seam";
          exemptions.push({ pairId: key, a: a.id, b: b.id, kind: "attached-seam", gap: r2(gap) });
          pairs.push(p);
          continue;
        }
        if (gap > EPS && between(a, b, axis)) {
          p.verdict = "separated";
          pairs.push(p);
          continue;
        }
        // spaced by a container that declares data-ts-gap: its target (±EPS) and floor are checked once, in stage 4,
        // so one geometric fault is never counted twice (a touching pair there is reported as gap-mismatch)
        const owner = declaredOwner(a.el, b.el);
        if (owner) {
          p.verdict = "declared";
          p.need = owner.expected;
          p.container = owner.id;
          pairs.push(p);
          continue;
        }
        const j = judge({ gap, relation, axis, focusable: a.focusable || b.focusable }, tokens);
        p.need = j.need;
        p.verdict = j.verdict;
        p.ruleId = j.rule;
        pairs.push(p);
        if (j.verdict !== "ok") {
          const what = relation === "repeat" ? "同一组重复项" : relation === "nested" ? "表面内部" : axis === "block" ? "页面一级的不同表面" : "并排的表面";
          const msg =
            j.verdict === "touching"
              ? `与${axis === "block" ? "上方" : "左侧"}的 ${a.label || a.id} 边框相接（间距 ${r2(gap)}px）：放进同一个布局容器，由它的 gap 提供间距`
              : j.verdict === "focus-unsafe"
                ? `与 ${a.label || a.id} 只隔 ${r2(gap)}px，可聚焦表面之间要大于焦点环外伸的 ${REACH}px`
                : `与${axis === "block" ? "上方" : "左侧"}的 ${a.label || a.id} 只隔 ${r2(gap)}px，${what}至少 ${j.need}px`;
          issue({ ruleId: j.rule, severity: "FAIL", verdict: j.verdict, pairId: key, a: a.id, b: b.id, aLabel: a.label, bLabel: b.label, gap: r2(gap), need: j.need, message: msg });
        }
      }
    }

    // 4 contract: containers that declare data-ts-gap
    const flowChildren = (c) =>
      [...c.children].filter((k) => {
        if (SKIP_TAGS.has(k.tagName) || hiddenReason(k, opts)) return false;
        const p = CS(k).position;
        if (p === "absolute" || p === "fixed") return false;
        const b = k.getBoundingClientRect();
        return b.width > 0 && b.height > 0;
      });
    const rowsOf = (kids) => {
      const items = kids.map((k) => {
        const b = k.getBoundingClientRect();
        return { k, left: b.left, top: b.top, right: b.right, bottom: b.bottom };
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
    let declaredContainers = 0;
    for (const cont of [root, ...root.querySelectorAll("[data-ts-gap]")]) {
      if (!cont.hasAttribute("data-ts-gap") || inOtherScope(cont) || hiddenReason(cont, opts)) continue;
      declaredContainers++;
      const cid = idOf(cont);
      const raw = cont.getAttribute("data-ts-gap");
      const gapSpec = parseGap(raw);
      if (!gapSpec) {
        issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "illegal-token", container: cid, message: `data-ts-gap="${raw}" 只能取 sp-1 … sp-9（一个值，或“行 列”两个值）` });
        continue;
      }
      const rowGap = tokens[gapSpec.row];
      const colGap = tokens[gapSpec.column];
      if (rowGap === undefined || colGap === undefined) {
        issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "token-missing", container: cid, message: `页面没有定义 --${rowGap === undefined ? gapSpec.row : gapSpec.column}` });
        continue;
      }
      // floor of what the container spaces: repeat items of one group need sp-2, different surfaces need sp-5
      const members = surfaces.filter((s) => cont.contains(s.el) && s.el !== cont && (s.outer === null || !cont.contains(s.outer.el) || s.outer.el === cont));
      const isRepeat = cont.hasAttribute("data-ts-repeat-group") || /^(UL|OL)$/.test(cont.tagName);
      if (members.length >= 2) {
        const floorName = isRepeat && members.every((m) => m.group && m.group.owner === cont) ? "sp-2" : "sp-5";
        if (Math.min(rowGap, colGap) < tokens[floorName]) {
          issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "declared-below-floor", container: cid, expected: Math.min(rowGap, colGap), need: tokens[floorName], message: `声明的 ${raw} 小于它所分隔内容的下限 ${floorName}（${isRepeat ? "重复项" : "不同表面"}）` });
        }
      }
      const rows = rowsOf(flowChildren(cont));
      const check = (gap, expected, x, y, axis) => {
        if (Math.abs(gap - expected) > EPS) {
          issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "gap-mismatch", container: cid, a: idOf(x.k), b: idOf(y.k), aLabel: labelOf(x.k), bLabel: labelOf(y.k), axis, gap: r2(gap), expected, message: `容器声明 ${axis === "block" ? gapSpec.row : gapSpec.column}（${expected}px），实际 ${r2(gap)}px` });
        }
      };
      for (let i = 1; i < rows.length; i++) {
        const prev = rows[i - 1];
        const cur = rows[i];
        check(cur.top - prev.bottom, rowGap, prev.items[prev.items.length - 1], cur.items[0], "block");
      }
      for (const r of rows) for (let i = 1; i < r.items.length; i++) check(r.items[i].left - r.items[i - 1].right, colGap, r.items[i - 1], r.items[i], "inline");
    }

    // 5 focus: items of a declared control list
    for (const list of root.querySelectorAll('[data-ts-role="control-list"]')) {
      if (inOtherScope(list) || hiddenReason(list, opts)) continue;
      const rows = rowsOf(flowChildren(list));
      const check = (gap, x, y) => {
        if (judge({ gap, relation: "control" }, tokens).verdict !== "ok") {
          issue({ ruleId: "surface-focus", severity: "FAIL", verdict: "focus-unsafe", container: idOf(list), a: idOf(x.k), b: idOf(y.k), aLabel: labelOf(x.k), bLabel: labelOf(y.k), gap: r2(gap), need: REACH, message: `控件列表相邻两项只隔 ${r2(gap)}px，要大于焦点环外伸的 ${REACH}px` });
        }
      };
      for (let i = 1; i < rows.length; i++) check(rows[i].top - rows[i - 1].bottom, rows[i - 1].items[rows[i - 1].items.length - 1], rows[i].items[0]);
      for (const r of rows) for (let i = 1; i < r.items.length; i++) check(r.items[i].left - r.items[i - 1].right, r.items[i - 1], r.items[i]);
    }

    // required surfaces
    const requiredMissing = [];
    for (const sel of opts.required || []) {
      let els = [];
      try {
        els = [...root.querySelectorAll(sel)];
      } catch {
        issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "invalid-required", message: `required 选择器无效：${sel}` });
        continue;
      }
      if (els.some((e) => byEl.has(e))) continue;
      const ex = els.map((e) => excluded.find((x) => x.el === e) || unclassified.find((x) => x.el === e)).find(Boolean);
      const why = els.length === 0 ? "not-found" : ex ? ex.reason : "not-a-surface";
      requiredMissing.push({ selector: sel, reason: why });
      issue({ ruleId: "surface-contract", severity: "FAIL", verdict: "required-missing", selector: sel, message: `应当参与检查的表面 ${sel} 没有参与（${why}）` });
    }

    for (const u of unclassified) {
      diagnostics.push({ ruleId: "surface-classification", severity: "WARN", verdict: "unclassified", surface: u.id, label: u.label, reason: u.reason, message: `候选未分类（${u.reason}）：用 data-ts-surface 声明类型，或 data-ts-surface="none" / data-ts-role 说明它不是独立表面` });
    }

    // a nested scope's id is its selector from the outer scan root, so an adapter can locate it; ids inside it stay relative to it
    const scopes = depth < 4 ? nested.map((n) => scanScope(n, opts, tokens, depth + 1, selfPath + " > " + idOf(n))) : [];
    const strip = (e) => ({ id: e.id, label: e.label, reason: e.reason });
    const byReason = {};
    for (const e of excluded) byReason[e.reason] = (byReason[e.reason] || 0) + 1;
    const res = {
      scope: { id: selfPath, tag: root.tagName.toLowerCase(), role: root.getAttribute("role") },
      coverage: {
        candidates: candidates.length,
        surfaces: surfaces.map((s) => ({
          id: s.id,
          label: s.label,
          source: s.source,
          type: s.type,
          outer: s.outer ? s.outer.id : null,
          group: s.group ? { id: s.group.id, source: s.group.source, kind: s.group.kind } : null,
          rect: { left: r2(s.vis.left), top: r2(s.vis.top), right: r2(s.vis.right), bottom: r2(s.vis.bottom) },
          partial: s.partial,
          focusable: s.focusable,
        })),
        excluded: excluded.map(strip),
        excludedByReason: byReason,
        unclassified: unclassified.map(strip),
        requiredMissing,
        pairCount: pairs.length,
        declaredContainers,
      },
      pairs,
      exemptions,
      issues,
      diagnostics,
      scopes,
    };
    res.status = issues.length ? "fail" : diagnostics.length ? "review" : surfaces.length < 2 && !declaredContainers && !(opts.required || []).length ? "not-applicable" : "pass";
    for (const sc of scopes) {
      const order = ["pass", "not-applicable", "review", "fail", "blocked"];
      if (order.indexOf(sc.status) > order.indexOf(res.status) && sc.status !== "not-applicable") res.status = sc.status;
    }
    return res;
  }

  function scan(options) {
    const opts = Object.assign({ root: null, mode: "strict", required: [], forceVisibilityFallback: false }, options || {});
    const head = { schemaVersion: SCHEMA_VERSION, engineVersion: ENGINE_VERSION, ruleSetVersion: RULESET_VERSION, mode: opts.mode, options: { root: opts.root, required: opts.required, forceVisibilityFallback: !!opts.forceVisibilityFallback }, constants: { eps: EPS, floorEps: FLOOR_EPS, focusReach: REACH, minWidth: MIN_W, minHeight: MIN_H } };
    const blocked = (why, msg) => Object.assign(head, { status: "blocked", statusReason: why, issues: [{ ruleId: "surface-contract", severity: "FAIL", verdict: why, message: msg }], diagnostics: [], pairs: [], scopes: [], coverage: null });
    if (opts.mode !== "strict" && opts.mode !== "fallback") return blocked("invalid-options", `mode 只能是 strict 或 fallback，收到 ${opts.mode}`);
    if (!opts.root || typeof opts.root !== "string") return blocked("root-required", "必须显式传入扫描根（root 选择器），不会自动退回 body");
    let root = null;
    try {
      root = document.querySelector(opts.root);
    } catch {
      return blocked("invalid-options", `root 选择器无效：${opts.root}`);
    }
    if (!root) return blocked("root-missing", `页面上没有 ${opts.root}`);
    const t = readTokens(opts.mode);
    if (t.blocking.length) return blocked("tokens-missing", `页面缺少间距 Token：${t.blocking.map((n) => "--" + n).join("、")}`);
    const res = scanScope(root, opts, t.tokens, 0, opts.root);
    return Object.assign(head, { tokens: t.tokens, tokensMissing: t.missing }, res);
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
    normalize,
    colorAlpha,
  };
  globalThis.TightSurfaceSurfaceEngine = api;
  return ENGINE_VERSION;
})();
