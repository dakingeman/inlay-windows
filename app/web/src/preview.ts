// The live preview beside Settings from 1280 px wide (W19 §A3), redrawn as one family (W20 + W21, hand-over §13) and
// rebuilt from building blocks (W31 #22, guide §10): a 440 × 260 stage, 24 margin, 8 grid, the group centred both ways;
// tiles (always with words or a real glyph), pills, labels attached 8 from their thing, badge lines, status dots.
// Only a picture: never focusable, never clickable. Built here from the settings in memory and the same numbers Inlay
// uses (pointer.rs, grab.rs, settings.rs, setup.ts). Sizes from design/tokens.json; colours from tokens.css (preview.css).
// Every class and keyframe starts with "pv" (the reference's own names, .tile, .card, .row, clash with Settings').
import tokens from "../design/tokens.json";
import { bd, hold, line as badgeLine, jobSpec, type JobMap } from "./badges";
import { THEME, SOUND_HINT, keyLine } from "./look";
import { ALL, STEP_NAMES } from "./setup";
import { acts, type Acts } from "./acts";
import { SMOOTH } from "./outlines";
import { device, picture, pictureHeight, kitStyle, type KitStyle } from "./kitmap";
import { getStyle } from "./badges";

export interface Line { buttons: string[]; job: string; badges?: string; acts?: Acts; id?: string }
export interface Ctx {
  tab: string;
  s: Record<string, any>;
  map: Record<string, Line[]>;
  pads: string[];
  /// The focused row's setting name (or title for actions), or the focused button line ("map:index").
  focus?: string;
  /// Your Android Inlay: the linked handheld ("" when none) and whether it's in reach.
  link?: { device: string; reach: boolean };
  /// The first other program found listening to the controller ("" when none, undefined while looking).
  others?: string;
}

/// One picture: its drawing, its keyframes, its caption, and the moment shown when motion is off (seconds).
/// `h`: the stage's height when it isn't the usual 260 (a picture that hugs its content, W23 §5).
interface Pic { svg: string; css: string; cap: string; still: number; h?: number }

const P = tokens.preview, [SW, SH] = P.stage, M = P.margin, MID = SW / 2;
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const STD = "cubic-bezier(.2,0,0,1)", DEC = "cubic-bezier(.05,.7,.1,1)";
const DEAD = 0.15;

/// @keyframes from (seconds, css) pairs over a loop of `dur` seconds.
const kf = (name: string, frames: [number, string][], dur: number) =>
  `@keyframes ${name}{${frames.map(([t, c]) => `${Math.min(100, (t / dur) * 100).toFixed(2)}%{${c}}`).join("")}}`;
/// A looping animation rule for class `cls` (keyframes of the same name).
const run = (cls: string, dur: number, ease = "linear") => `.${cls}{animation:${cls} ${dur.toFixed(3)}s ${ease} infinite}`;

// ---- Building blocks (guide §10) ----
// The pointer as Inlay draws it on screen (W21-B): Windows' arrow in a 40-unit box, tip at 2,2, the lit key side 13,
// corner 26 %, one black edge as thick as the arrow's outline. Pressed: 82 %, 22 % darker.
const ARROW_D = "M2 2 L2 27 L8.5 21 L13 31 L17 29.2 L12.6 19.6 L21 19.6 Z";
const DEFS = `<defs><symbol id="pv-ptr" viewBox="0 0 40 40" overflow="visible"><path d="${ARROW_D}" class="pv-arrow" stroke-width="1.2" stroke-linejoin="round"/>` +
  `<rect x="24.5" y="24.5" width="13" height="13" rx="3.4" class="pv-litkey" stroke-width="1.2"/></symbol>` +
  `<symbol id="pv-ptrp" viewBox="0 0 40 40" overflow="visible"><path d="${ARROW_D}" class="pv-arrow" stroke-width="1.2" stroke-linejoin="round"/>` +
  `<rect x="25.67" y="25.67" width="10.66" height="10.66" rx="2.8" class="pv-litkey pv-pressed" stroke-width="1.2"/></symbol></defs>`;
const ptr = (x: number, y: number, pressed = false) => `<use href="#${pressed ? "pv-ptrp" : "pv-ptr"}" x="${x - 2}" y="${y - 2}" width="40" height="40"/>`;
/// An Inlay target: your colour, one dark edge (the lit key's language). `cls` animates it about its own centre.
const tile = (x: number, y: number, s = 22, cls = "") =>
  `<g class="${cls} pv-own"><rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${(s * 0.26).toFixed(1)}" class="pv-ace"/></g>`;
/// Glyphs from the 1.8-stroke family (24 box), as the keyboard draws them (main.ts ICONS: Android Inlay's own).
const IC = {
  shift: '<path d="M12 4 20 12H15.2V19.2H8.8V12H4z"/>',
  del: '<path d="M2.4 12 8 5.6H21.6V18.4H8zM12 9.2l5.6 5.6M17.6 9.2 12 14.8"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8"/>',
  buzz: '<rect x="8" y="4" width="8" height="16" rx="2"/><path d="M4 9v6M20 9v6"/>',
};
const ICON = 20;
const icon = (d: string, x: number, y: number, s = ICON, cls = "pv-ic") => `<svg x="${x}" y="${y}" width="${s}" height="${s}" viewBox="0 0 24 24" class="${cls}">${d}</svg>`;
/// A tile: 56 tall, 72 for a second line; radius 12; words 14 / 600 (and a 12 sub-line) 12 clear of every edge,
/// wrapped by the browser in a foreignObject, never split by hand. Lit: the 25 % tint and a 1.5 edge in your colour.
/// Quiet: the words in the quiet grey (off). `icon`: a glyph at the words' left. Never blank: words always.
const tl = (x: number, y: number, w: number, words: string, o: { h?: number; sub?: string; lit?: boolean; quiet?: boolean; icon?: string; iconCls?: string; mid?: boolean } = {}) => {
  const h = o.h ?? P.tile.h, p = P.tile.pad, ix = o.icon ? ICON + P.grid : 0;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${P.tile.radius}" fill="${P.tile.fill}" class="pv-tl${o.lit ? " pv-tl-lit" : ""}"/>` +
    (o.icon ? `<g class="${o.iconCls ?? ""} pv-own">${icon(o.icon, x + p, y + (h - ICON) / 2, ICON, `pv-ic${o.quiet ? " pv-dim" : ""}`)}</g>` : "") +
    `<foreignObject x="${x + p + ix}" y="${y}" width="${w - 2 * p - ix}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" class="pv-tw${o.mid ? " pv-mid" : ""}${o.quiet ? " pv-dim" : ""}">` +
    `<span>${words}</span>${o.sub ? `<span class="pv-sub">${o.sub}</span>` : ""}</div></foreignObject>`;
};
/// A window: a panel with its title in words (no skeleton bar).
const win = (x: number, y: number, w: number, h: number, title: string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${P.tile.radius}" fill="${P.tile.fill}" class="pv-tl"/>` + lbl(x + P.tile.pad, y + P.tile.pad + 10, title);
/// Real badges (badges.ts) placed in the stage, centred on the line `y`…`y + h`. A foreignObject clips what leaves it,
/// so the box is 8 px taller than the line (4 above, 4 below), centre unchanged: a HOLD capsule (28 px) in a 26 px
/// line once lost its top and bottom edge (Emre, 6 Dec 2026). Check mode reports anything that still doesn't fit.
/// `cls`: "pv-c" centres the line in the box, "pv-end" puts it at the right.
const FO_AIR = 4;
const fo = (x: number, y: number, inner: string, w = 60, h = 30, cls = "") =>
  `<foreignObject x="${x}" y="${y - FO_AIR}" width="${w}" height="${h + 2 * FO_AIR}"><div xmlns="http://www.w3.org/1999/xhtml" class="pv-fo ${cls}" style="height:${h + 2 * FO_AIR}px">${inner}</div></foreignObject>`;
const quiet = (t: string) => `<span class="pv-q">${t}</span>`;
/// A status (W31 #13): the one look, an 8 px dot and a word. on = your colour, wait = quiet grey, warn = amber.
const stat = (word: string, kind: "on" | "wait" | "warn", cls = "") => `<span class="pv-dt ${kind} ${cls}"></span><span class="pv-sw">${word}</span>`;
const lbl = (x: number, y: number, t: string, a = "", cls = "") => `<text x="${x}" y="${y}" class="pv-lbl ${cls}"${a ? ` text-anchor="${a}"` : ""}>${t}</text>`;
const lblw = (x: number, y: number, t: string, a = "") => `<text x="${x}" y="${y}" class="pv-lblw"${a ? ` text-anchor="${a}"` : ""}>${t}</text>`;
const name = (v: unknown) => { const t = String(v ?? ""); return (t[0] ?? "").toUpperCase() + t.slice(1); };
const on = (v: unknown) => v !== false && v !== "off";
// Buttons are never named by hand: each comes from the job map (the user's own buttons, and any remapping later).
let MAP: JobMap = {};
/// A job's buttons as a badge line (`size`), plain (no HOLD) for inside a sentence.
const jb = (id: string, size: 20 | 24 | 32 = 20) => badgeLine(jobSpec(MAP, id, true), size);
/// A job's stick, drawn pushed one way (LR, UD).
const push = (id: string, way: string, size: 20 | 24 = 20) => bd(jobSpec(MAP, id, true).replace(/>.*/, "") + ">" + way, size);
/// The button held for the second jobs (RT), in a HOLD capsule.
const holdJob = (id: string) => hold(jobSpec(MAP, id, true).split("+"), 20);
/// Inlay's keyboard, letters and its own glyphs on every key: rows q…p, a…', then shift, z…m, delete (main.ts LETTERS).
/// `lit`: the key in your colour. Keys carry class pv-k (the check: no blank key).
function keyboard(x0: number, y0: number, kw: number, h: number, g: number, fill: string, special: string, rx: number, lit = ""): { svg: string; at: Record<string, [number, number]> } {
  const at: Record<string, [number, number]> = {};
  const key = (ch: string, x: number, y: number) => {
    at[ch] = [x, y];
    const l = ch === lit;
    return `<rect x="${x}" y="${y}" width="${kw}" height="${h}" rx="${rx}" ${l ? 'class="pv-k pv-ac"' : `fill="${fill}" class="pv-k"`}/><text x="${x + kw / 2}" y="${y + h / 2 + 4}" text-anchor="middle" class="pv-key${l ? " pv-on" : ""}">${ch}</text>`;
  };
  const wide = kw * 1.5 + g * 0.5, s = Math.min(16, h - 8);
  const glyph = (d: string, x: number, y: number) => `<rect x="${x}" y="${y}" width="${wide}" height="${h}" rx="${rx}" fill="${special}" class="pv-k"/>` + icon(d, x + (wide - s) / 2, y + (h - s) / 2, s, "pv-kic");
  let svg = "";
  ["qwertyuiop", "asdfghjkl'"].forEach((row, r) => [...row].forEach((ch, c) => (svg += key(ch, x0 + c * (kw + g), y0 + r * (h + g)))));
  const y2 = y0 + 2 * (h + g);
  svg += glyph(IC.shift, x0, y2);
  [..."zxcvbnm"].forEach((ch, c) => (svg += key(ch, x0 + wide + g + c * (kw + g), y2)));
  svg += glyph(IC.del, x0 + wide + g + 7 * (kw + g), y2);
  return { svg, at };
}

// ---- Pointer ----
function findSpeed(): Pic {
  // Three targets near and far; each lands on the tally (8 dots: your colour = found, grey = to go; no count in words,
  // which would disagree with the dots at the still), the row centred.
  const D = 6, T: [number, number, number][] = [[232, 50, 0], [96, 104, 1.5], [320, 122, 3]], ty = 176, tx = MID - 56, at = (k: number) => tx + k * 16;
  const start = [200, 140];
  let css = "";
  T.forEach(([x, y, t0], k) => {
    css += kf(`pv1k${k}`, [[0, "opacity:0;transform:scale(.8)"], [t0, "opacity:0;transform:scale(.8)"], [t0 + 0.45, "opacity:1;transform:scale(1)"], [t0 + 1.25, "opacity:1;transform:scale(1)"],
      [t0 + 1.36, "opacity:1;transform:scale(.82)"], [t0 + 1.62, `opacity:0;transform:translate(${at(k) - x - 11}px,${ty - y - 11}px) scale(.45)`], [D, "opacity:0"]], D) + run(`pv1k${k}`, D, STD);
    css += kf(`pv1t${k}`, [[0, "opacity:0"], [t0 + 1.6, "opacity:0"], [t0 + 1.7, "opacity:1"], [5.0, "opacity:1"], [5.2, "opacity:0"], [D, "opacity:0"]], D) + run(`pv1t${k}`, D);
  });
  const fr: [number, string][] = [[0, `transform:translate(${start[0]}px,${start[1]}px)`]];
  let last = start;
  for (const [x, y, t0] of T) {
    fr.push([t0 + 0.5, `transform:translate(${last[0]}px,${last[1]}px)`], [t0 + 1.15, `transform:translate(${x + 8}px,${y + 8}px)`]);
    last = [x + 8, y + 8];
  }
  fr.push([4.6, `transform:translate(${last[0]}px,${last[1]}px)`], [5.2, `transform:translate(${start[0]}px,${start[1]}px)`], [D, `transform:translate(${start[0]}px,${start[1]}px)`]);
  css += kf("pv1p", fr, D) + run("pv1p", D, STD);
  const inner = T.map(([x, y], k) => tile(x, y, 22, `pv1k${k}`)).join("") + `<g class="pv1p">${ptr(0, 0)}</g>`;
  const svg = pcFrame(BIG.x, BIG.y, BIG.w, BIG.h, inner, { sym: symAt(BIG.x, BIG.y, BIG.w, BIG.h, "") }) +
    Array.from({ length: 8 }, (_, k) => `<circle cx="${at(k)}" cy="${ty}" r="${tokens.statusDot / 2}" class="pv-dot-off"/>` + (k < 3 ? `<circle cx="${at(k)}" cy="${ty}" r="${tokens.statusDot / 2}" class="pv-dot-on pv1t${k}"/>` : "")).join("");
  return { svg, css, cap: `About a minute: press ${jb("Click")} on a few targets, then pick this one or that one. Inlay finds your speed from how you move.`, still: 1.2 };
}


// ---- Controller ----
const BATTERY: Record<string, string> = { full: "Connected · battery full", medium: "Connected · battery about half", low: "Connected · battery low", empty: "Connected · battery nearly empty" };
/// Your controller (W30): Inlay's device kit in the button style, at 45 % with none (never crossed out), and only what
/// Inlay really knows under it, as a status (dot + word; amber when the battery is low). With several, one quiet chip.
function controller(ctx: Ctx): Pic {
  const p = ctx.pads[0], st = kitStyle(getStyle()), W = tokens.map.picture, H = Math.round(pictureHeight(st, W)); // as wide as the Buttons map: the kit's strokes are a fixed width, so it only looks right this big
  const kit = picture(st, [], W).replace("<svg ", `<svg data-kit="${st}" x="${(SW - W) / 2}" y="${M}" `);
  // W31 #14: with none, the kit at 45 % and no words in the picture; the caption says it.
  if (!p) return { svg: `<g opacity="0.45">${kit}</g>`, css: "", cap: "Turn one on and it shows here.", still: 0, h: M + H + M };
  const y = M + H + 16, warn = p === "low" || p === "empty";
  let svg = kit + fo(M, y, stat(BATTERY[p] ?? "Connected", warn ? "warn" : "on"), SW - 2 * M, 20, "pv-c");
  if (ctx.pads.length > 1) svg += fo(M, y + 28, `<span class="pv-chip">${ctx.pads.length} controllers · any of them can use Inlay</span>`, SW - 2 * M, 24, "pv-c");
  return { svg, css: "", cap: "Your controller and whether it's <b>connected</b> (or its battery, when it reports one).", still: 0, h: y + (ctx.pads.length > 1 ? 52 : 20) + M };
}

/// Button style (W24): the buttons as every badge will draw them, in the style picked (the caption says where).
function buttonStyle(s: Record<string, any>): Pic {
  const say = ({ xbox: "Xbox", playstation: "PlayStation", switch: "Switch" } as Record<string, string>)[String(s["button-style"])] ?? "Xbox";
  const row = (y: number, names: string[]) => fo(M, y, names.map((n) => bd(n, 32)).join(""), SW - 2 * M, 32, "pv-c pv-wide");
  return { svg: row(40, ["A", "B", "X", "Y"]) + row(88, ["View", "Menu", "LB", "RB", "LT", "RT"]), css: "", cap: `<b>${say}</b>: every button Inlay shows is drawn this way, in Settings, the keyboard and the second jobs card.`, still: 0, h: 160 };
}

/// Yes and back buttons: the four face buttons as the style draws them (their letters differ by brand); Yes pressed,
/// both named 8 under their button.
function yours(s: Record<string, any>): Pic {
  const right = s["yes-button"] === "right", D = 2.4, cx = MID, cy = 120, o = 44, r = 16;
  const at: Record<string, [number, number]> = { Y: [cx, cy - o], X: [cx - o, cy], B: [cx + o, cy], A: [cx, cy + o] };
  // The device picture's press: a thin ring a small gap away, flashing 260 ms (W21 §2).
  const css = kf("pv9f", [[0, "opacity:0"], [1.0, "opacity:0"], [1.01, "opacity:1"], [1.27, "opacity:1"], [1.4, "opacity:0"], [D, "opacity:0"]], D) + run("pv9f", D);
  const [yx, yy] = at[right ? "B" : "A"];
  const svg = Object.entries(at).map(([n, [x, y]]) => fo(x - 24, y - r, bd(n, 32), 48, 32, "pv-c")).join("") +
    `<circle cx="${yx}" cy="${yy}" r="${r + 4}" class="pv-ring pv9f"/>` +
    lblw(at.B[0], at.B[1] + r + 19, right ? "Yes" : "Back", "middle") + lblw(at.A[0], at.A[1] + r + 19, right ? "Back" : "Yes", "middle");
  const cap = right ? "<b>Yes on the right</b>, as on Nintendo controllers. Xbox-style puts Yes at the bottom." : "<b>Yes at the bottom</b>, as on Xbox and PlayStation. Nintendo-style puts Yes on the right.";
  return { svg, css, cap, still: 1.1 };
}


// ---- Buttons, Help ----
/// A button: its job large, then what it does with RT held and in the keyboard (from the map). Plays once. One block of
/// lines, left-aligned among themselves and centred in the stage as a group; layers named with their button's badge (#15).
function button(ctx: Ctx): Pic {
  const [m, i] = (ctx.focus ?? "").split(":"), l = ctx.map[m]?.[Number(i)];
  // W31 #6: nothing focused on the list (Find a button, the status row): the controller, nothing lit, never a stale sentence.
  if (!l) { const st = kitStyle(getStyle()), W = tokens.map.picture, H = Math.round(pictureHeight(st, W)); return { svg: picture(st, [], W).replace("<svg ", `<svg data-kit="${st}" x="${(SW - W) / 2}" y="${M}" `), css: "", h: H + 2 * M, cap: "Every button's job, its second job and its job in the keyboard.", still: 0 }; }
  const same = (x: Line) => x.buttons.join() === l.buttons.join(), rt = jb("SecondJobs");
  const also = ([["pointer", "Pointer"], ["pointer-rt", `With ${rt} held`], ["keyboard", "In the keyboard"], ["keyboard-rt", `In the keyboard, with ${rt} held`]] as const)
    .filter(([n]) => n !== m).map(([n, say]) => [say, ctx.map[n]?.find(same)] as const).filter(([, x]) => x).slice(0, 2);
  const css = kf("pv15", [[0, "transform:scale(1)"], [0.11, "transform:scale(.82)"], [0.3, "transform:scale(1)"], [1, "transform:scale(1)"]], 1) + `.pv15{animation:pv15 1s ${DEC} 1 both;transform-origin:center}`;
  // The stage hugs what's there (at least 160 tall): the title line 40, its "acts as" 32, a rule with 16 either side, each
  // other place a label 24 and its line 32, 12 between.
  const body = 40 + (l.acts ? 32 : 0) + (also.length ? 33 + also.length * 56 + (also.length - 1) * 12 : 0), h = Math.max(160, body + 2 * M);
  const list = `<div class="pv-row"><span class="pv15" style="display:flex">${badgeLine(l.badges ?? l.buttons.join("|"), 32)}</span><span class="pv-job">${esc(l.job)}</span></div>` +
    (l.acts ? `<div class="pv-row pv-acts">${acts(l.acts, true)}</div>` : "") + (also.length ? `<div class="pv-rule"></div>` : "") +
    also.map(([say, x]) => `<div class="pv-row pv-lab">${quiet(say)}</div><div class="pv-row">${badgeLine(x!.badges ?? x!.buttons.join("|"), 20)}<span class="pv-w">${esc(x!.job)}</span>${acts(x!.acts)}</div>`).join("");
  const svg = `<foreignObject x="${M}" y="${M}" width="${SW - 2 * M}" height="${h - 2 * M}"><div xmlns="http://www.w3.org/1999/xhtml" class="pv-box"><div class="pv-list">${list}</div></div></foreignObject>`;
  return { h, svg, css, cap: `What it does everywhere${also.length ? ", " + also.map(([say]) => say[0].toLowerCase() + say.slice(1)).join(" and ") : ""}.`, still: 0.9 };
}

/// Run setup again: the real steps (setup.ts ALL), numbered; a dot walks them.
function setupSteps(): Pic {
  const n = ALL.length, xa = 64, xb = SW - 64, gap = (xb - xa) / (n - 1), walk = 0.3 + (n - 1) * 0.45, D = walk + 1.9, T = 88;
  let css = "", svg = `<line x1="${xa}" y1="${T + 12}" x2="${xb}" y2="${T + 12}" class="pv-ln"/>`;
  ALL.forEach((s, k) => {
    const x = xa + k * gap, a = 0.3 + k * 0.45;
    css += kf(`pv16n${k}`, [[0, "opacity:.35"], [a, "opacity:.35"], [a + 0.15, "opacity:1"], [D - 0.5, "opacity:1"], [D - 0.3, "opacity:.35"], [D, "opacity:.35"]], D) + run(`pv16n${k}`, D);
    svg += `<g class="pv16n${k}">${tile(x - 12, T, 24)}<text x="${x}" y="${T + 16}" text-anchor="middle" class="pv-num">${k + 1}</text>${lbl(x, T + 42 + (k % 2) * 18, STEP_NAMES[s], "middle")}</g>`;
  });
  css += kf("pv16d", [[0, `transform:translateX(${xa}px);opacity:1`], [0.3, `transform:translateX(${xa}px);opacity:1`], [walk, `transform:translateX(${xb}px);opacity:1`], [D - 0.5, `transform:translateX(${xb}px);opacity:1`], [D - 0.3, `transform:translateX(${xb}px);opacity:0`], [D, `transform:translateX(${xa}px);opacity:0`]], D) + run("pv16d", D, STD);
  svg += `<circle cx="0" cy="${T - 12}" r="${tokens.statusDot / 2}" class="pv-ac pv16d"/>` + fo(M, T + 76, quiet("Skip any step with") + bd("Menu", 20), SW - 2 * M, 24, "pv-c");
  const count = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven"][n] ?? String(n);
  return { svg, css, cap: `${count} short steps, about two minutes. Your settings stay until you change them.`, still: walk + 0.4 };
}

// ---- Look ----
/// What each row of Look changes, in one line: the value you have, then what you see.
function lookSays(f: string, s: Record<string, any>): string {
  const st = String(s["highlight-style"] ?? "glow"), mo = String(s["highlight-motion"] ?? "subtle"), sh = String(s["key-shape"] ?? "soft");
  switch (f) {
    case "highlight-colour": return "Your colour marks the key you're on, what's picked in Settings and the small key beside the pointer.";
    case "highlight-style": return `<b>${name(st)}</b>: ${({ glow: "the key fills with your colour, with a ring round it", solid: "the key fills with your colour, no ring", outline: "only a ring; the key keeps its own colour", lift: "a light tint and a small line under the letter" } as Record<string, string>)[st] ?? ""}.`;
    case "highlight-motion": return `<b>${name(mo)}</b>: ${({ instant: "it jumps straight to the next key", subtle: "it jumps, and the key you left fades out", fluid: "it glides from key to key" } as Record<string, string>)[mo] ?? ""}.`;
    case "key-shape": return `<b>${name(sh)}</b>: ${({ sharp: "nearly square corners", soft: "slightly rounded corners", round: "very round corners" } as Record<string, string>)[sh] ?? ""}.`;
    case "Surprise me": return "Press it for a new mix of theme, colour and key shape. Undo brings yours back.";
    case "Save this look": return "Keeps this theme, colour, highlight and key shape together, so one press brings it back.";
    default: return `<b>${THEMES_NAME(s.theme)}</b>: the colour of your keys and what's behind them.`;
  }
}
const THEMES_NAME = (t: unknown) => (String(t) === "oled" ? "OLED" : name(t ?? "graphite"));
/// The keyboard, the pointer and a tab pill in your theme, colour, size, highlight style and motion.
function look(s: Record<string, any>, f = ""): Pic {
  const t = THEME[s.theme] ?? THEME.graphite;
  const rx = ({ sharp: 3, round: 10 } as Record<string, number>)[s["key-shape"]] ?? 6; // the keys are drawn smaller than the real ones, their corners too
  const kw = 30, h = 28, g = 4, x0 = MID - (10 * kw + 9 * g) / 2, y0 = 128, py = 112, ph = SH - M - py, half = (SW - 2 * M - 8) / 2;
  const kb = keyboard(x0, y0, kw, h, g, t.key, t.special, rx), K = kb.at;
  const walk = ["g", "h", "j", "u", "j", "h"], D = 3.6, st = String(s["highlight-style"] ?? "glow"), motion = String(s["highlight-motion"] ?? "subtle");
  // The highlight walks g h j u j h: Instant jumps, Subtle jumps and the old spot fades in 90 ms, Fluid slides in 140 ms.
  const fr: [number, string][] = [], prev: [number, string][] = [];
  walk.forEach((ch, k) => {
    const [x, y] = K[ch], [px, py2] = K[walk[(k + walk.length - 1) % walk.length]], t0 = k * 0.6;
    if (motion === "fluid") fr.push([t0, `transform:translate(${px}px,${py2}px)`], [t0 + 0.14, `transform:translate(${x}px,${y}px)`], [t0 + 0.59, `transform:translate(${x}px,${y}px)`]);
    else fr.push([t0, `transform:translate(${x}px,${y}px)`], [t0 + 0.59, `transform:translate(${x}px,${y}px)`]);
    prev.push([t0, `transform:translate(${px}px,${py2}px)`], [t0 + 0.59, `transform:translate(${px}px,${py2}px)`]);
  });
  fr.push([D, `transform:translate(${K.g[0]}px,${K.g[1]}px)`]);
  let css = kf("pv17h", fr, D) + `.pv17h{animation:pv17h ${D}s ${motion === "fluid" ? "linear" : "steps(1,end)"} infinite}`;
  if (motion === "subtle") css += kf("pv17q", prev, D) + `.pv17q{animation:pv17q ${D}s steps(1,end) infinite}` + kf("pv17o", [[0, "opacity:.45"], [0.09, "opacity:0"], [0.6, "opacity:0"]], 0.6) + ".pv17o{animation:pv17o .6s linear infinite}";
  // Highlight styles (W17, W21 §2): Glow = a 2 px ring on the key's edge, a hairline of key, the fill; Solid = the
  // fill; Outline = the ring only; Lift = a 25 % tint with a bar under the letter.
  const hl = st === "solid" ? `<rect width="${kw}" height="${h}" rx="${rx}" class="pv-ac"/>`
    : st === "outline" ? `<rect x="1" y="1" width="${kw - 2}" height="${h - 2}" rx="${rx - 1}" class="pv-hlring"/>`
    : st === "lift" ? `<rect width="${kw}" height="${h}" rx="${rx}" class="pv-tint"/><rect x="10" y="${h - 6}" width="10" height="2" rx="1" class="pv-ac"/>`
    : `<rect x="1" y="1" width="${kw - 2}" height="${h - 2}" rx="${rx - 1}" class="pv-hlring"/><rect x="3" y="3" width="${kw - 6}" height="${h - 6}" rx="${Math.max(1, rx - 3)}" class="pv-ac"/>`;
  const dark = st === "glow" || st === "solid";
  const cx = MID, cy = y0 + 46, sx = M + half + 8;
  const svg = `<rect x="${M}" y="${M}" width="${half}" height="80" rx="${P.tile.radius}" class="pv-tile2"/>` + lbl(M + 12, M + 20, "The pointer") + ptr(M + half / 2 - 10, 56) +
    `<rect x="${sx}" y="${M}" width="${half}" height="80" rx="${P.tile.radius}" class="pv-tile2"/>` + lbl(sx + 12, M + 20, "Settings") +
    `<rect x="${sx + half / 2 - 64}" y="60" width="128" height="${P.pill.h}" rx="${P.pill.radius}" class="pv-pill"/>${lbl(sx + half / 2 - 32, 78, "Pointer", "middle")}` +
    `<rect x="${sx + half / 2 + 2}" y="63" width="60" height="22" rx="11" class="pv-ac"/><text x="${sx + half / 2 + 32}" y="78" text-anchor="middle" class="pv-num">Look</text>` +
    `<rect x="${M}" y="${py}" width="${SW - 2 * M}" height="${ph}" rx="${P.tile.radius}" fill="${t.bg}"/>` +
    `<clipPath id="pv17clip"><rect x="${M}" y="${py}" width="${SW - 2 * M}" height="${ph}" rx="${P.tile.radius}"/></clipPath><g clip-path="url(#pv17clip)">` +
    `<g class="pv-kb${t.light ? " pv-light" : ""}">${kb.svg}` +
    (motion === "subtle" ? `<g class="pv17q"><g class="pv17o"><rect width="${kw}" height="${h}" rx="${rx}" class="pv-ac"/></g></g>` : "") +
    `<g class="pv17h">${hl}</g>` +
    (dark ? `<clipPath id="pv17hl"><rect width="${kw}" height="${h}" rx="${rx}" class="pv17h"/></clipPath><g clip-path="url(#pv17hl)" class="pv-dup">${Object.entries(K).map(([ch, [x, y]]) => `<text x="${x + kw / 2}" y="${y + h / 2 + 4}" text-anchor="middle" class="pv-key pv-on">${ch}</text>`).join("")}</g>` : "") +
    `</g></g>`;
  return { svg, css, cap: lookSays(f, s), still: 0.62 };
}

// ---- Typing ----
function autoOpen(s: Record<string, any>): Pic {
  const isOn = s["keyboard-auto-open"] !== false, D = 3.6, bx = 120, bw = 200, by = 52, bh = 36, tip = [bx + 96, by + 18], from = [100, 150];
  const at = (p: number[]) => `transform:translate(${p[0]}px,${p[1]}px)`;
  let css = kf("pv18p", [[0, `${at(from)};opacity:1`], [0.3, `${at(from)};opacity:1`], [1.1, `${at(tip)};opacity:1`], [D - 0.4, `${at(tip)};opacity:1`], [D - 0.2, `${at(tip)};opacity:0`], [D, `${at(from)};opacity:0`]], D) + run("pv18p", D, STD);
  css += kf("pv18a", [[0, "opacity:0"], [1.15, "opacity:0"], [1.2, "opacity:1"], [1.5, "opacity:1"], [1.7, "opacity:0"], [D, "opacity:0"]], D) + run("pv18a", D);
  css += kf("pv18c", [[0, "opacity:0"], [1.2, "opacity:0"], [1.21, "opacity:1"], [D - 0.4, "opacity:1"], [D - 0.3, "opacity:0"], [D, "opacity:0"]], D) + `.pv18c{animation:pv18c ${D}s steps(1) infinite}`;
  // On: the keyboard rises after the click. Off: nothing after the click; the open press, then it rises.
  const up = isOn ? 1.3 : 2.0;
  css += kf("pv18k", [[0, "opacity:0;transform:translateY(12px)"], [up, "opacity:0;transform:translateY(12px)"], [up + 0.14, "opacity:1;transform:translateY(0)"], [D - 0.4, "opacity:1;transform:translateY(0)"], [D - 0.28, "opacity:0;transform:translateY(8px)"], [D, "opacity:0;transform:translateY(12px)"]], D) + run("pv18k", D, DEC);
  if (!isOn) css += kf("pv18y", [[0, "opacity:0"], [1.8, "opacity:0"], [1.9, "opacity:1"], [D - 0.4, "opacity:1"], [D - 0.2, "opacity:0"], [D, "opacity:0"]], D) + run("pv18y", D);
  const inner = `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="10" class="pv-tile2 pv-edged"/>${lbl(bx + 12, by + 23, "Search", "", "pv-big")}` +
    `<rect x="${bx + 66}" y="${by + 9}" width="1.6" height="18" class="pv-ac pv18c"/>` +
    (isOn ? "" : `<g class="pv18y">${fo(bx + bw - 12 - 112, by + 6, jb("OpenKeyboard", 24), 112, 24, "pv-end")}</g>`) +
    `<g class="pv18k">${kbMini(s, MID - 100, 100, 200, 78)}</g>` +
    `<g class="pv18p">${ptr(0, 0)}<g class="pv18a">${fo(-30, 4, jb("Click", 20), 30, 24)}</g></g>`;
  const svg = pcFrame(BIG.x, BIG.y, BIG.w, BIG.h, inner, { sym: symAt(BIG.x, BIG.y, BIG.w, BIG.h, "") });
  const cap = isOn ? `<b>On</b>: click a text box with ${jb("Click")} and the keyboard comes up under it. Off: press ${jb("OpenKeyboard")} when you want it.`
    : `<b>Off</b>: a click into a text box leaves the keyboard closed; press ${jb("OpenKeyboard")} when you want it.`;
  return { svg, css, cap, still: isOn ? 1.6 : 2.4 };
}


// Your Android Inlay: this PC and the handheld on one baseline `b`, their names 8 under them on one shared baseline.
const pc = (x: number, b: number) => `<rect x="${x}" y="${b - 85}" width="120" height="76" rx="8" class="pv-dev"/><rect x="${x + 44}" y="${b - 5}" width="32" height="5" rx="2.5" class="pv-dev"/>` + lblw(x + 60, b + 20, "This PC", "middle");
/// The kit's own wide handheld (public/kit/handhelds2.js, Android Inlay's), 150 wide, its body's foot on the baseline;
/// the plain shape only if the kit didn't load. No Home ring in it, so it can sit inside the stage (unlike the controller).
const HH = (window as unknown as { handheld2?: (k: string, w: number) => { svg: string; VW: number; VH: number } }).handheld2;
/// Its screen, in the picture's own units (the first rect the kit draws).
const handheldScreen = (x: number, b: number): DOMRect => {
  const h = HH?.("wide", 150), q = h?.svg.match(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/)?.slice(1).map(Number);
  if (!h || !q) return new DOMRect(x + 30, b - 56, 90, 48);
  const k = 150 / h.VW;
  return new DOMRect(x + q[0] * k, b - (h.VH + 237) / 2 * k + q[1] * k, q[2] * k, q[3] * k);
};
const handheld = (x: number, b: number, n: string, faded = false) => {
  const h = HH?.("wide", 150), foot = h ? (h.VH + 237) / 2 / h.VW * 150 : 0; // the wide body is 237 of the frame's height, centred
  const body = h ? `<svg x="${x}" y="${b - foot}" width="150" height="${h.VH / h.VW * 150}" viewBox="0 0 ${h.VW} ${h.VH}">${h.svg.replace(/(<path transform="[^"]*" d=")[^"]*/, `$1${SMOOTH.wide}`).replace("<rect ", "<rect data-screen ")}</svg>`
    : `<rect x="${x}" y="${b - 64}" width="150" height="64" rx="18" class="pv-dev"/><rect x="${x + 30}" y="${b - 56}" width="90" height="48" rx="5" class="pv-screen" data-screen/>`;
  return `<g style="opacity:${faded ? 0.5 : 1}">${body}</g>` + lblw(x + 75, b + 20, esc(n), "middle");
};
/// What you copied: a pill with real words in it.
const clip = (cx: number, cy: number, cls = "") => `<g class="${cls}"><rect x="${cx - 28}" y="${cy - P.pill.h / 2}" width="56" height="${P.pill.h}" rx="${P.pill.radius}" class="pv-clip"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" class="pv-cliptx">Hello</text></g>`;
function handheldLink(ctx: Ctx): Pic {
  const l = ctx.link ?? { device: "", reach: true }, px = 44, hx = 246, pcx = px + 60, hcx = hx + 75;
  if (!l.device) { const b = 160; return { svg: pc(px, b) + handheld(hx, b, "Your handheld"), css: "", cap: "<b>Not linked</b>: nothing is sent and nothing listens until you link them.", still: 0 }; }
  if (!l.reach) {
    const b = 144, css = kf("pv22", [[0, "opacity:.55"], [0.8, "opacity:1"], [1.6, "opacity:.55"]], 1.6) + run("pv22", 1.6, STD);
    const svg = pc(px, b) + handheld(hx, b, l.device, true) + `<line x1="${px + 128}" y1="${b - 40}" x2="${hx - 8}" y2="${b - 40}" class="pv-wait"/>` +
      clip(pcx, b - 47) + fo(M, b + 36, stat("Waiting for the same Wi-Fi", "wait", "pv22"), SW - 2 * M, 20, "pv-c");
    return { svg, css, cap: "<b>Out of reach</b>: the clipboard waits and catches up when you're both on the same Wi-Fi again.", still: 0.8 };
  }
  const b = 160, D = 3.6, share = ctx.s["link-clipboard"] !== false, dx = hcx - pcx, dy = 15; // the PC's screen centre to the handheld's
  const css = share ? kf("pv21c", [[0, "transform:translate(0,0);opacity:0"], [0.3, "transform:translate(0,0);opacity:1"], [1.5, `transform:translate(${dx}px,${dy}px);opacity:1`], [1.7, `transform:translate(${dx}px,${dy}px);opacity:0`], [D, "transform:translate(0,0);opacity:0"]], D) + run("pv21c", D, STD) +
    kf("pv21s", [[0, "opacity:0"], [1.6, "opacity:0"], [1.75, "opacity:1"], [3.2, "opacity:1"], [3.4, "opacity:0"], [D, "opacity:0"]], D) + run("pv21s", D) : "";
  // The caption has the copy table's sentence; the label only says where it is now (#14: nothing said twice).
  const svg = pc(px, b) + handheld(hx, b, l.device) + `<line x1="${px + 128}" y1="${b - 40}" x2="${hx - 8}" y2="${b - 40}" class="pv-acl"/>` +
    (share ? clip(pcx, b - 47, "pv21c") + `<g class="pv21s">${clip(hcx, b - 32)}${lbl(hcx, b - 72, "Paste here for an hour", "middle")}</g>` : "");
  return { svg, css, cap: share ? "<b>Linked</b>: copy on one and paste on the other for an hour. Your own clipboard history is never touched." : "<b>Linked</b>, clipboard sharing off: nothing you copy travels.", still: share ? 2.0 : 0 };
}

// ---- W39: pictures for what used to be boxes of words. One set of parts: Inlay's symbol, the corner by the clock, a
// controller, a stick seen from above, a mouse press. Every one plays what the setting does, nothing else.
/// A rounded box as a path, so a row of keys is one shape.
const box = (x: number, y: number, w: number, h: number, r: number) => { const n = (v: number) => +v.toFixed(2); return `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(r)}v${n(h - 2 * r)}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(r)}h${n(2 * r - w)}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(-r)}v${n(2 * r - h)}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(-r)}z`; };
/// Moves a whole picture, so its group sits in the middle of the stage.
const moved = (p: Pic, dx: number, dy: number): Pic => ({ ...p, svg: `<g transform="translate(${dx} ${dy})">${p.svg}</g>` });
/// Inlay's symbol in a 24 box (canvas.rs draws the same one by the clock): lit = on, dim = switched off.
const symbol = (x: number, y: number, s: number, lit: string) => {
  const k = s / 24, key = (i: number, j: number) => box(x + (1.5 + i * 7.5) * k, y + (2 + j * 7.5) * k, 6 * k, 6 * k, 1.7 * k);
  const keys = [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1]].map(([i, j]) => key(i, j)).join("") + box(x + 1.5 * k, y + 17 * k, 21 * k, 5 * k, 1.7 * k), mid = key(1, 1);
  return `<g opacity=".4"><path d="${keys}${mid}" class="pv-symk"/></g><g class="${lit}"><path d="${keys}" class="pv-symk"/><path d="${mid}" class="pv-ac"/></g>`;
};
/// Opacity from 0 to 1 at `a`, back at `b` (seconds) in a loop of D; `lo` where it rests.
const show = (n: string, a: number, b: number, D: number, lo = 0) => kf(n, [[0, `opacity:${lo}`], [a, `opacity:${lo}`], [a + 0.18, "opacity:1"], [b, "opacity:1"], [b + 0.18, `opacity:${lo}`], [D, `opacity:${lo}`]], D) + run(n, D);
// ---- W40: one set of parts for every picture, all from Inlay's own kit ----
// Devices: the kit's controller and handheld, in the button style you use, pressed the way the kit presses (your colour
// and a ring). A PC: the kit's body, edge and dark screen, with a taskbar. Windows, keys and the pointer: the real
// ones, in your theme. Your colour only marks what acts. One line weight (stroke.kitSmall) for every device.
const KITW = 188;
/// The controller, its body `w` wide, centred on height `cy`, `lit` buttons pressed; `cls` animates the whole drawing.
/// `uses`: the buttons this picture is about (W41): a bumper or trigger is drawn only when it's one of them.
const dev = (x: number, cy: number, w: number, lit: string[] = [], cls = "", uses: string[] = lit) => {
  const d = device(kitStyle(getStyle()), lit, w, uses);
  return d.svg.replace(/<svg width="[^"]*" height="[^"]*"/, `<svg x="${x}" y="${(cy - d.h / 2).toFixed(1)}" width="${w}" height="${d.h.toFixed(1)}" class="pv-kit ${cls}" data-mini`);
};
/// The controller at rest with a second copy, pressed, that `cls` shows and hides.
const devPress = (x: number, cy: number, w: number, presses: [string[], string][]) => {
  const uses = presses.flatMap(([b]) => b);
  return dev(x, cy, w, [], "", uses) + presses.map(([b, c]) => dev(x, cy, w, b, `pv-dup ${c}`, uses)).join("");
};
/// A button's name as the kit lights it (jobs → the user's own buttons).
const btn = (id: string) => jobSpec(MAP, id, true).split(/[|+]/).map((b) => b.replace(/>.*/, "").trim()).filter(Boolean);
/// This PC (27 Dec 2026: one monitor, one shape, whatever its size): always 26 : 15, and frame, corners, taskbar and
/// stand shrink with it. The screen's corner is the frame's minus the frame's width, so the two stay parallel.
const PCR = 180 / 312, EDGE = 6, BAR = 20, FOOT = 18, SMALL = 184 / 312, SEDGE = 4, SBAR = 13;
const pcFrame = (x: number, y: number, w: number, h: number, inner: string, o: { sym?: string; foot?: boolean } = {}) => {
  const k = w / BIG.w, e = edgeOf(w), bar = barOf(w), r = 14 * k, ix = x + e, iy = y + e, iw = w - 2 * e, ih = h - 2 * e, id = `pvsc${Math.round(x)}${Math.round(y)}`, by = iy + ih - bar, cx = x + w / 2;
  const a = 9 * k, ap = 16 * k, apps = [-2, -1, 0, 1, 2].map((i) => `<path d="${box(cx + i * ap - a / 2, by + (bar - a) / 2, a, a, 2.5 * k)}" class="pv-line"/>`).join("");
  // The clock as Windows has it, time over date, too small to read here: two quiet lines.
  const clock = [[18, -4], [14, 1.6]].map(([l, dy]) => `<path d="${box(ix + iw - (8 + l) * k, by + bar / 2 + dy * k, l * k, 2.4 * k, 1.2 * k)}" class="pv-line"/>`).join("");
  return (o.foot === false ? "" : `<path d="M${cx - 17 * k} ${y + h}h${34 * k}l${4 * k} ${14 * k}h${-42 * k}z" class="pv-neck"/><rect x="${cx - 38 * k}" y="${y + h + 13 * k}" width="${76 * k}" height="${5 * k}" rx="${2.5 * k}" class="pv-foot"/>`) +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" class="pv-kitbody"/><rect x="${ix}" y="${iy}" width="${iw}" height="${ih}" rx="${r - e}" class="pv-desk" data-screen/>` +
    `<clipPath id="${id}"><rect x="${ix}" y="${iy}" width="${iw}" height="${ih}" rx="${r - e}"/></clipPath><g clip-path="url(#${id})"><rect x="${ix}" y="${by}" width="${iw}" height="${bar}" class="pv-tile2"/>${apps}${o.sym ?? ""}${clock}${inner}</g>`;
};
/// Where Inlay's symbol stands in that PC's taskbar (beside the clock).
const symAt = (x: number, y: number, w: number, h: number, lit: string) => symbol(x + w - edgeOf(w) - 50 * w / BIG.w, y + h - edgeOf(w) - barOf(w) / 2 - 7 * w / BIG.w, 14 * w / BIG.w, lit);
/// Frame and taskbar of a monitor this wide.
const edgeOf = (w: number) => EDGE * w / BIG.w, barOf = (w: number) => BAR * w / BIG.w;
/// A window as Windows draws it: title, then its three small signs.
const wn = (x: number, y: number, w: number, h: number, title: string, inner = "") => {
  const c = x + w - 12, m = y + 10;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" class="pv-win"/>` + lbl(x + 10, y + 14, title) +
    `<path d="M${c - 2.5} ${m - 2.5}l5 5m0-5-5 5M${c - 16.5} ${m - 2.5}h5v5h-5zM${c - 30.5} ${m}h5" class="pv-ctl"/>` + inner;
};
/// A stick up close: the kit's two rings on the kit's body. `cls` moves the cap; `at` leans it.
const kstick = (cx: number, cy: number, r: number, cls = "", o: { lit?: boolean; dx?: number; dy?: number; under?: string } = {}) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" class="pv-kitwell"/>${o.under ?? ""}<g class="${cls}"><circle cx="${cx + (o.dx ?? 0)}" cy="${cy + (o.dy ?? 0)}" r="${(r * 0.62).toFixed(1)}" class="${o.lit ? "pv-kitlit" : "pv-kitcap"}"/></g>`;
/// The keyboard in your theme, on its own panel.
const kbPanel = (s: Record<string, any>, x: number, y: number, kw: number, kh: number, g: number, lit = "", pad = 8) => {
  const t = THEME[s.theme] ?? THEME.graphite, rx = ({ sharp: 0.1, round: 0.36 } as Record<string, number>)[s["key-shape"]] ?? 0.22, w = 10 * kw + 9 * g, h = 3 * kh + 2 * g;
  const kb = keyboard(x + pad, y + pad, kw, kh, g, t.key, t.special, +(rx * kh).toFixed(1), lit);
  return { w: w + 2 * pad, h: h + 2 * pad, svg: `<rect x="${x}" y="${y}" width="${w + 2 * pad}" height="${h + 2 * pad}" rx="10" fill="${t.bg}" class="pv-edged"/><g class="pv-kb${t.light ? " pv-light" : ""}">${kb.svg}</g>` };
};
/// The same keyboard, too small for letters: three rows of keys.
const kbMini = (s: Record<string, any>, x: number, y: number, w: number, h: number) => {
  const t = THEME[s.theme] ?? THEME.graphite, p = h * 0.13, g = w * 0.02, kw = (w - 2 * p - 9 * g) / 10, kh = (h - 2 * p - 2 * g) / 3;
  let keys = "", hot = "";
  for (let j = 0; j < 3; j++) for (let i = 0; i < 10; i++) { const b = box(x + p + i * (kw + g), y + p + j * (kh + g), kw, kh, Math.min(kw, kh) * 0.24); if (j === 1 && i === 5) hot = b; else keys += b; }
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${(h * 0.12).toFixed(1)}" fill="${t.bg}" class="pv-edged" data-kb/><path d="${keys}" fill="${t.key}" class="pv-k pv-km" style="--key-edge:${keyLine(t)}"/><path d="${hot}" class="pv-ac pv-km"${t.light ? ` style="stroke:${keyLine(t)}"` : ""}/>`;
};
/// Two or three lanes: how you push, and how far the pointer gets in the same time.
const lanes = (rows: { push: number; head: string; to: number; lit?: boolean; extra?: string }[]): { svg: string; css: string } => {
  const n = rows.length, H = n === 3 ? 72 : 96, y0 = SH / 2 - (n * H) / 2 - 6, D = 3.6, x0 = 172, W = 204;
  let svg = "", css = "";
  rows.forEach((r, i) => {
    const y = y0 + H * i + H / 2, d = +(W * r.to).toFixed(1), k = `pvl${i}`;
    css += kf(k, [[0, "transform:translateX(0);opacity:1"], [0.4, "transform:translateX(0);opacity:1"], [1.9, `transform:translateX(${d}px);opacity:1`], [3.1, `transform:translateX(${d}px);opacity:1`], [3.3, `transform:translateX(${d}px);opacity:0`], [D, "transform:translateX(0);opacity:0"]], D) + run(k, D) +
      kf(`${k}t`, [[0, "transform:scaleX(0);opacity:1"], [0.4, "transform:scaleX(0);opacity:1"], [1.9, "transform:scaleX(1);opacity:1"], [3.1, "transform:scaleX(1);opacity:1"], [3.3, "transform:scaleX(1);opacity:0"], [D, "transform:scaleX(0);opacity:0"]], D) + run(`${k}t`, D) + `.${k}t{transform-origin:0 50%}`;
    if (i) svg += `<line x1="${M}" y1="${y - H / 2}" x2="${SW - M}" y2="${y - H / 2}" class="pv-sep"/>`;
    svg += kstick(M + 20, y, 20, "", { lit: r.push > 0, dx: r.push * 8 }) + (r.extra ? lbl(M + 52, y - 6, r.head) + fo(M + 48, y + 2, r.extra, 90, 24) : lbl(M + 52, y + 4, r.head)) +
      `<line x1="${x0}" y1="${y}" x2="${x0 + W}" y2="${y}" class="pv-ln"/><line x1="${x0}" y1="${y}" x2="${x0 + d}" y2="${y}" class="pv-acl ${k}t"/><g class="${k}">${ptr(x0, y - 2)}</g>`;
  });
  return { svg, css };
};
function response(s: Record<string, any>): Pic {
  const sel = String(s["pointer-response"] ?? "straight"), q = ({ straight: 1, gentle: 1.5, precise: 2.2 } as Record<string, number>)[sel] ?? 1;
  const at = (p: number) => ((p - DEAD) / (1 - DEAD)) ** q, l = lanes([{ push: 0.4, head: "Small push", to: at(0.4) }, { push: 0.7, head: "Bigger push", to: at(0.7) }, { push: 1, head: "Full push", to: 1 }]);
  return { ...l, cap: `<b>${name(sel)}</b>: ${({ straight: "push a little more, go a little faster. It feels most like a mouse", gentle: "small pushes are calmer, so it's easier to hit small things", precise: "small pushes barely move it, for very exact work" } as Record<string, string>)[sel] ?? ""}. Full push is the same in all three.`, still: 1.9 };
}
function slowest(s: Record<string, any>): Pic {
  const m = Number(s["pointer-slowest"] ?? 0.25), share = Math.abs(m - 0.25) < 0.02 ? "a quarter" : Math.abs(m - 0.5) < 0.02 ? "half" : Math.abs(m - 1 / 3) < 0.02 ? "a third" : `${Math.round(m * 100)} %`;
  const l = lanes([{ push: 1, head: "Full push", to: 1 }, { push: 1, head: "The same, with", to: m, extra: holdJob("Slow") }]);
  return { ...l, cap: `Hold ${jb("Slow")} and the pointer goes <b>${share}</b> as far. Good for small buttons and exact spots.`, still: 1.9 };
}
function boost(s: Record<string, any>): Pic {
  const v = !!s["pointer-boost"], l = lanes([{ push: 1, head: "At first", to: 0.5 }, { push: 1, head: "Keep pushing", to: v ? 1 : 0.5 }]);
  return { ...l, cap: v ? "<b>On</b>: keep a full push and the pointer doubles its speed after a moment. Handy on big screens." : "<b>Off</b>: the pointer keeps one speed. Switched on, it doubles when you keep pushing.", still: 1.9 };
}
/// Speed, true to scale: at full push the pointer crosses the screen's width in (width ÷ height) ÷ speed seconds.
const BIG = { x: 64, y: 34, w: 312, h: 180 };
function speed(s: Record<string, any>): Pic {
  const v = Number(s["pointer-speed"] ?? 1.5), aspect = screen.width / screen.height || 16 / 9, cross = aspect / v, D = Math.max(2.4, cross + 1.65), end = 0.5 + cross, x0 = BIG.x + EDGE + 8, w = BIG.w - 2 * EDGE - 40, y = 110;
  const css = kf("pv2p", [[0, "transform:translateX(0);opacity:1"], [0.5, "transform:translateX(0);opacity:1"], [end, `transform:translateX(${w}px);opacity:1`], [D - 0.25, `transform:translateX(${w}px);opacity:1`], [D - 0.05, `transform:translateX(${w}px);opacity:0`], [D, "transform:translateX(0);opacity:0"]], D) + run("pv2p", D) +
    kf("pv2t", [[0, "transform:scaleX(0);opacity:.6"], [0.5, "transform:scaleX(0);opacity:.6"], [end, "transform:scaleX(1);opacity:.6"], [D - 0.25, "transform:scaleX(1);opacity:.6"], [D - 0.05, "transform:scaleX(1);opacity:0"], [D, "transform:scaleX(0);opacity:0"]], D) + run("pv2t", D) + ".pv2t{transform-origin:0 50%}";
  const words = cross < 0.7 ? "under a second" : cross <= 1.4 ? "about a second" : `about ${Math.round(cross)} seconds`;
  return { svg: pcFrame(BIG.x, BIG.y, BIG.w, BIG.h, `<line x1="${x0}" y1="${y}" x2="${x0 + w}" y2="${y}" class="pv-acl pv2t"/><g class="pv2p">${ptr(x0, y)}</g>`, { sym: symAt(BIG.x, BIG.y, BIG.w, BIG.h, "") }), css, cap: `This is the real speed: a full push crosses your screen in <b>${words}</b>.`, still: 0.5 + cross * 0.62 };
}
/// Two-part pictures: the controller on the left, what happens on the PC on the right.
const PCX = 232, PCW = 184, PCH = Math.round(PCW * PCR);
const PY = (under = false) => (SH - PCH - FOOT * SMALL) / 2 - (under ? 22 : 0), DY = (under = false) => SH / 2 - (under ? 22 : 0);
const lineOf = (x: number, w: number, inner: string) => fo(x, 212, inner, w, 24, "pv-c");
function startStop(f: string, s: Record<string, any>): Pic {
  const v = on(s[f]), D = 3.6, still = 2;
  if (f === "start-with-windows" || f === "start-switched-on") {
    const sw = f === "start-switched-on", there = sw || v, lit = sw ? v : on(s["start-switched-on"]), k = 26;
    // The corner by the clock, close up: the same taskbar, twice the size.
    const x = 96, y = 74, w = 248, h = 112, bar = 44, by = y + h - bar;
    const css = show("pv40a", 0.7, D - 0.4, D) + show("pv40b", 1.2, D - 0.4, D);
    const svg = `<linearGradient id="pv40f"><stop offset="0" stop-color="black"/><stop offset=".3" stop-color="white"/></linearGradient><mask id="pv40m" maskUnits="userSpaceOnUse" x="${x - 2}" y="${y - 2}" width="${w + 4}" height="${h + 4}"><rect x="${x - 2}" y="${y - 2}" width="${w + 4}" height="${h + 4}" fill="url(#pv40f)"/></mask><g mask="url(#pv40m)"><clipPath id="pv40c"><path d="M${x} ${y}h${w - 14}a14 14 0 0 1 14 14v${h - 28}a14 14 0 0 1-14 14h${14 - w}z"/></clipPath><g clip-path="url(#pv40c)"><rect x="${x}" y="${y}" width="${w}" height="${h}" class="pv-kitscreen0"/><rect x="${x}" y="${by}" width="${w}" height="${bar}" class="pv-tile2"/>` +
      [0, 1, 2].map((i) => `<rect x="${x + 20 + i * 34}" y="${by + 11}" width="22" height="22" rx="6" class="pv-line"/>`).join("") + "</g>" +
      `<path d="M${x} ${y}h${w - 14}a14 14 0 0 1 14 14v${h - 28}a14 14 0 0 1-14 14h${14 - w}" class="pv-kitln"/><text x="${x + w - 16}" y="${by + 27}" text-anchor="end" class="pv-lblw">20:15</text>` +
      (there ? `<g class="pv40a">${symbol(x + w - 92, by + 9, k, lit ? "pv40b" : "pv-none")}</g>` : "") + "</g>";
    const cap = !sw ? (v ? "<b>On</b>: Inlay is there whenever you start your PC, waiting beside the clock." : "<b>Off</b>: open Inlay yourself when you want it.")
      : v ? "<b>On</b>: your controller works as soon as Inlay starts." : `<b>Off</b>: Inlay waits, dimmed. Hold ${jb("InlayOnOff")} to switch it on.`;
    return { svg, css, cap, still };
  }
  const comes = f === "pad-connect-on", py = PY(), y = DY();
  const css = show("pv40p", comes ? 0.6 : 0, comes ? D - 0.5 : 1.0, D, 0.35) + show("pv40s", comes ? 1.1 : 0, comes ? D - 0.5 : 1.5, D);
  const cls = v ? "pv40s" : comes ? "pv-none" : "";
  const svg = dev(M, y, KITW, [], "pv40p") + pcFrame(PCX, py, PCW, PCH, `<g class="${cls}">${ptr(PCX + 78, py + 36)}</g>`, { sym: symAt(PCX, py, PCW, PCH, cls) });
  const cap = comes ? (v ? "<b>On</b>: switch your controller on and Inlay is ready. Its pointer appears." : `<b>Off</b>: nothing changes. Hold ${jb("InlayOnOff")} when you want Inlay.`)
    : v ? "<b>On</b>: your controller goes and Inlay switches off with it. Your mouse and keyboard always work." : "<b>Off</b>: Inlay stays on and waits for your controller.";
  return { svg, css, cap, still };
}
/// Sound waves from a key or the controller: `n` of three arcs in your colour, the rest quiet. Both sides or one.
const waves = (cx: number, cy: number, r0: number, n: number, sides: number[], id: string, D: number, t: number) => {
  let css = "", svg = "";
  for (let i = 0; i < 3; i++) {
    const r = r0 + i * 14, lit = i < n, a = (24 - i * 3) * Math.PI / 180, dx = r * Math.cos(a), dy = r * Math.sin(a), c = lit ? `${id}${i}` : "";
    if (lit) css += show(`${id}${i}`, t + i * 0.07, t + 0.55 + i * 0.07, D, 0.25);
    for (const d of sides) svg += `<path d="M${(cx + d * dx).toFixed(1)} ${(cy - dy).toFixed(1)}A${r} ${r} 0 0 ${d > 0 ? 1 : 0} ${(cx + d * dx).toFixed(1)} ${(cy + dy).toFixed(1)}" class="${lit ? "pv-acl" : "pv-ln"} ${c}"/>`;
  }
  return { css, svg };
};
/// A key goes down and you hear it. The keys are yours: theme, colour and shape.
function sounds(s: Record<string, any>, f: string): Pic {
  const v = String(s["keyboard-sounds"] ?? "soft"), off = v === "off", D = 1.8, vol = Number(s["sound-volume"] ?? 1), n = off ? 0 : vol < 0.7 ? 1 : vol <= 1.05 ? 2 : 3;
  const t = THEME[s.theme] ?? THEME.graphite, k = 60, g = 8, x = MID - (3 * k + 2 * g) / 2, y = (SH - k) / 2, rx = ({ sharp: 6, round: 22 } as Record<string, number>)[s["key-shape"]] ?? 13;
  const w = waves(MID, SH / 2, 122, n, [1, -1], "pv41a", D, 0.36);
  const css = w.css + kf("pv41k", [[0, "transform:scale(1)"], [0.3, "transform:scale(1)"], [0.36, "transform:scale(.94)"], [0.52, "transform:scale(1)"], [D, "transform:scale(1)"]], D) + run("pv41k", D);
  const key = (i: number, c: string, lit: boolean) => { const kx = x + i * (k + g); return `<g class="${lit ? "pv41k pv-own" : ""}">` + (lit ? `<rect x="${kx - 5}" y="${y - 5}" width="${k + 10}" height="${k + 10}" rx="${rx + 5}" class="pv-hlring"/>` : "") + `<rect x="${kx}" y="${y}" width="${k}" height="${k}" rx="${rx}" ${lit ? 'class="pv-ac"' : `fill="${t.key}" class="pv-k"`}/><text x="${kx + k / 2}" y="${y + k / 2 + 8}" text-anchor="middle" class="pv-glyph${lit ? "" : t.light ? " pv-ink" : " pv-white"}">${c}</text></g>`; };
  const svg = `<rect x="${x - 12}" y="${y - 12}" width="${3 * k + 2 * g + 24}" height="${k + 24}" rx="16" fill="${t.bg}" class="pv-edged"/>` + key(0, "f", false) + key(2, "h", false) + key(1, "g", true) + w.svg;
  const cap = off ? "<b>Off</b>: you type without a sound." : f === "sound-volume" ? `${["Quieter", "Normal volume", "Louder"][n - 1]}. This changes only Inlay's keyboard, never your music or games.` : `<b>${name(v)}</b>: ${SOUND_HINT[v][0].toLowerCase() + SOUND_HINT[v].slice(1)}. Letters, Space, Delete and Enter each sound a little different.`;
  return { svg, css, cap, still: 0.7 };
}
function vibration(s: Record<string, any>): Pic {
  const v = String(s.vibration ?? "normal"), n = ({ off: 0, light: 1, normal: 2, strong: 3 } as Record<string, number>)[v] ?? 2, D = 2, W = 200, w = waves(MID, SH / 2, 128, n, [1, -1], "pv42a", D, 0.4);
  const css = w.css + (n ? kf("pv42p", [[0, "transform:translateX(0)"], [0.4, "transform:translateX(0)"], ...[1, 2, 3, 4, 5, 6].map((k) => [0.4 + k * 0.05, `transform:translateX(${k % 2 ? n * 0.7 : -n * 0.7}px)`] as [number, string]), [0.75, "transform:translateX(0)"], [D, "transform:translateX(0)"]], D) + run("pv42p", D) : "");
  return { svg: w.svg + `<g class="pv42p">${dev((SW - W) / 2, SH / 2, W)}</g>`, css, cap: n ? `<b>${name(v)}</b>: a short buzz when Inlay switches on or off, and when a window lifts or settles. Never while you type or point.` : "<b>Off</b>: your controller never buzzes for Inlay.", still: 0.7 };
}
function restPic(v: string): Pic {
  const rest = ({ small: 14, normal: 26, large: 40 } as Record<string, number>)[v] ?? 26, D = 4, creep = v === "small", cx = 100, cy = SH / 2, py = PY();
  const css = kf("pv43s", [[0, "transform:translate(0,0)"], [0.8, "transform:translate(8px,-5px)"], [1.7, "transform:translate(16px,3px)"], [2.6, "transform:translate(9px,8px)"], [3.4, "transform:translate(-3px,2px)"], [D, "transform:translate(0,0)"]], D) + run("pv43s", D, "ease-in-out") +
    (creep ? kf("pv43p", [[0, "transform:translateX(0)"], [1.3, "transform:translateX(0)"], [2.1, "transform:translateX(18px)"], [3.6, "transform:translateX(18px)"], [D, "transform:translateX(0)"]], D) + run("pv43p", D, STD) : "");
  // The dot is the stick's middle; while it stays inside the ring, nothing moves.
  const svg = `<circle cx="${cx}" cy="${cy}" r="76" class="pv-kitwell"/><g class="pv43s"><circle cx="${cx}" cy="${cy}" r="50" class="pv-kitcap"/></g><circle cx="${cx}" cy="${cy}" r="${rest}" class="pv-band"/><circle cx="${cx}" cy="${cy}" r="${rest}" class="pv-ring"/><g class="pv43s"><circle cx="${cx}" cy="${cy}" r="5" class="pv-symk"/></g>` +
    pcFrame(PCX, py, PCW, PCH, `<g class="pv43p">${ptr(PCX + 78, py + 36)}</g>`, { sym: symAt(PCX, py, PCW, PCH, "") });
  return { svg, css, cap: v === "large" ? "<b>A lot</b>: for a worn stick that never quite rests. You push a little further before anything moves." : creep ? "<b>A little</b>: the smallest push counts, but a worn stick can make the pointer creep." : "<b>Normal</b>: the stick can wobble inside the ring and the pointer stands still.", still: 1.7 };
}
const pageLines = (x: number, y: number, n: number, w: number, hot = -1) => Array.from({ length: n }, (_, i) => `<rect x="${x}" y="${y + i * 16}" width="${(w * [1, 0.8, 0.93, 0.62, 1, 0.86][i % 6]).toFixed(0)}" height="5" rx="2.5" class="${i === hot ? "pv-ac" : "pv-line"}"/>`).join("");
function directionPic(v: string): Pic {
  const D = 3, touch = v === "paper", cx = 100, cy = SH / 2, py = PY(), d = touch ? -48 : 48, wx = PCX + SEDGE + 24, wy = py + SEDGE + 5, ww = PCW - 2 * SEDGE - 48, wh = PCH - 2 * SEDGE - SBAR - 10;
  const css = kf("pv44s", [[0, "transform:translateY(0)"], [0.5, "transform:translateY(0)"], [0.7, "transform:translateY(-22px)"], [2.1, "transform:translateY(-22px)"], [2.3, "transform:translateY(0)"], [D, "transform:translateY(0)"]], D) + run("pv44s", D, STD) + show("pv44l", 0.55, 2.1, D) +
    kf("pv44d", [[0, "transform:translateY(0)"], [0.7, "transform:translateY(0)"], [2.1, `transform:translateY(${d}px)`], [2.75, `transform:translateY(${d}px)`], [D, "transform:translateY(0)"]], D) + run("pv44d", D, STD);
  const win = wn(wx, wy, ww, wh, "Page", `<clipPath id="pv44c"><rect x="${wx}" y="${wy + 22}" width="${ww}" height="${wh - 24}"/></clipPath><g clip-path="url(#pv44c)"><g class="pv44d">${pageLines(wx + 12, wy - 72, 16, ww - 24, 8)}</g></g>`);
  const svg = kstick(cx, cy, 76, "pv44s", { under: "" }) + `<g class="pv44l">${kstickCap(cx, cy, 76, "pv44s")}</g>` + pcFrame(PCX, py, PCW, PCH, win, { sym: symAt(PCX, py, PCW, PCH, "") });
  return { svg, css, cap: touch ? "<b>Like touch</b>: push up and the page moves up, as if you dragged it with a finger." : "<b>Like a wheel</b>: push up to see what's further up the page, as a mouse wheel does.", still: 1.8 };
}
const kstickCap = (cx: number, cy: number, r: number, cls: string) => `<g class="${cls}"><circle cx="${cx}" cy="${cy}" r="${(r * 0.62).toFixed(1)}" class="pv-kitlit"/></g>`;
/// Scrolling: a full push beside half a push. The scroll curve is 2.0, so half a push is ((0.5 − 0.15) / 0.85)² ≈ 0.17.
function scrolling(s: Record<string, any>): Pic {
  const g = ((0.5 - DEAD) / (1 - DEAD)) ** 2, full = (1.2 * 130) / Number(s["scroll-speed"] ?? 130), w = 188, y = 24, h = 164;
  const doc = (x: number, cls: string, title: string) => wn(x, y, w, h, title, `<clipPath id="${cls}c"><rect x="${x}" y="${y + 24}" width="${w}" height="${h - 26}"/></clipPath><g clip-path="url(#${cls}c)"><g class="${cls}">${pageLines(x + 16, y + 34, 18, w - 32)}</g></g>`);
  const css = kf("pv5a", [[0, "transform:translateY(0)"], [1, "transform:translateY(-96px)"]], 1) + `.pv5a{animation:pv5a ${full.toFixed(2)}s linear infinite}.pv5b{animation:pv5a ${(full / g).toFixed(2)}s linear infinite}`;
  const foot = (x: number, p: number, t: string) => kstick(x + 46, 216, 20, "", { lit: true, dy: -8 * p }) + lbl(x + 76, 220, t);
  return { svg: doc(M, "pv5a", "Page") + doc(SW - M - w, "pv5b", "Page") + foot(M, 1, "Full push") + foot(SW - M - w, 0.5, "Half a push"), css, cap: `How fast pages move with ${jb("Scroll")}. A light push is always slow enough to read along.`, still: 0.5 };
}
function keyPic(v: boolean): Pic {
  const D = 2.6, x = BIG.x + 104, y = 50, big = (k: string) => `<svg x="${x}" y="${y}" width="112" height="112" viewBox="0 0 40 40" overflow="visible"><path d="${ARROW_D}" class="pv-arrow" stroke-width="1" stroke-linejoin="round"/>${k}</svg>`;
  const css = kf("pv45k", [[0, "transform:scale(1)"], [0.8, "transform:scale(1)"], [0.88, "transform:scale(.82)"], [1.15, "transform:scale(.82)"], [1.3, "transform:scale(1)"], [D, "transform:scale(1)"]], D) + run("pv45k", D);
  return { svg: pcFrame(BIG.x, BIG.y, BIG.w, BIG.h, big(v ? `<g class="pv45k pv-own"><rect x="24.5" y="24.5" width="13" height="13" rx="3.4" class="pv-litkey" stroke-width="1"/></g>` : ""), { sym: symAt(BIG.x, BIG.y, BIG.w, BIG.h, "") }), css, cap: v ? "<b>On</b>: a small key in your colour shows that Inlay is on. It dips when you press." : "<b>Off</b>: just your own pointer.", still: 0.4 };
}
function wordsPic(v: boolean, s: Record<string, any>): Pic {
  const D = 4, kw = 28, g = 4, T = ["c", "o", "n", "t", "r"], kx = MID - (10 * kw + 9 * g + 16) / 2, w = 10 * kw + 9 * g + 16, y = (SH - 52 - (3 * 26 + 2 * g + 16) - (v ? 34 : 0)) / 2;
  let css = kf("pv46w", [[0, "opacity:0"], [1.6, "opacity:0"], [1.75, "opacity:1"], [3.6, "opacity:1"], [3.8, "opacity:0"], [D, "opacity:0"]], D) + run("pv46w", D) + kf("pv46r", [[0, "opacity:0"], [2.5, "opacity:0"], [2.51, "opacity:1"], [3.6, "opacity:1"], [3.8, "opacity:0"], [D, "opacity:0"]], D) + run("pv46r", D);
  T.forEach((_, i) => { css += kf(`pv46l${i}`, [[0, "opacity:0"], [0.4 + i * 0.22, "opacity:0"], [0.41 + i * 0.22, "opacity:1"], [3.6, "opacity:1"], [3.8, "opacity:0"], [D, "opacity:0"]], D) + run(`pv46l${i}`, D); });
  const words = `<text x="${kx + 14}" y="${y + 25}" class="pv-lblw">${T.map((c, i) => `<tspan class="pv46l${i}">${c}</tspan>`).join("")}${v ? `<tspan class="pv46r">oller</tspan>` : ""}</text>`;
  const t = THEME[s.theme] ?? THEME.graphite, top = v ? 34 : 0, kb = kbPanel(s, kx, y + 52 + top, kw, 26, g, "");
  const panel = `<rect x="${kx}" y="${y + 52}" width="${w}" height="${kb.h + top}" rx="10" fill="${t.bg}" class="pv-edged"/>`;
  const strip = v ? `<g class="pv46w${t.light ? " pv-onlight" : ""}"><rect x="${kx + 8}" y="${y + 58}" width="120" height="28" rx="7" class="pv-tl pv-tl-lit"/>${fo(kx + 16, y + 60, `<span class="pv-w">controller</span>${jb("TakeWord", 20)}`, 116, 24)}${lblw(kx + 176, y + 77, "control", "middle")}${lblw(kx + 270, y + 77, "contract", "middle")}</g>` : "";
  return { svg: `<rect x="${kx}" y="${y}" width="${w}" height="40" rx="10" class="pv-win"/>${words}${panel}${kb.svg.replace(/^<rect[^>]*>/, "")}${strip}`, css, cap: v ? `<b>On</b>: type a few letters, then ${jb("TakeWord")} takes the first word. Nothing you type leaves this PC.` : "<b>Off</b>: just the letters you type.", still: 2.9 };
}
/// The keyboard on your screen at the size you pick (keyboard.rs SIZES 1 · 1.2 · 1.4), the other two as outlines.
function sizePic(v: number, s: Record<string, any>): Pic {
  const S = [1, 1.2, 1.4], W = 170, H = 66, foot = BIG.y + BIG.h - EDGE - BAR - 6, at = (k: number) => ({ w: W * S[k], h: H * S[k], x: MID - W * S[k] / 2, y: foot - H * S[k] }), n = at(v);
  const ring = (k: number) => k === v ? "" : `<rect x="${at(k).x}" y="${at(k).y}" width="${at(k).w}" height="${at(k).h}" rx="${8 * S[k]}" class="pv-ln"/>`;
  return { svg: pcFrame(BIG.x, BIG.y, BIG.w, BIG.h, [2, 1, 0].filter((k) => k > v).map(ring).join("") + kbMini(s, n.x, n.y, n.w, n.h) + [1, 0].filter((k) => k < v).map(ring).join(""), { sym: symAt(BIG.x, BIG.y, BIG.w, BIG.h, "") }), css: "",
    cap: `<b>${["Normal", "Large", "Largest"][v]}</b>${v ? `: ${["", "a fifth", "two fifths"][v]} bigger, easier to read from the sofa` : ": the outlines show Large and Largest"}. While you type, ${jb("KeyboardSize")} changes it too.`, still: 0 };
}
function hintsPic(v: boolean, s: Record<string, any>): Pic {
  const t = THEME[s.theme] ?? THEME.graphite, h = 52, g = 8, y = 76, x = 56, w = SW - 2 * x, rx = ({ sharp: 5, round: 18 } as Record<string, number>)[s["key-shape"]] ?? 11, ink = t.light ? " pv-ink" : " pv-white";
  const K: [number, number, number, string, string][] = [[x, y, 92, IC.shift, btn("Shift")[0] ?? "RT"], [x + w - 92, y, 92, IC.del, btn("Delete")[0] ?? "X"], [x + 60, y + h + g, w - 120, "", btn("Space")[0] ?? "Y"]];
  const letters = ["z", "x", "c"].map((c, i) => { const kw = (w - 184 - 4 * g) / 3, lx = x + 92 + g + i * (kw + g); return `<rect x="${lx}" y="${y}" width="${kw}" height="${h}" rx="${rx}" fill="${t.key}" class="pv-k"/><text x="${lx + kw / 2}" y="${y + h / 2 + 7}" text-anchor="middle" class="pv-glyph${ink}">${c}</text>`; }).join("");
  const svg = `<rect x="${x - 14}" y="${y - 14}" width="${w + 28}" height="${2 * h + g + 28}" rx="16" fill="${t.bg}" class="pv-edged"/>` + letters + `<g class="pv-kb${t.light ? " pv-light" : ""}">` + K.map(([kx, ky, kw, d]) => `<rect x="${kx}" y="${ky}" width="${kw}" height="${h}" rx="${rx}" fill="${t.special}" class="pv-k"/>` + (d ? icon(d, kx + kw / 2 - 11, ky + h / 2 - 11, 22, "pv-kic") : `<text x="${kx + kw / 2}" y="${ky + h / 2 + 4}" text-anchor="middle" class="pv-key">Space</text>`)).join("") + "</g>" +
    (v ? K.map(([kx, ky, kw, , b]) => fo(kx + kw - 42, ky + 3, bd(b, 20), 38, 20, "pv-end")).join("") : "");
  return { svg, css: "", cap: v ? "<b>On</b>: keys show the button that does the same, so you learn the quick ways as you type." : "<b>Off</b>: plain keys. The buttons still work.", still: 0 };
}
/// Settling on an edge: the band is the true share of the screen's working height (settings.rs SNAPS: close 6 %, far 15 %).
function snap(s: Record<string, any>): Pic {
  const v = String(s["keyboard-snap"] ?? "close"), share = ({ off: 0, close: 0.06, far: 0.15 } as Record<string, number>)[v] ?? 0.06, ix = BIG.x + EDGE, iy = BIG.y + EDGE, iw = BIG.w - 2 * EDGE, scrH = BIG.h - 2 * EDGE - BAR, kw = 130, kh = 50, kx = MID - kw / 2;
  const band = scrH * share, D = 4.4, rest = scrH - kh - 4, letGo = rest - (band ? band - 5 : 24), end = band ? rest : letGo;
  const css = kf("pv19k", [[0, "transform:translateY(0);opacity:1"], [0.4, "transform:translateY(0);opacity:1"], [1.6, `transform:translateY(${letGo}px);opacity:1`], [1.8, `transform:translateY(${letGo}px);opacity:1`], [2.1, `transform:translateY(${end}px);opacity:1`], [3.6, `transform:translateY(${end}px);opacity:1`], [3.8, `transform:translateY(${end}px);opacity:0`], [D, "transform:translateY(0);opacity:0"]], D) + run("pv19k", D, STD) +
    kf("pv19b", [[0, "opacity:.5"], [1.5, "opacity:.5"], [1.6, "opacity:1"], [2.3, "opacity:1"], [2.6, "opacity:.5"], [D, "opacity:.5"]], D) + run("pv19b", D);
  const inner = (band ? `<rect x="${ix}" y="${iy + scrH - band}" width="${iw}" height="${band}" class="pv-band pv19b"/><rect x="${ix}" y="${iy}" width="${iw}" height="${band}" class="pv-band pv19b"/>` : "") + `<g class="pv19k">${kbMini(s, kx, iy + 4, kw, kh)}</g>`;
  return { svg: pcFrame(BIG.x, BIG.y, BIG.w, BIG.h, inner, { sym: symAt(BIG.x, BIG.y, BIG.w, BIG.h, "") }), css, cap: band ? `<b>${name(v)}</b>: hold ${jb("SecondJobs")} and move the keyboard with ${push("MoveKeyboard", "UD")}. Let go near the top or bottom and it settles on the edge.` : `<b>Off</b>: hold ${jb("SecondJobs")}, move the keyboard with ${push("MoveKeyboard", "UD")}, and it stays where you let go.`, still: 2.9 };
}
/// Windows settling on an edge while you carry them (grab.rs EDGE_REACH, drawn to scale of a 1080 screen, close up).
function edges(s: Record<string, any>): Pic {
  const v = String(s["window-edges"] ?? "strong"), reach = ({ off: 0, light: 8, medium: 14, strong: 22 } as Record<string, number>)[v] ?? 22, D = 5, R = BIG.x + BIG.w - EDGE, wx = 96, ww = 130, wy = 62, wh = 92, at = R - (wx + ww), st = 24;
  const fr: [number, string][] = reach ? [[0, "transform:translateX(0);opacity:1"], [0.5, "transform:translateX(0);opacity:1"], [1.5, `transform:translateX(${at - reach}px);opacity:1`], [1.8, `transform:translateX(${at}px);opacity:1`], [4.2, `transform:translateX(${at}px);opacity:1`], [4.5, `transform:translateX(${at}px);opacity:0`], [D, "transform:translateX(0);opacity:0"]]
    : [[0, "transform:translateX(0);opacity:1"], [0.5, "transform:translateX(0);opacity:1"], [2.2, `transform:translateX(${at + st}px);opacity:1`], [4.2, `transform:translateX(${at + st}px);opacity:1`], [4.5, `transform:translateX(${at + st}px);opacity:0`], [D, "transform:translateX(0);opacity:0"]];
  const css = kf("pv7w", fr, D) + run("pv7w", D, STD) + kf("pv7b", [[0, "opacity:.5"], [1.4, "opacity:.5"], [1.6, "opacity:1"], [4.0, "opacity:1"], [4.4, "opacity:.5"], [D, "opacity:.5"]], D) + run("pv7b", D);
  const inner = (reach ? `<rect x="${R - reach}" y="${BIG.y + EDGE}" width="${reach}" height="${BIG.h - 2 * EDGE - BAR}" class="pv-band pv7b"/>` : "") + `<g class="pv7w">${wn(wx, wy, ww, wh, "Your window")}<rect x="${wx}" y="${wy}" width="${ww}" height="${wh}" rx="8" class="pv-carry"/>${ptr(wx + 46, wy + 34, true)}</g>`;
  return { svg: pcFrame(BIG.x, BIG.y, BIG.w, BIG.h, inner, { sym: symAt(BIG.x, BIG.y, BIG.w, BIG.h, "") }), css, cap: reach ? `<b>${name(v)}</b>: carry a window with ${jb("SecondJobs")} + ${jb("GrabWindow")} and it lines up with the edge by itself. Keep pushing to go past.` : "<b>Off</b>: a window you carry goes past the edge without stopping.", still: 2.6 };
}
/// Other programs using your controller: one press reaches two programs, so it acts twice.
function others(ctx: Ctx): Pic {
  const other = ctx.others, D = 3.2, cy = DY(), x = 236, w = 180, wh = 64, b = btn("Click");
  const css = show("pv10l", 0.5, 2.3, D) + show("pv10w", 0.85, 2.3, D);
  const card = (yy: number, who: string) => wn(x, yy, w, wh, who, `<g class="pv10w">${fo(x + 10, yy + 26, `${jb("Click", 24)}<span class="pv-w">Click</span>`, w - 20, 28)}</g><rect x="${x}" y="${yy}" width="${w}" height="${wh}" rx="8" class="pv-carry pv10w"/>`);
  const left = devPress(M, cy, KITW, [[b, "pv10l"]]), bx = M + KITW + 8;
  if (!other) return { svg: left + `<path d="M${bx} ${SH / 2}H${x - 6}" class="pv-acl pv10l"/>` + card(SH / 2 - wh / 2, "Inlay"), css, cap: other === undefined ? "Looking for other programs that use your controller…" : "<b>All clear</b>: only Inlay answers, so one press does one thing. It looks again each time you open Settings.", still: 1.6 };
  const y1 = SH / 2 - wh - 8, y2 = SH / 2 + 8;
  return { svg: left + `<path d="M${bx} ${cy}C${bx + 14} ${cy} ${x - 20} ${y1 + wh / 2} ${x - 6} ${y1 + wh / 2}M${bx} ${cy}C${bx + 14} ${cy} ${x - 20} ${y2 + wh / 2} ${x - 6} ${y2 + wh / 2}" class="pv-acl pv10l"/>` + card(y1, "Inlay") + card(y2, esc(other)), css, cap: `One press reaches both, so it acts twice. Open this row to see what you can do.`, still: 1.6 };
}
// ---- Comfort ----
/// A press on a time line: `bars` = [from, to] in seconds, `b` its badge. Bars slide in behind a clip (transform only).
const press = (n: string, D: number, bars: [number, number][], x0: number, x1: number, y: number, b: string) => {
  const a0 = x0 + 48, X = (t: number) => a0 + (x1 - a0) * t / D, len = (a: number, z: number) => Math.max(1, X(z) - X(a) - 12);
  const css = bars.map(([a, z], i) => { const off = `transform:translateX(${(-len(a, z) - 14).toFixed(1)}px)`; return kf(`${n}${i}`, [[0, off], [a, off], [z, "transform:translateX(0)"], [D, "transform:translateX(0)"]], D) + run(`${n}${i}`, D); }).join("");
  return { css, svg: fo(x0, y - 12, b, 44, 24, "pv-c") + `<line x1="${a0}" y1="${y}" x2="${x1}" y2="${y}" class="pv-ln"/>` + bars.map(([a, z], i) => { const at = `x="${X(a).toFixed(1)}" y="${y - 6}" width="${(len(a, z) + 12).toFixed(1)}" height="12" rx="6"`; return `<clipPath id="${n}c${i}"><rect ${at}/></clipPath><g clip-path="url(#${n}c${i})"><rect ${at} class="pv-ac ${n}${i}"/></g>`; }).join("") };
};
function onePress(v: boolean, ctx: Ctx): Pic {
  const D = 3.6, x0 = 228, x1 = SW - M, rtB = btn("SecondJobs"), job = ctx.map["pointer-rt"]?.find((l) => l.buttons.includes("X"))?.job ?? "Undo", R: [number, number] = v ? [0.5, 0.8] : [0.5, 2.4];
  const a = press("pv50r", D, [R], x0, x1, 98, jb("SecondJobs", 24)), b = press("pv50a", D, [[1.7, 2.2]], x0, x1, 142, bd("X", 24));
  const css = a.css + b.css + show("pv50o", 1.9, D - 0.3, D) + show("pv50l", R[0], R[1], D) + show("pv50x", 1.7, 2.2, D);
  return { svg: devPress(M, DY(), KITW, [[rtB, "pv50l"], [["X"], "pv50x"]]) + lbl(x0 + 48, 66, v ? "Tap, let go, press" : "Hold, and press") + a.svg + b.svg + `<g class="pv50o">${fo(x0, 182, `<span class="pv-w">${esc(job)}</span>`, x1 - x0, 24, "pv-c")}</g>`, css,
    cap: v ? `<b>On</b>: tap ${jb("SecondJobs")}, let go, then press the other button. Tap ${jb("SecondJobs")} again if you change your mind.` : `<b>Off</b>: keep ${jb("SecondJobs")} held while you press the other button.`, still: v ? 2.0 : 2.0 };
}
function holdClick(v: boolean): Pic {
  const D = 4.4, py = PY(true), d = 50, wx = PCX + SEDGE + 8, wy = py + SEDGE + 8;
  const p = press("pv51b", D, v ? [[0.5, 1.15], [3.2, 3.7]] : [[0.5, 3.4]], PCX - 8, SW - M, 198, jb("Click", 24));
  const css = p.css + kf("pv51w", [[0, "transform:translateX(0)"], [1.4, "transform:translateX(0)"], [3.0, `transform:translateX(${d}px)`], [D - 0.25, `transform:translateX(${d}px)`], [D, "transform:translateX(0)"]], D) + run("pv51w", D, STD) + show("pv51h", 0.7, 3.4, D) + (v ? kf("pv51l", [[0, "opacity:0"], [0.5, "opacity:0"], [0.55, "opacity:1"], [1.15, "opacity:1"], [1.25, "opacity:0"], [3.2, "opacity:0"], [3.25, "opacity:1"], [3.7, "opacity:1"], [3.8, "opacity:0"], [D, "opacity:0"]], D) + run("pv51l", D) : show("pv51l", 0.5, 3.4, D));
  const win = `<g class="pv51w">${wn(wx, wy, 104, 68, "Photo", `<rect x="${wx + 10}" y="${wy + 24}" width="84" height="34" rx="4" class="pv-line"/>`)}<rect x="${wx}" y="${wy}" width="104" height="68" rx="8" class="pv-carry pv51h"/>${ptr(wx + 42, wy + 8, true)}</g>`;
  return { svg: devPress(M, DY(), KITW, [[btn("Click"), "pv51l"]]) + pcFrame(PCX, py, PCW, PCH, win, { sym: symAt(PCX, py, PCW, PCH, "") }) + p.svg, css,
    cap: v ? `<b>On</b>: hold ${jb("Click")} until it buzzes, then let go. Move it where you like and press ${jb("Click")} to drop it.` : `<b>Off</b>: keep ${jb("Click")} held the whole time you drag.`, still: 2.4 };
}
const HOLD_S: Record<string, number> = { short: 0.35, normal: 0.5, long: 0.9 };
/// A hold, up close: the button as the kit draws it, your colour sweeping round it until it counts.
function holdTime(v: string): Pic {
  const D = 2.6, t = HOLD_S[v] ?? 0.5, cx = MID, cy = 107, r = 58;
  const half = (n: string, a: number, z: number) => kf(n, [[0, "transform:rotate(-180deg)"], [a, "transform:rotate(-180deg)"], [z, "transform:rotate(0deg)"], [2.1, "transform:rotate(0deg)"], [2.2, "transform:rotate(-180deg)"], [D, "transform:rotate(-180deg)"]], D) + run(n, D), o = `style="transform-box:view-box;transform-origin:${cx}px ${cy}px"`;
  const css = half("pv52a", 0.4, 0.4 + t / 2) + half("pv52b", 0.4 + t / 2, 0.4 + t) + kf("pv52k", [[0, "transform:scale(1)"], [0.34, "transform:scale(1)"], [0.42, "transform:scale(.94)"], [2.1, "transform:scale(.94)"], [2.25, "transform:scale(1)"], [D, "transform:scale(1)"]], D) + run("pv52k", D);
  const arc = (right: boolean) => `<clipPath id="pv52${right ? "r" : "l"}"><rect x="${right ? cx : cx - r - 8}" y="${cy - r - 8}" width="${r + 8}" height="${2 * r + 16}"/></clipPath><g clip-path="url(#pv52${right ? "r" : "l"})"><path d="M${cx} ${right ? cy - r : cy + r}A${r} ${r} 0 0 1 ${cx} ${right ? cy + r : cy - r}" class="pv-acl pv-thick ${right ? "pv52a" : "pv52b"}" ${o}/></g>`;
  return { svg: `<circle cx="${cx}" cy="${cy}" r="${r}" class="pv-ln pv-thick"/>${arc(true)}${arc(false)}<g class="pv52k pv-own"><circle cx="${cx}" cy="${cy}" r="${r - 12}" class="pv-kitwell"/>${fo(cx - 28, cy - 16, jb("Click", 32), 56, 32, "pv-c")}</g>` + lblw(cx, 207, `${t} seconds`, "middle"), css, cap: v === "long" ? "<b>Long</b>: you can press slowly. Nothing counts as a hold until the ring is full." : v === "short" ? "<b>Short</b>: holds answer sooner. Best if you press quickly." : "<b>Normal</b>: half a second, then a press counts as a hold.", still: 1.2 };
}
function sticksPic(v: string): Pic {
  const D = 3, swap = v === "right", W = 224, x = (SW - W) / 2;
  const css = kf("pv53o", [[0, "opacity:.55"], [0.75, "opacity:1"], [1.5, "opacity:.55"], [2.25, "opacity:1"], [D, "opacity:.55"]], D) + run("pv53o", D, "ease-in-out");
  const words = (sx: number, a: string, move: boolean) => lblw(sx, SH / 2 + 5, move ? "Points" : "Scrolls", a);
  return { svg: dev(x, SH / 2, W, [swap ? "RS" : "LS"]) + words(x - 12, "end", !swap) + words(x + W + 12, "", swap), css, cap: swap ? `<b>Right</b>: the right stick moves the pointer. ${bd("A", 20)} is beside it, so one hand can do it all.` : "<b>Left</b>: the left stick moves the pointer, the right one scrolls.", still: 0.8 };
}
function pointerSize(): Pic {
  const one = (x: number, k: number, y: number) => `<svg x="${x}" y="${y}" width="${40 * k}" height="${40 * k}" viewBox="0 0 40 40" overflow="visible"><path d="${ARROW_D}" class="pv-arrow" stroke-width="${1.2 / k}" stroke-linejoin="round"/></svg>`;
  return { svg: pcFrame(BIG.x, BIG.y, BIG.w, BIG.h, one(108, 1, 128) + one(176, 1.8, 96) + one(262, 2.9, 54)), css: "", cap: "Opens Windows' own page for the pointer's size and colour. Inlay uses what you pick there.", still: 0 };
}
function comfort(ctx: Ctx): Pic {
  const s = ctx.s, f = ctx.focus;
  return f === "hold-click" ? holdClick(on(s[f]) && s[f] !== undefined) : f === "hold-time" ? holdTime(String(s[f] ?? "normal")) : f === "pointer-stick" ? sticksPic(String(s[f] ?? "left")) : f === "Slower and steadier" ? slowest(s) : f === "A bigger keyboard" ? sizePic(Number(s["keyboard-size"]) || 0, s)
    : f === "one-press" || (f !== "Bigger pointer" && s["one-press"] !== undefined) ? onePress(!!s["one-press"], ctx) : pointerSize();
}
/// Look code: six characters, and this PC wears your handheld's look.
function codePic(s: Record<string, any>): Pic {
  const D = 4, C = [..."K7MP2X"], b = 134, cx = MID, px = 256, pw = 148, ph = Math.round(pw * PCR), py = b - FOOT * pw / BIG.w - ph; // both stand on b, their names on one line
  const hs = handheldScreen(36, b), kw = hs.width - 8, kh = kw * 0.4, pkw = 92, pkh = pkw * 0.4;
  let css = "";
  const boxes = C.map((c, i) => { css += show(`pv60c${i}`, 0.5 + i * 0.16, D - 0.5, D); const x = cx - 112 + i * 38 + (i > 2 ? 4 : -4); return `<rect x="${x}" y="184" width="34" height="38" rx="8" class="pv-win"/><g class="pv60c${i}"><text x="${x + 17}" y="209" text-anchor="middle" class="pv-lblw">${c}</text></g>`; }).join("");
  css += show("pv60k", 1.8, D - 0.5, D);
  return { svg: handheld(36, b, "Your handheld").replace(/stroke="#[35]\w{5}"/gi, `stroke="${tokens.color.kitEdge}"`).replace(/fill="#10\w{4}"/g, `fill="${tokens.color.kitBody}"`) + kbMini(s, hs.x + 4, hs.bottom - 4 - kh, kw, kh) + pcFrame(px, py, pw, ph, `<g class="pv60k">${kbMini(s, px + (pw - pkw) / 2, py + ph - edgeOf(pw) - barOf(pw) - 4 - pkh, pkw, pkh)}</g>`, { sym: symAt(px, py, pw, ph, "") }) + lblw(px + pw / 2, b + 20, "This PC", "middle") + boxes, css, cap: "In Inlay on your handheld, open Settings, then Help, then Inlay for Windows. Type the six characters here to bring your look along.", still: 2.4 };
}

// ---- Which picture ----
/// Put this page back (W41): it fell through to the page's first picture (a controller with words that weren't about
/// it). Three settings slide home to their marks, on every page the same.
function putBack(): Pic {
  const D = 3.6, x0 = 116, W = 208, y0 = SH / 2 - 52;
  let svg = "", css = "";
  [[0.78, 0.5], [0.2, 0.62], [0.92, 0.36]].forEach(([from, home], i) => {
    const k = `pv60${i}`, y = y0 + i * 52, d = ((home - from) * W).toFixed(1), at = (t: number) => (x0 + t * W).toFixed(1);
    css += kf(k, [[0, "transform:translateX(0)"], [0.7 + i * 0.12, "transform:translateX(0)"], [1.3 + i * 0.12, `transform:translateX(${d}px)`], [D - 0.35, `transform:translateX(${d}px)`], [D, "transform:translateX(0)"]], D) + run(k, D, STD);
    svg += `<line x1="${x0}" y1="${y}" x2="${x0 + W}" y2="${y}" class="pv-ln"/><line x1="${at(home)}" y1="${y - 14}" x2="${at(home)}" y2="${y + 14}" class="pv-ln"/><g class="${k}"><circle cx="${at(from)}" cy="${y}" r="9" class="pv-ac"/></g>`;
  });
  return { svg, css, cap: "Every setting on this page goes back to how Inlay comes. <b>Undo</b> brings yours back.", still: 2.4 };
}
function pick(ctx: Ctx): Pic | null {
  const s = ctx.s, f = ctx.focus ?? "";
  if (f === "Put this page back") return putBack();
  switch (ctx.tab) {
    case "Pointer":
      return f === "pointer-speed" ? speed(s) : f === "pointer-response" ? response(s) : f === "pointer-slowest" ? slowest(s) : f === "scroll-speed" ? scrolling(s)
        : f === "pointer-boost" ? boost(s) : f === "window-edges" ? edges(s)
        : f === "scroll-direction" ? directionPic(String(s[f]))
        : f === "stick-rest" ? restPic(String(s[f]))
        : f === "pointer-key" ? keyPic(on(s[f])) : findSpeed();
    case "Controller":
      return f === "button-style" ? buttonStyle(s) : f === "Yes and back buttons" ? yours(s) : f === "Other programs using your controller" || f === "Nothing else uses it" ? others(ctx)
        : ["start-with-windows", "start-switched-on", "pad-connect-on", "pad-gone-off"].includes(f) ? startStop(f, s) : controller(ctx);
    case "Buttons":
      return button(ctx);
    case "Help":
      return f === "Run setup again" ? setupSteps() : button(ctx);
    case "Look":
      return f === "Look code from Android" ? codePic(s) : look(s, f);
    case "Comfort":
      return comfort(ctx);
    case "Typing":
      return f === "keyboard-suggestions" ? wordsPic(on(s[f]), s) : f === "keyboard-size" ? sizePic(Number(s[f]) || 0, s) : f === "button-hints-on-keys" ? hintsPic(on(s[f]), s) : f === "keyboard-snap" ? snap(s) : f === "Theme, colour and key shape" ? look(s, "Theme") : f && f !== "keyboard-auto-open" ? handheldLink(ctx) : autoOpen(s);
    case "Sound & haptics":
      return f === "keyboard-sounds" || f === "sound-volume" ? sounds(s, f) : vibration(s);
  }
  return null;
}

/// The preview's HTML for the card: its keyframes, the stage, the caption. "" when the tab has none.
export function html(ctx: Ctx): string {
  MAP = ctx.map as JobMap;
  const p = pick(ctx);
  if (!p) return "";
  return `<style>${p.css}</style><svg class="pv-st" viewBox="0 0 ${SW} ${p.h ?? SH}" data-still="${p.still}" style="--key-edge:${THEME[ctx.s.theme]?.edge ?? "none"}">${DEFS}${p.svg}</svg><p class="pv-cap">${p.cap}</p>`;
}

/// The kit's pictures laid over the stage as their own drawing, at the size they really show (W30). Never nested in the
/// stage's scaled svg: the kit tunes strokes and letters to its own width, and nested in a scaled svg Chromium drew the
/// Home button's house 0.7 px right and 0.25 px low of its ring (Emre, 6 Dec 2026). The stage keeps the empty
/// placeholder, so its layout and words don't move.
export function sharpen(root: Element) {
  const st = root.querySelector<SVGSVGElement>(".pv-st");
  if (!st || !st.clientWidth) return;
  const vh = st.viewBox.baseVal.height, k = Math.min(st.clientWidth / SW, st.clientHeight / vh), card = st.parentElement as HTMLElement, z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const sr = st.getBoundingClientRect(), cr = card.getBoundingClientRect(), sx = (sr.left - cr.left) / z + (st.clientWidth - SW * k) / 2, sy = (sr.top - cr.top) / z + (st.clientHeight - vh * k) / 2;
  card.style.position = "relative";
  card.querySelectorAll(":scope > .pv-kit").forEach((e) => e.remove());
  st.querySelectorAll<SVGSVGElement>("svg[data-kit]").forEach((s) => {
    const w = Number(s.getAttribute("width")) * k, x = Number(s.getAttribute("x")) * k, y = Number(s.getAttribute("y")) * k;
    const faded = s.closest("[opacity]")?.getAttribute("opacity") ?? "1";
    const pic = picture(s.dataset.kit as KitStyle, [], w);
    card.insertAdjacentHTML("beforeend", `<div class="pv-kit" style="position:absolute;left:${sx + x}px;top:${sy + y}px;width:${w}px;opacity:${faded};pointer-events:none">${pic}</div>`);
    s.innerHTML = "";
  });
}

/// Motion off (Windows' Animation effects), the check, the gallery: every animation paused at the picture's still.
export function still(root: Element) {
  const t = Number(root.querySelector<SVGElement>(".pv-st")?.dataset.still ?? 0) * 1000;
  for (const a of root.getAnimations({ subtree: true })) {
    if (a instanceof CSSAnimation) {
      a.pause();
      a.currentTime = t;
    }
  }
}

/// Pause or carry on (Settings hidden or minimised: nothing runs, W21 §2).
export function pause(root: Element, paused: boolean) {
  for (const a of root.getAnimations({ subtree: true })) if (a instanceof CSSAnimation) (paused ? a.pause() : a.play());
}

/// W21 §3: only transform, opacity and offset-distance animate (composited). Returns the keyframes that break it.
export function offRule(root: Element): string[] {
  const bad: string[] = [];
  for (const st of root.querySelectorAll("style")) {
    for (const r of Array.from(st.sheet?.cssRules ?? [])) {
      if (!(r instanceof CSSKeyframesRule)) continue;
      for (const k of Array.from(r.cssRules) as CSSKeyframeRule[]) {
        for (const prop of Array.from(k.style)) if (!["transform", "opacity", "offset-distance"].includes(prop)) bad.push(`${r.name}: ${prop}`);
      }
    }
  }
  return bad;
}

/// W31 #22 and #13, for every picture under `root` (the preview card by default), paused at its still moment: no blank
/// tile or key (a .pv-tl or .pv-k shape with no words or glyph on it), the group inside the 24 margin and centred in the
/// stage within 4, and no square status marks (a rect 4–16 a side, near square). All in the picture's own units
/// (viewBox): shapes by getBBox through their screen CTM over the stage's (zoom cancels out, animation counts), a
/// foreignObject's content by its layout size (XL's root zoom skews its client rects), the kit by its placeholder.
/// Hidden things (opacity 0) and clipped ones (inside clip-path) don't count towards the group.
export function previewCheck(root: Element | null = document.querySelector("#preview")): string[] {
  const out: string[] = [];
  for (const st of root?.querySelectorAll<SVGSVGElement>("svg.pv-st") ?? []) {
    const card = st.parentElement!, say = (card.querySelector(".pv-cap")?.textContent ?? "").trim().slice(0, 30);
    still(card);
    const vb = st.viewBox.baseVal, sm = st.getScreenCTM();
    if (!sm || !st.clientWidth) continue;
    const base = DOMMatrix.fromMatrix(sm).inverse(), toStage = (e: Element) => { const m = (e as SVGGraphicsElement).getScreenCTM(); return m ? base.multiply(DOMMatrix.fromMatrix(m)) : base; };
    const rectOf = (m: DOMMatrix, x: number, y: number, w: number, h: number) => {
      const p = [m.transformPoint(new DOMPoint(x, y)), m.transformPoint(new DOMPoint(x + w, y + h))];
      return new DOMRect(Math.min(p[0].x, p[1].x), Math.min(p[0].y, p[1].y), Math.abs(p[1].x - p[0].x), Math.abs(p[1].y - p[0].y));
    };
    const num = (e: Element, a: string) => parseFloat(e.getAttribute(a) ?? "") || 0;
    const shown = (e: Element) => { for (let x: Element | null = e; x && x !== st; x = x.parentElement) if (getComputedStyle(x).opacity === "0" || getComputedStyle(x).display === "none") return false; return true; };
    // The leaves: shapes and words of the stage itself (not in defs, a glyph's own svg or a badge), nested svgs (glyphs,
    // the kit) as one box each, and each foreignObject's content.
    const items: { e: Element; r: DOMRect; content: boolean }[] = [];
    for (const e of st.querySelectorAll("rect, circle, ellipse, line, path, polygon, polyline, text, use, svg, foreignObject")) {
      if (e.closest("defs, clipPath, mask") || (e !== st && e.parentElement?.closest("svg") !== st) || e.parentElement?.closest("foreignObject")) continue;
      let r: DOMRect | null = null;
      if (e.tagName === "svg") r = rectOf(toStage(e.parentElement!), num(e, "x"), num(e, "y"), num(e, "width"), num(e, "height") || num(e, "width") * 0.7);
      else if (e.tagName === "foreignObject") {
        const d = e.firstElementChild as HTMLElement | null, g = document.createRange();
        if (!d || !d.textContent?.trim() && !d.querySelector("svg, .bd, .pv-dt")) continue;
        g.selectNodeContents(d);
        const o = d.getBoundingClientRect(), c = g.getBoundingClientRect(), k = d.offsetWidth / (o.width || 1);
        if (!c.width) continue;
        r = rectOf(toStage(e), num(e, "x") + (c.left - o.left) * k, num(e, "y") + (c.top - o.top) * k, c.width * k, c.height * k);
      } else { const b = (e as SVGGraphicsElement).getBBox(); r = rectOf(toStage(e), b.x, b.y, b.width, b.height); }
      if (r) items.push({ e, r, content: ["text", "svg", "foreignObject", "use"].includes(e.tagName) });
    }
    // Blank tiles and keys.
    for (const t of items.filter((i) => i.e.matches("rect.pv-tl, rect.pv-k"))) {
      const has = items.some((i) => i.content && i.e !== t.e && Math.abs(i.r.x + i.r.width / 2 - (t.r.x + t.r.width / 2)) < t.r.width / 2 && Math.abs(i.r.y + i.r.height / 2 - (t.r.y + t.r.height / 2)) < t.r.height / 2);
      if (!has) { out.push(`preview blank tile at ${t.r.x.toFixed(0)},${t.r.y.toFixed(0)} "${say}"`); break; }
    }
    // Square status marks (#13: a status is an 8 px dot and a word).
    for (const i of items) {
      const w = num(i.e, "width"), h = num(i.e, "height");
      if (i.e.tagName === "rect" && w >= 4 && w <= 16 && h >= 4 && h <= 16 && Math.abs(w - h) <= 2) { out.push(`preview square mark at ${i.r.x.toFixed(0)},${i.r.y.toFixed(0)} "${say}"`); break; }
    }
    // The group: what's shown and not clipped.
    const g = items.filter((i) => !i.e.closest("[clip-path]") && shown(i.e) && (i.r.width || i.r.height));
    if (!g.length) continue;
    const l = Math.min(...g.map((i) => i.r.left)), t = Math.min(...g.map((i) => i.r.top)), r = Math.max(...g.map((i) => i.r.right)), b = Math.max(...g.map((i) => i.r.bottom));
    if (l < M - 0.5 || t < M - 0.5 || r > vb.width - M + 0.5 || b > vb.height - M + 0.5) out.push(`preview outside the ${M} margin (${l.toFixed(0)} ${t.toFixed(0)} ${r.toFixed(0)} ${b.toFixed(0)} of ${vb.width} × ${vb.height}) "${say}"`);
    const dx = (l + r) / 2 - vb.width / 2, dy = (t + b) / 2 - vb.height / 2;
    if (Math.abs(dx) > P.centreTolerance || Math.abs(dy) > P.centreTolerance) out.push(`preview group off centre by ${dx.toFixed(1)}, ${dy.toFixed(1)} "${say}"`);
  }
  return out;
}
