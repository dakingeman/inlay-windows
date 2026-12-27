// W26: your own buttons (design: docs/design-W26/W26-SPEC.md, layout A). Three levels, no deeper: the Buttons list
// (Press · Second jobs · Your shortcuts), one page per button (Press · Hold · Second job · Shortcut), and the
// picker (Inlay · Mouse · Windows · A key · A shortcut · Type text · Open). Settings' own controls never change:
// D-pad, A, B, LB / RB, X = More, Y = the helper (find by pressing, Try, Search, Undo). The map lives in Rust
// (buttons.rs): every change goes there, comes back checked, and every badge follows it.
import { sign } from "./signs";
import { bd, hold, line as badgeLine, jobSpec } from "./badges";
import { acts, capInner, isDrawn, type Acts } from "./acts";
import * as kmap from "./kitmap";
import tokens from "../design/tokens.json";
import { getStyle } from "./badges";
import { buttonWord, type ButtonStyle } from "./badge-styles";
import "./buttons.css";
/// W31 #16: the one word for an empty slot, everywhere (list, button page, map). Giving it a job is the hint bar's.
export const FREE = "Free";

export interface Slot {
  layer: "base" | "rt" | "shortcut" | "game"; button: string; slot: "press" | "hold";
  name: string; how: string; act: Act; acts: Acts; changed: boolean; def: string; defAct: Act; defHow: string; heavy: boolean;
}
export interface Act { kind: "job" | "keys" | "mouse" | "text" | "open" | "nothing"; id?: string; keys?: number[]; names?: string[]; text?: string; path?: string; found?: boolean }
export interface Buttons {
  slots: Slot[]; changed: number; backup: string | null; shortcut: string; layer: string | null;
  catalogue: { group: string; id: string; name: string; acts: Acts; heavy: boolean; game: boolean }[]; mice: { id: string; name: string }[]; anticheat: string | null;
}
interface MapLine { buttons: string[]; word: string | null; job: string; badges?: string; acts?: Acts; id?: string }
type At = { layer: Slot["layer"]; button: string; slot: Slot["slot"] };
interface Key { vk: number; name: string; cap: string }

export interface Ctx {
  invoke: (cmd: string, args?: object) => Promise<any>;
  buttons: () => Buttons | undefined;
  map: () => Record<string, MapLine[]>;
  settings: () => Record<string, any>;
  /// A fresh map and buttons from Rust after a change.
  take: (r: { map: Record<string, MapLine[]>; buttons: Buttons }) => void;
  render: (keepFocus?: boolean) => void;
  set: (name: string, v: string) => void;
  hints: () => void;
  pad: () => boolean;
  focusables: () => HTMLElement[];
  connected: () => boolean;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const kc = (t: string, big = false) => `<span class="kcap${big ? " big" : ""}${isDrawn(t) ? " drawn" : ""}">${capInner(t)}</span>`; // pictures for keys with no printed name (W31 #1)
const keycaps = (names: string[], big = false) => names.map((n) => kc(n, big)).join(`<span class="plus">+</span>`);
const ICON = {
  info: `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11.2v5M12 7.8h.01"/></svg>`,
  warn: `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 4.6 2.9 17.4a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.6a2 2 0 0 0-3.4 0zM12 9.6v4.2M12 17h.01"/></svg>`,
  pad: `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.7 6.3C3.6 6.3 2.5 12 2.5 16c0 4.2 4 3.4 6.1-1.1h6.8c2.1 4.5 6.1 5.3 6.1 1.1 0-4-1.1-9.7-5.2-9.7z"/></svg>`,
  win: `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h6.8v6.8H4zM13.2 4H20v6.8h-6.8zM4 13.2h6.8V20H4zM13.2 13.2H20V20h-6.8z"/></svg>`,
  app: `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3.5"/></svg>`,
};
const chip = (t: string, kind: "" | "games" | "warn" | "now" = "") =>
  `<span class="chip${kind ? " " + kind : ""}">${kind === "games" ? ICON.pad : kind === "warn" ? ICON.warn : ""}${esc(t)}</span>`;
/// The user's own back button, from the job map (W27 #5: never a typed "B").
const backBadge = () => badgeLine(jobSpec(ctx.map() as any, "Escape", true), 20);
const CHANGED = `<span class="chg"><i></i>Changed</span>`;
// W31 #15: the layers' own names (controller-language.md), never a button named by hand.
const SEGS: [Page, string][] = [["press", "Press"], ["rt", "Second jobs"], ["sc", "Your shortcuts"]];
const GROUPS = ["Inlay", "Mouse", "Windows", "A key", "A shortcut", "Type text", "Open"];
const HOW_WORD: Record<string, string> = { tap: "Tap", held: "While held", repeat: "Repeats", toggle: "On / off" };
const MODS: [number, string][] = [[17, "Ctrl"], [18, "Alt"], [16, "Shift"], [91, "Win"]];
const LAYER_MAP: Record<Slot["layer"], string> = { base: "pointer", rt: "pointer-rt", shortcut: "pointer-sc", game: "" };
/// Game shortcuts (leave.rs): one tap of something safe in a game, so no mouse and no "how long it acts".
const groupsFor = (at: At) => at.layer === "game" ? GROUPS.filter((g) => g !== "Mouse") : GROUPS;
/// The Xbox button's stand-in may use these (leave.rs `stand_in`: A, B, X, Y and the D-pad work the switcher).
const STAND_IN = ["LB", "RB", "LT", "RT", "L3", "R3", "View", "Menu"];

type Page = "press" | "rt" | "sc" | "games";
type View =
  | { k: "list" }
  | { k: "button"; b: string }
  | { k: "pick"; at: At; group: string; q: string }
  | { k: "build"; at: At; mods: number[]; key: number | null }
  | { k: "keys"; at: At; build: boolean }
  | { k: "record"; at: At; down: number[]; seen: number[]; win: boolean }
  | { k: "text"; at: At; text: string }
  | { k: "open"; at: At; q: string; path: string };
/// Its words are HTML: buttons as badges (W31 #15); names from Rust are escaped where they go in.
interface Note { row: string; title: string; body: string; actions: [string, string, () => void][]; warn?: boolean }

let ctx: Ctx;
let page: Page = "press";
/// W38: Games is a tab of its own, drawn here because its rows listen for buttons and pick jobs like Buttons' do.
export function place(games: boolean) { if (games) page = "games"; else if (page === "games") page = "press"; }
const signed = (html: string, name: string) => html.replace('class="row', 'class="row signed').replace(/^(<div [^>]*>)/, `$1${sign(name)}`);
let view: View = { k: "list" };
let note: Note | null = null;
let more: { row: string; at: At } | null = null;
/// `hold`: the OK button needs A (Enter, the mouse) held this long, its fill growing, so it can't happen by accident.
let modal: { title: string; body: string; ok: string; run: () => void; hold?: number } | null = null;
let holdTimer = 0;
let capture: { kind: "find" | "try" | "pair"; last?: string; got?: string[] } | null = null;
let toast: { text: string; undo: () => void; timer: number } | null = null;
let keyList: { group: string; keys: Key[] }[] = [];
let programs: { name: string; path: string }[] | null = null;
let listens: { for: string; v: any } | null = null;
let rows: Record<string, () => void> = {}; // what A does on each row of this view
let tiles = 0; // the modifier tile with the highlight (Build)

export function init(c: Ctx) {
  ctx = c;
}

// ---- Reading the map ----
const B = () => ctx.buttons();
const slotOf = (at: At) => B()?.slots.find((s) => s.layer === at.layer && s.button === at.button && s.slot === at.slot);
const shortcutButton = () => B()?.shortcut ?? "View";
/// A section header's quiet "HOLD RT" / "HOLD View": the button held for that layer, from the live map.
export const heldBadge = (layer: "rt" | "sc") => hold([layer === "rt" ? layerButton() : shortcutButton()]);
const layerButton = () => B()?.layer ?? "RT";
const free = (s?: Slot) => !s || s.act.kind === "nothing";
const changedFor = (b: string, layer?: Slot["layer"]) => B()?.slots.some((s) => s.button === b && s.changed && (!layer || s.layer === layer)) ?? false;
const slotKey = (at: At) => `${at.layer}:${at.button}:${at.slot}`;
const atOf = (k: string): At => { const [layer, button, slot] = k.split(":"); return { layer: layer as At["layer"], button, slot: slot as At["slot"] }; };

/// A button as its badge, plus the word a badge alone doesn't say (D-pad direction, stick click).
function buttonTitle(b: string, size: 20 | 24 | 32 = 32): string {
  const word = { Up: "D-pad up", Down: "D-pad down", Left: "D-pad left", Right: "D-pad right", L3: "stick click", R3: "stick click", LeftStick: "stick", RightStick: "stick" }[b] ?? "button";
  return `${bd(b, size)}<span>${word}</span>`;
}
const SLOT_LABEL = (at: At) => at.layer === "game" ? "In the switcher" : at.slot === "hold" ? "Hold" : at.layer === "rt" ? `With ${bd(layerButton(), 20)} held` : at.layer === "shortcut" ? `With ${bd(shortcutButton(), 20)} held` : "Press";
/// A slot in words where a sentence needs a noun (toasts, More): the layers' names, never a button (W31 #15).
const SLOT_WORD = (at: At) => at.layer === "game" ? "Game shortcut" : at.slot === "hold" ? "Hold" : at.layer === "rt" ? "Second job" : at.layer === "shortcut" ? "Shortcut" : "Press";

// ---- Changing it ----
type Change = { at: At; act: { kind: string; value: string } | null; how?: string };
const actIn = (a: Act): { kind: string; value: string } => ({ kind: a.kind, value: a.kind === "job" || a.kind === "mouse" ? a.id ?? "" : a.kind === "keys" ? (a.keys ?? []).join(" ") : a.kind === "text" ? a.text ?? "" : a.kind === "open" ? a.path ?? "" : "" });

/// Sends changes; on success the page redraws with the new map and an Undo toast. On a refusal, the inline note.
async function apply(changes: Change[], say?: string, row?: string): Promise<boolean> {
  const before: Change[] = changes.map((c) => { const s = slotOf(c.at); return { at: c.at, act: s && s.changed ? actIn(s.act) : null, how: s?.how }; });
  const r = await ctx.invoke("buttons_apply", { changes: changes.map((c) => ({ layer: c.at.layer, button: c.at.button, slot: c.at.slot, act: c.act, how: c.how ?? "tap" })) });
  if (!r) return false;
  if (r.ok) {
    ctx.take(r);
    note = null;
    more = null;
    if (say) showToast(say, () => apply(before));
    ctx.render();
    return true;
  }
  refused(r, changes[0], row ?? `slot:${slotKey(changes[0].at)}`);
  return false;
}

/// W26 states 09 and 10: protected (refused, a move offered) and already taken (move or swap).
function refused(r: any, c: Change, row: string) {
  const s = slotOf(c.at)!;
  if (r.refused === "protected") {
    const to = ["X", "Y", "LB", "RB", "L3", "R3", "View", "Menu", "B", "A"].find((b) => b !== c.at.button && free(slotOf({ layer: "base", button: b, slot: "press" })));
    note = {
      row, title: `${esc(r.name)} needs a button`, body: `It's on no other button, so it stays here.`,
      actions: [
        ...(to ? [["A", `Move ${esc(r.name)} to ${bd(to, 20)}`, () => apply([{ at: { layer: "base", button: to, slot: "press" }, act: { kind: "job", value: r.job } }, c], `${esc(r.name)} is now on ${bd(to, 20)}`)] as [string, string, () => void]] : []),
        ["B", `Keep it on ${bd(s.button, 20)}`, () => { note = null; ctx.render(); }],
      ],
    };
  } else if (r.refused === "taken") {
    const other: At = { layer: "base", button: r.button, slot: "press" };
    note = {
      row, title: `${esc(r.name)} is on ${bd(r.button, 20)}`, body: `Only one button can hold it. ${bd(r.button, 20)} becomes free.`,
      actions: [
        ["A", `Move it to ${bd(c.at.button, 20)}`, () => apply([c, { at: other, act: { kind: "nothing", value: "" } }], `${esc(r.name)} is now on ${bd(c.at.button, 20)}`)],
        ...(free(s) ? [] : [["X", `Swap: ${bd(r.button, 20)} gets ${esc(s.name)}`, () => apply([c, { at: other, act: actIn(s.act), how: s.how }], `${esc(r.name)} and ${esc(s.name)} swapped`)] as [string, string, () => void]]),
        ["B", "Cancel", () => { note = null; ctx.render(); }],
      ],
    };
  } else {
    note = c.at.layer === "game" ? { row, title: "Not for a game shortcut", body: "One tap of a key, a shortcut, text or a program: nothing that clicks into the game or closes it.",
      actions: [["B", "OK", () => { note = null; ctx.render(); }]], warn: true } : { row, title: "That would make one press do two things", body: esc(String(r.why ?? "")), actions: [["B", "OK", () => { note = null; ctx.render(); }]], warn: true };
  }
  view = c.at.layer === "game" ? { k: "list" } : { k: "button", b: c.at.button };
  ctx.render();
  focusRow(row);
}

/// `text` is HTML: buttons as badges (W31 #15), names escaped by the caller.
export function showToast(text: string, undo: () => void) {
  if (toast) clearTimeout(toast.timer);
  toast = { text, undo, timer: window.setTimeout(() => { toast = null; drawToast(); ctx.hints(); }, 6000) };
  drawToast();
}
function drawToast() {
  let el = document.getElementById("toast");
  if (!toast) { el?.remove(); return; }
  if (!el) { el = document.createElement("div"); el.id = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
  el.innerHTML = `<span>${toast.text}</span><span class="tk" data-undo>${bd("Y", 24)}Undo</span>`;
  (el.querySelector("[data-undo]") as HTMLElement).onclick = () => undo();
}
/// Check (W32 follow-up 2): the toast's action is quiet, the badge it answers to plus the word in the text colour.
export function toastCheck(): string[] {
  showToast("Check", () => {});
  const el = document.getElementById("toast")!, tk = el.querySelector<HTMLElement>(".tk")!, out: string[] = [];
  if (!tk.querySelector(".bd")) out.push("its action has no badge");
  if (getComputedStyle(tk).color !== getComputedStyle(el.firstElementChild!).color) out.push("its action isn't in the text colour");
  undo(); ctx.hints();
  return out;
}
function undo() {
  if (!toast) return false;
  const u = toast.undo;
  clearTimeout(toast.timer);
  toast = null;
  drawToast();
  u();
  return true;
}

/// What a slot's value reads as: the name, and under it how long it acts or why.
function valueHtml(s: Slot | undefined): string {
  if (free(s)) return `<div class="words"><div class="title quiet">${FREE}</div>${s?.changed ? `<div class="hint">${esc(`Inlay's own: ${s.def || FREE.toLowerCase()}`)}</div>` : ""}</div>`;
  const second = s!.act.kind === "open" && !s!.act.found ? "It moved or was removed" : s!.heavy ? `Asks for a hold, so a tap can't close a game` : s!.act.kind === "text" ? "Typed one letter at a time" : ["keys", "mouse"].includes(s!.act.kind) || s!.how !== "tap" ? HOW_WORD[s!.how] : "";
  const own = s!.changed ? `Inlay's own: ${s!.def || FREE.toLowerCase()}` : "";
  const hint = [second, own].filter(Boolean).join(" · ");
  return `<div class="words"><div class="title">${esc(s!.name)}</div>${hint ? `<div class="hint">${esc(hint)}</div>` : ""}</div>`;
}
const marks = (s: Slot | undefined) => (s?.changed ? CHANGED : "") + (s?.act.kind === "open" && !s.act.found ? chip("Not found", "warn") : s?.heavy ? chip("Closes what's in front", "warn") : "");

// ---- Drawing ----
export function html(): string {
  rows = {};
  if (!B()) return "";
  switch (view.k) {
    case "list": return listHtml();
    case "button": return buttonHtml(view.b);
    case "pick": return pickHtml(view);
    case "build": return buildHtml(view);
    case "keys": return keysHtml(view);
    case "record": return recordHtml(view);
    case "text": return textHtml(view);
    case "open": return openHtml(view);
  }
}

const section = (label: string, inner: string) => inner ? `<section class="sec">${label ? `<h2>${label}</h2>` : ""}<div class="card">${inner}</div></section>` : "";
/// The path at the top of a page: the button as its badge and the slot as its label (W31 #15), never a typed name.
const crumb = (b: string, ...parts: string[]) => `<div class="crumb">${[page === "games" ? "Games" : "Buttons", bd(b, 20), ...parts].join(" › ")}</div>`;

/// A row that does something on A (and a click).
function actRow(id: string, title: string, hint: string, run: () => void, end = `<span class="chev">›</span>`, cls = ""): string {
  rows[id] = run;
  return `<div class="row action${cls}" tabindex="0" role="button" data-i="${esc(id)}"><div class="words"><div class="title">${title}</div>${hint ? `<div class="hint">${hint}</div>` : ""}</div>${end}</div>`;
}

/// W27 #4: "Use this", the one accent button on a page (Y in the hint bar does the same).
function cta(run: () => void): string {
  rows["use"] = run;
  return `<div class="ctawrap"><div class="row cta" tabindex="0" role="button" data-i="use">Use this</div></div>`;
}

function noteHtml(id: string): string {
  if (!note || note.row !== id) return "";
  rows["note"] = note.actions[0][2];
  return `<div class="inote${note.warn ? " warn" : ""}" role="alert"><div class="nt">${note.warn ? ICON.warn : ICON.info}${note.title}</div><div class="nb">${note.body}</div><div class="nacts">${note.actions.map(([b, t], i) => `<span class="nact${i === 0 ? " first" : ""}" data-n="${i}">${bd(b, 20)}${t}</span>`).join("")}</div></div>`;
}

function lineHtml(m: string, k: number, l: MapLine, extra = ""): string {
  const layer = (Object.entries(LAYER_MAP).find(([, v]) => v === m)?.[0] ?? "base") as Slot["layer"];
  const changed = l.buttons.some((b) => changedFor(b, layer));
  rows[`${m}:${k}`] = () => open(l.buttons.find((b) => b in BUTTON_SET) ?? l.buttons[0], layer);
  return `<div class="line" tabindex="0" data-i="${m}:${k}"><span class="who">${badgeLine(l.badges ?? l.buttons.join("|"), 24)}</span><span class="job">${esc(l.job)}</span>${changed ? CHANGED : ""}${extra}${acts(l.acts)}</div>`;
}
const BUTTON_SET: Record<string, 1> = Object.fromEntries(["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "L3", "R3", "Up", "Down", "Left", "Right"].map((b) => [b, 1]));

function freeRow(at: Slot): string {
  const id = `free:${slotKey(at)}`;
  rows[id] = () => open(at.button, at.layer);
  const who = at.layer === "shortcut" ? `<span class="grp">${bd(shortcutButton(), 24)}<span class="plus">+</span>${bd(at.button, 24)}</span>` : bd(at.button, 24);
  return `<div class="line free" tabindex="0" data-i="${id}"><span class="who">${who}</span><span class="job quiet">${FREE}</span>${at.changed ? CHANGED : ""}</div>`; // a cleared slot keeps its mark (W31 #28)
}

function segHtml(): string {
  return `<div class="sub"><div class="row seg-row" tabindex="0" role="radiogroup" aria-label="Which buttons" data-i="sub"><span class="seg">${SEGS.map(([v, t]) => `<span class="opt${page === v ? " on" : ""}" data-v="${v}">${t}</span>`).join("")}</span></div></div>`;
}

/// The top of every Buttons page (Emre, 6 Dec 2026: "confusing"): Find a button (Y), then whose buttons these are,
/// with Reset all right there. Both rows keep two lines in every state, so nothing moves.
function topHtml(): string {
  rows["find"] = () => { capture?.kind === "find" ? stopCapture() : startFind(); ctx.render(); focusRow("find"); };
  const finding = capture?.kind === "find";
  let out = `<div class="row tryit${finding ? " on" : ""}" tabindex="0" role="button" data-i="find">` + (finding
    ? `<span class="who">${bd("Y", 24)}</span><div class="words"><div class="title">Press any button</div><div class="hint">Its page opens with what it would do · nothing runs · ${backBadge()} to stop</div></div>`
    : `<span class="who">${bd("Y", 24)}</span><div class="words"><div class="title">Find a button</div><div class="hint">Press ${bd("Y", 20)}, then the button: its page opens with what it does</div></div>`) + `</div>`;
  const n = checkChanged ?? B()?.changed ?? 0, back = B()?.backup;
  const status = n
    ? actRow("reset-all", `${n} ${n === 1 ? "button" : "buttons"} changed`, `Marked ${CHANGED}${where() ? " " + where() : ""} · the rest are Inlay's own`, askResetAll, `<span class="pill">Reset all</span>`, " tryit")
    : "";
  out += status + (back ? actRow("restore", "Restore the buttons from before", `Saved ${esc(back)}`, restore, undefined, " tryit") : "");
  return out;
}
/// Where the Changed marks are: "below" when they're all on this page, else the pages by name ("on Shortcuts"), else nothing.
function where(): string {
  const PAGE: Record<string, Page> = { base: "press", rt: "rt", shortcut: "sc", game: "games" };
  const pages = [...SEGS, ["games", "Games"] as [Page, string]].filter(([v]) => (B()?.slots ?? []).some((s) => s.changed && PAGE[s.layer] === v)).map(([v, t]) => [v, t] as const);
  if (!pages.length) return ""; // nothing marked anywhere: no place word (W31 #28)
  if (pages.length === 1 && pages[0][0] === page) return "below";
  return "on " + pages.map(([, t]) => t).join(" and ");
}
/// Check mode only: shows the status row as if this many buttons were changed.
let checkChanged: number | null = null;

const LINE_SECTIONS: [string, (l: MapLine) => boolean][] = [
  ["Pointer", (l) => ["MovePointer", "Scroll", "Click", "RightClick"].includes(l.id ?? "") || !!(l.acts && "mouse" in l.acts)],
  ["Keys", (l) => !!(l.acts && "keys" in l.acts)],
  ["Inlay", () => true],
];

function listHtml(): string {
  const map = ctx.map();
  if (page === "games") return gamesHtml();
  let out = segHtml();
  out += topHtml();
  if (!mapBeside()) out += mapSlot;
  const lines = (m: string, f: (l: MapLine) => boolean, extra?: (l: MapLine) => string) =>
    (map[m] ?? []).map((l, k) => [l, k] as const).filter(([l]) => f(l)).map(([l, k]) => lineHtml(m, k, l, extra?.(l))).join("");
  const frees = (layer: Slot["layer"]) => (B()?.slots ?? []).filter((s) => s.layer === layer && s.slot === "press" && free(s)).map((s) => freeRow(s)).join("");
  if (page === "press") {
    const placed = new Set<string>();
    for (const [label, f] of LINE_SECTIONS) {
      out += section(label, lines("pointer", (l) => { if (placed.has(l.job) || l.id === "InlayOnOff") return false; if (f(l)) { placed.add(l.job); return true; } return false; }));
    }
    out += section("Free buttons", frees("base"));
    {
      const chord = (map.pointer ?? []).map((l, k) => [l, k] as const).find(([l]) => l.id === "InlayOnOff");
      if (chord) {
        rows[`pointer:${chord[1]}`] = () => {};
        out += section("Two buttons together", `<div class="line" tabindex="0" data-i="pointer:${chord[1]}"><span class="who">${badgeLine(chord[0].badges ?? "", 24)}</span><span class="job">${esc(chord[0].job)}</span>${chip("Always kept")}</div>`);
      }
    }
  } else if (page === "rt") {
    out += section(`Hold and press<span class="h2-held">${heldBadge("rt")}</span>`, lines("pointer-rt", () => true) + frees("rt"));
    out += section("While you learn them", toggleRow("second-jobs-card", "Show the second jobs card", (on) => on ? `Appears when you hold ${bd(layerButton(), 20)}` : `The key on the pointer still shows while ${bd(layerButton(), 20)} is held`));
  } else {
    if (!(map["pointer-sc"] ?? []).length) out += section("", actRow("starter", "Start with a ready-made set", "Screenshot, emoji, music and volume", starter, `<span class="pill">Add</span>`));
    out += section(`Hold and press<span class="h2-held">${heldBadge("sc")}</span>`, lines("pointer-sc", () => true) + frees("shortcut"));
  }
  return out;
}

/// W38: everything about games in one place: what Inlay does there, how you leave one, and which programs count.
export interface Prog { exe: string; name: string; rule: "auto" | "quiet" | "works"; quiet: boolean; last?: boolean }
const RULES: [Prog["rule"], string][] = [["auto", "Auto"], ["quiet", "Quiet"], ["works", "Working"]];
const progs = (): Prog[] => ctx.settings().programs ?? [];
function setRule(i: number, rule: string) { ctx.set(`program:${progs()[i].exe}`, rule); }
function gamesHtml(): string {
  const ac = B()?.anticheat, pair = standIn(), ludock = !!ctx.settings().ludock, paused = ac ? ` · <span class="amber">paused: ${esc(ac)}</span>` : "";
  let out = section("", signed(`<div class="row info" data-i="rule"><div class="words"><div class="title">In a game, Inlay steps aside</div><div class="hint">It sends nothing, and comes back when you leave</div></div><span class="soft quiet">Always</span></div>`, "GAMES"));
  out += section("Leaving a game",
    signed(toggleRow("leave-games", "Leave a game", (on) =>
      !on ? "Off · the Xbox button and its stand-in are left alone"
      : ludock ? "Ludock is running, so its Quick panel answers"
      : `Tap ${bd("Xbox", 20)} or hold ${pairBadges(20)} · pick a window` + paused), "EXIT") +
    standInRow(pair, ludock));
  if (ludock) out += section("Together with Ludock", signed(`<div class="row info"><div class="words"><div class="title">In games and in Ludock</div><div class="hint">${bd("Xbox", 20)} opens its Quick panel</div></div><span class="soft quiet">Ludock</span></div>`, "GAMES") +
    signed(`<div class="row info"><div class="words"><div class="title">Everywhere else</div><div class="hint">Pointer, keyboard and switching windows</div></div><span class="soft quiet">Inlay</span></div>`, "APP"));
  const list = progs();
  if (list.length) out += section("Your programs", list.map((p, i) => {
    rows[`prog:${i}`] = () => setRule(i, RULES[(RULES.findIndex(([r]) => r === p.rule) + 1) % 3][0]);
    const now = `${p.quiet ? "Inlay is quiet here" : p.rule === "auto" ? "Not a game, so Inlay works" : "Inlay always works here"}`;
    return signed(`<div class="row" tabindex="0" role="radiogroup" aria-label="${esc(p.name)}" data-i="prog:${i}"><div class="words"><div class="title">${esc(p.name)}${p.last ? chip("Used last") : ""}</div><div class="hint">${now}</div></div><span class="seg">${RULES.map(([r, w]) => `<span class="opt${p.rule === r ? " on" : ""}" role="radio" aria-checked="${p.rule === r}" data-v="${r}">${w}</span>`).join("")}</span></div>`, "APP");
  }).join(""));
  out += section("Keys for the game", `<div class="row info"><div class="words"><div class="hint">In the window switcher, press one and it reaches the game${paused}</div></div></div>` + GAME_BUTTONS.map((g) => gameRow(g)).join(""));
  return out;
}

/// W38: a first set of shortcuts in one go, on free buttons only, with one Undo.
const STARTER: [string, string][] = [["A", "PlayPause"], ["X", "Screenshot"], ["Y", "EmojiPanel"], ["B", "ClipboardHistory"], ["LB", "PreviousTrack"], ["RB", "NextTrack"], ["Up", "VolumeUp"], ["Down", "VolumeDown"]];
function starter() {
  const changes = STARTER.map(([b, id]) => ({ at: { layer: "shortcut", button: b, slot: "press" } as At, act: { kind: "job", value: id } })).filter((c) => slotOf(c.at) && free(slotOf(c.at)));
  apply(changes, `${changes.length} shortcuts added`);
}
const GAME_BUTTONS = ["X", "Y"];
const standIn = (): string[] => ctx.settings()["leave-hold"] ?? ["L3", "R3"];
const pairBadges = (size: 20 | 24) => standIn().map((b) => bd(b, size)).join("");

/// The Xbox button's stand-in (pads without one, like the Portal): two buttons held, with a game in front. A = choose.
function standInRow(pair: string[], ludock: boolean): string {
  rows["standin"] = startPair;
  const rec = capture?.kind === "pair";
  const got = capture?.got ?? [];
  const who = rec ? (got.length ? got.map((b) => bd(b, 24)).join("") : bd("Y", 24)) : pairBadges(24);
  const risky = pair.some((b) => b === "View" || b === "Menu") ? `Most games open a menu on ${bd("View", 20)} or ${bd("Menu", 20)}` : pair.includes("LT") && pair.includes("RT") ? "Aim and fire in many games" : "";
  const hint = rec ? `${got.length ? "Now the second one" : `Shoulders, triggers, stick clicks, ${bd("View", 20)}, ${bd("Menu", 20)}`} · ${backBadge()} to stop`
    : ludock ? "Ludock is running: it answers both sticks"
    : risky ? `<span class="amber">${risky}</span>`
    : "Hold both in a game · the game sees them too";
  const isDefault = pair.join() === "L3,R3";
  return `<div class="row${rec ? " tryit on" : ""}" tabindex="0" role="button" data-i="standin"><span class="who">${who}</span><div class="words"><div class="title">${rec ? "Press two buttons" : "Without an Xbox button"}</div><div class="hint">${hint}</div></div>${rec ? "" : isDefault ? chip("Both sticks") : CHANGED}</div>` + noteHtml("standin");
}
function startPair() {
  capture = { kind: "pair", got: [] };
  ctx.invoke("settings_capture", { on: true });
  ctx.render();
  focusRow("standin");
}
function pairPress(b: string) {
  if (!STAND_IN.includes(b) || capture!.got!.includes(b)) return;
  capture!.got!.push(b);
  if (capture!.got!.length < 2) { ctx.render(); focusRow("standin"); return; }
  const got = capture!.got!, before = standIn();
  stopCapture();
  if (got.includes("View") && got.includes("Menu")) {
    note = { row: "standin", title: "That pair switches Inlay on / off", body: "Pick another pair, so holding them never switches Inlay off.", warn: true, actions: [["A", "Try again", () => { note = null; startPair(); }], ["B", "Keep the old pair", () => { note = null; ctx.render(); focusRow("standin"); }]] };
    ctx.render(); focusRow("standin"); return;
  }
  ctx.set("leave-hold", got.join(" "));
  showToast("Leave a game: new buttons saved", () => ctx.set("leave-hold", before.join(" ")));
  ctx.render(); focusRow("standin");
}

function gameRow(b: string): string {
  const at: At = { layer: "game", button: b, slot: "press" }, s = slotOf(at), id = `slot:${slotKey(at)}`;
  rows[id] = () => pick(at);
  const what = free(s) ? `<span class="job quiet">${FREE}</span>` : `<span class="job">${esc(s!.name)}</span>${s!.changed ? CHANGED : ""}${acts(s!.acts)}`;
  return `<div class="line${free(s) ? " free" : ""}" tabindex="0" data-i="${id}"><span class="who">${bd(b, 24)}</span>${what}</div>` + noteHtml(id) + moreHtml(id, at);
}

function toggleRow(name: string, title: string, hint: (on: boolean) => string): string {
  const on = !!ctx.settings()[name];
  rows[`t:${name}`] = () => ctx.set(name, on ? "off" : "on");
  return `<div class="row" tabindex="0" role="switch" aria-checked="${on}" data-i="t:${name}"><div class="words"><div class="title">${esc(title)}</div><div class="hint">${hint(on)}</div></div><span class="switch${on ? " on" : ""}"></span></div>`;
}

function buttonHtml(b: string): string {
  const all: At[] = [{ layer: "base", button: b, slot: "press" }, { layer: "base", button: b, slot: "hold" }, { layer: "rt", button: b, slot: "press" }, { layer: "shortcut", button: b, slot: "press" }];
  const slots = all.filter((at) => slotOf(at));
  // Try it: the card itself is the readout. The slot the last press would run stays lit until the next press.
  const trying = capture?.kind === "try", last = trying ? capture!.last : undefined;
  const hit = last ? `slot:${tryLayer(last)}:${b}:press` : "";
  let card = "";
  for (const at of slots) {
    const s = slotOf(at)!, id = `slot:${slotKey(at)}`;
    rows[id] = () => pick(at);
    card += `<div class="row slot${id === hit ? " hit" : ""}${free(s) ? " free" : ""}" tabindex="0" data-i="${id}"><span class="sl">${SLOT_LABEL(at)}</span>${valueHtml(s)}${marks(s)}${acts(s.acts)}</div>` + noteHtml(id) + moreHtml(id, at);
  }
  if (b === shortcutButton()) card += `<div class="row info"><span class="sl">Hold</span><div class="words"><div class="title">The shortcut button</div><div class="hint">Hold it and press another button</div></div></div>`;
  if (b === "Menu" || b === "View") card += `<div class="row info"><span class="sl">With ${bd(b === "Menu" ? "View" : "Menu", 20)}</span><div class="words"><div class="title">Inlay on / off</div></div>${chip("Always kept")}</div>`;
  // W28 §6 / W30: the kit picture with only this button lit; while Try listens, the button just pressed (and what's held).
  const tried = last ? last.split("+") : [b];
  sideLit = tried;
  const mini = kmap.picture(kmap.kitStyle(getStyle()), tried, 260, !ctx.connected()); // the kit's smallest (W30): its strokes are a fixed width, so smaller looks crowded
  // Try it (Y), right under the name: always two lines, so nothing moves when it starts or a press comes in.
  rows["try"] = startTry;
  const ways = `On its own, or with ${bd(layerButton(), 20)} or ${bd(shortcutButton(), 20)} held · nothing runs · ${backBadge()} to stop`;
  const tryRow = `<div class="row tryit${trying ? " on" : ""}" tabindex="0" data-i="try">` + (last ? tryResult(last, ways)
    : trying ? `<span class="who">${bd(b, 24)}</span><div class="words"><div class="title">Press ${bd(b, 20)} now</div><div class="hint">${ways}</div></div>`
    : `<span class="who">${bd("Y", 24)}</span><div class="words"><div class="title">Try it</div><div class="hint">Press ${bd("Y", 20)}, then ${bd(b, 20)} the way you'd use it · nothing runs</div></div>`) + `</div>`;
  let out = crumb(b) + `<div class="bhead"><span class="bname">${buttonTitle(b)}</span>${mini ? `<span class="kmini${ctx.connected() ? "" : " nocon"}" aria-hidden="true">${mini}</span>` : ""}</div>` + tryRow + section("What it does", card);
  const changed = slots.map(slotOf).filter((s) => s?.changed) as Slot[];
  if (changed.length) {
    const say = changed.length === 1 ? changed[0].def ? `${SLOT_WORD(changed[0])} goes back to ${changed[0].def}` : `${SLOT_WORD(changed[0])} is free again` : "Every slot goes back to Inlay's own";
    out += section("Undo", actRow("reset-button", "Reset this button", esc(say), () => apply(changed.map((s) => ({ at: s, act: null })), `${bd(b, 20)} is back to Inlay's own`), ""));
  }
  return out;
}

/// "X: how long it acts, reset, clear" (W26 state 08), under the row, never over it.
function moreHtml(id: string, at: At): string {
  if (!more || more.row !== id) return "";
  const s = slotOf(at)!;
  const hows = at.layer === "game" ? [] : s.act.kind === "keys" ? ["tap", "held", "repeat", "toggle"] : (s.act.kind === "mouse" && s.act.id !== "double") || (s.act.kind === "job" && s.act.id === "RightClick") ? ["tap", "held", "repeat", "toggle"] : s.act.kind === "job" && B()?.catalogue.some((c) => c.id === s.act.id && c.acts && "keys" in c.acts) ? ["tap", "repeat"] : [];
  let h = `<div class="more" role="menu">`;
  if (hows.length) {
    rows["m:how"] = () => {};
    h += `<div class="row seg-row" tabindex="0" data-i="m:how" role="radiogroup" aria-label="How long it acts"><div class="words"><div class="hint">How long it acts</div></div><span class="seg">${hows.map((v) => `<span class="opt${s.how === v ? " on" : ""}" data-v="${v}">${HOW_WORD[v]}</span>`).join("")}</span></div>`;
  }
  if (s.changed) h += actRow("m:reset", `Reset ${SLOT_WORD(at).toLowerCase()}`, esc(s.def ? `Back to ${s.def}` : "Free again"), () => apply([{ at, act: null }], s.def ? `${SLOT_WORD(at)} is back to ${esc(s.def)}` : `${SLOT_WORD(at)} is free again`, id), "");
  if (!free(s)) h += actRow("m:clear", "Clear this slot", esc(`${SLOT_WORD(at)} becomes free`), () => apply([{ at, act: { kind: "nothing", value: "" } }], `${SLOT_WORD(at)} cleared`, id), "");
  return h + `</div>`;
}
function setHow(v: string) {
  if (!more) return;
  const s = slotOf(more.at)!;
  // Right-click held or on / off is the mouse button itself; a plain tap stays the job.
  const right = (s.act.kind === "job" && s.act.id === "RightClick") || (s.act.kind === "mouse" && s.act.id === "right");
  const act = right ? (v === "tap" ? { kind: "job", value: "RightClick" } : { kind: "mouse", value: "right" }) : actIn(s.act);
  if (s.how !== v) apply([{ at: more.at, act, how: v }], `${esc(s.name)}: ${HOW_WORD[v].toLowerCase()}`, more.row).then(() => { more = { row: more?.row ?? "", at: s }; ctx.render(); focusRow("m:how"); });
}

const tryLayer = (press: string): Slot["layer"] => { const mod = press.includes("+") ? press.split("+")[0] : ""; return mod === shortcutButton() ? "shortcut" : mod ? "rt" : "base"; };
function tryResult(press: string, ways: string): string {
  const parts = press.split("+"), b = parts[parts.length - 1];
  const s = slotOf({ layer: tryLayer(press), button: b, slot: "press" });
  const what = free(s) ? `<div class="title quiet">Nothing would run</div>` : `<div class="title">${esc(s!.name)} would run</div>`;
  // The keys sit at the row's end, as in the card, so the row is the same height whatever was pressed.
  return `<span class="who grp">${parts.map((p) => bd(p, 24)).join(`<span class="plus">+</span>`)}</span><div class="words">${what}<div class="hint">${ways}</div></div>${free(s) ? "" : acts(s!.acts)}`;
}

// ---- The picker (W26-3) ----
function pickHtml(v: Extract<View, { k: "pick" }>): string {
  const s = slotOf(v.at);
  let out = crumb(v.at.button, SLOT_LABEL(v.at));
  rows["search"] = () => focusSearch();
  out += `<div class="sec"><div class="card"><div class="row search" tabindex="0" data-i="search"><input id="q" type="text" placeholder="Search" value="${esc(v.q)}" spellcheck="false" autocomplete="off" aria-label="Search">${ctx.pad() ? `<span class="soft quiet">${bd("Y", 20)}</span>` : ""}</div></div></div>`;
  const items = catalogue(v.at);
  if (v.q.trim()) {
    const q = v.q.trim().toLowerCase();
    const found = items.filter((i) => i.name.toLowerCase().includes(q) || i.group.toLowerCase().includes(q));
    if (!found.length) {
      rows["nf"] = () => { view = { k: "build", at: v.at, mods: [], key: null }; ctx.render(false); first(); };
      note = null;
      return out + `<div class="sec"><div class="card nfound"><div class="nt">Nothing called “${esc(v.q.trim())}”</div><div class="nb">It may be a program's own shortcut.</div><div class="nacts"><span class="nact first" data-a="shortcut">${bd("A", 20)}Make a shortcut</span><span class="nact" data-a="open">${bd("X", 20)}Open a program</span><span class="nact" data-a="clear">${bd("Y", 20)}Clear search</span></div></div></div>`;
    }
    return out + `<h2>Results for “${esc(v.q.trim())}”</h2><div class="card">${found.slice(0, 40).map((i, n) => pickRow(i, n, s, true)).join("")}</div>`;
  }
  rows["groups"] = () => enterGroup(v.group);
  out += `<div class="sub"><div class="row seg-row chips-row" tabindex="0" role="radiogroup" aria-label="Groups" data-i="groups"><span class="seg wrapit">${groupsFor(v.at).map((g) => `<span class="opt${v.group === g ? " on" : ""}" data-v="${g}">${g}</span>`).join("")}</span></div></div>`;
  if (v.group === "A key") {
    return out + keyList.map((g) => section(g.group, g.keys.map((k) => keyRow(k, v.at, s)).join(""))).join("");
  }
  if (["A shortcut", "Type text", "Open"].includes(v.group)) {
    const [t, h] = v.group === "A shortcut" ? ["Make a shortcut", "Ctrl, Alt, Shift or Win with a key, with the controller or a keyboard"] : v.group === "Type text" ? ["Type text", "A short snippet, typed one letter at a time"] : ["Open a program", "Or a file, folder or web address"];
    return out + section(v.group, actRow("go", t, h, () => enterGroup(v.group)));
  }
  return out + section(v.group, items.filter((i) => i.group === v.group).map((i, n) => pickRow(i, n, s, false)).join(""));
}

interface Item { group: string; name: string; act: Act; acts: Acts; heavy?: boolean }
function catalogue(at: At): Item[] {
  const b = B()!;
  const out: Item[] = b.catalogue.filter((c) => !(c.id === "SecondJobs" && (at.layer !== "base" || at.slot !== "press")) && (at.layer !== "game" || c.game)).map((c) => ({ group: c.group, name: c.name, act: { kind: "job", id: c.id }, acts: c.acts, heavy: c.heavy }));
  if (at.layer !== "game") out.splice(out.findIndex((i) => i.group === "Mouse") + 2, 0, ...b.mice.map((m) => ({ group: "Mouse", name: m.name, act: { kind: "mouse" as const, id: m.id }, acts: { mouse: m.id } })));  // W31 #24: every mouse row has its icon
  for (const g of keyList) for (const k of g.keys) out.push({ group: "A key", name: k.name, act: { kind: "keys", keys: [k.vk] }, acts: { keys: [[k.cap]] } });
  return out;
}
const sameAct = (a: Act, b: Act) => a.kind === b.kind && (a.id ?? "") === (b.id ?? "") && (a.keys ?? []).join() === (b.keys ?? []).join();
function pickRow(i: Item, n: number, s: Slot | undefined, showGroup: boolean): string {
  const id = `pick:${n}:${i.group}`;
  rows[id] = () => choose(i.act, i.name);
  const now = s && sameAct(s.act, i.act) ? chip("Now", "now") : "";
  return `<div class="line pick" tabindex="0" data-i="${esc(id)}"><span class="job">${esc(i.name)}</span>${now}${i.heavy ? chip("Closes what's in front", "warn") : ""}${acts(i.acts)}${showGroup ? `<span class="grpname">${esc(i.group)}</span>` : ""}</div>`;
}
function keyRow(k: Key, at: At, s: Slot | undefined): string {
  const id = `key:${k.vk}`;
  rows[id] = () => view.k === "keys" && view.build ? setBuildKey(k.vk) : choose({ kind: "keys", keys: [k.vk] }, k.name);
  const now = view.k === "pick" && s && s.act.kind === "keys" && (s.act.keys ?? []).join() === String(k.vk) ? chip("Now", "now") : "";
  return `<div class="line pick" tabindex="0" data-i="${id}"><span class="job">${esc(k.name)}</span>${now}${k.cap ? `<span class="acts">${kc(k.cap)}</span>` : ""}</div>`; // every key shows its cap: one end column (W31 #24)
}

/// A choice from the picker: saved at once (with Undo), back to the button's page.
function choose(act: Act, name: string) {
  const v = view as Extract<View, { k: "pick" }>;
  const at = v.at;
  const s = slotOf(at);
  const how = at.layer === "game" ? "tap" : act.kind === "keys" || act.kind === "mouse" ? (s && s.act.kind === act.kind ? s.how : "tap") : B()?.catalogue.find((c) => c.id === act.id && ["VolumeUp", "VolumeDown"].includes(c.id)) ? "repeat" : "tap";
  view = at.layer === "game" ? { k: "list" } : { k: "button", b: at.button };
  apply([{ at, act: actIn(act), how }], at.layer === "game" ? `${bd(at.button, 20)} in the window switcher now does ${esc(name)}` : `${bd(at.button, 20)}${at.layer === "rt" ? ` with ${bd(layerButton(), 20)}` : at.layer === "shortcut" ? ` with ${bd(shortcutButton(), 20)}` : ""}${at.slot === "hold" ? " held" : ""} now does ${esc(name)}`).then((ok) => { if (ok) focusRow(`slot:${slotKey(at)}`); });
}

function enterGroup(g: string) {
  const v = view as Extract<View, { k: "pick" }>;
  if (g === "A shortcut") { const s = slotOf(v.at); const k = s?.act.kind === "keys" ? s.act.keys ?? [] : []; view = { k: "build", at: v.at, mods: k.filter((x) => MODS.some(([m]) => m === x)), key: k.find((x) => !MODS.some(([m]) => m === x)) ?? null }; listens = null; }
  else if (g === "Type text") { const s = slotOf(v.at); view = { k: "text", at: v.at, text: s?.act.kind === "text" ? s.act.text ?? "" : "" }; }
  else if (g === "Open") { view = { k: "open", at: v.at, q: "", path: "" }; loadPrograms(); }
  else return;
  ctx.render(false);
  first();
}

// ---- Build a shortcut (W26-4) ----
function buildKeys(v: { mods: number[]; key: number | null }) {
  return [...MODS.map(([m]) => m).filter((m) => v.mods.includes(m)), ...(v.key !== null ? [v.key] : [])];
}
const nameOf = (vk: number) => MODS.find(([m]) => m === vk)?.[1] ?? keyList.flatMap((g) => g.keys).find((k) => k.vk === vk)?.cap ?? String(vk);
function listensHtml(keys: number[]): string {
  const id = keys.join("+");
  if (!keys.length) return `<div class="listens quiet">${ICON.info}Pick the keys below</div>`;
  if (listens?.for !== id) {
    listens = { for: id, v: null };
    ctx.invoke("buttons_listens", { keys }).then((v) => { if (listens?.for === id) { listens.v = v; ctx.render(); } });
    return `<div class="listens quiet">${ICON.info}Checking…</div>`;
  }
  const v = listens.v;
  if (!v) return `<div class="listens quiet">${ICON.info}Checking…</div>`;
  if (v.heavy) return `<div class="listens amber">${ICON.warn}${esc(cap(v.windows ?? "closes the window in front"))} · asks for a hold</div>`;
  if (v.windows) return `<div class="listens">${ICON.win}Windows: ${esc(v.windows)}</div>`;
  if (v.start) return `<div class="listens">${ICON.app}Start menu shortcut: opens ${esc(v.start)}</div>`;
  if (v.claimed) return `<div class="listens">${ICON.info}Another program uses this · Inlay can't tell which</div>`;
  return `<div class="listens quiet">${ICON.info}Free: nothing in Windows uses it</div>`;
}
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function buildHtml(v: Extract<View, { k: "build" }>): string {
  const keys = buildKeys(v);
  let out = crumb(v.at.button, SLOT_LABEL(v.at), "A shortcut");
  out += `<div class="sec"><div class="card combo"><div class="caps">${keys.length ? keycaps(keys.map(nameOf), true) : `<span class="kcap big dash">…</span>`}</div>${listensHtml(keys)}</div></div>`;
  rows["mods"] = () => toggleMod(MODS[tiles][0]);
  // W31 #26 / #12: the modifiers are chips (buttons.css), the key is a keycap at the row's end, "Or" is a divider.
  const tilesHtml = `<div class="row tiles" tabindex="0" data-i="mods" role="group" aria-label="Ctrl, Alt, Shift, Win">${MODS.map(([m, t], i) => `<span class="bchip${v.mods.includes(m) ? " on" : ""}${i === tiles ? " at" : ""}" data-m="${m}" role="checkbox" aria-checked="${v.mods.includes(m)}">${t}</span>`).join("")}</div>`;
  rows["key"] = () => { view = { k: "keys", at: v.at, build: true }; ctx.render(false); first(); };
  const k = v.key !== null ? nameOf(v.key) : "";
  const end = k ? `<span class="acts"><span class="acts-key${isDrawn(k) ? " arrow" : ""}">${capInner(k)}</span></span>` : `<span class="soft quiet">Pick one</span><span class="chev">›</span>`;
  out += section("Build it", tilesHtml + `<div class="row action" tabindex="0" data-i="key"><div class="words"><div class="title">Key</div></div>${end}</div>`);
  out += `<div class="ordiv" role="separator"><span>Or</span></div>` + section("", actRow("record", "Record from a keyboard", "Press the keys you want", () => { view = { k: "record", at: v.at, down: [], seen: [], win: false }; ctx.render(false); }));
  if (v.key !== null) {
    rows["use"] = () => useBuild();
    out += cta(useBuild);
  }
  return out;
}
function toggleMod(m: number) {
  if (view.k !== "build") return;
  view.mods = view.mods.includes(m) ? view.mods.filter((x) => x !== m) : [...view.mods, m];
  ctx.render();
}
function setBuildKey(vk: number) {
  if (view.k !== "keys") return;
  view = { k: "build", at: view.at, mods: (slotOf(view.at)?.act.keys ?? []).filter((x) => MODS.some(([m]) => m === x)), key: vk };
  // keep the modifiers picked before the key list opened
  view.mods = lastMods;
  ctx.render(false);
  focusRow("key");
}
let lastMods: number[] = [];
function useBuild() {
  if (view.k !== "build" || view.key === null) return;
  const keys = buildKeys(view), at = view.at;
  const name = listens?.v?.windows ? cap(listens.v.windows) : keys.map(nameOf).join(" + ");
  view = { k: "pick", at, group: "A shortcut", q: "" };
  choose({ kind: "keys", keys }, name);
}

function keysHtml(v: Extract<View, { k: "keys" }>): string {
  if (v.build) lastMods = (view as any).mods ?? lastMods;
  const s = slotOf(v.at);
  return crumb(v.at.button, SLOT_LABEL(v.at), "A shortcut", "Key") + keyList.filter((g) => g.group !== "Modifiers").map((g) => section(g.group, g.keys.map((k) => keyRow(k, v.at, s)).join(""))).join("");
}

// ---- Record from a keyboard (W26 state 17, 18): the page's own key presses, never a system-wide hook ----
function recordHtml(v: Extract<View, { k: "record" }>): string {
  let out = crumb(v.at.button, SLOT_LABEL(v.at), "Record");
  if (v.win) {
    const keys = [91, ...v.seen.filter((k) => k !== 91)];
    rows["note"] = () => { view = { k: "build", at: v.at, mods: keys.filter((k) => MODS.some(([m]) => m === k)), key: keys.find((k) => !MODS.some(([m]) => m === k)) ?? null }; ctx.render(false); first(); };
    out += `<div class="sec"><div class="card combo"><div class="caps">${keycaps(keys.map(nameOf), true)}</div><div class="inote"><div class="nt">${ICON.info}Windows keeps ${esc(keys.map(nameOf).join(" + "))} for itself</div><div class="nb">No app sees it while recording. Build it instead.</div><div class="nacts"><span class="nact first" data-n="0" tabindex="0" data-main>${bd("A", 20)}Build ${esc(keys.map(nameOf).join(" + "))}</span><span class="nact" data-n="1">${bd("B", 20)}Try again</span></div></div></div></div>`;
    return out + `<div class="aside">${ICON.info}Ctrl + Alt + Del can't be sent by any app, so it isn't offered.</div>`;
  }
  const caps = v.seen.length ? keycaps(v.seen.map(nameOf), true) + (v.down.length ? `<span class="plus">+</span><span class="kcap big dash">…</span>` : "") : `<span class="kcap big dash">…</span>`;
  out += `<div class="listen big" role="status"><div class="caps">${caps}</div><div class="title">Press the keys on your keyboard</div><div class="hint">Let go to finish · Esc to stop</div></div>`;
  return out + `<div class="aside">${ICON.info}Works while this window is in front. Some keys Windows keeps for itself.</div>`;
}
const VK: Record<string, number> = { Control: 17, Alt: 18, Shift: 16, Meta: 91 };
function vkOf(e: KeyboardEvent): number {
  if (VK[e.key]) return VK[e.key];
  const c = e.code;
  if (/^Key[A-Z]$/.test(c)) return c.charCodeAt(3);
  if (/^Digit\d$/.test(c)) return c.charCodeAt(5);
  if (/^F\d+$/.test(c)) return 111 + Number(c.slice(1));
  return ({ Escape: 27, Tab: 9, Enter: 13, Space: 32, Backspace: 8, Delete: 46, Insert: 45, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, PageUp: 33, PageDown: 34, PrintScreen: 44, Pause: 19, CapsLock: 20, NumLock: 144, ScrollLock: 145, ContextMenu: 93, Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192, BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222 } as Record<string, number>)[c] ?? 0;
}
function recordKey(e: KeyboardEvent, down: boolean) {
  if (view.k !== "record" || view.win) return false;
  const v = view;
  e.preventDefault();
  const vk = vkOf(e);
  if (down && vk === 27 && !v.seen.length) { back(); return true; }
  if (!vk) return true;
  if (down) {
    if (vk === 91) v.win = true;
    if (!v.down.includes(vk)) v.down.push(vk);
    if (!v.seen.includes(vk)) v.seen = [...MODS.map(([m]) => m).filter((m) => [...v.seen, vk].includes(m)), ...[...v.seen, vk].filter((k) => !MODS.some(([m]) => m === k))].slice(0, 5);
  } else {
    v.down = v.down.filter((k) => k !== vk);
    if (!v.down.length && v.seen.some((k) => !MODS.some(([m]) => m === k))) {
      const keys = v.seen;
      view = { k: "build", at: v.at, mods: keys.filter((k) => MODS.some(([m]) => m === k)), key: keys.find((k) => !MODS.some(([m]) => m === k)) ?? null };
      listens = null;
      ctx.render(false);
      focusRow("use");
      return true;
    }
  }
  ctx.render();
  return true;
}

// ---- Type text, Open (W26 states 19, 20) ----
function textHtml(v: Extract<View, { k: "text" }>): string {
  rows["text"] = () => { const i = document.getElementById("snip") as HTMLInputElement | null; i?.focus(); if (ctx.pad()) ctx.invoke("settings_keyboard"); };
  rows["use"] = () => useText();
  return crumb(v.at.button, SLOT_LABEL(v.at), "Type text") +
    `<div class="sec"><div class="card"><div class="row field" tabindex="0" data-i="text"><input id="snip" type="text" maxlength="200" value="${esc(v.text)}" placeholder="What it types" spellcheck="false" aria-label="Text to type"><span class="count">${v.text.length} / 200</span></div>` +
    `<div class="row info"><div class="words"><div class="hint">Inlay types it one letter at a time.</div></div></div></div></div>` +
    (v.text.trim() ? cta(useText) : "");
}
function useText() {
  if (view.k !== "text" || !view.text.trim()) return;
  const t = view.text.trim(), at = view.at;
  view = { k: "pick", at, group: "Type text", q: "" };
  choose({ kind: "text", text: t }, `Type “${t.length > 24 ? t.slice(0, 23) + "…" : t}”`);
}
async function loadPrograms() {
  if (programs) return;
  programs = (await ctx.invoke("buttons_programs")) ?? [];
  ctx.render();
}
function openHtml(v: Extract<View, { k: "open" }>): string {
  let out = crumb(v.at.button, SLOT_LABEL(v.at), "Open");
  rows["search"] = () => focusSearch();
  rows["path"] = () => { (document.getElementById("path") as HTMLInputElement | null)?.focus(); if (ctx.pad()) ctx.invoke("settings_keyboard"); };
  out += `<div class="sec"><div class="card"><div class="row search" tabindex="0" data-i="search"><input id="q" type="text" placeholder="Search programs" value="${esc(v.q)}" spellcheck="false" autocomplete="off" aria-label="Search programs"></div>` +
    `<div class="row field" tabindex="0" data-i="path"><input id="path" type="text" placeholder="Or a file, folder or web address" value="${esc(v.path)}" spellcheck="false" aria-label="A file, folder or web address"></div></div></div>`;
  if (v.path.trim()) out += cta(() => { const p = v.path.trim(); view = { k: "pick", at: v.at, group: "Open", q: "" }; choose({ kind: "open", path: p }, `Open ${p}`); });
  if (!programs) return out + section("Programs", `<div class="skel"><i></i><i></i></div>`);
  const q = v.q.trim().toLowerCase();
  const list = programs.filter((p) => !q || p.name.toLowerCase().includes(q)).slice(0, 60);
  return out + section("Programs", list.map((p, n) => { rows[`prog:${n}`] = () => { view = { k: "pick", at: v.at, group: "Open", q: "" }; choose({ kind: "open", path: p.path }, `Open ${p.name}`); }; return `<div class="line pick" tabindex="0" data-i="prog:${n}">${ICON.app}<span class="job">${esc(p.name)}</span></div>`; }).join("") || `<div class="row info"><div class="words"><div class="title quiet">Nothing called “${esc(v.q)}”</div></div></div>`);
}

// ---- Moving between views ----
function open(b: string, layer: Slot["layer"] = "base") {
  stopCapture();
  view = { k: "button", b };
  note = null;
  more = null;
  ctx.render(false);
  focusRow(`slot:${layer}:${b}:press`) || first();
}
function pick(at: At) {
  note = null;
  more = null;
  if (!keyList.length) ctx.invoke("buttons_keys").then((k) => { keyList = k ?? []; ctx.render(); });
  const s = slotOf(at);
  const group = !s || free(s) ? "Windows" : s.act.kind === "keys" ? (s.act.keys!.length > 1 ? "A shortcut" : "A key") : s.act.kind === "mouse" ? "Mouse" : s.act.kind === "text" ? "Type text" : s.act.kind === "open" ? "Open" : B()?.catalogue.find((c) => c.id === s.act.id)?.group ?? "Inlay";
  view = { k: "pick", at, group: ["A shortcut", "Type text", "Open"].includes(group) ? group : group, q: "" };
  ctx.render(false);
  // The current choice in view, focused ("Now").
  const now = [...document.querySelectorAll<HTMLElement>(".line.pick")].find((l) => l.querySelector(".chip.now"));
  if (now) { now.focus({ preventScroll: true }); now.scrollIntoView({ block: "center" }); } else focusRow("groups") || first();
}
function first() {
  const el = ctx.focusables()[0];
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "nearest" }); // a page swap keeps the old scroll: the focus came back under the tab bar (W31 #2)
}
/// W32 #7: the More fold grows over 200 ms (decelerate) and the page scrolls with it, in step, so nothing jumps
/// ("panels push, never cover"). Each frame the page scrolls just enough to keep the fold's foot in view (the same
/// air as the page's scroll-padding), but never so far that its own row leaves the top.
function growFold(id: string) {
  const f = document.querySelector<HTMLElement>(".more"), sc = document.getElementById("content");
  const row = document.querySelector<HTMLElement>(`[data-i="${CSS.escape(id)}"]`);
  if (!f || !sc) return;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    f.style.overflow = "hidden";
    f.animate([{ height: "0px" }, { height: `${f.offsetHeight}px` }], { duration: tokens.motion.move, easing: tokens.motion.ease.decelerate }).finished.then(() => f.style.removeProperty("overflow"), () => {});
  }
  const end = performance.now() + tokens.motion.move + 20;
  const follow = () => {
    // Screen px (XL's root zoom 1.25 makes them 1.25 layout px each) turned back into the page's own px for scrollTop.
    const v = sc.getBoundingClientRect(), z = v.height / sc.offsetHeight || 1, air = (parseFloat(getComputedStyle(sc).scrollPaddingBottom) || 0) * z;
    const d = Math.min(f.getBoundingClientRect().bottom + air - v.bottom, (row ?? f).getBoundingClientRect().top - v.top - air);
    if (d > 0) sc.scrollTop += d / z;
    if (performance.now() < end) requestAnimationFrame(follow);
  };
  follow();
}
/// Check (W32 #7): X on a slot opens its fold growing (not at full height in its first frame), and the page scrolls in
/// step with it: in every frame the page scrolls, the fold's foot is on the view's edge (its usual air), unless the slot
/// row has reached the top. (Not "8 px a frame": a 200 ms decelerate moves a tall fold ~20 px in its first frames.)
export async function foldMotion(): Promise<string[]> {
  const p: string[] = [], id = "slot:base:X:press";
  view = { k: "button", b: "X" }; more = null; note = null; ctx.render(false);
  focusRow(id);
  nav("more");
  const f = document.querySelector<HTMLElement>(".more"), row = document.querySelector<HTMLElement>(`[data-i="${CSS.escape(id)}"]`);
  if (!f || !row) return ["the fold didn't open"];
  const sc = document.getElementById("content")!, air = (parseFloat(getComputedStyle(sc).scrollPaddingBottom) || 0) * (sc.getBoundingClientRect().height / sc.offsetHeight || 1);
  if (f.getBoundingClientRect().height >= f.scrollHeight - 1 && !matchMedia("(prefers-reduced-motion: reduce)").matches) p.push("the fold appeared at full height");
  let last = sc.scrollTop;
  for (let i = 1; i <= 20; i++) {
    await new Promise(requestAnimationFrame);
    if (sc.scrollTop === last) continue;
    last = sc.scrollTop;
    const v = sc.getBoundingClientRect(), off = f.getBoundingClientRect().bottom + air - v.bottom;
    const atTop = row.getBoundingClientRect().top - v.top - air < 1;
    if (Math.abs(off) > 1 && !atTop) p.push(`frame ${i}: the page and the fold are ${Math.round(off)} px out of step`);
  }
  view = { k: "list" }; more = null; ctx.render(false);
  return p;
}
function focusRow(id: string): boolean {
  const el = document.querySelector<HTMLElement>(`[data-i="${CSS.escape(id)}"]`);
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "nearest" });
  return !!el;
}
function focusSearch() {
  const i = document.getElementById("q") as HTMLInputElement | null;
  if (!i) return;
  i.focus();
  i.select();
  if (ctx.pad()) ctx.invoke("settings_keyboard");
}

/// B / Esc: out of the innermost thing first. False when there is nothing to step out of (Settings closes).
export function back(): boolean {
  if (modal) { modal = null; drawModal(); return true; }
  if (capture) { stopCapture(); ctx.render(); return true; }
  if (note) { const run = note.actions[note.actions.length - 1][2]; run(); return true; }
  if (more) { const r = more.row; more = null; ctx.render(); focusRow(r); return true; }
  switch (view.k) {
    case "list": return false;
    case "button": { const b = view.b; view = { k: "list" }; ctx.render(false); [...document.querySelectorAll<HTMLElement>(".line[data-i]")].find((l) => rows[l.dataset.i!] && l.querySelector(".who")?.innerHTML.includes(bd(b, 24)))?.focus() ?? first(); return true; }
    case "pick": { const at = view.at; if (at.layer === "game") { view = { k: "list" }; ctx.render(false); focusRow(`slot:${slotKey(at)}`); return true; } view = { k: "button", b: at.button }; ctx.render(false); focusRow(`slot:${slotKey(at)}`); return true; }
    case "keys": if (view.build) { const at = view.at; view = { k: "build", at, mods: lastMods, key: null }; ctx.render(false); focusRow("key"); return true; } // fallthrough
    case "build": case "text": case "open": { const at = view.at, g = view.k === "build" || view.k === "keys" ? "A shortcut" : view.k === "text" ? "Type text" : "Open"; view = { k: "pick", at, group: g, q: "" }; ctx.render(false); focusRow("groups"); return true; }
    case "record": {
      // The "Windows keeps" note: B is its "Try again" (listen afresh), as the note says.
      if (view.win) { view.win = false; view.seen = []; view.down = []; ctx.render(); return true; }
      const at = view.at; view = { k: "build", at, mods: [], key: null }; ctx.render(false); first(); return true;
    }
  }
}

/// Leaving the tab (or the window): no listening left behind.
export function leave() {
  stopCapture();
  view = { k: "list" };
  note = null;
  more = null;
  modal = null;
  drawModal();
}

function stopCapture() {
  if (capture) { capture = null; ctx.invoke("settings_capture", { on: false }); }
}
function startFind() {
  capture = { kind: "find" };
  ctx.invoke("settings_capture", { on: true });
  ctx.render();
}
function startTry() {
  capture = { kind: "try" };
  ctx.invoke("settings_capture", { on: true });
  ctx.render();
  focusRow("try");
}

/// A controller press while listening (Find by pressing, Try it).
export function press(name: string): boolean {
  if (!capture) return false;
  if (name === "B") { stopCapture(); ctx.render(); if (view.k === "list" && page === "games") focusRow("standin"); return true; }
  if (capture.kind === "pair") { pairPress(name.split("+").pop()!); ctx.hints(); return true; }
  if (capture.kind === "find") {
    // Its page, already trying: the press and what it would run, so one idea covers both (press a button, see it).
    const b = name.split("+").pop()!;
    if (b in BUTTON_SET) { view = { k: "button", b }; note = null; more = null; capture = { kind: "try", last: name }; ctx.render(false); focusRow("try"); }
  } else {
    capture.last = name;
    // Another button: its own page, still trying, so the card is always the press's readout.
    const b = name.split("+").pop()!;
    if (view.k === "button" && view.b !== b && b in BUTTON_SET) { view = { k: "button", b }; note = null; more = null; ctx.render(false); }
    else ctx.render();
    focusRow("try");
    const row = document.querySelector<HTMLElement>(".row.slot.hit");
    row?.classList.remove("flash");
    void row?.offsetWidth;
    row?.classList.add("flash");
  }
  ctx.hints();
  return true;
}

// ---- The controller map (W28): the list's buttons drawn on Inlay's device kit ----
const DPAD = ["Up", "Down", "Left", "Right"];
const SEG_WORD: Record<Page, string> = { press: "Press", rt: "Second jobs", sc: "Your shortcuts", games: "Games" };
/// The map's labels for the chosen segment, from the same job map and slots the list shows (nothing typed by hand).
function mapData(): kmap.MapData {
  const m = page === "games" ? "everywhere" : page === "press" ? "pointer" : page === "rt" ? "pointer-rt" : "pointer-sc";
  const d = mapFor(m, SEG_WORD[page]);
  if (page === "games") { // the two ways out, and the two keys you can send from the switcher
    d.labels = d.labels.filter((l) => l.at === "Xbox").map((l) => ({ ...l, row: "t:leave-games" }));
    for (const b of GAME_BUTTONS) { const s = slotOf({ layer: "game", button: b, slot: "press" }); d.labels.push({ at: b, row: `slot:game:${b}:press`, badge: bd(b, 24), name: free(s) ? FREE : s!.name, free: free(s) }); }
    d.chords = { standin: standIn() };
  }
  return d;
}
/// Each job map's layer (for its changed dots and free slots) and the button held for it.
const MAP_LAYER: Record<string, { layer?: Slot["layer"]; held: () => string[] }> = {
  everywhere: { held: () => [] }, pointer: { layer: "base", held: () => [] }, "pointer-rt": { layer: "rt", held: () => [layerButton()] },
  "pointer-sc": { layer: "shortcut", held: () => [shortcutButton()] }, keyboard: { held: () => [] }, "keyboard-rt": { held: () => [layerButton()] },
};
function mapFor(m: string, word: string): kmap.MapData {
  const { layer, held: h } = MAP_LAYER[m] ?? { held: () => [] }, held = h();
  const labels: kmap.Label[] = [], seen = new Set<string>(held), chords: Record<string, string[]> = {};
  const add = (l: kmap.Label) => { if (!seen.has(l.at)) { seen.add(l.at); labels.push(l); } };
  if (m === "pointer" && ctx.settings()["leave-games"] !== false) add({ at: "Xbox", badge: bd("Xbox", 24), name: ctx.settings().ludock ? "Ludock's Quick panel" : "Switch windows" });
  (ctx.map()[m] ?? []).forEach((l, k) => {
    const bs = l.buttons.filter((b) => b in BUTTON_SET || b === "LeftStick" || b === "RightStick" || b === "Xbox");
    // Buttons held together (both sticks, View + Menu) get no label (one at either button would say the wrong thing),
    // but focusing their row lights both (Emre, 8 Dec 2026: "visually show which buttons to press").
    if (bs.filter((b) => !DPAD.includes(b)).length > 1) { chords[`${m}:${k}`] = bs; return; }
    if (!bs.length || l.id === "InlayOnOff") return;
    const pad = bs.every((b) => DPAD.includes(b));
    const at = pad ? "Dpad" : bs.find((b) => !DPAD.includes(b))!;
    const spec = (l.badges ?? "").split("|")[0].replace(/^hold:/, "");
    const badge = pad ? badgeLine(spec || "Dpad", 24) : at === "LeftStick" || at === "RightStick" ? bd(spec || at, 24) : bd(at, 24);
    const s = layer && slotOf({ layer, button: at, slot: "press" });
    add({ at, row: `${m}:${k}`, badge, name: l.job, changed: !!layer && bs.some((b) => changedFor(b, layer)), heavy: !!s?.heavy });
  });
  if (layer) for (const s of B()?.slots ?? []) if (s.layer === layer && s.slot === "press" && free(s)) add({ at: s.button, row: `free:${slotKey(s)}`, badge: bd(s.button, 24), name: FREE, free: true });
  return { style: kmap.kitStyle(getStyle()), labels, held, chords, layer: word, connected: ctx.connected() };
}

// ---- Help › Your controller (W28 §8.2): the same map, read only; the section with the focus picks the layer ----
let helpMap = "pointer";
/// W39: the layers of "Every button", as one row of choices over the map.
const GLANCE: [string, string][] = [["pointer", "Press"], ["pointer-rt", "Second jobs"], ["pointer-sc", "Your shortcuts"], ["keyboard", "On the keyboard"]];
let helpPick = "pointer";
const glanceSeg = () => `<div class="row" tabindex="0" role="radiogroup" aria-label="Every button" data-i="glance"><span class="seg">${GLANCE.filter(([m]) => (ctx.map()[m] ?? []).length).map(([m, w]) => `<span class="opt${m === helpMap ? " on" : ""}" role="radio" aria-checked="${m === helpMap}" data-m="${m}">${w}</span>`).join("")}</span></div>`;
export const glanceSlot = () => `<section class="sec glance"><div class="kcard">${glanceSeg()}<div class="kmap" data-kmap></div></div></section>`;
export function glance(m: string) { helpPick = m; helpRender(m); }
export function glanceStep(d: 1 | -1, round = false) { const l = GLANCE.map(([m]) => m).filter((m) => (ctx.map()[m] ?? []).length), i = l.indexOf(helpMap); glance(l[round ? (i + 1) % l.length : Math.max(0, Math.min(l.length - 1, i + d))]); }
/// Hold the second jobs' or the shortcuts' button and the map shows what's behind it; let go and it's back.
export function helpSeen(name: string) {
  const m = name.replace("-", "") === layerButton() ? "pointer-rt" : name.replace("-", "") === shortcutButton() ? "pointer-sc" : "";
  if (m && (ctx.map()[m] ?? []).length && helpPick === "pointer") return helpRender(name[0] === "-" ? helpPick : m);
  kmap.flash(name);
}
/// Draws Help's map (beside the list from 1500 wide, else above it) for `m`, lighting `row`.
export function helpRender(m = helpMap, row?: string) {
  if (!(m in MAP_LAYER) || !(ctx.map()[m] ?? []).length) m = "pointer";
  helpMap = m;
  const words: Record<string, string> = { everywhere: "Everywhere", pointer: "Pointer", "pointer-rt": "Second jobs", "pointer-sc": "Your shortcuts", keyboard: "Keyboard", "keyboard-rt": "Keyboard second jobs" };
  mapInto(mapFor(m, words[m]), row, true);
  document.querySelectorAll<HTMLElement>(".glance .opt").forEach((o) => { o.classList.toggle("on", o.dataset.m === m); o.setAttribute("aria-checked", String(o.dataset.m === m)); });
}
/// W33: the map's card, built like the Preview card: one header, the map centred in it.
export const mapSlot = `<section class="sec"><h2>Controller map</h2><div class="kcard"><div class="kmap" data-kmap></div></div></section>`;
/// Draws the map in its card: the side column's one card with two columns (W33), else in the list where it was. In the
/// side column the card is the side column's one width (settings.ts sideCard), its top on the list's first card's top.
function mapInto(data: kmap.MapData, row?: string, top = false) {
  const side = !top && kmap.sideFits(), aside = document.getElementById("preview");
  if (side && aside) aside.innerHTML = `<h2 class="none" aria-hidden="true"></h2><div class="kcard"><div class="kmap" data-kmap></div></div>`;
  const el = document.querySelector<HTMLElement>("[data-kmap]"), card = el?.parentElement;
  if (!el || !card) return;
  const ts = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1;
  const pad = parseFloat(getComputedStyle(card).paddingLeft) || 0;
  const fits = kmap.shapeFor(card.clientWidth - 2 * pad, ts, side);
  // Games: three labels round a whole controller, one line across RT: the quiet map says it better at every size.
  const shape = page === "games" && data.chords?.standin && fits !== "below" ? "quiet" : fits;
  kmap.mount(el, data, shape, row);
  if (side && aside) alignSide(aside, card);
}
/// The side card's top on the list's first card's top: the header above it keeps the section-header gap.
export function alignSide(aside: HTMLElement, card: HTMLElement) {
  const first = document.querySelector<HTMLElement>(".page .card, .page .btns, .page .tryit"), h2 = aside.querySelector<HTMLElement>("h2");
  if (!first || !h2) return;
  h2.style.marginTop = "";
  aside.style.position = "static"; // measured where it stands, not where it sticks
  const z = card.getBoundingClientRect().width / card.offsetWidth || 1, dy = (first.getBoundingClientRect().top - card.getBoundingClientRect().top) / z;
  aside.style.position = "";
  h2.style.marginTop = `${parseFloat(getComputedStyle(h2).marginTop) + dy}px`;
}
/// A Help line got the focus: its section's map, with its label lit.
export function helpFocus(row: string | undefined) {
  const m = row?.split(":")[0];
  if (m && m in MAP_LAYER && m !== helpMap && (ctx.map()[m] ?? []).length) helpRender(m, row);
  else kmap.focusRow(row);
}
/// W31 #6: beside a button page or the picker (window 1280+), the controller with that button lit, 360 wide, in place
/// of the Preview card (it once said "Move onto a button" while you were on one). The header keeps it only in one column.
let sideLit: string[] = [];
export function sidePicture(): string | null {
  if (view.k === "list") return null;
  const b = view.k === "button" ? view.b : view.at.button;
  // W41, rule 1: this picture is about one button, so only the bumper or trigger it is about (or that is pressed) shows.
  const lit = view.k === "button" ? sideLit : [b];
  const pic = kmap.picture(kmap.kitStyle(getStyle()), lit, 360, !ctx.connected(), [...lit, b]);
  return pic ? `<div class="kside${ctx.connected() ? "" : " nocon"}" aria-hidden="true">${pic}</div>` : null;
}
/// Two columns (1280+): the map's card is the side column's card (W33).
export const mapBeside = () => view.k === "list" && kmap.sideFits();
/// After each drawing of the list: the map, in the shape the space allows.
export function afterRender() {
  if (view.k !== "list") return;
  mapInto(mapData(), (document.activeElement as HTMLElement | null)?.dataset.i ?? (page === "games" ? "standin" : undefined));
}
/// A real press on the controller while Settings shows: it flashes on the map.
export function seen(name: string) {
  if (view.k === "list") kmap.flash(name);
}

// ---- Reset all, restore (W26 states 04, 05) ----
function askResetAll() {
  const n = checkChanged ?? B()?.changed ?? 0;
  modal = { title: "Reset all buttons?", body: `${n === 1 ? "The change goes" : n === 2 ? "Both changes go" : `All ${n} changes go`} back to Inlay's defaults. Your set is kept, so you can bring it back.`, ok: "Reset all", hold: 1000, run: async () => { const r = await ctx.invoke("buttons_reset_all"); if (r?.ok) { ctx.take(r); ctx.render(); focusRow("restore"); } } };
  drawModal();
}
async function restore() {
  const r = await ctx.invoke("buttons_restore");
  if (r?.ok) { ctx.take(r); showToast("Your buttons from before are back", () => restore()); ctx.render(); }
}
/// A on the dialog (or Enter, or the mouse on its OK button): runs it, or starts the hold that runs it.
function holdStart() {
  if (!modal) return;
  const run = () => { const r = modal!.run; modal = null; holdTimer = 0; drawModal(); r(); };
  if (!modal.hold) { run(); return; }
  if (holdTimer) return;
  const ok = document.querySelector<HTMLElement>("#modal [data-d=ok]");
  ok?.classList.add("holding");
  ok?.focus(); // the ring follows the hold (it started on Cancel, the safe first focus for Enter)
  holdTimer = window.setTimeout(run, modal.hold);
}
/// A let go (Enter up, the mouse up or off the button): a hold not yet finished stops, and nothing happens.
export function letGo() {
  if (!holdTimer) return;
  clearTimeout(holdTimer);
  holdTimer = 0;
  document.querySelector("#modal [data-d=ok]")?.classList.remove("holding");
}
function drawModal() {
  letGo();
  let el = document.getElementById("modal");
  if (!modal) { el?.remove(); ctx.hints(); return; }
  if (!el) { el = document.createElement("div"); el.id = "modal"; document.body.appendChild(el); }
  const okWord = modal.hold ? `Hold to ${modal.ok.charAt(0).toLowerCase()}${modal.ok.slice(1)}` : modal.ok;
  el.innerHTML = `<div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="dlg-t"><div class="dt" id="dlg-t">${esc(modal.title)}</div><div class="db">${esc(modal.body)}</div><div class="da"><button class="db-b" data-d="cancel">${bd("B", 20)}Cancel</button><button class="db-a" data-d="ok"${modal.hold ? ` style="--hold:${modal.hold}ms"` : ""}><i class="fill"></i>${bd("A", 20)}${esc(okWord)}</button></div></div>`;
  el.querySelector<HTMLElement>("[data-d=cancel]")!.onclick = () => { modal = null; drawModal(); };
  const ok = el.querySelector<HTMLElement>("[data-d=ok]")!;
  if (modal.hold) { ok.onpointerdown = () => holdStart(); ok.onpointerup = ok.onpointerleave = () => letGo(); }
  else ok.onclick = () => holdStart();
  ok.focus(); // W32 #5: the focus starts where A acts (a heavy one still needs the whole hold); Cancel is B and Esc
  ctx.hints();
}

// ---- Input from settings.ts ----
/// A (choose), left, right on a row of this tab. True when handled.
export function act(el: HTMLElement, what: "choose" | "left" | "right"): boolean {
  if (modal) { if (what === "choose") holdStart(); return true; }
  const id = el.dataset.i ?? "";
  if (note && what === "choose" && el.closest(".card")?.querySelector(".inote")) { note.actions[0][2](); return true; }
  if (id.startsWith("prog:") && page === "games" && view.k === "list") {
    const i = Number(id.slice(5)), at = RULES.findIndex(([r]) => r === progs()[i].rule), next = what === "left" ? at - 1 : what === "right" ? at + 1 : (at + 1) % 3;
    if (next >= 0 && next < 3) setRule(i, RULES[next][0]);
    return true;
  }
  if (id === "sub") {
    const at = SEGS.findIndex(([v]) => v === page);
    const next = what === "left" ? at - 1 : what === "right" ? at + 1 : (at + 1) % SEGS.length;
    if (next >= 0 && next < SEGS.length && next !== at) { page = SEGS[next][0]; ctx.render(); }
    return true;
  }
  if (id === "groups" && view.k === "pick") {
    const gs = groupsFor(view.at), at = gs.indexOf(view.group);
    if (what === "choose") { enterGroup(view.group); return true; }
    const next = at + (what === "left" ? -1 : 1);
    if (next >= 0 && next < gs.length) { view.group = gs[next]; ctx.render(); }
    return true;
  }
  if (id === "mods" && view.k === "build") {
    if (what === "choose") toggleMod(MODS[tiles][0]);
    else { tiles = Math.max(0, Math.min(3, tiles + (what === "left" ? -1 : 1))); ctx.render(); }
    return true;
  }
  if (id === "m:how" && more) {
    const s = slotOf(more.at)!;
    const opts = [...el.querySelectorAll<HTMLElement>(".opt")].map((o) => o.dataset.v!);
    const at = opts.indexOf(s.how);
    const next = what === "left" ? at - 1 : what === "right" ? at + 1 : (at + 1) % opts.length;
    if (next >= 0 && next < opts.length && next !== at) setHow(opts[next]);
    return true;
  }
  if (id.startsWith("t:") && what !== "choose") {
    const on = !!ctx.settings()[id.slice(2)];
    if ((what === "right") !== on) rows[id]?.();
    return true;
  }
  if (what === "choose" && rows[id]) { rows[id](); return true; }
  return id in rows || id.includes(":");
}

/// X (More) and Y (the helper). True when handled.
/// LT / RT: the row of sub-tabs on this view (Press · Hold RT · Shortcuts, or the picker's groups), as LB / RB are the
/// tabs. The focus goes to that row, so the next D-pad press starts from it.
export function sub(dir: 1 | -1): boolean {
  if (modal || capture) return false;
  const id = view.k === "list" ? "sub" : view.k === "pick" && !view.q.trim() ? "groups" : "";
  const el = id ? document.querySelector<HTMLElement>(`[data-i="${id}"]`) : null;
  if (!el) return false;
  const before = el.querySelector(".opt.on")?.textContent;
  act(el, dir > 0 ? "right" : "left");
  focusRow(id);
  return document.querySelector(`[data-i="${id}"] .opt.on`)?.textContent !== before;
}

export function nav(what: string): boolean {
  if (modal) {
    // The dialog keeps the focus: left / right between its buttons, A presses the one in focus.
    const bs = [...document.querySelectorAll<HTMLElement>("#modal button")];
    // A is the button with the A badge, as the hint bar says (B is Cancel), wherever the keyboard focus is; a
    // hold-to-confirm starts its hold. A used to click the focused button: Cancel (the safe first focus for Enter), so
    // the controller could never reset (found by the W32 motion capture, 8 Dec 2026).
    if (what === "choose") {
      if (modal.hold) holdStart(); else document.querySelector<HTMLElement>("#modal [data-d=ok]")?.click();
    }
    else if (what === "left" || what === "right" || what === "up" || what === "down") bs[what === "left" || what === "up" ? 0 : 1]?.focus();
    return what !== "back";
  }
  if (what === "helper") {
    if (undo()) return true;
    if (view.k === "list" && page === "games") return true;
    if (view.k === "list") { capture ? stopCapture() : startFind(); ctx.render(); focusRow("find"); return true; }
    if (view.k === "button") { capture ? stopCapture() : startTry(); ctx.render(); focusRow("try"); return true; }
    if (view.k === "pick" || view.k === "open") { focusSearch(); return true; }
    if (view.k === "build") { useBuild(); return true; }
    if (view.k === "text") { useText(); return true; }
    return true;
  }
  if (what === "more") {
    if (note) { note.actions.find(([b]) => b === "X")?.[2](); return true; }
    if (view.k === "pick" && document.querySelector(".nfound")) { enterGroupFrom("Open"); return true; }
    const id = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-i]")?.dataset.i ?? "";
    if (view.k === "button" && id.startsWith("slot:")) {
      more = more?.row === id ? null : { row: id, at: atOf(id.slice(5)) };
      ctx.render();
      if (!more) { focusRow(id); return true; }
      (document.querySelector<HTMLElement>(".more [data-i]") ?? document.querySelector<HTMLElement>(`[data-i="${CSS.escape(id)}"]`))?.focus({ preventScroll: true });
      growFold(id);
      return true;
    }
    return true;
  }
  if (what === "back") return back();
  if (what === "choose" && view.k === "pick" && document.querySelector(".nfound")) { enterGroupFrom("A shortcut"); return true; }
  if (what === "choose" && view.k === "record" && view.win) { rows["note"]?.(); return true; }
  return false;
}
function enterGroupFrom(g: string) {
  if (view.k !== "pick") return;
  view.q = "";
  enterGroup(g);
}

/// The page's own keyboard: Ctrl+F searches, right-click / the menu key is More, typing goes into the boxes.
export function key(e: KeyboardEvent, down: boolean): boolean {
  if (view.k === "record" && recordKey(e, down)) return true;
  if (modal?.hold && (e.key === "Enter" || e.key === " ") && (e.target as HTMLElement).dataset.d === "ok") { if (down) holdStart(); else letGo(); e.preventDefault(); return true; }
  if (!down) return false;
  if (modal) {
    if (e.key === "Escape") { modal = null; drawModal(); e.preventDefault(); return true; }
    return false; // Tab and Enter work on the dialog's own buttons
  }
  if (e.ctrlKey && e.key.toLowerCase() === "f" && (view.k === "pick" || view.k === "open")) { focusSearch(); e.preventDefault(); return true; }
  if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { nav("more"); e.preventDefault(); return true; }
  const t = e.target as HTMLElement;
  if (t instanceof HTMLInputElement) {
    if (e.key === "Escape") { t.blur(); (t.closest("[data-i]") as HTMLElement | null)?.focus(); e.preventDefault(); return true; }
    if (e.key === "Enter") { if (view.k === "text") useText(); else if (view.k === "open" && t.id === "path") rows["use"]?.(); else (t.closest("[data-i]") as HTMLElement | null)?.focus(); e.preventDefault(); return true; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") return false;
    return true; // typing: the box has it
  }
  return false;
}

/// Typing in the search, text and address boxes (input events).
export function input(el: HTMLInputElement) {
  if (el.id === "q" && (view.k === "pick" || view.k === "open")) view.q = el.value;
  else if (el.id === "snip" && view.k === "text") view.text = el.value.slice(0, 200);
  else if (el.id === "path" && view.k === "open") view.path = el.value;
  else return;
  const pos = el.selectionStart;
  ctx.render();
  const again = document.getElementById(el.id) as HTMLInputElement | null;
  again?.focus();
  if (again && pos !== null) again.setSelectionRange(pos, pos);
}

/// Mouse: clicks on things inside rows (segments, chips, tiles, note actions).
export function click(t: HTMLElement): boolean {
  const n = t.closest<HTMLElement>(".nact");
  if (n) {
    if (n.dataset.a === "shortcut") enterGroupFrom("A shortcut");
    else if (n.dataset.a === "open") enterGroupFrom("Open");
    else if (n.dataset.a === "clear" && view.k === "pick") { view.q = ""; ctx.render(); focusSearch(); }
    else if (view.k === "record" && view.win) { if (n.dataset.n === "0") rows["note"]?.(); else { view.win = false; view.seen = []; view.down = []; ctx.render(); } }
    else note?.actions[Number(n.dataset.n)]?.[2]();
    return true;
  }
  const opt = t.closest<HTMLElement>(".opt"), row = t.closest<HTMLElement>("[data-i]");
  if (opt && page === "games" && view.k === "list" && row?.dataset.i?.startsWith("prog:")) { setRule(Number(row.dataset.i.slice(5)), opt.dataset.v!); return true; }
  if (opt && row?.dataset.i === "sub") { page = opt.dataset.v as Page; ctx.render(); return true; }
  if (opt && row?.dataset.i === "groups" && view.k === "pick") { view.group = opt.dataset.v!; ctx.render(); enterGroup(view.group); return true; }
  if (opt && row?.dataset.i === "m:how") { setHow(opt.dataset.v!); return true; }
  const tile = t.closest<HTMLElement>(".bchip");
  if (tile && view.k === "build") { tiles = MODS.findIndex(([m]) => m === Number(tile.dataset.m)); toggleMod(Number(tile.dataset.m)); return true; }
  if (t.closest("input")) return true;
  if (row && rows[row.dataset.i!]) { rows[row.dataset.i!](); return true; }
  return false;
}
/// Right-click on a slot row: More.
export function context(t: HTMLElement): boolean {
  const row = t.closest<HTMLElement>("[data-i^='slot:']");
  if (!row) return false;
  row.focus();
  nav("more");
  return true;
}

export function closeToast() { if (toast) { clearTimeout(toast.timer); toast = null; drawToast(); ctx.hints(); } }
export const toasting = () => !!toast;
export function undoToast(): boolean { return undo(); }
/// The hint bar for this view: [badge, words] pairs (the A / B / X / Y here are Settings' own fixed controls).
/// This view has a row of sub-tabs that LT / RT step through.
export const hasSub = () => !modal && !capture && !note && page !== "games" && (view.k === "list" || (view.k === "pick" && !view.q.trim()));

/// W31-2A: "Give it a job" only in the hint bar, while a free row has the focus.
const onFree = () => !!(document.activeElement as HTMLElement | null)?.closest(".line.free, .row.slot.free");
export function hintList(): [string, string][] | null {
  if (modal) return [["A", modal.hold ? `Hold to ${modal.ok.charAt(0).toLowerCase()}${modal.ok.slice(1)}` : modal.ok], ["B", "Cancel"]];
  if (capture) return [["B", "Stop"]];
  if (note) return note.actions.map(([b, t]) => [b, t.split(":")[0].split(" ")[0]] as [string, string]);
  if (toast) return [["A", "Change"], ["Y", "Undo"], ["B", view.k === "list" ? "Close" : "Back"]];
  switch (view.k) {
    case "list": if (page === "games") return [["A", "Change"], ["B", "Close"]]; return [["A", onFree() ? "Give it a job" : "Change"], ["Y", "Find"], ["B", "Close"]];
    case "button": return more ? [["A", "Choose"], ["B", "Back"]] : [["A", onFree() ? "Give it a job" : "Change"], ["X", "More"], ["Y", "Try it"], ["B", "Back"]];
    case "pick": return document.querySelector(".nfound") ? [["A", "Build"], ["X", "Open"], ["B", "Back"]] : [["A", "Choose"], ["Y", "Search"], ["B", "Back"]];
    case "build": return [["A", "Switch"], ...(view.key !== null ? [["Y", "Keep"]] as [string, string][] : []), ["B", "Back"]];
    case "keys": return [["A", "Choose"], ["B", "Back"]];
    case "record": return view.win ? [["A", "Build"], ["B", "Try again"]] : [["B", "Stop"]];
    case "text": return [["A", "Type"], ["Y", "Keep"], ["B", "Back"]];
    case "open": return [["A", "Choose"], ["Y", "Search"], ["B", "Back"]];
  }
}

/// Check mode: walk every W26 view once (a mock-free walk of the real screens with the real map).
export const views: [string, () => void][] = [
  ["Buttons find", () => { page = "press"; view = { k: "list" }; capture = { kind: "find" }; ctx.render(false); focusRow("find"); }],
  // The dialog half-way through its hold (closed again before the next view).
  ["Buttons reset hold", () => { capture = null; page = "press"; view = { k: "list" }; checkChanged = 3; ctx.render(false); askResetAll(); checkChanged = null; const ok = document.querySelector<HTMLElement>("#modal [data-d=ok]"); ok?.classList.add("holding"); ok?.style.setProperty("--hold", "0ms"); ok?.querySelector<HTMLElement>(".fill")?.style.setProperty("transform", "scaleX(0.6)"); setTimeout(() => { modal = null; drawModal(); }, 900); }],
  // A real change (X types Ctrl + S, in the scratch settings), so the status line and the marks say what Inlay knows.
  ["Buttons changed", () => { capture = null; page = "press"; view = { k: "list" }; checkSeed(true).then(() => { ctx.render(false); focusRow("reset-all"); }); }],
  ["Buttons shortcuts", () => { capture = null; page = "sc"; view = { k: "list" }; ctx.render(false); first(); }],
  ["Buttons stand-in", () => { capture = { kind: "pair", got: ["LB"] }; page = "games"; view = { k: "list" }; ctx.render(false); focusRow("standin"); }],
  ["Game shortcuts", () => { capture = null; page = "games"; view = { k: "list" }; ctx.render(false); focusRow("slot:game:Y:press"); }],
  ["Game shortcut picker", () => { capture = null; view = { k: "pick", at: { layer: "game", button: "Y", slot: "press" }, group: "Windows", q: "" }; ctx.render(false); focusRow("groups"); }],
  ["Button page", () => { view = { k: "button", b: "X" }; ctx.render(false); first(); }],
  ["Button more", () => { view = { k: "button", b: "X" }; more = { row: "slot:base:X:press", at: { layer: "base", button: "X", slot: "press" } }; ctx.render(false); focusRow("slot:base:X:press"); }],
  ["Button try", () => { more = null; capture = { kind: "try", last: "RT+X" }; ctx.render(false); focusRow("try"); }],
  ["Button try listening", () => { more = null; capture = { kind: "try" }; ctx.render(false); focusRow("try"); }],
  ["Picker", () => { capture = null; view = { k: "pick", at: { layer: "base", button: "X", slot: "press" }, group: "Mouse", q: "" }; ctx.render(false); focusRow("groups"); }],
  ["Picker nothing found", () => { view = { k: "pick", at: { layer: "base", button: "X", slot: "press" }, group: "Mouse", q: "lossless" }; ctx.render(false); }],
  ["Build a shortcut", () => { view = { k: "build", at: { layer: "base", button: "X", slot: "press" }, mods: [17, 18], key: 83 }; ctx.render(false); first(); }],
  ["Record Windows keeps", () => { view = { k: "record", at: { layer: "base", button: "X", slot: "press" }, down: [], seen: [91, 76], win: true }; ctx.render(false); }],
  ["Type text", () => { view = { k: "text", at: { layer: "base", button: "X", slot: "press" }, text: "gg, well played!" }; ctx.render(false); first(); }],
  ["Protected note", () => { view = { k: "button", b: "A" }; note = { row: "slot:base:A:press", title: "Click needs a button", body: "It's on no other button, so it stays here.", actions: [["A", `Move Click to ${bd("X", 20)}`, () => {}], ["B", `Keep it on ${bd("A", 20)}`, () => { note = null; ctx.render(); }]] }; ctx.render(false); focusRow("slot:base:A:press"); }],
  ["Back to the list", () => { note = null; view = { k: "list" }; page = "press"; ctx.render(false); first(); }],
];
export function startCheck() {
  if (!keyList.length) ctx.invoke("buttons_keys").then((k) => { keyList = k ?? []; });
}
export const inView = () => view.k;

// ---- Check mode (W31 #15, #16, #24, #28): each returns the problems on the Buttons view now showing ----
/// The words on screen (the page, a dialog, the toast; never the hint bar), each with its element. Badges, keycaps,
/// the "acts as" column, pictures and boxes are skipped, and so is anything not drawn (the hidden "Same as").
function shownWords(skip = ""): [string, HTMLElement][] {
  const out: [string, HTMLElement][] = [], SKIP = `.bd, .hold, .acts, .kcap, svg, input, #hints${skip ? ", " + skip : ""}`;
  for (const root of [document.getElementById("content"), document.getElementById("modal"), document.getElementById("toast")]) {
    if (!root) continue;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const el = n.parentElement, t = n.textContent?.trim();
      if (t && el && !el.closest(SKIP) && el.getClientRects().length) out.push([t, el]);
    }
  }
  return out;
}
/// #16: one word for an empty slot ("Free"); "Give it a job" only in the hint bar (W31-2A).
export function emptyWordCheck(): string[] {
  return shownWords().filter(([t]) => /Nothing yet|\bYour shortcut\b(?!s)|Give it a job/i.test(t)).map(([t]) => `empty slot in other words "${t.slice(0, 40)}"`);
}
/// #24: in each card, the end column (icon or keycap) is on every row with words or on none.
export function endIconCheck(): string[] {
  const out: string[] = [];
  for (const card of document.querySelectorAll<HTMLElement>("#content .card, #content .btns")) {
    const rs = [...card.querySelectorAll<HTMLElement>(":scope > .row, :scope > .line")].filter((r) => r.offsetParent && r.querySelector(":scope > .words, :scope > .job")
      && !r.matches(".free, .info, .tiles, .search, .field, .seg-row"));
    const filled = rs.filter((r) => r.querySelector(":scope > .acts")).length;
    if (filled && filled < rs.length) {
      const name = card.closest("section")?.querySelector("h2")?.firstChild?.textContent?.trim() || card.querySelector(".title, .job")?.textContent?.trim() || "a card";
      out.push(`"${name.slice(0, 30)}": end icons on ${filled} of ${rs.length} rows`);
    }
  }
  return out;
}
/// #28: the status line's place word ("below", "on Shortcuts") matches where the Changed marks are, on every segment.
export function placeWordCheck(): string[] {
  const out: string[] = [], was = { page, view, capture };
  view = { k: "list" }; capture = null;
  const marks: Record<string, number> = {}, said: Record<string, string> = {};
  for (const [p] of SEGS) {
    page = p; ctx.render(false);
    // The status rows' own hints show the mark as a legend; the stand-in is a setting, not a button slot.
    marks[p] = [...document.querySelectorAll("#content .chg")].filter((c) => !c.closest('[data-i="reset-all"], [data-i="own"], [data-i="standin"]')).length;
    said[p] = document.querySelector('#content [data-i="reset-all"] .hint')?.textContent ?? "";
  }
  const name = Object.fromEntries(SEGS);
  for (const [p] of SEGS) {
    const where = /Changed (below|on (.+?)) ·/.exec(said[p]), on = Object.keys(marks).filter((k) => marks[k]);
    if (!said[p]) { if (on.length) out.push(`${name[p]}: marks on ${on.map((k) => name[k]).join(", ")} but the status says nothing changed`); continue; }
    if (!where) { if (on.length) out.push(`${name[p]}: no place word, marks on ${on.map((k) => name[k]).join(", ")}`); continue; }
    if (where[1] === "below" && (!marks[p] || on.length > 1)) out.push(`${name[p]}: says "below", marks on ${on.map((k) => name[k]).join(", ") || "no segment"}`);
    if (where[2] && where[2].split(" and ").sort().join() !== on.map((k) => name[k]).sort().join()) out.push(`${name[p]}: says "on ${where[2]}", marks on ${on.map((k) => name[k]).join(", ") || "no segment"}`);
  }
  ({ page, view, capture } = was);
  ctx.render(false);
  return out;
}
/// #15: no button named in plain words (rows, hints, headers, paths, notes, toasts), in any button style. A button's
/// page title (badge plus "D-pad up", "stick click") and the key picker's keys are not buttons; "A key" is the article.
export function buttonWordCheck(): string[] {
  const names = new Set<string>();
  for (const st of ["xbox", "playstation", "switch"] as ButtonStyle[]) for (const b of Object.keys(BUTTON_SET)) names.add(buttonWord(b, st));
  const alt = [...names].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")).join("|");
  const re = new RegExp(`(?<![\\w-]|\\+ )(${alt})(?![\\w-]| \\+)`); // a key in a combination (Win + L) is a key, not a button
  const out: string[] = [];
  for (const [t, el] of shownWords('.bname, [data-i^="key:"], [data-i$=":A key"], .opt')) {
    const m = re.exec(t.replace(/\bA(?= [a-z])/g, "a"));
    if (m) out.push(`"${m[1]}" in words: "${t.slice(0, 40)}"${el.closest(".crumb") ? " (path)" : ""}`);
  }
  return out;
}

/// Check mode: the write path for real, against the check's own scratch settings (never the user's).
/// Check mode: X's press changed for the "Buttons changed" view and after; put back once the run is done.
export async function checkSeed(on: boolean) {
  const r = await ctx.invoke("buttons_apply", { changes: [{ layer: "base", button: "X", slot: "press", act: on ? { kind: "keys", value: "17 83" } : null, how: "tap" }] });
  if (r?.ok) ctx.take(r);
}
// W31 #24 is the picker's rule (a group of one kind of thing); the lists keep "acts as" only where a job acts as a key
// or a mouse action (W22), so they're not held to it.
export const onPicker = () => view.k === "pick";
export async function selfTest(): Promise<string[]> {
  const out: string[] = [];
  const ch = (layer: string, button: string, slot: string, act: object | null) => ({ layer, button, slot, act, how: "tap" });
  let r = await ctx.invoke("buttons_apply", { changes: [ch("base", "X", "press", { kind: "keys", value: "17 83" })] });
  if (!r?.ok || r.buttons?.changed !== 1) out.push(`apply keys: ${JSON.stringify(r)?.slice(0, 80)}`);
  else if (!r.map?.pointer?.some((l: MapLine) => l.buttons.includes("X") && l.acts && "keys" in l.acts)) out.push("X's line didn't change");
  r = await ctx.invoke("buttons_apply", { changes: [ch("base", "A", "press", { kind: "nothing", value: "" })] });
  if (r?.refused !== "protected" || !r.name || !r.job) out.push(`protected: ${JSON.stringify(r)?.slice(0, 80)}`);
  r = await ctx.invoke("buttons_apply", { changes: [ch("base", "Y", "press", { kind: "job", value: "SecondJobs" })] });
  if (r?.refused !== "taken" || !r.button) out.push(`taken: ${JSON.stringify(r)?.slice(0, 80)}`);
  r = await ctx.invoke("buttons_reset_all");
  if (!r?.ok || r.buttons?.changed !== 0 || !r.buttons?.backup) out.push(`reset all: ${JSON.stringify(r)?.slice(0, 80)}`);
  r = await ctx.invoke("buttons_restore");
  if (!r?.ok || r.buttons?.changed !== 1) out.push(`restore: ${JSON.stringify(r)?.slice(0, 80)}`);
  r = await ctx.invoke("buttons_apply", { changes: [ch("base", "X", "press", null)] });
  if (!r?.ok || r.buttons?.changed !== 0) out.push(`back to default: ${JSON.stringify(r)?.slice(0, 80)}`);
  if (r?.ok) ctx.take(r);
  return out;
}
