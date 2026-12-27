// W28 the controller map, W29 the Home button, W30 the kit picture everywhere (docs/design-W28 … W30).
// The drawings are Inlay's device kit (public/kit, copied from Android Inlay, never edited): this file only measures
// where each button is, then adds what sits around the picture: labels, the one accent line, the changed dot, the amber
// ring for heavy jobs and the 45 % rest with no controller. Nothing is placed by hand.

import tokens from "../design/tokens.json";
import { SMOOTH } from "./outlines";

declare function kitControllerGuide(style: string, on: Record<string, number>, w: number, glyph?: string): string;
declare const PREMIUM_DEFS: string;

export type KitStyle = "xbox" | "ps" | "switch";
/// Badge style (badges.ts) to the kit's own name.
export const kitStyle = (s: string): KitStyle => (s === "playstation" ? "ps" : s === "switch" ? "switch" : "xbox");

/// Inlay's button names to the kit's (the kit is positional: its A is the bottom face button in every style).
const KIT_ID: Record<string, string> = { View: "SELECT", Menu: "START", L3: "LS", R3: "RS", LeftStick: "LS", RightStick: "RS", Up: "Dup", Down: "Ddown", Left: "Dleft", Right: "Dright", Xbox: "Guide", Dpad: "D" };
const kid = (b: string) => KIT_ID[b] ?? b;
const KIT_ACCENT = new RegExp(tokens.color.accentDefault, "gi"); // the kit draws its lit parts in Inlay's default colour
const ready = () => typeof kitControllerGuide === "function";

/// One button's spot, in fractions of the picture's width (so it scales with any width): centre, radius and half sizes.
type Spot = { x: number; y: number; r: number; w: number; h: number };
/// `ink`: the drawing's own outline [left, top, right, bottom], fractions of the width (the picture's box has room round it).
type Spots = { at: Record<string, Spot>; h: number; ink?: number[] };
const spots: Partial<Record<KitStyle, Spots>> = {};
let defs = false;

const IDS = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "LS", "RS", "Dup", "Ddown", "Dleft", "Dright", "START", "SELECT", "Guide"];
/// Buttons measured so far, per style (warm() fills these in idle time; measure() finishes whatever is left).
const part: Partial<Record<KitStyle, Spots>> = {};

/// Lights one button on a 657 px drawing and measures its accent shapes (W28 §1: nothing hand-placed).
function measureOne(style: KitStyle, id: string) {
  const p = (part[style] ??= { at: {}, h: 0.7 });
  if (!defs) { document.body.insertAdjacentHTML("beforeend", PREMIUM_DEFS); defs = true; }
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:-9999px;top:0;width:657px";
  document.body.append(box);
  box.innerHTML = kitControllerGuide(style, { [id]: 1 }, 657, "house");
  const svg = box.firstElementChild as SVGSVGElement, R = svg.getBoundingClientRect();
  p.h = R.height / R.width;
  if (!p.ink) {
    let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
    svg.querySelectorAll("path, circle, ellipse, rect, line, polyline, polygon, text").forEach((e) => {
      const q = e.getBoundingClientRect();
      if (!q.width && !q.height) return; // defs, masks
      a = Math.min(a, q.left); b = Math.min(b, q.top); c = Math.max(c, q.right); d = Math.max(d, q.bottom);
    });
    if (c > a) p.ink = [(a - R.left) / R.width, (b - R.top) / R.width, (c - R.left) / R.width, (d - R.top) / R.width];
  }
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  svg.querySelectorAll("[fill]").forEach((e) => {
    if ((e.getAttribute("fill") ?? "").toLowerCase() !== tokens.color.accentDefault.toLowerCase()) return;
    const b = e.getBoundingClientRect();
    if (!b.width) return;
    x0 = Math.min(x0, b.left); y0 = Math.min(y0, b.top); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom);
  });
  if (x1 > x0) p.at[id] = { x: ((x0 + x1) / 2 - R.left) / R.width, y: ((y0 + y1) / 2 - R.top) / R.width, r: Math.max(x1 - x0, y1 - y0) / 2 / R.width, w: (x1 - x0) / 2 / R.width, h: (y1 - y0) / 2 / R.width };
  box.remove();
}

/// Measures the kit in idle time, one button per idle moment, so the first map, preview or picture draws at once
/// (measuring all 17 in one go dropped ~30 ms, 7–8 frames, on the first switch to Buttons; W32 capture, 8 Dec 2026).
export function warm(style: KitStyle) {
  if (!ready() || spots[style]) return;
  const id = IDS.find((i) => !done.has(`${style}:${i}`));
  if (!id) return void measure(style); // all measured: put the spots together (no drawing left)
  requestIdleCallback(() => { if (!done.has(`${style}:${id}`)) { measureOne(style, id); done.add(`${style}:${id}`); } warm(style); });
}
const done = new Set<string>(); // measured, lit or not (a style without some button has no spot for it)

function measure(style: KitStyle) {
  if (spots[style]) return spots[style]!;
  for (const id of IDS) if (!done.has(`${style}:${id}`)) { measureOne(style, id); done.add(`${style}:${id}`); }
  const { at, h, ink } = part[style]!;
  const d = ["Dup", "Ddown", "Dleft", "Dright"].map((k) => at[k]).filter(Boolean);
  if (d.length) {
    const x0 = Math.min(...d.map((s) => s.x - s.w)), x1 = Math.max(...d.map((s) => s.x + s.w)), y0 = Math.min(...d.map((s) => s.y - s.h)), y1 = Math.max(...d.map((s) => s.y + s.h));
    at.D = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2, w: (x1 - x0) / 2, h: (y1 - y0) / 2 };
  }
  return (spots[style] = { at, h, ink });
}

const accent = () => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || tokens.color.accentDefault;
// ---- W41: two rules for every controller picture (Emre, 27 Dec 2026) ----
/// 1. Bumpers and triggers show only where a picture uses them. `show`: the ones this picture uses ("all": a map, or the
///    button test, where every button counts). A trigger alone sits down on the body, where its bumper would be.
/// 2. Everything on a button is centred by its real ink, never by the font's box: letters by their measured outline, the
///    house by its drawn box, its line in step with its button. checkCentred() reports anything over CENTRE_TOL.
const SHOULDERS = ["LT", "LB", "RT", "RB"];
const NAME_ID: Record<string, string> = { LT: "LT", L2: "LT", ZL: "LT", LB: "LB", L1: "LB", L: "LB", RT: "RT", R2: "RT", ZR: "RT", RB: "RB", R1: "RB", R: "RB" };
const boxOf = (e: Element) => (e as SVGGraphicsElement).getBBox();
let pen: CanvasRenderingContext2D | null = null;
/// A letter's ink at size 100: its left edge from the pen, its width, its height above the line, below it.
const inkOf = (t: string) => {
  pen ??= document.createElement("canvas").getContext("2d")!;
  pen.font = `700 100px "Atkinson Next"`;
  const m = pen.measureText(t);
  return { x: -m.actualBoundingBoxLeft / 100, w: (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / 100, a: m.actualBoundingBoxAscent / 100, d: m.actualBoundingBoxDescent / 100 };
};
const tidied = new Map<string, { svg: string; h: number }>();
/// The kit's drawing with both rules applied. `crop`: cut to the drawing itself, `width` is then the body's own width.
function tidy(style: KitStyle, on: Record<string, number>, width: number, show: string[] | "all", crop: boolean): { svg: string; h: number } {
  const ready2 = document.fonts.check(`700 20px "Atkinson Next"`), key = [style, Object.keys(on).sort().join("+"), width, show === "all" ? show : [...show].sort().join("+"), crop].join("|"), was = tidied.get(key);
  if (was) return was;
  if (!defs) { document.body.insertAdjacentHTML("beforeend", PREMIUM_DEFS); defs = true; }
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-9999px;top:0";
  document.body.append(host);
  // Cropped: the frame's width that gives the body exactly `width`.
  const W = crop ? Math.round(width / bodyShare(style)) : Math.round(width), f = 657 / W;
  host.innerHTML = kitControllerGuide(style, on, W, "house");
  const svg = host.firstElementChild as SVGSVGElement, seen = (e: Element) => !e.closest("mask, defs, clipPath");
  const texts = [...svg.querySelectorAll("text")].filter(seen), shapes = [...svg.querySelectorAll("circle, rect")].filter(seen);
  const near = (b: DOMRect) => shapes.map((e) => ({ e, q: boxOf(e) })).filter(({ q }) => q.width > 20)
    .sort((m, n) => Math.hypot(m.q.x + m.q.width / 2 - b.x - b.width / 2, m.q.y + m.q.height / 2 - b.y - b.height / 2) - Math.hypot(n.q.x + n.q.width / 2 - b.x - b.width / 2, n.q.y + n.q.height / 2 - b.y - b.height / 2))[0];
  if (SMOOTH[style]) outlineOf(svg).setAttribute("d", SMOOTH[style]);
  // Rule 1: each shoulder key is its rects (and their masks) and its name.
  const keys: Record<string, { q: DOMRect; els: Element[] }> = {};
  for (const t of texts) {
    const id = NAME_ID[t.textContent ?? ""], n = near(boxOf(t));
    if (!id || !n || n.e.tagName !== "rect") continue;
    const same = (e: Element) => { const q = boxOf(e); return Math.abs(q.x - n.q.x) < 0.5 && Math.abs(q.y - n.q.y) < 0.5 && Math.abs(q.width - n.q.width) < 0.5; };
    const rects = [...svg.querySelectorAll("rect")].filter((e) => !e.closest("defs, clipPath") && same(e));
    keys[id] = { q: n.q, els: [...rects, t] };
  }
  if (show !== "all") {
    for (const s of ["L", "R"]) {
      const T = keys[`${s}T`], Bk = keys[`${s}B`];
      if (T && Bk && show.includes(`${s}T`) && !show.includes(`${s}B`)) {
        const drop = Bk.q.y + Bk.q.height - T.q.y - T.q.height;
        T.els.forEach((e) => e.setAttribute("y", String(Number(e.getAttribute("y")) + drop)));
        T.q = new DOMRect(T.q.x, T.q.y + drop, T.q.width, T.q.height);
      }
    }
    for (const id of SHOULDERS) if (!show.includes(id)) { keys[id]?.els.forEach((e) => (e.closest("mask") ?? e).remove()); delete keys[id]; }
  }
  // W42: bumpers grow to 40 tall, so all four shoulder names have one size.
  for (const id of ["LB", "RB"]) {
    const k = keys[id], grow = k ? (BUMPER - k.q.height) / 2 : 0;
    if (!k || grow <= 0) continue;
    k.els.forEach((e) => { if (e.tagName === "rect") { e.setAttribute("y", String(Number(e.getAttribute("y")) - grow)); e.setAttribute("height", String(BUMPER)); e.setAttribute("rx", String(BUMPER / 2)); } });
    k.q = new DOMRect(k.q.x, k.q.y - grow, k.q.width, BUMPER);
  }
  // One colour for each button everywhere: the drawing's letters take the button hints' own, brighter ones.
  if (style === "xbox") for (const t of texts) { const n = t.textContent as "A", c = tokens.color.face.xbox[n]; if (c && t.getAttribute("fill")?.toLowerCase() === c.toLowerCase()) t.setAttribute("fill", { A: tokens.badge.xboxA, B: tokens.badge.xboxB, X: tokens.badge.xboxX, Y: tokens.badge.xboxY }[n]!); }
  // W42: the four face buttons grow, letter and sign with them, so they can be read in the smallest picture.
  const all = [...svg.querySelectorAll("circle")].filter((c) => !c.closest(".guide")), faces = shapes.filter((e) => e.tagName === "circle" && !e.closest(".guide")).map((e) => ({ e, q: boxOf(e) })).filter(({ q }) => q.width > 30 && q.width < 42);
  for (const { q } of faces) {
    const x = q.x + q.width / 2, y = q.y + q.height / 2, k = FACE[style] / (q.width / 2);
    all.filter((c) => Math.hypot(Number(c.getAttribute("cx")) - x, Number(c.getAttribute("cy")) - y) < 1 && Math.abs(Number(c.getAttribute("r")) - q.width / 2) < 1).forEach((c) => c.setAttribute("r", String(FACE[style])));
    if (style === "ps") [...svg.querySelectorAll("path, rect, circle")].filter((e) => seen(e) && !e.closest(".guide")).forEach((e) => {
      const b = boxOf(e);
      if (b.width < 24 && Math.hypot(b.x + b.width / 2 - x, b.y + b.height / 2 - y) < 3) e.setAttribute("transform", `translate(${x} ${y}) scale(${(k * SIGN).toFixed(3)}) translate(${-x} ${-y})`), e.setAttribute("style", PLAIN);
    });
  }
  // Rule 2: the letters.
  for (const t of texts) {
    if (!t.isConnected || !ready2) continue;
    const n = near(boxOf(t)), i = inkOf(t.textContent ?? ""), most = n && n.e.tagName === "circle" ? n.q.width * FACE_LETTER_MAX : (n?.q.height ?? 0) * KEY_LETTER_MAX, fs = n?.e.tagName === "circle" ? most : BUMPER * KEY_LETTER_MAX;
    if (!n || !fs) continue;
    t.setAttribute("font-size", fs.toFixed(2));
    t.setAttribute("text-anchor", "start"); t.setAttribute("text-rendering", "geometricPrecision"); t.setAttribute("dominant-baseline", "alphabetic"); t.removeAttribute("letter-spacing");
    t.setAttribute("x", (n.q.x + n.q.width / 2 - (i.x + i.w / 2) * fs).toFixed(2));
    t.setAttribute("y", (n.q.y + n.q.height / 2 + ((i.a - i.d) / 2) * fs).toFixed(2));
  }
  // W42: the middle button. The kit's thin house in a thick ring was a smudge at real size, and sat off the line of the
  // parts beside it. Now one solid disc in the drawing's own line colour with a solid house cut into it.
  const g = svg.querySelector(".guide");
  if (g) {
    const [x, y] = GUIDE[style], R = 22, kind = GUIDE_LOOK as string, edge = [...g.querySelectorAll(":scope > circle")].pop()!.getAttribute("stroke")!;
    const h = (c: string, z: number) => `<path d="${HOUSE}" transform="translate(${x} ${y}) scale(${R * z})" fill="${c}" stroke="${c}" stroke-width="0.12" stroke-linejoin="round" style="${PLAIN}"/>`;
    g.innerHTML = kind === "disc" ? `<circle cx="${x}" cy="${y}" r="${R}" fill="${edge}"/>${h(tokens.color.kitFill, 1)}` : kind === "ring" ? `<circle cx="${x}" cy="${y}" r="${R}" fill="${tokens.color.kitFill}" stroke="${edge}" stroke-width="2.5" vector-effect="non-scaling-stroke"/>${h(tokens.badge.ink, 0.86)}` : `<circle cx="${x}" cy="${y}" r="${R}" fill="${tokens.color.kitFill}" stroke="${edge}" stroke-width="2.5" vector-effect="non-scaling-stroke"/><circle cx="${x}" cy="${y}" r="${R * 0.42}" fill="${tokens.badge.ink}"/>`;
  }
  // A stick is two rings with clear air between them, at rest and pressed.
  const rings = [...svg.querySelectorAll("circle")].filter((c) => !c.closest("defs, clipPath, .guide"));
  for (const c of rings) {
    const x = c.getAttribute("cx"), y = c.getAttribute("cy"), rr = Number(c.getAttribute("r")), out = Math.max(...rings.filter((o) => o.getAttribute("cx") === x && o.getAttribute("cy") === y).map((o) => Number(o.getAttribute("r"))));
    if (out > 28 && rr < out) c.setAttribute("r", (out * STICK_CAP).toFixed(2));
  }
  // PlayStation's four signs: one fine line, centred on their button.
  if (style === "ps") svg.querySelectorAll("[stroke]").forEach((e) => {
    const c = (e.getAttribute("stroke") ?? "").toLowerCase();
    if (!seen(e) || e.closest(".guide") || c === "none" || c === tokens.color.kitEdge.toLowerCase() || KIT_ACCENT.test(c)) { KIT_ACCENT.lastIndex = 0; return; }
    KIT_ACCENT.lastIndex = 0;
    e.setAttribute("stroke-width", (width / 657 / (crop ? bodyShare(style) : 1) * FACE.ps * 0.23).toFixed(2));
  });
  let h = (423 + 20 - Number(svg.getAttribute("viewBox")!.split(" ")[1])) / f;
  if (crop) {
    const line = tokens.stroke.kitSmall;
    svg.querySelectorAll('[stroke-width="2.5"]').forEach((e) => e.setAttribute("stroke-width", String(line)));
    // The pressed ring, a hairline gap and a fine line, so it never runs into the next button.
    svg.querySelectorAll("mask").forEach((m) => {
      const cut = m.lastElementChild!, ring = svg.querySelector(`[mask="url(#${m.id})"]`);
      cut.setAttribute("stroke-width", (2 * RING_GAP * f).toFixed(2)); ring?.setAttribute("stroke-width", (2 * (RING_GAP + RING_LINE) * f).toFixed(2));
    });
    const body = boxOf(outlineOf(svg)), top = Math.min(body.y, ...Object.values(keys).map((x) => x.q.y)), vh = body.y + body.height - top;
    h = vh / f;
    svg.setAttribute("viewBox", `${body.x.toFixed(2)} ${top.toFixed(2)} ${body.width.toFixed(2)} ${vh.toFixed(2)}`);
    svg.setAttribute("width", (body.width / f).toFixed(2)); svg.setAttribute("height", h.toFixed(2));
  }
  const out = { svg: svg.outerHTML, h };
  host.remove();
  if (ready2) tidied.set(key, out);
  return out;
}
/// W42: face buttons as big as the drawing's gaps allow, and the middle button on the line of the parts beside it: Xbox
/// midway between the top edge and View / Menu, PlayStation level with the sticks, Switch level with Y and A.
const FACE: Record<KitStyle, number> = { xbox: 21.5, ps: 21, switch: 21 };
/// How it looks: "disc" (solid, a house cut into it), "ring" (a white house in a ring) or "dot" (a white dot in a ring).
const GUIDE_LOOK = "ring";
const GUIDE: Record<KitStyle, [number, number]> = { xbox: [356.6, 130], ps: [328.9, 247.8], switch: [328.5, 164.9] };
// The page moves parts of its pictures round their own middle (preview.css); these are placed in the drawing's own frame.
const PLAIN = "transform-box:view-box;transform-origin:0 0";
const HOUSE = "M0-.55L.56-.05H.43V.45H-.43V-.05H-.56Z";
const RING_GAP = 1.25, RING_LINE = 1, FACE_LETTER_MAX = 0.7, KEY_LETTER_MAX = 0.74, BUMPER = 40, SIGN = 1.1, STICK_CAP = 0.74;
/// The body's outline: the widest path of the drawing.
const outlineOf = (svg: Element) => [...svg.querySelectorAll("path")].filter((e) => !e.closest("mask, defs, clipPath")).map((e) => ({ e, w: boxOf(e).width })).sort((a, b) => b.w - a.w)[0].e;
const shares: Partial<Record<KitStyle, number>> = {};
function bodyShare(style: KitStyle): number {
  if (shares[style]) return shares[style]!;
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-9999px;top:0";
  document.body.append(host);
  host.innerHTML = kitControllerGuide(style, {}, 657, "none");
  const w = boxOf(outlineOf(host.firstElementChild!)).width / 657;
  host.remove();
  return (shares[style] = w);
}
const lights = (lit: string[]) => {
  const on: Record<string, number> = {};
  for (const b of lit) {
    const k = kid(b);
    if (k === "D") ["Dup", "Ddown", "Dleft", "Dright"].forEach((x) => (on[x] = 1));
    else on[k] = 1;
  }
  return on;
};
/// A controller inside a picture: only itself, its body `width` wide, and only the shoulder keys the picture uses.
export function device(style: KitStyle, lit: string[], width: number, uses: string[] = lit): { svg: string; h: number } {
  if (!ready()) return { svg: "", h: width * 0.75 };
  const t = tidy(style, lights(lit), width, SHOULDERS.filter((k) => uses.includes(k)), true);
  return { svg: t.svg.replace(KIT_ACCENT, accent()), h: t.h };
}
/// Check mode (W41): every letter's and house's ink on a drawn controller against its button, as a share of the button.
export const CENTRE_TOL = 0.03, SIGN_TOL = 0.06; // a triangle and a house sit on their visual centre, a touch off their box
export function checkCentred(root: ParentNode = document): string[] {
  const out: string[] = [];
  // The three small controllers too, inside a setting picture's own styles.
  if (root === document && ready()) {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;left:-9999px;top:0;width:440px";
    box.innerHTML = (["xbox", "ps", "switch"] as KitStyle[]).map((st) => `<svg class="pv-st" viewBox="0 0 440 260">${device(st, ["A"], 188).svg}</svg>`).join("");
    document.body.append(box);
    out.push(...checkCentred(box));
    box.remove();
  }
  for (const svg of root.querySelectorAll<SVGSVGElement>("svg")) {
    if (!svg.querySelector(":scope > .guide") || !svg.getBoundingClientRect().width) continue; // not on screen: nothing to measure
    const shapes = [...svg.querySelectorAll("circle, rect")].filter((e) => !e.closest("mask, defs, clipPath")).map(boxOf).filter((q) => q.width > 20);
    for (const t of svg.querySelectorAll("text")) {
      const fs = parseFloat(t.getAttribute("font-size") ?? "0"), i = inkOf(t.textContent ?? ""), cx = Number(t.getAttribute("x")) + (i.x + i.w / 2) * fs, cy = Number(t.getAttribute("y")) - ((i.a - i.d) / 2) * fs;
      const off = Math.min(...shapes.map((q) => Math.max(Math.abs(q.x + q.width / 2 - cx), Math.abs(q.y + q.height / 2 - cy)) / q.height));
      if (t.getAttribute("text-anchor") !== "start" || off > CENTRE_TOL) out.push(`controller letter ${t.textContent} off centre by ${(off * 100).toFixed(0)} %`);
    }
  }
  // W42: the house and PlayStation's signs as they really land on the screen (a page style once pushed the house aside).
  for (const e of root.querySelectorAll<SVGGraphicsElement>(`svg [style="${PLAIN}"]`)) {
    const q = e.getBoundingClientRect(), svg = e.closest("svg")!;
    if (!q.width) continue;
    const off = Math.min(...[...svg.querySelectorAll("circle")].filter((c) => !c.closest("mask, defs") && c !== (e as Element)).map((c) => c.getBoundingClientRect()).filter((d) => d.width > q.width * 1.2).map((d) => Math.max(Math.abs(d.x + d.width / 2 - q.x - q.width / 2), Math.abs(d.y + d.height / 2 - q.y - q.height / 2)) / d.height));
    if (off > SIGN_TOL) out.push(`controller sign off centre by ${(off * 100).toFixed(0)} %`);
  }
  return [...new Set(out)];
}

/// The kit\'s picture with these buttons lit, in the user's highlight colour. `dim` (no controller): the picture rests at
/// 45 %, but a lit part is always full strength (W32 follow-up 2: the lit stick read as dark teal). A full copy lies on
/// top, masked to the lit shapes themselves (the accent fills, as measureOne finds them), so the button's letter and
/// edge inside them are full strength too and nothing round them is.
export function picture(style: KitStyle, lit: string[], width: number, dim = false, show: string[] | "all" = "all"): string {
  if (!ready()) return "";
  measure(style);
  const raw = tidy(style, lights(lit), width, show, false).svg, svg = raw.replace(KIT_ACCENT, accent());
  if (!dim) return svg;
  if (!lit.length) return `<div class="kdim">${svg}</div>`;
  const mask = raw.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ').replace(/<svg[^>]*>/, (t) => `${t}<style>*{fill-opacity:0!important;stroke-opacity:0!important}[fill="${KIT_ACCENT.source}" i]{fill-opacity:1!important}</style>`);
  const url = `url('data:image/svg+xml,${encodeURIComponent(mask).replace(/'/g, "%27")}')`;
  return `<div class="kdim">${svg}<div class="klit" style="mask-image:${url};-webkit-mask-image:${url}">${svg}</div></div>`;
}
/// Button test: each stick's cap leans the way the stick does (-1..1, up is positive). Only the cap: its well and the
/// ring of a pressed stick stay (27 Dec 2026: they slid along). At rest it's centred, a worn stick too; pushed into a
/// corner it goes no further than to a side; full tilt stops just inside the well.
const REST = 0.1;
export function lean(root: Element, l: [number, number], r: [number, number]) {
  const cs = [...root.querySelectorAll<SVGCircleElement>("svg circle")].filter((c) => !c.closest("defs, clipPath, mask, .guide")), R = (c: Element) => Number(c.getAttribute("r")), at = (c: Element) => c.getAttribute("cx") + " " + c.getAttribute("cy");
  const wells = cs.filter((c) => R(c) > 28).sort((a, b) => parseFloat(at(a)) - parseFloat(at(b))), sticks = [...new Set(wells.map(at))];
  sticks.forEach((k, i) => {
    const own = cs.filter((c) => at(c) === k), out = Math.max(...own.map(R)), [x, y] = i ? r : l;
    const len = Math.hypot(x, y), reach = len < REST ? 0 : (Math.min(1, (len - REST) / (1 - REST)) / len) * out * 0.2, cap = Math.min(...own.map(R));
    own.filter((c) => R(c) < cap * 1.05).forEach((c) => c.setAttribute("transform", `translate(${(x * reach).toFixed(2)} ${(-y * reach).toFixed(2)})`));
  });
}
export const pictureHeight = (style: KitStyle, width: number) => (ready() ? measure(style).h * width : width * 0.7);
export const spotOf = (style: KitStyle, b: string): Spot | undefined => (ready() ? measure(style).at[kid(b)] : undefined);

// ---- The map (W28) ----
/// One label: `at` the button it belongs to (Inlay's names, or "Dpad" for the four directions), `row` the list row it
/// stands for (focus there lights it), `badge` the same badge that's on the button.
export interface Label { at: string; row?: string; badge: string; name: string; free?: boolean; changed?: boolean; heavy?: boolean }
export interface MapData { style: KitStyle; labels: Label[]; held: string[]; layer: string; connected: boolean; chords?: Record<string, string[]> }
export type Shape = "full" | "beside" | "quiet" | "below";

const WARN = `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.2 14.4 13.4H1.6z"/><path d="M8 6.6v3.2M8 11.6h.01"/></svg>`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/// W28 §4, by the space there is: the column's width, the window's height and Windows' Text size.
const textSize = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1;
/// W33: with two columns (body.two: 1280 × text size) the map's card is the side column's one card; below that it sits in the list.
export const sideFits = () => document.body.classList.contains("two");
/// The shape for the room inside the card: labelled beside the picture when 660 fit (the 360 picture and 300 for its
/// labels; at 560, with a 260 picture, lines crossed buttons, W33 follow-up check)
/// and text is under 150 % (bigger text has no room beside the picture), else the quiet map (bubble below at big text).
export function shapeFor(inner: number, ts: number, side = false): Shape {
  if (side) return inner >= tokens.layout.sideCardMax - 64 && ts < 1.5 ? "beside" : ts >= 1.5 ? "below" : "quiet";
  if (inner >= 592 && innerHeight >= 640 && ts < 1.5) return "full";
  return ts >= 1.5 ? "below" : "quiet";
}

interface Live { el: HTMLElement; d: MapData; shape: Shape; pic: number; ox: number; oy: number; lit: number | null; flash: string | null; timer: number; chord?: string[];
  /** W32 follow-up: the pressed button is held (lit until let go); when it went down; the label its bubble shows. */
  down?: boolean; at?: number; bub?: number | null; bubTimer?: number }
let live: Live | null = null;

/// Draws the map into `el` (the box's width is the space it has). Labels never move after this; focus and presses only
/// relight (W28 §5: nothing slides or grows). W33: the map group (top label, drawing, side labels, bubble row,
/// caption) is measured and centred in its card ("kcard") with the card's padding on every side: beside the list the
/// map shrinks to the group's width; elsewhere the picture moves so the group is centred.
export function mount(el: HTMLElement, d: MapData, shape: Shape, litRow?: string) {
  if (!ready()) { el.remove(); return; }
  const sp = measure(d.style), ts = textSize(), card = el.closest<HTMLElement>(".kcard");
  const pad = card ? parseFloat(getComputedStyle(card).paddingLeft) || 0 : 0;
  el.style.width = ""; el.style.marginTop = ""; el.style.marginBottom = ""; need = 0;
  let W = el.clientWidth;
  const W0 = W;
  const pic = shape === "full" ? 320 : shape === "beside" ? Math.min(360, W - 300) : Math.max(260, Math.min(300, W - 24));
  const ph = sp.h * pic, oy = shape === "full" || shape === "beside" ? 30 : 4, labelled = shape === "full" || shape === "beside";
  let ox = (W - pic) / 2;
  el.className = `kmap ${shape}${d.connected ? "" : " nocon"}`;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", `Your controller: ${d.layer}. ` + d.labels.map((l) => `${l.at}: ${l.name}`).join(", "));
  const lay = () => {
    let html = `<div class="kpic" style="left:${ox}px;top:${oy}px;width:${pic}px;height:${ph}px"></div><svg class="kover" width="${W}" height="${oy + ph + 8}">${marks(d, pic, ox, oy)}</svg><svg class="kline" width="${W}" height="${oy + ph + 8}"></svg>`;
    html += labelled ? columns(d, W, pic, ox, oy, ph, W >= 720 ? 32 : 14) : `<div class="kbub" hidden></div>${d.connected ? `<div class="kidle">Press a button to see it here</div>` : ""}`;
    el.innerHTML = html + (d.connected ? "" : `<div class="knote">No controller · connect one to see presses</div>`);
    if (labelled) space(el, oy, ph);
    return group(el, 0, { ox, oy, pic, sp, ts, labelled, d }); // the labels themselves, not the picture's empty frame
  };
  let g = lay();
  // Beside the list the card is as wide as the map: the map shrinks to its group (W33).
  if (el.closest("#preview")) { const w = Math.min(W, Math.ceil(g.x1 - g.x0) + 2); ox += (w - (g.x1 - g.x0)) / 2 - g.x0; W = w; el.style.width = `${W}px`; g = lay(); }
  else if (Math.abs(W - g.x1 - g.x0) > 1) { ox += (W - g.x1 - g.x0) / 2; g = lay(); }
  // W33 follow-up 2: labelled only when every name fits on one line; otherwise the quiet map.
  if (labelled && wrapped(el)) {
    // Follow-up 3: the labels get the room each side really needs (the widest name decides its side), when it fits.
    const n = needed(el, pic);
    if (n.all <= W0) { ox = n.L + 14 + (el.closest("#preview") ? 1 : (W0 - n.all) / 2); W = el.closest("#preview") ? n.all + 2 : W0; el.style.width = `${W}px`; g = lay(); }
    if (wrapped(el)) { mount(el, d, ts >= 1.5 ? "below" : "quiet", litRow); need = n.all; return; }
  }
  el.style.height = `${g.y1}px`;
  el.style.marginTop = `${pad - g.y0}px`;
  el.style.marginBottom = `${pad}px`;
  live = { el, d, shape, pic, ox, oy, lit: null, flash: null, timer: 0 };
  if (!follows) { document.getElementById("content")?.addEventListener("scroll", () => { if (live?.el.isConnected) placeBub(live); }, { passive: true }); follows = true; }
  light(d.labels.find((l) => l.row && l.row === litRow) ?? null, true);
  if (litRow && d.chords?.[litRow]) focusRow(litRow);
}
/// A label's name on two lines (its line height is the computed px).
const wrapped = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(".klbl .nm")].some((n) => n.offsetHeight > parseFloat(getComputedStyle(n).lineHeight) * 1.5)
  || [...el.querySelectorAll<HTMLElement>(".klbl")].some((l) => { const x = l.offsetLeft - (l.classList.contains("T") ? l.offsetWidth / 2 : 0); return x < -0.5 || x + l.offsetWidth > el.clientWidth + 0.5 || l.scrollWidth > l.offsetWidth + 0.5; }); // or past the map's edge
/// The room inside the card the labelled map would need for one-line names: the picture and, each side, 14 plus the
/// widest label (check mode reports it, so the design chat sees the number).
let need = 0;
function needed(el: HTMLElement, pic: number): { all: number; L: number } {
  const w: Record<string, number> = { L: 0, R: 0 };
  el.querySelectorAll<HTMLElement>(".klbl.L, .klbl.R").forEach((l) => {
    const n = l.querySelector<HTMLElement>(".nm")!; l.style.maxWidth = "none"; n.style.display = "block"; n.style.whiteSpace = "nowrap";
    const s = l.classList.contains("L") ? "L" : "R"; w[s] = Math.max(w[s], l.offsetWidth);
  });
  return { all: Math.ceil(pic + 28 + w.L + w.R), L: Math.ceil(w.L) };
}
export const labelsNeed = () => need;
export const shapeNow = () => live?.shape ?? "none";
/// The map group's box in the map's own px: every label, the drawing's outline, the bubble row (kept, so the card's
/// height never changes when a bubble shows) and the caption 16 under the rest.
const CAPTION_GAP = 16;
function group(el: HTMLElement, labelsBottom: number, o: { ox: number; oy: number; pic: number; sp: Spots; ts: number; labelled: boolean; d: MapData }) {
  const k = o.sp.ink ?? [0, 0, 1, o.sp.h];
  let x0 = o.ox + k[0] * o.pic, y0 = o.oy + k[1] * o.pic, x1 = o.ox + k[2] * o.pic, y1 = Math.max(o.oy + k[3] * o.pic, labelsBottom);
  for (const l of el.querySelectorAll<HTMLElement>(".klbl")) {
    const w = l.offsetWidth, h = l.offsetHeight, t = l.classList.contains("T"), lx = l.offsetLeft - (t ? w / 2 : 0), ly = l.offsetTop - h / 2;
    x0 = Math.min(x0, lx); x1 = Math.max(x1, lx + w); y0 = Math.min(y0, ly); y1 = Math.max(y1, ly + h);
  }
  const bub = el.querySelector<HTMLElement>(".kbub");
  if (bub) {
    // The bubble row: as tall as a bubble really is (measured with the longest name, unseen).
    const l = [...o.d.labels].sort((a, b) => b.name.length - a.name.length)[0];
    if (l) { bub.innerHTML = `${l.badge}<span class="nm">${esc(l.name)}</span>`; bub.style.visibility = "hidden"; bub.hidden = false; }
    const h = l ? bub.offsetHeight : 34 * o.ts, bw = l ? bub.offsetWidth : 0, cx = el.offsetWidth / 2;
    x0 = Math.min(x0, cx - bw / 2); x1 = Math.max(x1, cx + bw / 2); // the row is as wide as that bubble (W33: part of the group)
    bub.hidden = true; bub.style.visibility = ""; bub.innerHTML = "";
    y1 = Math.max(y1, o.oy + o.pic * o.sp.h + BUB_GAP + h);
  }
  const note = el.querySelector<HTMLElement>(".knote");
  if (note) {
    // The caption on one line where the room allows: its own width counts in the group too.
    note.style.top = `${y1 + CAPTION_GAP}px`; note.style.right = "auto"; note.style.width = "max-content"; note.style.maxWidth = `${el.offsetWidth}px`;
    const nw = note.offsetWidth, cx = el.offsetWidth / 2;
    note.style.right = note.style.width = note.style.maxWidth = "";
    x0 = Math.min(x0, cx - nw / 2); x1 = Math.max(x1, cx + nw / 2);
    y1 += CAPTION_GAP + note.offsetHeight;
  }
  return { x0, y0, x1, y1 };
}
/// Check mode (W33): the map group's box on screen, for "centred in its card within 4".
export function groupRect(): DOMRect | null {
  if (!live?.el.isConnected) return null;
  const L = live, r = L.el.getBoundingClientRect(), z = r.width / L.el.offsetWidth || 1;
  const g = group(L.el, Math.max(0, ...[...L.el.querySelectorAll<HTMLElement>(".klbl")].map((x) => x.offsetTop + x.offsetHeight / 2)), { ox: L.ox, oy: L.oy, pic: L.pic, sp: measure(L.d.style), ts: textSize(), labelled: L.shape === "full" || L.shape === "beside", d: L.d });
  draw(true);
  return new DOMRect(r.left + g.x0 * z, r.top + g.y0 * z, (g.x1 - g.x0) * z, (g.y1 - g.y0) * z);
}

/// The changed dot (10 px, top right of the button) and the amber ring for a heavy job, drawn round the kit.
function marks(d: MapData, pic: number, ox: number, oy: number): string {
  let s = "";
  for (const b of d.held) {
    const p = spotOf(d.style, b);
    if (!p) continue;
    // The kit's 2.5 outline covers 1.25 inside the fill; then a lit rim of 0.75, then the dark mark, 1.5 thick.
    const w = p.w * pic, h = p.h * pic, x = ox + p.x * pic, y = oy + p.y * pic, k = 2.75;
    s += `<rect class="held" x="${x - w + k}" y="${y - h + k}" width="${Math.max(0, 2 * (w - k))}" height="${Math.max(0, 2 * (h - k))}" rx="${Math.max(0, Math.min(w, h) - k)}" fill="none" stroke="var(--bg)" stroke-width="1.5"/>`;
  }
  for (const l of d.labels) {
    const p = spotOf(d.style, l.at);
    if (!p) continue;
    const x = ox + p.x * pic, y = oy + p.y * pic, r = p.r * pic;
    if (l.changed) s += `<circle cx="${x + r * 0.75}" cy="${y - r * 0.75}" r="5" fill="var(--accent)" stroke="var(--bg)" stroke-width="2"/>`;
    if (l.heavy && !["LT", "RT", "LB", "RB"].includes(l.at)) s += `<circle cx="${x}" cy="${y}" r="${r + 4}" fill="none" stroke="var(--c-warn)" stroke-width="2"/>`;
  }
  return s;
}

/// Two columns beside the picture (side from the button's spot; the D-pad always left), the Home button's on top;
/// each column sorted by height and spread evenly (step ≤ 40 px).
function columns(d: MapData, W: number, pic: number, ox: number, oy: number, ph: number, gap: number): string {
  const cols: Record<"L" | "R", { l: Label; y: number }[]> = { L: [], R: [] };
  let out = "";
  d.labels.forEach((l) => {
    const p = spotOf(d.style, l.at);
    if (!p) return;
    cols[l.at === "Dpad" || l.at === "Xbox" || p.x < 0.5 ? "L" : "R"].push({ l, y: p.y });
  });
  for (const s of ["L", "R"] as const) {
    const it = cols[s].sort((a, b) => a.y - b.y), n = it.length;
    if (!n) continue;
    const step = Math.min(40, (ph + 4) / n), y0 = oy + (ph - step * n) / 2;
    const edge = s === "L" ? ox - gap : ox + pic + gap, room = s === "L" ? edge : W - edge;
    it.forEach(({ l }, k) => {
      const ly = y0 + step * (k + 0.5), i = d.labels.indexOf(l);
      out += labelHtml(l, i, s, `${s === "L" ? `right:${W - edge}px` : `left:${edge}px`};top:${ly}px;max-width:${room}px`);
    });
  }
  return out;
}
/// W31 #10: each side's badges in one column as wide as its widest badge (at least 44), so the words on a side
/// share one edge; one pitch on both sides, 36 a label (54 with a second line), both columns from the same y, centred
/// on the picture. Returns the lowest label's bottom.
function space(el: HTMLElement, oy: number, ph: number): number {
  const ts = textSize(), one = tokens.map.pitch * ts, two = tokens.map.pitchTwoLine * ts, cols = ["L", "R"].map((s) => [...el.querySelectorAll<HTMLElement>(`.klbl.${s}`)]);
  for (const ls of cols) {
    const bcs = ls.map((l) => l.querySelector<HTMLElement>(".bc")!);
    bcs.forEach((b) => (b.style.width = ""));
    const w = Math.max(...bcs.map((b) => b.offsetWidth));
    bcs.forEach((b) => (b.style.width = `${w}px`));
  }
  const pitch = (l: HTMLElement) => (l.querySelector(".s2") ? two : one);
  const tall = Math.max(...cols.map((ls) => ls.reduce((a, l, k) => a + pitch(l) + groupGap(ls, k) * ts, 0)));
  const y0 = Math.max(oy - 8, oy + ph / 2 - tall / 2);
  let bottom = oy + ph;
  for (const ls of cols) {
    let y = y0;
    for (const [k, l] of ls.entries()) { const p = pitch(l); l.style.top = `${y + p / 2}px`; y += p + groupGap(ls, k) * ts; bottom = Math.max(bottom, y); }
  }
  return bottom;
}
/// The triggers and shoulders stand a little apart from the buttons under them, LT opposite RT.
const topPair = (l?: HTMLElement) => !!l?.querySelector(".bc > .bd.sh");
const groupGap = (ls: HTMLElement[], k: number) => (topPair(ls[k]) && ls[k + 1] && !topPair(ls[k + 1]) ? tokens.map.groupGap : 0);
function labelHtml(l: Label, i: number, side: string, pos: string): string {
  const name = `<span class="nm">${esc(l.name)}</span>`;
  const mark = l.changed ? `<i class="cd"></i>` : l.heavy ? `<span class="hv">${WARN}</span>` : "";
  const words = `<span class="ws"><span class="t1">${mark}${name}</span>${l.heavy ? `<span class="s2">Hold 0.6 s</span>` : ""}</span>`;
  const bc = `<span class="bc">${l.badge}</span>`;
  return `<div class="klbl ${side}${l.free ? " free" : ""}" data-k="${i}" style="${pos}">${side === "L" ? words + bc : bc + words}</div>`;
}

/// Lights one label and its button (focus from the list), or none. `now`: no fade (first drawing, reduced motion).
export function light(l: Label | null, now = false) {
  if (!live) return;
  live.lit = l ? live.d.labels.indexOf(l) : null; // the label itself: two labels can share a button
  live.chord = undefined;
  draw(now);
}
/// Check mode: the list row of a button's label (focusing it lights the label).
export const rowOf = (b: string) => live?.d.labels.find((l) => l.at === b)?.row;
/// A list row got the focus: light its label (labels for rows not on the map light nothing).
export function focusRow(row: string | undefined) {
  if (!live || !live.el.isConnected) { live = null; return; }
  const l = live.d.labels.find((x) => x.row && x.row === row) ?? null;
  if (!l && row && live.d.chords?.[row]) { live.lit = null; live.chord = live.d.chords[row]; draw(false); return; } // held together: both lit, no label or line
  light(l);
}
/// Buttons Settings moves with itself (D-pad, A, B, X, Y, shoulders, triggers, Menu): their presses are navigation, and
/// the focus already lights the row's label, so a flash on top fought it (Emre, 6 Dec 2026). Try it shows any press.
const NAV = new Set(["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "Menu", "Up", "Down", "Left", "Right"]);
/// W32 follow-up: a press lights its button in the first frame with the kit's pressed look and keeps it lit while held
/// (a tap at least LIT_MIN), then it fades over the device flash (260 ms) once let go. Its bubble stays BUB_STAY after
/// the let-go, then fades over BUB_FADE; a new press replaces it at once. "-L3" is a let-go.
const LIT_MIN = 120, BUB_STAY = 1200, BUB_FADE = tokens.motion.focusIn, BUB_GAP = 12;
export function flash(button: string) {
  const L = live;
  if (!L || !L.el.isConnected) return;
  const up = button.startsWith("-"), b = button.replace(/^-/, "").split("+").pop()!;
  if (NAV.has(b)) return;
  if (up) {
    if (L.flash !== b || !L.down) return;
    L.down = false;
    L.timer = window.setTimeout(() => { if (live === L && !L.down) { L.flash = null; draw(false, tokens.motion.deviceFlash); } }, Math.max(0, LIT_MIN - (performance.now() - (L.at ?? 0))));
    clearTimeout(L.bubTimer);
    L.bubTimer = window.setTimeout(() => {
      const bub = L.el.querySelector<HTMLElement>(".kbub");
      const done = () => { if (live === L && !L.down) { L.bub = null; draw(true); } };
      if (bub && !bub.hidden && !calm.matches) bub.animate([{ opacity: 1 }, { opacity: 0 }], { duration: BUB_FADE, easing: tokens.motion.ease.standard, fill: "forwards" }).finished.then(done, () => {});
      else done();
    }, BUB_STAY);
    return;
  }
  clearTimeout(L.timer); clearTimeout(L.bubTimer);
  L.el.querySelector<HTMLElement>(".kbub")?.getAnimations().forEach((a) => a.cancel());
  const k = L.d.labels.findIndex((l) => l.at === b || (l.at === "Dpad" && ["Up", "Down", "Left", "Right"].includes(b)));
  Object.assign(L, { flash: b, down: true, at: performance.now(), bub: k >= 0 ? k : null });
  draw(true);
}
/// Check (W32 follow-up): a press is lit at once and while held, fades over 260 ms once let go; its bubble stays 1.2 s
/// after the let-go and never sits on the drawing. Needs the list's map on screen; "" when there is none.
export async function pressCheck(b: string): Promise<string[]> {
  // A row has the focus, as in use (the docked bubble must keep off it).
  if (!focusedRow()) document.querySelector<HTMLElement>("#content .line[tabindex], #content .row[tabindex]")?.focus({ preventScroll: true });
  const L = live, p: string[] = [];
  if (!L || !L.el.isConnected || !L.d.labels.some((l) => l.at === b)) return [];
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const bub = () => L.el.querySelector<HTMLElement>(".kbub"), content = document.getElementById("content"), top0 = content?.scrollTop;
  const kc = L.el.closest<HTMLElement>(".kcard"), h0 = kc?.offsetHeight;
  flash(b);
  if (L.flash !== b) p.push("not lit in the first frame");
  await wait(400);
  if (L.flash !== b) p.push("went out while held");
  if (kc && kc.offsetHeight !== h0) p.push(`the map's card grew ${kc.offsetHeight - h0!} px with the bubble`);
  const kb = bub();
  p.push(...bubWhere(L));
  if (content && content.scrollTop !== top0) p.push("the page scrolled for the bubble");
  flash("-" + b);
  await wait(30);
  const going = L.el.querySelector<HTMLElement>(".kpic > .going")?.getAnimations()[0]?.effect?.getTiming().duration;
  if (L.flash === b) p.push("still lit after the let-go");
  else if (going !== tokens.motion.deviceFlash) p.push(`fades over ${going} ms, not ${tokens.motion.deviceFlash}`);
  await wait(1000);
  if (kb && bub()?.hidden) p.push("the bubble went before 1.2 s");
  await wait(BUB_STAY - 1000 + BUB_FADE + 150);
  if (L.bub !== null) p.push("the bubble stayed past 1.2 s");
  // W32 follow-up 3: held while the list scrolls top to bottom in 24 px steps; at every position the bubble keeps clear.
  if (kb && content) {
    const was = content.scrollTop, max = content.scrollHeight - content.clientHeight;
    flash(b);
    for (let t = 0; t <= max + 23; t += 24) {
      content.scrollTop = Math.min(t, max);
      placeBub(L); // the scroll event only comes a frame later
      const w = bubWhere(L);
      if (w.length) { p.push(...w.map((x) => `${x} (scrolled ${Math.round(content.scrollTop)})`)); break; }
    }
    flash("-" + b);
    content.scrollTop = was;
    await wait(BUB_STAY + BUB_FADE + 150);
  }
  return p;
}
/// The bubble fully in view, above the hint bar, never on the drawing; under or beside it never on a card either; docked
/// only with none of the drawing in view.
function bubWhere(L: Live): string[] {
  const kb = L.el.querySelector<HTMLElement>(".kbub"), content = document.getElementById("content"), hints = document.getElementById("hints");
  if (!kb || kb.hidden || !content || kb.classList.contains("none")) return [];
  const q = kb.getBoundingClientRect(), v = viewOf(content), body = bodyOf(L), out: string[] = [], dock = kb.classList.contains("dock");
  if (q.top < v.top - 0.5 || q.bottom > v.bottom + 0.5 || q.left < v.left - 0.5 || q.right > v.right + 0.5) out.push("the bubble is out of view");
  if (hints && q.bottom > hints.getBoundingClientRect().top - 0.5) out.push("the bubble is on the hint bar");
  if (meets(q, body)) out.push("the bubble sits on the drawing");
  if (!dock && cards().some((c) => meets(q, c))) out.push("the bubble sits on a card");
  if (dock && body.bottom > v.top && body.top < v.bottom) out.push("docked with the drawing in view");
  const f = focusedRow();
  if (dock && f && meets(q, f.getBoundingClientRect())) out.push("docked on the focused row");
  const kc = L.el.closest(".kcard")?.getBoundingClientRect();
  if (!dock && kc && (q.left < kc.left - 0.5 || q.right > kc.right + 0.5 || q.top < kc.top - 0.5 || q.bottom > kc.bottom + 0.5)) out.push("the bubble leaves the map's card");
  return out;
}

const calm = matchMedia("(prefers-reduced-motion: reduce)");
function draw(now: boolean, fade = 90) {
  const L = live!, { d, el, pic, ox, oy } = L;
  const lit = [...d.held, ...(L.chord ?? []), ...(L.lit !== null && L.lit >= 0 ? [d.labels[L.lit].at] : []), ...(L.flash ? [L.flash] : [])];
  const box = el.querySelector<HTMLElement>(".kpic")!;
  // At most one old picture fades out over the new one; it's always gone after the fade, even if the page is throttled.
  box.querySelectorAll(":scope > .going").forEach((g) => g.remove());
  const old = box.lastElementChild as HTMLElement | null;
  box.insertAdjacentHTML(now || calm.matches || !old ? "beforeend" : "afterbegin", picture(d.style, lit, pic, !d.connected));
  if (old) {
    if (now || calm.matches) old.remove();
    else {
      old.classList.add("going");
      old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fade, easing: "cubic-bezier(0.2, 0, 0, 1)", fill: "forwards" });
      setTimeout(() => old.remove(), fade + 30);
    }
  }
  // The label (and its line or bubble): the press's, until its bubble goes, else the focused row's.
  const i = L.bub ?? L.lit ?? -1;
  const shown = i >= 0 ? d.labels[i].at : null;
  el.querySelectorAll(".klbl").forEach((x) => x.classList.toggle("lit", Number((x as HTMLElement).dataset.k) === i));
  // The one accent line, from the lit label to its button (full map), or the bubble under the picture (quiet map).
  const line = el.querySelector(".kline")!, p = shown ? spotOf(d.style, shown) : undefined;
  line.innerHTML = "";
  const bub = el.querySelector<HTMLElement>(".kbub");
  if (bub) { bub.hidden = true; bub.getAnimations().forEach((a) => a.cancel()); }
  if (!p || i < 0) return;
  if (bub) {
    const l = d.labels[i];
    bub.innerHTML = `${l.badge}<span class="nm">${esc(l.name)}</span>`;
    bub.hidden = false;
    placeBub(L);
    return;
  }
  if (!el.querySelector(`.klbl[data-k="${i}"]`)) return;
  const pts = route(L, i).pts, end = pts[pts.length - 1];
  // A dark halo under the line so it crosses the drawing's outline cleanly; corners rounded; the end dot ringed.
  const dd = smooth(pts), raw = pts.map((q) => q.join(",")).join(" ");
  line.innerHTML = `<path d="${dd}" fill="none" stroke="var(--bg)" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" opacity="0.9"/><path class="ln" data-pts="${raw}" d="${dd}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${end[0]}" cy="${end[1]}" r="3.25" fill="var(--accent)" stroke="var(--bg)" stroke-width="1.5"/>`;
}

/// Where the bubble goes (W32 follow-ups 1–3): the first free place of three, re-placed as the list scrolls, never
/// scrolling the page. Free: fully in view and clear of the drawing and every card.
///  1. One fixed spot centred 12 under the picture, its row kept (beside the button it covered the face buttons).
///  2. Beside the drawing on the right, 16 from it, centred on the part of it in view (kept 12 inside the view).
///  3. 12 above the hint bar, centred on the list column, only when no part of the drawing is in view (over the list).
/// None free with part of the drawing in view (a narrow window): no bubble; the lit button still shows the press.
const BUB_SIDE = 16;
type Box = { left: number; top: number; right: number; bottom: number };
const meets = (q: Box, o: Box) => q.left < o.right && q.right > o.left && q.top < o.bottom && q.bottom > o.top;
/// The list's view in screen px, without its scrollbar.
function viewOf(content: HTMLElement): Box {
  const v = content.getBoundingClientRect(), z = v.width / content.offsetWidth || 1;
  return { left: v.left, top: v.top, right: v.left + content.clientWidth * z, bottom: v.top + content.clientHeight * z };
}
/// The drawing's own outline in screen px.
function bodyOf(L: Live): Box {
  const p = L.el.querySelector(".kpic")!.getBoundingClientRect(), sp = measure(L.d.style), k = sp.ink ?? [0, 0, 1, sp.h], w = p.width;
  return { left: p.left + k[0] * w, top: p.top + k[1] * w, right: p.left + k[2] * w, bottom: p.top + k[3] * w };
}
const focusedRow = () => (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("#content .row, #content .line") ?? null;
const cards = () => [...document.querySelectorAll<HTMLElement>("#content .card, #content .pv-card")].filter((c) => c.offsetParent).map((c) => c.getBoundingClientRect());
function placeBub(L: Live) {
  const bub = L.el.querySelector<HTMLElement>(".kbub"), content = document.getElementById("content");
  if (!bub || bub.hidden || !content) return;
  const v = viewOf(content), body = bodyOf(L), cs = cards();
  const r = L.el.getBoundingClientRect(), z = r.width / L.el.offsetWidth || 1;
  const put = (cls: string, css: string) => { bub.className = `kbub ${cls}`; bub.style.cssText = css; };
  const kc = L.el.closest(".kcard")?.getBoundingClientRect(); // W33: places 1 and 2 stay inside the map's card
  const free = () => { const q = bub.getBoundingClientRect(); return q.left >= v.left && q.right <= v.right && q.top >= v.top && q.bottom <= v.bottom - BUB_GAP / 3 && !meets(q, body) && !cs.some((c) => meets(q, c)) && (!kc || (q.left >= kc.left - 0.5 && q.right <= kc.right + 0.5 && q.top >= kc.top - 0.5 && q.bottom <= kc.bottom + 0.5)); };
  put("under", `top:${L.oy + L.pic * measure(L.d.style).h + BUB_GAP}px`);
  if (free()) return;
  const top = Math.max(body.top, v.top), bottom = Math.min(body.bottom, v.bottom);
  if (bottom > top) {
    put("side", `left:${(body.right - r.left) / z + BUB_SIDE}px`);
    const half = bub.getBoundingClientRect().height / 2, y = Math.min(Math.max((top + bottom) / 2, v.top + BUB_GAP + half), v.bottom - BUB_GAP - half);
    bub.style.top = `${(y - r.top) / z}px`;
    if (!free()) put("none", "");
    return;
  }
  // Over the list only for a press: for the focused row it would only say again what the row says (W39, Help at 560 × 440).
  if (L.bub == null) return put("none", "");
  const hints = document.getElementById("hints");
  put("dock", `left:${(r.left + r.width / 2) / z}px;bottom:${(hints?.offsetHeight ?? 0) + BUB_GAP}px`);
  // Follow-up 4: docked, it never covers the focused row; if it would, no bubble.
  const f = focusedRow();
  if (f && meets(bub.getBoundingClientRect(), f.getBoundingClientRect())) put("none", "");
}
let follows = false; // one scroll listener for the page: the bubble re-placed as the list scrolls

/// A line's corners rounded (up to 10 px, never more than half of either side), as one SVG path.
function smooth(ps: Pt[]): string {
  const f = (q: Pt) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`;
  let s = `M${f(ps[0])}`;
  for (let j = 1; j < ps.length - 1; j++) {
    const p0 = ps[j - 1], p1 = ps[j], p2 = ps[j + 1], l1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), l2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const r = Math.min(10, l1 / 2, l2 / 2);
    s += ` L${f([p1[0] + ((p0[0] - p1[0]) * r) / l1, p1[1] + ((p0[1] - p1[1]) * r) / l1])} Q${f(p1)} ${f([p1[0] + ((p2[0] - p1[0]) * r) / l2, p1[1] + ((p2[1] - p1[1]) * r) / l2])}`;
  }
  return s + ` L${f(ps[ps.length - 1])}`;
}

type Pt = [number, number];
/// The lit label's line: from the label's badge side to the edge of its button (never over the button's letter), going
/// round every other button and label. Tries a straight line, then one bend on the label's row, then a second bend that
/// leaves the button straight up or down; the shortest clear one wins (each bend costs 24 px). Everything in the map's
/// own layout pixels (offsetLeft / offsetTop), so the root zoom (XL is × 1.25) can't pull the line off its label.
function route(L: Live, i: number): { pts: Pt[]; ok: boolean } {
  const { d, el, pic, ox, oy } = L, l = d.labels[i], p = spotOf(d.style, l.at)!;
  const lab = el.querySelector<HTMLElement>(`.klbl[data-k="${i}"]`)!;
  const box = (x: HTMLElement) => { const w = x.offsetWidth, h = x.offsetHeight, t = x.classList.contains("T"); return { x0: x.offsetLeft - (t ? w / 2 : 0), y0: x.offsetTop - h / 2, w, h }; };
  const r = box(lab), cy = r.y0 + r.h / 2, side = lab.classList.contains("T") ? "T" : lab.classList.contains("L") ? "L" : "R";
  const E: Pt = side === "T" ? [r.x0 + r.w / 2, r.y0 + r.h + 2] : side === "L" ? [r.x0 + r.w + 4, cy] : [r.x0 - 4, cy];
  const E2: Pt = side === "T" ? [E[0], E[1] + 4] : [E[0] + (side === "L" ? 6 : -6), cy];
  const ax = ox + p.x * pic, ay = oy + p.y * pic, a = p.w * pic + 2, b = p.h * pic + 2;
  const edge = (q: Pt): Pt => { const dx = q[0] - ax, dy = q[1] - ay, t = 1 / Math.hypot(dx / a, dy / b); return isFinite(t) ? [ax + dx * t, ay + dy * t] : [ax, ay - b]; };
  // Every other button and label, W31 #3: 8 px clear all round (it once ran 2 px from Y's ring); where no route keeps 8,
  // the most it can (6, 4, 3) rather than a straight line through a button. Check mode reports anything under 8.
  let obs: number[][] = [];
  const clear = (ps: Pt[]) => ps.every((u, j) => {
    if (!j) return true;
    const v = ps[j - 1], n = Math.ceil(Math.hypot(u[0] - v[0], u[1] - v[1]) / 2);
    for (let s = 0; s <= n; s++) { const x = v[0] + ((u[0] - v[0]) * s) / n, y = v[1] + ((u[1] - v[1]) * s) / n; if (obs.some((o) => x > o[0] && x < o[2] && y > o[1] && y < o[3])) return false; }
    return true;
  });
  const len = (ps: Pt[]) => ps.reduce((s, q, j) => (j ? s + Math.hypot(q[0] - ps[j - 1][0], q[1] - ps[j - 1][1]) : 0), 0);
  let best: Pt[] | null = null, cost = 1e9;
  for (const m of [tokens.map.lineClear, 6, 4, 3]) {
  obs = obstacles(L, i, m);
  const tryPath = (raw: Pt[], extra = 0) => {
    const ps = raw.filter((q, j) => !j || Math.hypot(q[0] - raw[j - 1][0], q[1] - raw[j - 1][1]) > 0.5);
    const c = len(ps) + 16 * (ps.length - 2) + extra;
    if (c < cost && clear(ps)) { best = ps; cost = c; }
  };
  if (side === "T") tryPath([E2, [ax, ay - b]]);
  else {
    // Drawn like a diagram: flat from the label, one 45° run, then flat into the button's side or upright into its top or
    // bottom. Only when none of those is clear, the free angles below (they cost more: the last resort).
    const sx = side === "L" ? 1 : -1, xs: number[] = [];
    for (let x = E2[0]; (ax - x) * sx > 0; x += 2 * sx) xs.push(x);
    const sideX = ax - sx * a, dy = Math.abs(ay - cy);
    for (const x of xs) {
      if ((sideX - (x + sx * dy)) * sx >= 0) tryPath([E2, [x, cy], [x + sx * dy, ay], [sideX, ay]]);
      for (const u of [-1, 1]) {
        const ky = cy + u * Math.abs(ax - x);
        if (Math.abs(ky - ay) > b + 4) tryPath([E2, [x, cy], [ax, ky], [ax, ky < ay ? ay - b : ay + b]]);
      }
    }
    // Something in the way on both: 45° to a clear row above or below, flat along it, then upright into the button.
    if (!best) for (let yh = oy - 14; yh <= oy + L.pic * measure(d.style).h + 14; yh += 2) {
      if (Math.abs(yh - ay) <= b + 4) continue;
      for (const x of xs) {
        const kx = x + sx * Math.abs(yh - cy);
        if ((ax - kx) * sx > 0) tryPath([E2, [x, cy], [kx, yh], [ax, yh], [ax, yh < ay ? ay - b : ay + b]]);
      }
    }
    if (!best) {
      tryPath([E2, edge(E2)], 80);
      for (const x of xs) { const K: Pt = [x, cy]; tryPath([E2, K, edge(K)], 80); }
      for (const x of xs) for (let y = oy - 14; y <= oy + L.pic * measure(d.style).h + 14; y += 6) {
        if (Math.abs(y - ay) <= b) continue;
        tryPath([E2, [x, cy], [ax, y], [ax, y < ay ? ay - b : ay + b]], 80);
      }
    }
  }
  if (best) break;
  }
  return best ? { pts: [E, ...(best as Pt[])], ok: true } : { pts: [E, E2, edge(E2)], ok: false };
}

/// What a label's line must keep clear of: every other button (its drawn box) and every other label, grown by `m` px.
function obstacles(L: Live, i: number, m: number): number[][] {
  const { d, el, pic, ox, oy } = L, l = d.labels[i];
  const lab = el.querySelector<HTMLElement>(`.klbl[data-k="${i}"]`);
  const box = (x: HTMLElement) => { const w = x.offsetWidth, h = x.offsetHeight, t = x.classList.contains("T"); return { x0: x.offsetLeft - (t ? w / 2 : 0), y0: x.offsetTop - h / 2, w, h }; };
  const k = kid(l.at), own = new Set(k === "D" ? ["D", "Dup", "Ddown", "Dleft", "Dright"] : [k]), obs: number[][] = [];
  for (const [id, s] of Object.entries(measure(d.style).at)) if (!own.has(id) && id !== "D") obs.push([ox + (s.x - s.w) * pic - m, oy + (s.y - s.h) * pic - m, ox + (s.x + s.w) * pic + m, oy + (s.y + s.h) * pic + m]);
  el.querySelectorAll<HTMLElement>(".klbl").forEach((x) => { if (x !== lab) { const q = box(x); obs.push([q.x0 - m, q.y0 - m, q.x0 + q.w + m, q.y0 + q.h + m]); } });
  return obs;
}

/// The label for a spot under the mouse (hovering the picture lights that row; the picture never needs a pointer).
export function hit(e: MouseEvent): Label | undefined {
  if (!live) return;
  const b = live.el.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
  let best: Label | undefined, dist = 1e9;
  for (const l of live.d.labels) {
    const p = spotOf(live.d.style, l.at);
    if (!p || !l.row) continue;
    const dd = Math.hypot(live.ox + p.x * live.pic - x, live.oy + p.y * live.pic - y);
    if (dd < Math.max(14, p.r * live.pic * 1.3) && dd < dist) { dist = dd; best = l; }
  }
  return best;
}
export const isLive = () => !!live?.el.isConnected;

/// Check mode (W28 §7): no two labels overlap, none sits on the picture or leaves the map, the picture ≥ 260 px.
export function check(): string[] {
  if (!live || !live.el.isConnected) return [];
  const out: string[] = [], b = live.el.getBoundingClientRect(), p = live.el.querySelector(".kpic")!.getBoundingClientRect();
  if (live.pic < 260) out.push(`controller picture ${Math.round(live.pic)} px`);
  if ((live.shape === "full" || live.shape === "beside") && wrapped(live.el)) out.push("map label on two lines");
  // W31 #10: the words on a side share one edge; one pitch (36, 54 with a second line); never closer than 8.
  if (live.shape === "full" || live.shape === "beside") {
    const z = b.width / live.el.offsetWidth || 1, ts = textSize();
    for (const sd of ["L", "R"]) {
      const ls = [...live.el.querySelectorAll<HTMLElement>(`.klbl.${sd}`)], r = ls.map((l) => l.getBoundingClientRect());
      const edge = ls.map((l) => { const w = l.querySelector(".ws")!.getBoundingClientRect(); return sd === "L" ? w.right : w.left; });
      if (ls.length && Math.max(...edge) - Math.min(...edge) > 0.5) out.push(`map words on the ${sd === "L" ? "left" : "right"} off one edge`);
      for (let k = 1; k < ls.length; k++) {
        const step = ((r[k].top + r[k].bottom) - (r[k - 1].top + r[k - 1].bottom)) / 2 / z / ts, want = [ls[k - 1], ls[k]].map((l) => (l.querySelector(".s2") ? tokens.map.pitchTwoLine : tokens.map.pitch)).reduce((p, q) => (p + q) / 2) + groupGap(ls, k - 1);
        if (Math.abs(step - want) > 0.5) out.push(`map labels off their pitch (${step.toFixed(1)}, not ${want})`);
        if ((r[k].top - r[k - 1].bottom) / z < tokens.map.labelGap - 0.5) out.push("map labels closer than 8");
      }
    }
  }
  // W31 #11: a pressed look only from a real press; the layer's own button wears the held mark.
  if (live.d.held.length && live.el.querySelectorAll(".kover .held").length < live.d.held.filter((h) => spotOf(live!.d.style, h)).length) out.push("layer button without the held look");
  const ls = [...live.el.querySelectorAll<HTMLElement>(".klbl")].map((x) => x.getBoundingClientRect());
  const hit = (a: DOMRect, c: DOMRect) => a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1;
  ls.forEach((a, i) => {
    if (a.left < b.left - 1 || a.right > b.right + 1) out.push("map label leaves the map");
    if (ls.slice(i + 1).some((c) => hit(a, c))) out.push("map labels overlap");
    if (hit(a, p) && !live!.el.querySelectorAll(".klbl")[i].classList.contains("T")) out.push("map label on the picture");
  });
  // A name's lines never print over each other (a fixed line height once did at 225 %).
  live.el.querySelectorAll(".nm").forEach((n) => { const cs = getComputedStyle(n); if (parseFloat(cs.lineHeight) < parseFloat(cs.fontSize)) out.push("map label lines overprint"); });
  // Every label's line (full and beside maps): a clear way round, starting at its own label and ending on its own button,
  // measured on the screen (the root zoom once pulled the line a quarter off).
  const L = live, was = L.lit;
  if (L.el.querySelector(".kline") && !L.el.querySelector(".kbub")) {
    const pr = L.el.querySelector(".kpic")!.getBoundingClientRect(), z = pr.width / L.pic;
    L.d.labels.forEach((l, i) => {
      const s = spotOf(L.d.style, l.at), lab = L.el.querySelector(`.klbl[data-k="${i}"]`);
      if (!s || !lab) return;
      if (!route(L, i).ok) out.push(`map line for ${l.name} crosses a button or label`);
      L.lit = i; L.flash = null; draw(true);
      const pl = L.el.querySelector(".kline .ln"), dot = L.el.querySelector(".kline circle");
      if (!pl || !dot) return;
      const a = lab.getBoundingClientRect(), pts = (pl.getAttribute("data-pts") ?? "").split(" ").map((q) => q.split(",").map(Number));
      // W31 #3: the line keeps 8 px (map px) from every other button and label, measured on the line as drawn.
      let near = 1e9;
      const obs = obstacles(L, i, 0);
      for (let j = 2; j < pts.length; j++) { // from the bend after the label's own stub to the button's edge
        const [x1, y1] = pts[j - 1], [x2, y2] = pts[j], n = Math.ceil(Math.hypot(x2 - x1, y2 - y1));
        for (let s = 0; s <= n; s++) {
          const x = x1 + ((x2 - x1) * s) / Math.max(1, n), y = y1 + ((y2 - y1) * s) / Math.max(1, n);
          for (const o of obs) near = Math.min(near, Math.hypot(Math.max(o[0] - x, 0, x - o[2]), Math.max(o[1] - y, 0, y - o[3])));
        }
      }
      if (near < tokens.map.lineClear - 0.5) out.push(`map line for ${l.name} ${near.toFixed(1)} px from another button or label`);
      const sv = L.el.querySelector(".kline")!.getBoundingClientRect(), x0 = sv.left + pts[0][0] * z, y0 = sv.top + pts[0][1] * z;
      if (x0 < a.left - 10 * z || x0 > a.right + 10 * z || y0 < a.top - 10 * z || y0 > a.bottom + 10 * z) out.push(`map line misses the ${l.name} label`);
      const c = dot.getBoundingClientRect(), cx = (c.left + c.right) / 2, cy = (c.top + c.bottom) / 2, bx = pr.left + s.x * pr.width, by = pr.top + s.y * pr.width;
      if (Math.abs(cx - bx) > (s.w * L.pic + 6) * z || Math.abs(cy - by) > (s.h * L.pic + 6) * z) out.push(`map line for ${l.name} misses its button`);
    });
    L.lit = was; draw(true);
  }
  return [...new Set(out)];
}
