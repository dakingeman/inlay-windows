// The one badge system (W17 §1, Android's BadgePainter carried over): every page draws buttons only through here.
// The shape says which button; HOLD, ×2, + and a lit arm or arrow say how; words say what it does.
// Sizes (height, W31 #4): 20 in a line of text and inside a HOLD capsule, 24 in rows and the hint bar, 28 the tab
// bar, 32 titles. Never under 20. All follow Windows' Text size (--ts), as words do.

import "./badges.css";
import tokens from "../design/tokens.json";
import { FACE_COLOUR, FACE_LETTER, PS_GLYPH, SWITCH_GLYPH, SHOULDER, STICK_LABEL, NUDGE, type ButtonStyle } from "./badge-styles";

export type Size = 20 | 24 | 28 | 32;
const INK = tokens.badge.ink;

/// W24: the user's button style (Settings › Controller). Every badge on the page follows it; pages redraw on a change.
let style: ButtonStyle = "xbox";
export const setStyle = (s: string) => { if (s === "xbox" || s === "playstation" || s === "switch") style = s; };
export const getStyle = () => style;
const KEY: Record<ButtonStyle, string> = { xbox: "XBOX", playstation: "PS", switch: "SW" };
/// The measured nudge that puts this glyph's ink on the badge's centre (badge-centring.json).
const nudge = (n: string, st: ButtonStyle = style) => { const v = NUDGE[`${KEY[st]}:${n}`]; return v ? `;--nx:${v[0]};--ny:${v[1]}` : ""; };
/// The glyph for a face or View / Menu badge in a style: an svg, or a letter with its colour.
function glyph(n: string, st: ButtonStyle): { svg?: string; letter?: string; colour?: string } {
  const face = n in FACE_COLOUR.xbox;
  if (st === "playstation") return { svg: PS_GLYPH[n] };
  if (st === "switch" && !face) return { svg: SWITCH_GLYPH[n] };
  if (face) return { letter: FACE_LETTER[st === "switch" ? "switch" : "xbox"][n], colour: FACE_COLOUR[st][n] };
  return { svg: n === "View" ? VIEW : MENU };
}

const VIEW = `<svg viewBox="0 0 16 16" fill="none" stroke="${INK}" stroke-width="1.5" stroke-linejoin="round"><rect x="2.5" y="2.5" width="7" height="6" rx="1.2"/><path d="M6 12.5h6a1.5 1.5 0 0 0 1.5-1.5V6"/></svg>`;
const MENU = `<svg viewBox="0 0 16 16" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"><path d="M3.5 4.5h9M3.5 8h9M3.5 11.5h9"/></svg>`;
/// The Xbox / Home button (W42): a solid house, as on the controller drawings, in every style.
const HOUSE = `<svg viewBox="0 0 16 16" fill="${INK}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"><path d="M8 3.6 12.8 7.9h-1.1v4.5H4.3V7.9H3.2z"/></svg>`;
const ARMS: Record<string, string> = { U: "M6.4 1.6h3.2v4.8H6.4z", D: "M6.4 9.6h3.2v4.8H6.4z", L: "M1.6 6.4h4.8v3.2H1.6z", R: "M9.6 6.4h4.8v3.2H9.6z" };
// No arm named: the whole pad, drawn in full (a dim cross read as switched off). Named arms light on the dim cross.
const dpad = (lit: string) =>
  `<svg viewBox="0 0 16 16"><path d="M6.4 1.6h3.2v4.8h4.8v3.2H9.6v4.8H6.4V9.6H1.6V6.4h4.8z" fill="${INK}" fill-opacity="${lit ? 0.22 : 1}"/>${[...lit].map((c) => `<path d="${ARMS[c]}" fill="${INK}"/>`).join("")}</svg>`;
const stick = (litCap: boolean) =>
  `<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.4" fill="none" stroke="${INK}" stroke-width="1.4"/><circle cx="8" cy="8" r="2.6" fill="${litCap ? "var(--accent)" : INK}"/></svg>`;
/// Moving a stick (Emre, 27 Dec 2026: never to be taken for pressing it): the press sign with its cap pushed over in the
/// ring, and an arrow each way it goes. In units of 0.04 × the height, like the press sign. The arrows keep 1.4 from the
/// ring and 2.3 from the badge's edge. badge.rs draws the same numbers on the RT and View cards.
const moving = (way: string) => {
  const d = ({ LR: "LR", UD: "UD", ALL: "LRUD" } as Record<string, string>)[way] ?? way, wide = /[LR]/.test(d), [x, w] = wide ? [1.8, 18.4] : [5.85, 10.3];
  const [dx, dy] = d.length > 2 ? [1.55, -1.55] : [d.includes("R") ? 2.2 : d.includes("L") ? -2.2 : 0, d.includes("U") ? -2.2 : d.includes("D") ? 2.2 : 0];
  const tri = [...d].map((c) => `<path transform="rotate(${{ U: 0, R: 90, D: 180, L: 270 }[c]} 11 11)" d="M11 2.2l2.1 1.8h-4.2z" fill="var(--accent)" stroke="var(--accent)" stroke-width="0.8" stroke-linejoin="round"/>`).join("");
  return `<svg class="mv${wide ? " wide" : ""}" viewBox="${x} 0 ${w} 22" style="width:calc(var(--h) * ${(w * 0.04).toFixed(3)})"><circle cx="11" cy="11" r="4.5" fill="none" stroke="${INK}" stroke-width="1.3"/><circle cx="${11 + dx}" cy="${11 + dy}" r="2.5" fill="${INK}"/>${tri}</svg>`;
};

/// One badge. `n`: A B X Y · LB RB LT RT · View Menu · Dpad, Dpad:UL… · LS RS (press in) · LS>ALL, RS>UD, RS>LR (push).
/// Legacy names from the map (LeftStick, L3, Up…) are understood too.
export function bd(n: string, size: Size = 24, opt: { litCap?: boolean } = {}): string {
  n = ({ LeftStick: "LS>ALL", RightStick: "RS>ALL", L3: "LS", R3: "RS", Up: "Dpad:U", Down: "Dpad:D", Left: "Dpad:L", Right: "Dpad:R" } as Record<string, string>)[n] ?? n;
  const cls = `bd s${size}`;
  if (n in FACE_COLOUR.xbox || n === "View" || n === "Menu") {
    const g = glyph(n, style);
    // Switch's − and + keep their own edge inside a HOLD capsule, so they never read as the "+" joiner (W24).
    const keep = style === "switch" && !g.letter ? " keep" : "";
    const inner = g.svg ?? `<span>${g.letter}</span>`;
    return `<span class="${cls}${keep}" style="${g.colour ? `color:${g.colour}` : ""}${nudge(n)}">${inner}</span>`;
  }
  if (["LB", "RB", "LT", "RT"].includes(n)) return `<span class="${cls} sh" style="${nudge(n).slice(1)}"><span>${SHOULDER[style][n]}</span></span>`;
  if (n === "Xbox") return `<span class="${cls}">${HOUSE}</span>`;
  if (n.startsWith("Dpad")) return `<span class="${cls}">${dpad(n.slice(5))}</span>`;
  if (n.startsWith("LS") || n.startsWith("RS")) {
    const way = n.split(">")[1];
    return `<span class="${cls} stick">${way ? moving(way) : stick(!!opt.litCap)}<span class="tail">${STICK_LABEL[style][n.startsWith("L") ? "LS" : "RS"]}</span></span>`;
  }
  return `<span class="${cls} sh">${n}</span>`;
}

const together = (names: string[], size: Size) => names.map((n) => bd(n, size)).join(`<span class="plus">+</span>`);

/// HOLD capsule: hold, hold for a time, pull and keep pulling. One size (W31 #4): 24 tall on a 15 % tint of your
/// colour ("this is yours"), the badges inside at 20 without their own edge. `_size` is the line's, not the capsule's.
export function hold(names: string[], _size: Size = 20): string {
  return `<span class="hold"><span class="w">HOLD</span>${together(names, 20)}</span>`;
}

/// A whole line from the map's spec (Rust `jobs::spec`): `hold:View+Menu`, `LS>ALL|Dpad`, `Dpad:LR`, …
/// Alternatives sit side by side with a quiet "/" ("or"); `+` means together.
export function line(spec: string, size: Size = 24): string {
  return spec.split("|").map((alt) => {
    if (alt.startsWith("hold:")) return hold(alt.slice(5).split("+"));
    const parts = alt.split("+");
    return parts.length > 1 ? `<span class="grp">${together(parts, size)}</span>` : bd(alt, size);
  }).join(`<span class="or">/</span>`);
}

/// The map's lines as Settings gets them (settings_window.rs): `id` is the job (jobs.rs `Job`), `badges` its spec.
export type JobMap = Record<string, { id?: string; badges?: string; buttons: string[] }[]>;
/// The defaults, only for pages opened without Inlay behind them (the browser stand-in, the gallery).
const STAND_IN: Record<string, string> = { Click: "A", OpenKeyboard: "Y", Slow: "hold:LT", Scroll: "RS>UD", KeyboardSize: "LS", SecondJobs: "hold:RT", InlayOnOff: "hold:View+Menu", GrabWindow: "A", MovePointer: "LS>ALL", MoveKeyboard: "LS>ALL" };
/// Where a job sits now, from the job map, so a text or a picture that names a button follows the user's own buttons
/// (and any later remapping). `plain`: the buttons alone, without HOLD (inside a sentence that already says "pull").
export function jobSpec(map: JobMap | undefined, id: string, plain = false): string {
  let spec = STAND_IN[id] ?? "";
  for (const lines of Object.values(map ?? {})) {
    const l = lines.find((x) => x.id === id);
    if (l) { spec = l.badges ?? l.buttons.join("|"); break; }
  }
  return plain ? spec.replace(/^hold:/, "") : spec;
}

/// A keyboard key for the mouse-and-keyboard hint bar.
export const keycap = (t: string) => `<span class="kc">${t}</span>`;

/// The rule for button signs (Emre, 27 Dec 2026: "always placed correctly, scaled correctly, and designed perfectly"):
/// every sign on a page comes from `bd`, in one of its four sizes, with its ink in the middle: as much air left as right
/// and above as below. Check mode runs this on every view, in every style; the B ×2 sign of that day failed it.
export function placed(root: ParentNode = document): string[] {
  const out = new Set<string>(), cx = document.createElement("canvas").getContext("2d")!, z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  for (const b of root.querySelectorAll<HTMLElement>(".bd")) {
    const r = b.getBoundingClientRect(), cs = getComputedStyle(b), h = b.offsetHeight, size = [...b.classList].find((c) => /^s\d+$/.test(c));
    if (!r.width || cs.visibility === "hidden") continue;
    const k = r.height / h, name = `${style} ${b.textContent || "icon"} ${size}`, box = [1e9, 1e9, -1e9, -1e9];
    const add = (x0: number, y0: number, x1: number, y1: number) => { box[0] = Math.min(box[0], x0); box[1] = Math.min(box[1], y0); box[2] = Math.max(box[2], x1); box[3] = Math.max(box[3], y1); };
    if (!size || !["s20", "s24", "s28", "s32"].includes(size)) { out.add(`sign ${name} isn't one of the four sizes`); continue; }
    if (cs.transform !== "none" || Math.abs(h - parseFloat(cs.getPropertyValue("height"))) > 1) out.add(`sign ${name} is stretched`);
    for (const s of b.querySelectorAll("svg *")) { const q = (s as SVGGraphicsElement).getBBox ? s.getBoundingClientRect() : null; if (q?.width || q?.height) add(q.left, q.top, q.right, q.bottom); }
    for (const s of b.querySelectorAll<HTMLElement>("span")) {
      if (s.children.length || !s.textContent) continue;
      const c = getComputedStyle(s), q = s.getBoundingClientRect(), f = parseFloat(c.fontSize) * k / z * z;
      cx.font = `${c.fontWeight} ${f}px ${c.fontFamily}`;
      const m = cx.measureText(s.textContent), track = (parseFloat(c.letterSpacing) || 0) * k * s.textContent.length;
      add(q.left - m.actualBoundingBoxLeft, q.top, q.left + track + m.actualBoundingBoxRight, q.bottom);
    }
    if (box[2] < 0) continue;
    const dx = (box[0] - r.left - (r.right - box[2])) / 2, dy = (box[1] - r.top - (r.bottom - box[3])) / 2;
    if (Math.abs(dx) > r.height * SIGN_OFF) out.add(`sign ${name} off the middle by ${(dx / r.height * 100).toFixed(0)} % sideways`);
    if (Math.abs(dy) > r.height * SIGN_OFF) out.add(`sign ${name} off the middle by ${(dy / r.height * 100).toFixed(0)} % up or down`);
    if (Math.min(box[0] - r.left, r.right - box[2], box[1] - r.top, r.bottom - box[3]) < r.height * 0.1) out.add(`sign ${name} touches its edge`);
  }
  return [...out];
}
const SIGN_OFF = 0.04;

/// W24 checks, every style: each badge at every size inside its keyline (the 1 px edge); and at 120 px in Inlay's
/// own font, each glyph or label's ink centred within 1 % of the height (PlayStation's triangle sits on its visual
/// centre on purpose) and every icon inside the 64 % glyph box.
export async function check(): Promise<string[]> {
  const out: string[] = [], was = style, STYLES = ["xbox", "playstation", "switch"];
  const NAMES = ["A", "B", "X", "Y", "View", "Menu", "LB", "RB", "LT", "RT", "LS", "RS", "LS>ALL", "RS>UD", "Dpad", "Dpad:L", "Xbox"];
  const box = document.createElement("div");
  box.className = "ts-1"; box.style.cssText = "position:fixed;left:-9999px;top:0;--ts:1";
  document.body.append(box);
  for (const st of STYLES) {
    setStyle(st);
    for (const size of [20, 24, 28, 32] as const) {
      box.innerHTML = NAMES.map((n) => bd(n, size)).join("");
      [...box.children].forEach((b, i) => {
        const r = b.getBoundingClientRect();
        for (const k of b.querySelectorAll("svg, span")) {
          const q = k.getBoundingClientRect();
          if (q.width && (q.left < r.left + 0.5 || q.right > r.right - 0.5 || q.top < r.top + 0.5 || q.bottom > r.bottom - 0.5)) { out.push(`${st} ${NAMES[i]} ${size} leaves its keyline`); break; }
        }
      });
    }
  }
  box.remove();
  // Centring, drawn on a canvas as the page lays it out: a flex-centred letter box (line height 1) or a 64 % glyph box.
  await document.fonts.load('700 62px "Atkinson Next"');
  // Drawn 4× larger (480 px) so whole-pixel snapping can't hide an offset; reported as at 120 px.
  const H = 480, Z = 960, cv = document.createElement("canvas"), cx = cv.getContext("2d", { willReadFrequently: true })!;
  cv.width = cv.height = Z;
  const inkBox = () => {
    const d = cx.getImageData(0, 0, Z, Z).data;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let i = 3; i < d.length; i += 4) if (d[i] >= 128) { const p = (i - 3) / 4, x = p % Z, y = (p / Z) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); }
    return [x0, y0, x1, y1];
  };
  for (const st of STYLES) {
    setStyle(st);
    for (const n of ["A", "B", "X", "Y", "View", "Menu", "LB", "RB", "LT", "RT", "Xbox"]) {
      const t = document.createElement("template");
      t.innerHTML = bd(n, 24);
      const el = t.content.firstElementChild as HTMLElement, sv = el.querySelector("svg"), word = el.querySelector(":scope > span:not(.tail)")?.textContent ?? "";
      const nx = parseFloat(el.style.getPropertyValue("--nx")) || 0, ny = parseFloat(el.style.getPropertyValue("--ny")) || 0;
      const C = Z / 2, mx = C + nx * H, my = C + ny * H;
      cx.clearRect(0, 0, Z, Z);
      if (sv) {
        const img = new Image(), g = 0.64 * H;
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(sv.outerHTML.replace("<svg", `<svg xmlns="http://www.w3.org/2000/svg" width="${g}" height="${g}"`).replace(/var(--accent)/g, "#fff"));
        await img.decode();
        cx.drawImage(img, mx - g / 2, my - g / 2, g, g);
      } else {
        const fs = (el.classList.contains("sh") ? 0.42 : 0.52) * H, ls = el.classList.contains("sh") ? 0.02 * fs : 0;
        cx.font = `700 ${fs}px "Atkinson Next"`;
        (cx as any).letterSpacing = `${ls}px`;
        const m = cx.measureText(word), A = m.fontBoundingBoxAscent, D = m.fontBoundingBoxDescent;
        cx.fillStyle = "#fff";
        cx.fillText(word, mx - m.width / 2, my + (A - D) / 2);
        (cx as any).letterSpacing = "0px";
      }
      const [x0, y0, x1, y1] = inkBox(), dx = (x0 + x1) / 2 - C, dy = (y0 + y1) / 2 - C, g = 0.32 * H + 2;
      // Xbox X: its nudge comes from the screen (badge-centre.ps1), where hinting at real sizes draws it 1 px left.
      if (!(st === "playstation" && n === "Y") && !(st === "xbox" && n === "X") && Math.max(Math.abs(dx), Math.abs(dy)) > H * 0.01) out.push(`${st} ${n} off centre by ${(dx / 4).toFixed(1)}, ${(dy / 4).toFixed(1)} px at 120`);
      if (sv && (x0 < C - g || x1 > C + g || y0 < C - g || y1 > C + g)) out.push(`${st} ${n} leaves the 64 % box`);
    }
  }
  style = was;
  return out;
}
