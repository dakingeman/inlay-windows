// Inlay Settings (design hand-over §7, W15): Android's tabs plus Pointer, cards of rows, one focus ring, one-line
// hints, LB/RB for tabs. Works the same with the controller (Rust sends "nav" events: this page never reads the pad),
// the keyboard (arrows, Tab, Enter, Space, Esc, Ctrl+Tab) and the mouse. Only rows whose feature exists are shown.

import { buttonWord } from "./badge-styles";
import * as setup from "./setup";
import { bd, line as badgeLine, keycap, jobSpec, setStyle, getStyle, check as badgeCheck, placed as signsPlaced } from "./badges";
import { THEME, contrast, keyLine, THEMES, COLOURS, HEX, STYLE_HINT, MOTION_HINT, SOUND_HINT } from "./look";
import * as pv from "./preview";
import * as kmap from "./kitmap";
import { acts, type Acts } from "./acts";
import { link, newCode, sheetHtml, LIFE, type Phase } from "./link";
import tokens from "../design/tokens.json";
import * as remap from "./remap";
import { sign } from "./signs";
import "./shell.css";

/// W37: the window's three directions. A: a side list (Windows' own shape). B: the row on top (Android Inlay's shape).
/// C: a Home page with doors. Same rows, same pictures, same controls in all three; only the frame differs.
type Shape = "a" | "b" | "c";
const shape = "a" as Shape; // Emre, 27 Dec 2026: "1A"
document.body.classList.add(`shape-${shape}`);

interface Tauri { core: { invoke: (cmd: string, args?: object) => Promise<unknown> }; event: { listen: (e: string, f: (ev: { payload: any }) => void) => void } }
const tauri = (window as unknown as { __TAURI__?: Tauri }).__TAURI__;
const invoke = (cmd: string, args?: object): Promise<any> => (tauri ? tauri.core.invoke(cmd, args) : Promise.resolve(undefined));

type Values = Record<string, any>;
interface Line { buttons: string[]; word: string | null; job: string; badges?: string; acts?: Acts; id?: string }
interface State { settings: Values; map: Record<string, Line[]>; buttons?: remap.Buttons; version: string; textScale?: number; check?: string; checkFull?: boolean; pads?: string[]; pc?: string }
interface Conflict { id: string; name: string; on: boolean | null; fix: "open" | "switch" | ""; undo: boolean; partner?: boolean; door?: string | null }
let openPointer = false; // Help's words on custom pointers
let openOther: string | null = null; // the program row showing its steps
let conflicts: Conflict[] | null = null; // null until looked up: "…" (W19 C1, never "all clear" before checking)

type Row =
  | { kind: "toggle"; name: string; title: string; hint: (on: boolean) => string }
  | { kind: "choice"; name: string; title: string; options: [string, string][]; hint: (v: string) => string; look?: "dots" | "step" | "themes" | "looks"}
  | { kind: "slider"; name: string; title: string; hint: string; flip?: boolean }
  | { kind: "list"; map: string; col: number; only?: (id: string) => boolean }
  | { kind: "info"; title: string; hint: string; value?: string; loud?: boolean; pv?: string; test?: boolean } // pv: reachable, with this preview
  | { kind: "action"; title: string; now?: string; hint: string; run: () => void; label?: string; warn?: string; soft?: string; open?: boolean; pv?: string; other?: string; button?: "primary" | "secondary"; sign?: string; test?: boolean }
  | { kind: "code"; title: string; hint: string }
  | { kind: "steps"; items: string[] };
/// One sign per row (Android 1.4's rule: every row on a tab has one, and it is the same drawing in both apps).
const ROW_SIGN: Record<string, string> = {
  "one-press": "TAP", "hold-click": "GRIP", "hold-time": "HOLD", "pointer-stick": "SWAP", "Bigger pointer": "POINTER", "Nothing else uses it": "CHECK", "Look code from Android": "HANDHELD",
  "scroll-direction": "UPDOWN", "stick-rest": "STICK", "pointer-key": "KEYS", "keyboard-suggestions": "WORDS", "sound-volume": "VOLUME", "Surprise me": "SHUFFLE", "Save this look": "SAVE", "Remove this look": "SAVE", looks: "THEME", "Put this page back": "RESET",
  "Connect a controller": "CONTROLLER", Controller: "CONTROLLER", "Yes and back buttons": "SWAP", "button-style": "BADGES",
  "start-with-windows": "PC", "start-switched-on": "POWER", "pad-connect-on": "CONTROLLER", "pad-gone-off": "PAD_OFF",
  "Find your speed": "TRY", "pointer-speed": "GAUGE", "pointer-response": "CURVE", "pointer-slowest": "PRECISE", "scroll-speed": "SCROLL", "pointer-boost": "ARROWS", "window-edges": "LAYOUT",
  "keyboard-auto-open": "TYPING", "keyboard-snap": "FLOATS", "keyboard-size": "SIZE", "button-hints-on-keys": "SAMEKEY",
  theme: "THEME", "highlight-colour": "COLOUR", "highlight-style": "KEYS", "highlight-motion": "TRAIL", "key-shape": "CORNER",
  "keyboard-sounds": "SOUND_PACK", vibration: "VIBRATION", "Run setup again": "TOUR",
  "One press does two things": "BUTTONS", "The pointer is too fast or slow": "GAUGE", "The keyboard opens by itself": "KEYBOARD", "Yes and back are swapped": "SWAP", "Holding buttons is hard": "COMFORT",
};
const signOf = (r: Row): string => ("sign" in r && r.sign) || ("name" in r && ROW_SIGN[r.name]) || ("title" in r && (ROW_SIGN[r.title] ?? (r.title.startsWith("Inlay for Windows") ? "ABOUT" : "APP"))) || "";
interface Section { label: string; rows: Row[]; held?: "rt" | "sc" }
interface Tab { name: string; about: string; label?: string; sign: string;  sections: (s: Values) => Section[] }

const RESPONSE_HINT: Record<string, string> = {
  straight: "Straight feels most like a mouse",
  gentle: "Slow start, then quicker",
  precise: "Very fine in the middle, fast at the end",
};
const SNAP_HINT: Record<string, string> = {
  off: "Stays exactly where you let go",
  close: "Let go near the top or bottom and it lines up",
  far: "Settles from further away",
};

const EDGE_HINT: Record<string, string> = {
  off: "Windows go exactly where you put them",
  light: "A gentle pull towards edges",
  medium: "Rests on edges until you push on past",
  strong: "Lines up early and holds until you pull away",
};

/// "Yours" and battery words for Your controller.
const BATTERY: Record<string, string> = { wired: "Connected" /* XInput says "wired" for wireless dongles too (Vader 5 Pro), so never claim a cable */, full: "Connected · battery full", medium: "Connected · battery about half", low: "Connected · battery low", empty: "Connected · battery nearly empty", unknown: "Connected" };
function padRow(): Row {
  const pads = state.pads ?? [];
  if (!pads.length) return { kind: "info", title: "Connect a controller", hint: "Mouse and keyboard still do everything here" };
  return { kind: "action", title: pads.length > 1 ? `${pads.length} controllers` : "Controller", hint: pads.length > 1 ? "Any can use Inlay" : BATTERY[pads[0]] ?? "Connected", label: "Test buttons", run: () => test(true), test: true };
}
/// Other programs (conflicts.rs): one row per thing that can clash, shown only while it does (or Inlay switched it
/// and can put it back). Choosing a row shows plain steps under it and a button that goes straight to the place.
/// Checked again every 2 s while this tab shows, so a row clears by itself once it's switched off.
function otherRows(): Row[] {
  const pv = "Other programs using your controller";
  if (!conflicts) return [{ kind: "info", title: "Checking…", hint: "One moment", pv }];
  const out: Row[] = [];
  const shown = conflicts.filter((c) => c.partner || c.on || (c.on === null && c.id !== "steam-desktop") || c.undo);
  for (const c of shown) {
    const t = OTHER[c.id] ?? { what: setup.WOULD[c.id] ?? "Also uses your controller", steps: [`Close ${c.name} while you use Inlay, or switch off its mouse and keyboard mode`, "This row clears by itself once it's closed"] };
    const open = openOther === c.id;
    const chip = c.partner ? { soft: "Together" } : c.on === null ? { soft: "Can't tell" } : c.on ? { warn: "In use" } : {};
    out.push({ kind: "action", title: c.name, hint: c.on === false && c.undo ? "Inlay switched this off · you can put it back" : c.door ?? t.what, ...chip, open, pv, other: c.id.startsWith("steam") ? "Steam" : c.id.startsWith("gamebar") ? "Game Bar" : c.id === "windows-nav" ? "Windows" : c.name, run: () => { openOther = open ? null : c.id; render(); } });
    if (!open) continue;
    if (t.steps.length) out.push({ kind: "steps", items: t.steps });
    if (c.fix === "open" && c.on !== false) out.push({ kind: "action", title: "Open Steam's controller settings", hint: "Inlay changes nothing there", label: "Open", run: () => invoke("settings_fix", { id: c.id }) });
    if (c.fix === "switch" && c.on) out.push({ kind: "action", title: "Switch it off", hint: "Inlay keeps how it was, so you can put it back", label: "Switch off", run: async () => { await invoke("settings_fix", { id: c.id }); lookAgain(); } });
    if (c.undo) out.push({ kind: "action", title: "Put it back", hint: "As it was before Inlay switched it off", label: "Undo", run: async () => { await invoke("settings_unfix", { id: c.id }); lookAgain(); } });
  }
  if (!shown.some((c) => !c.partner)) {
    const checked = [...new Set(conflicts.map((c) => c.id.startsWith("steam") ? "Steam" : c.id.startsWith("gamebar") ? "Game Bar" : c.id === "windows-nav" ? "Windows" : c.partner ? "" : c.name))].filter(Boolean);
    const list = checked.length > 1 ? checked.slice(0, -1).join(", ") + " and " + checked[checked.length - 1] : checked[0] ?? "";
    out.push({ kind: "info", title: "Nothing else uses it", hint: `${list} checked`, value: "All clear", pv });
  }
  return out;
}
/// What each one does to Inlay, and how to stop it, in Steam's and Windows' own words (from Emre's screenshots, 5 Dec 2026).
const OTHER: Record<string, { what: string; steps: string[] }> = {
  ludock: { what: "Working together · its Quick panel answers the Xbox button", steps: ["Ludock and Inlay share the controller: while Ludock runs, its Quick panel answers the Xbox button and Inlay leaves it alone"] },
  // Never "switch off Steam Input for Xbox controllers": that changes people's games too. No steps until Emre's screenshot.
  "steam-desktop": { what: "One press can count twice on the desktop", steps: [] },
  "steam-guide": { what: "The Xbox button also opens Steam", steps: [
    "Open Steam's controller settings, then choose “Show Advanced Settings”",
    "Switch off “Guide button focuses Steam”",
  ] },
  "gamebar-guide": { what: "The Xbox button also opens Game Bar", steps: [
    "Inlay can switch this off for you, and put it back with Undo",
    "Or yourself: Windows Settings › Gaming › Game Bar › “Allow your controller to open Game Bar”",
  ] },
  "gamebar-chord": { what: "Holding [[@InlayOnOff]] also opens Game Bar", steps: [
    "Inlay can switch this off for you, and put it back with Undo",
    "Or yourself: Windows Settings › Gaming › Game Bar › “Use View + Menu as Guide button in apps”",
  ] },
  "windows-nav": { what: "Start, Windows Settings and Windows' gamepad keyboard react to presses too", steps: [
    "Windows has no switch for this in its Settings",
    "Changing it needs an administrator, so Inlay leaves it alone: it rarely gets in the way on the desktop",
  ] },
};

// ---- W19 B3: Your Android Inlay (link.ts) ----
const HANDHELD = "Odin 2 Portal"; // ponytail: the stand-in's handheld; the real name comes over the link
const linkShown = () => !tauri || !!state.check;
function linkRows(): Row[] {
  if (!link.device) return [{ kind: "action", title: "Link your Android handheld", hint: "Off · share the clipboard with your handheld", run: () => openSheet("intro") }];
  return [
    { kind: "action", title: link.device, hint: link.reach ? "Linked · on this Wi-Fi now" : "Linked · out of reach, clipboard paused", label: "Forget", run: () => { link.device = ""; render(false); focusables()[0]?.focus(); } },
    { kind: "toggle", name: "link-clipboard", title: "Share the clipboard", hint: (on) => on ? "Copied text shows on the other device for an hour" : "Nothing is sent; the link stays" },
    { kind: "info", title: "Skip passwords", hint: "Private copies never travel", value: "Always" },
  ];
}
/// The sheet's own rows, under its card.
function sheetRows(): Row[] {
  const cancel: Row = { kind: "action", title: "Cancel", hint: "", run: closeSheet, button: "secondary" };
  return {
    intro: [cancel, { kind: "action", title: "Show the code", hint: "", run: () => { newCode(); openSheet("waiting"); walk(); }, button: "primary" } as Row],
    waiting: [cancel], typing: [cancel],
    ranout: [cancel, { kind: "action", title: "New code", hint: "", run: () => { newCode(); openSheet("waiting"); walk(); }, button: "primary" } as Row],
    // W31 #5: a row to leave by, never a dead end; nothing moves on its own.
    linked: [{ kind: "action", title: "Done", hint: "", run: closeSheet, button: "primary" } as Row],
  }[link.sheet!];
}
let walkTimers: number[] = [];
const later = (ms: number, f: () => void) => walkTimers.push(window.setTimeout(f, ms));
function openSheet(p: Phase) {
  link.sheet = p;
  tab = TABS.findIndex((t) => t.name === "Typing"); // the sheet belongs to Typing, wherever it was opened from
  render(false);
  content.scrollTop = 0;
  focusables()[0]?.focus({ preventScroll: true });
}
function closeSheet() {
  walkTimers.forEach(clearTimeout);
  walkTimers = [];
  link.sheet = null;
  render(false);
  [...content.querySelectorAll<HTMLElement>(".row")].find((r) => r.textContent?.includes(link.device || "Link your Android"))?.focus();
}
/// The stand-in for a handheld: it starts typing after a few seconds, a digit at a time, and the two link (C2).
/// The code still runs out after 5 minutes if nothing comes.
function walk() {
  walkTimers.forEach(clearTimeout);
  walkTimers = [];
  later(LIFE, () => openSheet("ranout"));
  if (state.check) return;
  for (let d = 1; d <= 6; d++) later(2600 + d * 650, () => { link.typed = d; link.sheet = "typing"; render(); });
  later(2600 + 7 * 650, linked);
}
function linked() {
  walkTimers.forEach(clearTimeout);
  walkTimers = [];
  link.device = HANDHELD;
  link.reach = true;
  state.settings["link-clipboard"] = true;
  openSheet("linked");
}

/// The look code (lookcode.rs): six characters from Android Inlay, read as soon as the sixth is typed.
const CODE_HINT = "Six characters bring its theme, colour, keys and sounds";
let codeSaid = CODE_HINT;
async function lookCode(box: HTMLInputElement) {
  const n = box.value.replace(/[^\p{L}\p{N}]/gu, "").length;
  const was = Object.fromEntries([...LOOK_OF, "keyboard-sounds", "button-style"].map((k) => [k, value(k)]));
  const got = n === 6 ? await invoke("settings_look_code", { typed: box.value }) : null;
  if (got) {
    state.settings = got.settings; codeSaid = got.said; box.closest<HTMLElement>(".row")?.focus({ preventScroll: true }); render();
    remap.showToast("Your handheld's look is here", () => { remap.closeToast(); codeSaid = CODE_HINT; setMany(was); }); drawHints();
    return;
  }
  const hint = box.closest(".row")?.querySelector(".hint");
  if (hint) hint.textContent = n < 6 ? CODE_HINT : "That isn't a look code. Check the six characters"; // in place, so the box keeps what is typed
}

// ---- W38 ----
/// A row only where this Inlay has the setting: the page and the Rust side can then arrive one after the other.
const has = (name: string, row: Row): Row[] => (state.settings[name] === undefined ? [] : [row]);
const REST_HINT: Record<string, string> = { small: "For a stick that rests still", normal: "Right for most controllers", large: "Stops the pointer creeping on its own" };
/// Looks you keep: theme, colour, style and key shape together. Kept in the page's own storage, nothing leaves the PC.
const LOOK_OF = ["theme", "highlight-colour", "highlight-style", "highlight-motion", "key-shape"] as const;
type Look = Record<string, string>;
let looks: Look[] = (() => { try { return JSON.parse(localStorage.getItem("looks") ?? "[]"); } catch { return []; } })();
const lookNow = (): Look => Object.fromEntries(LOOK_OF.map((n) => [n, String(state.settings[n])]));
const sameLook = (a: Look, b: Look) => LOOK_OF.every((n) => a[n] === b[n]);
const keepLooks = () => { try { localStorage.setItem("looks", JSON.stringify(looks)); } catch { /* the looks last until the window closes */ } };
const word = (list: [string, string][], v: string) => list.find(([n]) => n === v)?.[1] ?? v;
const lookName = (l: Look) => `${word(THEMES, l.theme)} and ${l["highlight-colour"] === "inlay" ? "Inlay" : word(COLOURS, l["highlight-colour"]).toLowerCase()}`;
function lookRows(): Row[] {
  const now = lookNow(), at = looks.findIndex((l) => sameLook(l, now));
  return [
    ...(looks.length ? [{ kind: "choice", look: "looks", name: "looks", title: "Kept", options: looks.map((l, i) => [String(i), lookName(l)] as [string, string]), hint: () => at < 0 ? "Pick one to change everything at once" : `**${lookName(looks[at])}**` } as Row] : []),
    { kind: "action", title: "Surprise me", hint: "A new theme, colour and key shape", label: "Shuffle", run: surprise },
    at >= 0 ? { kind: "action", title: "Remove this look", hint: "Your keyboard stays as it is", label: "Remove", run: () => { const was = [...looks]; looks.splice(at, 1); keepLooks(); render(); remap.showToast("Look removed", () => { looks = was; keepLooks(); remap.closeToast(); render(); }); drawHints(); } }
      : { kind: "action", title: "Save this look", hint: looks.length >= 5 ? "Five is the most: remove one first" : lookName(now), label: looks.length >= 5 ? undefined : "Save", run: () => { if (looks.length >= 5) return; looks.push(now); keepLooks(); render(); } },
  ];
}
/// Several settings at once, drawn once, with one Undo.
async function setMany(vals: Look, say?: string) {
  const was = Object.fromEntries(Object.keys(vals).map((n) => [n, value(n)]));
  touched = true;
  const put = async (all: Record<string, any>) => { for (const [name, v] of Object.entries(all)) { const value = v === true ? "on" : v === false ? "off" : String(v); state.settings = (await invoke("settings_set", { name, value, save: true })) ?? state.settings; if (!tauri) state.settings[name] = v; } render(); };
  await put(vals);
  if (say) { remap.showToast(say, () => { remap.closeToast(); put(was); }); drawHints(); }
}
function surprise() {
  const other = (list: string[], not: string) => { const l = list.filter((x) => x !== not); return l[Math.floor(Math.random() * l.length)]; }, s = state.settings;
  const l = { theme: other(THEMES.map(([n]) => n), s.theme), "highlight-colour": other(COLOURS.map(([n]) => n), s["highlight-colour"]), "key-shape": other(["sharp", "soft", "round"], s["key-shape"]) };
  setMany(l, lookName(l));
}
/// The page back to how Inlay comes: offered only when something on it differs, always with Undo.
const PAGE_OF: Record<string, string[]> = {
  Pointer: ["pointer-speed", "pointer-response", "pointer-boost", "pointer-slowest", "stick-rest", "scroll-speed", "scroll-direction", "window-edges", "pointer-key"],
  Typing: ["keyboard-auto-open", "keyboard-snap", "keyboard-size", "button-hints-on-keys", "keyboard-suggestions"],
  Look: [...LOOK_OF], "Sound & haptics": ["keyboard-sounds", "sound-volume", "vibration"],
  Controller: ["button-style", "start-switched-on", "pad-connect-on", "pad-gone-off"], Comfort: ["one-press", "hold-click", "hold-time", "pointer-stick"],
};
function resetRows(name: string): Row[] {
  const d = state.settings.defaults ?? {}, off = (PAGE_OF[name] ?? []).filter((n) => d[n] !== undefined && state.settings[n] !== undefined && String(d[n]) !== String(value(n)));
  if (!off.length) return [];
  return [{ kind: "action", title: "Put this page back", hint: off.length === 1 ? "One setting differs from how Inlay comes" : `${off.length} settings differ from how Inlay comes`, label: "Reset", run: () => { setMany(Object.fromEntries(off.map((n) => [n, d[n]])), "This page is back to how Inlay comes"); } }];
}
/// A press on the Controller page lights up in its picture.
let padLit: string[] = [], padTimer = 0;
function padPress(name: string) {
  padLit = [name.split("+").pop()!];
  clearTimeout(padTimer);
  padTimer = window.setTimeout(() => { padLit = []; drawPad(); }, 700);
  drawPad();
}
function drawPad() {
  const kit = TABS[tab].name === "Controller" && listShown() && content.querySelector<HTMLElement>("#preview .pv-card > .pv-kit"); // only the big resting picture, never a small moving one
  if (kit) { const w = parseFloat(kit.style.width); kit.innerHTML = kmap.picture(kmap.kitStyle(getStyle()), padLit, w) ?? ""; }
}
/// The button test (Emre, 27 Dec 2026: "a proper real button test where all the buttons can be pressed without it doing
/// anything"): every part of the controller at once, over the whole window. Rust sends only what is held and where the
/// sticks are; nothing acts until it ends: B twice in a row, Close or Esc. Under each button is how long it is or was held,
/// and whether Inlay takes that for a hold (Comfort › How long a hold takes). No controller left: it says so and stays.
const TESTED = [["A", "B", "X", "Y"], ["LB", "RB", "LT", "RT"], ["View", "Menu", "Xbox"], ["LeftStick", "L3", "RightStick", "R3"], ["Up", "Down", "Left", "Right"]], PARTS = TESTED.flat().length;
interface PadNow { held: string[]; l: [number, number]; r: [number, number] }
const STILL: PadNow = { held: [], l: [0, 0], r: [0, 0] };
const tried = new Set<string>();
const downAt = new Map<string, number>(), heldFor = new Map<string, number>(); // ms: since when, and the last press's length
let testing = false, lastTest = "", padNow = STILL, padDrawn = "", padWidth = 0, shown = "", drawing = 0, leaving = 0, escAt = 0;
const freshAt: number[] = [];
const HOLDS: Record<string, number> = { short: 350, normal: 500, long: 900 }; // settings.rs HOLD_MS
function test(on: boolean) {
  if (testing === on) return;
  testing = on; lastTest = ""; padNow = STILL; shown = ""; escAt = 0; freshAt.length = 0;
  leaving = on ? 0 : performance.now();
  downAt.clear();
  if (on) { tried.clear(); heldFor.clear(); }
  invoke("settings_test", { on });
  document.getElementById("padtest")?.remove();
  if (on) openTest(); else content.querySelector<HTMLElement>(".row.pad")?.focus({ preventScroll: true });
}
function testNow(p: PadNow) {
  if (!testing) return;
  const fresh = p.held.filter((b) => !padNow.held.includes(b)), now = performance.now();
  for (const b of padNow.held) if (!p.held.includes(b) && downAt.has(b)) { heldFor.set(b, now - downAt.get(b)!); downAt.delete(b); if (b === "B" && heldFor.get(b)! >= holdMs()) lastTest = ""; } // a long B is a test, not a way out
  padNow = p;
  for (const b of fresh) {
    tried.add(b); downAt.set(b, now); shown = b;
    freshAt.push(now); if (freshAt.length > 40) freshAt.shift();
    if (b === "B" && lastTest === "B") return test(false);
    lastTest = b;
  }
  drawSoon();
}
const holdMs = () => HOLDS[String(state.settings["hold-time"] ?? "normal")] ?? 500;
const secs = (ms: number) => `${(Math.floor(ms / 100) / 10).toFixed(1)} s`;
/// Once a screen frame at most, however wild the controller; on while something is held, for the seconds.
function drawSoon() {
  if (!drawing) drawing = requestAnimationFrame(() => { drawing = 0; if (!testing) return; drawTest(); if (downAt.size) drawSoon(); });
}
/// Steam's desktop layout and others turn B into Esc and A into Enter. So a key that comes with a press isn't the
/// keyboard's: Esc waits a moment to see. With a controller gone wild every key would come with one: then it counts.
function testKey(e: KeyboardEvent) {
  if (!e.ctrlKey && !e.altKey && !e.metaKey) e.preventDefault();
  if (!["Escape", "Enter", " "].includes(e.key) || e.repeat || escAt) return;
  escAt = performance.now();
  const at = escAt;
  setTimeout(() => {
    if (escAt !== at) return;
    escAt = 0;
    if (!freshAt.some((t) => Math.abs(t - at) < 150) || freshAt.filter((t) => t > at - 1000).length > 6) test(false);
  }, 150);
}
/// The press that ended the test may still arrive as a key (Esc closed Settings behind it): none counts until the
/// controller is quiet ("test-over"), or for a second for a key pressed afresh, so a stuck button can't lock the keyboard.
const usedUp = (e: KeyboardEvent) => leaving > 0 && (e.repeat || performance.now() - leaving < 1000);
tauri?.event.listen("test-over", () => { leaving = 0; });
function openTest() {
  const el = document.createElement("div");
  el.id = "padtest";
  const also = [...(conflicts ?? []).filter((c) => c.on && c.id.endsWith("-guide")).map((c) => (c.id.startsWith("steam") ? "Steam" : "Game Bar")), ...(conflicts ?? []).filter((c) => c.partner).map((c) => c.name)];
  el.innerHTML = `<div class="btest" role="dialog" aria-modal="true" aria-labelledby="btest-t"><div class="btest-top"><div class="dt" id="btest-t">Test buttons</div><span class="btest-n" aria-live="polite"></span></div><div class="db">${rich(also.length ? `Press everything. Only [[Xbox]] still opens ${also.join(" or ")}${(conflicts ?? []).some((c) => c.partner) ? ", as do both sticks held" : ""}.` : "Press everything. Nothing else reacts.")}</div>`
    + `<div class="btest-pic" aria-hidden="true"></div><div class="btest-all">${TESTED.map((g) => `<div>${g.map((b) => `<span data-t="${b}" title="${esc(buttonWord(b, getStyle()))}">${bd(b, 24)}<i></i></span>`).join("")}</div>`).join("")}</div><div class="btest-say"></div>`
    + `<div class="da"><span class="btest-out">${rich("[[B]] twice or Esc to leave")}</span><button data-d="stop">Close</button></div></div>`;
  document.body.append(el);
  const stop = el.querySelector<HTMLElement>("button")!;
  stop.onclick = () => test(false);
  // The biggest picture that leaves everything on the screen: every button's badge comes first.
  const box = el.firstElementChild as HTMLElement;
  for (padWidth of [360, 260, 0]) { padDrawn = ""; drawTest(); if (box.getBoundingClientRect().height <= innerHeight - 16) break; }
  stop.focus();
}
function drawTest() {
  const el = document.getElementById("padtest");
  if (!el) return;
  for (const s of el.querySelectorAll<HTMLElement>("[data-t]")) { s.classList.toggle("now", padNow.held.includes(s.dataset.t!)); s.classList.toggle("did", tried.has(s.dataset.t!)); }
  const now = performance.now(), hold = holdMs(), long = (b: string) => (downAt.has(b) ? now - downAt.get(b)! : heldFor.get(b) ?? -1);
  for (const s of el.querySelectorAll<HTMLElement>("[data-t]")) { const ms = long(s.dataset.t!), i = s.querySelector("i")!, w = ms < 0 ? "" : secs(ms); if (i.textContent !== w) i.textContent = w; }
  const line = el.querySelector<HTMLElement>(".btest-say")!, ms = long(shown), push = shown === "LeftStick" || shown === "RightStick", on = downAt.has(shown);
  const words = !state.pads?.length && !downAt.size ? "No controller. Connect it again to go on." : ms < 0 ? "Hold a button to see how long." : `[[${shown}]] ${push ? (on ? "pushed" : "was pushed") : on ? "held" : "was held"} ${secs(ms)}${push ? "" : ms >= hold ? " · Inlay takes that for a hold" : on ? "" : " · a short press"}`;
  if (line.dataset.w !== words) { line.dataset.w = words; line.innerHTML = rich(words); }
  const n = el.querySelector(".btest-n")!, say = tried.size === PARTS ? `All ${PARTS} work` : `${tried.size} of ${PARTS} pressed`;
  if (n.textContent !== say) n.textContent = say;
  const pic = el.querySelector(".btest-pic")!, lit = padNow.held.filter((b) => b !== "LeftStick" && b !== "RightStick"), key = `${padWidth} ${lit.join()}`; // a push moves the cap, only a click lights it
  if (key !== padDrawn) { padDrawn = key; pic.innerHTML = padWidth ? kmap.picture(kmap.kitStyle(getStyle()), lit, padWidth) : ""; }
  kmap.lean(pic, padNow.l, padNow.r);
}
addEventListener("resize", () => { if (testing) { document.getElementById("padtest")?.remove(); openTest(); } });
tauri?.event.listen("test-open", () => test(true)); // --demo
tauri?.event.listen("test", (e) => testNow(e.payload as PadNow));

// Hints may carry badges: [[spec]] is drawn by the badge system at 16 px (W17 §1), in a line of text.
const at = (name: string) => TABS.findIndex((t) => t.name === name);
const TABS: Tab[] = [
  { name: "Pointer", sign: "POINTER", about: "How the pointer and scrolling feel", sections: () => [
    { label: "Moving", rows: [
      { kind: "action", title: "Find your speed", hint: "About a minute: press a few targets", run: () => runSetup(false, "fit") },
      { kind: "slider", name: "pointer-speed", title: "Speed", hint: "How fast the pointer goes at full push" },
      { kind: "choice", name: "pointer-response", title: "How speed builds", options: [["straight", "Straight"], ["gentle", "Gentle"], ["precise", "Precise"]], hint: (v) => RESPONSE_HINT[v] },
      { kind: "toggle", name: "pointer-boost", title: "Speed boost", hint: (on) => on ? "Keep a full push and it speeds up" : "Keep pushing and it speeds up" },
      { kind: "slider", name: "pointer-slowest", title: "Slow and precise", hint: "How slow a full pull of [[@Slow]] gets", flip: true },
      ...has("stick-rest", { kind: "choice", name: "stick-rest", title: "Ignore a drifting stick", options: [["small", "A little"], ["normal", "Normal"], ["large", "A lot"]], hint: (v) => REST_HINT[v] }),
    ] },
    { label: "Scrolling", rows: [
      { kind: "slider", name: "scroll-speed", title: "Scroll speed", hint: "How fast [[@Scroll]] scrolls" },
      ...has("scroll-direction", { kind: "choice", name: "scroll-direction", title: "Direction", options: [["page", "Like a wheel"], ["paper", "Like touch"]], hint: (v) => v === "paper" ? "Push up and the page goes up with it" : "Push up to see what's higher" }),
    ] },
    { label: "On screen", rows: [
      { kind: "choice", name: "window-edges", title: "Windows settle on edges", options: [["off", "Off"], ["light", "Light"], ["medium", "Medium"], ["strong", "Strong"]], hint: (v) => EDGE_HINT[v] },
      ...has("pointer-key", { kind: "toggle", name: "pointer-key", title: "Small key beside the pointer", hint: (on) => on ? "In your colour, and it dips as you press" : "Just your own pointer" }),
    ] },
  ] },
  { name: "Buttons", sign: "BUTTONS", about: "What each button does, and changing it", sections: () => [] }, // W26: remap.ts draws this tab
  { name: "Typing", label: "Keyboard", sign: "KEYBOARD", about: "When it opens, where it sits, what it shows", sections: () => [
    { label: "Opening", rows: [
      { kind: "toggle", name: "keyboard-auto-open", title: "Opens by itself", hint: (on) => on ? "When you click into a text box" : "[[@OpenKeyboard]] opens it" },
      { kind: "choice", name: "keyboard-snap", title: "Settles on an edge", options: [["off", "Off"], ["close", "Close"], ["far", "Far"]], hint: (v) => SNAP_HINT[v] },
    ] },
    { label: "Keys", rows: [
      { kind: "choice", name: "keyboard-size", title: "Size", options: [["0", "Normal"], ["1", "Large"], ["2", "Largest"]], hint: () => "[[@KeyboardSize]] on the keyboard changes it too" },
      { kind: "toggle", name: "button-hints-on-keys", title: "Button hints on keys", hint: (on) => on ? "Each key shows its button" : "Plain keys" },
      ...has("keyboard-suggestions", { kind: "toggle", name: "keyboard-suggestions", title: "Word suggestions", hint: (on) => on ? "[[@TakeWord]] takes the first one" : "Only what you type" }),
      { kind: "action", title: "Theme, colour and key shape", hint: "", now: "Look", sign: "LOOK", run: () => goTo("Look", "Theme") },
    ] },
    ...(linkShown() ? [{ label: "Inlay on your handheld", rows: linkRows() }] : []),
  ] },
  { name: "Games", sign: "GAMES", about: "Inlay stays out of the way while you play", sections: () => [] }, // W38: remap.ts draws it
  { name: "Look", sign: "LOOK", about: "Your keyboard, your pointer and this window", sections: () => [
    { label: "", rows: [
      { kind: "choice", look: "themes", name: "theme", title: "Theme", options: THEMES, hint: (v) => `**${THEMES.find(([n]) => n === v)?.[1] ?? ""}**` },
      { kind: "choice", look: "dots", name: "highlight-colour", title: "Highlight colour", options: COLOURS, hint: (v) => `**${COLOURS.find(([n]) => n === v)?.[1] ?? ""}** · keys, the pointer and Settings` },
    ] },
    { label: "Keys", rows: [
      { kind: "choice", name: "highlight-style", title: "Highlight style", options: [["glow", "Glow"], ["solid", "Solid"], ["outline", "Outline"], ["lift", "Lift"]], hint: (v) => STYLE_HINT[v] },
      { kind: "choice", name: "highlight-motion", title: "Highlight motion", options: [["instant", "Instant"], ["subtle", "Subtle"], ["fluid", "Fluid"]], hint: (v) => MOTION_HINT[v] },
      { kind: "choice", name: "key-shape", title: "Key shape", options: [["sharp", "Sharp"], ["soft", "Soft"], ["round", "Round"]], hint: () => "How round the corners are" },
    ] },
    { label: "Your looks", rows: lookRows() },
    { label: "Inlay on your Android", rows: [{ kind: "code", title: "Look code from Android", hint: codeSaid }] },
  ] },
  { name: "Sound & haptics", sign: "SOUND", about: "What you hear and feel", sections: () => [
    { label: "", rows: [
      { kind: "choice", look: "step", name: "keyboard-sounds", title: "Keyboard sounds", options: Object.keys(SOUND_HINT).map((k) => [k, k[0].toUpperCase() + k.slice(1)]), hint: (v) => SOUND_HINT[v] },
      ...has("sound-volume", { kind: "slider", name: "sound-volume", title: "Volume", hint: "How loud the keyboard's own sounds are" }),
      { kind: "choice", name: "vibration", title: "Vibration", options: [["off", "Off"], ["light", "Light"], ["normal", "Normal"], ["strong", "Strong"]], hint: (v) => v === "off" ? "No buzz from Inlay" : "When you grab, snap or switch" },
    ] },
  ] },
  { name: "Controller", sign: "CONTROLLER", about: "Your controller, and when Inlay starts", sections: (s) => [
    { label: "", rows: [
      padRow(),
      { kind: "action", title: "Yes and back buttons", hint: s["yes-button"] === "right" ? "Yes is the right-hand button" : "Yes is the bottom button", run: () => runSetup(false, "yours") },
      { kind: "choice", name: "button-style", title: "Button style", options: [...(state.settings["button-style-auto"] !== undefined ? [["auto", "Auto"] as [string, string]] : []), ["xbox", "Xbox"], ["playstation", "PlayStation"], ["switch", "Switch"]], hint: (v) => v === "auto" ? `Matches yours: ${({ xbox: "Xbox", playstation: "PlayStation", switch: "Switch" } as Record<string, string>)[state.settings["button-style"]]}` : "How Inlay draws your buttons" },
    ] },
    { label: "Starting", rows: [
      { kind: "toggle", name: "start-with-windows", title: "Start with Windows", hint: (on) => on ? "Waits beside the clock after you sign in" : "Start Inlay yourself" },
      { kind: "toggle", name: "start-switched-on", title: "On straight away", hint: (on) => on ? "Works the moment Inlay starts" : "Hold [[@InlayOnOff]] to switch it on" },
      { kind: "toggle", name: "pad-connect-on", title: "On when a controller connects", hint: (on) => on ? "Ready as soon as you turn it on" : "Hold [[@InlayOnOff]] to switch it on" },
      { kind: "toggle", name: "pad-gone-off", title: "Off when the controller goes", hint: (on) => on ? "When it turns off or disconnects" : "Stays on until you hold [[@InlayOnOff]]" },
    ] },
    { label: "Other programs using your controller", rows: otherRows() },
  ] },
  { name: "Comfort", sign: "COMFORT", about: "Easier on your hands", sections: () => [
    { label: "Pressing", rows: [
      ...has("one-press", { kind: "toggle", name: "one-press", title: "One button at a time", hint: (on) => on ? "Tap [[@SecondJobs]], then the other button" : "[[@SecondJobs]] is held while you press another" }),
      ...has("hold-click", { kind: "toggle", name: "hold-click", title: "Drag without holding", hint: (on) => on ? "Hold [[@Click]] until it buzzes, then let go" : "[[@Click]] stays down while you drag" }),
      ...has("hold-time", { kind: "choice", name: "hold-time", title: "How long a hold takes", options: [["short", "Short"], ["normal", "Normal"], ["long", "Long"]], hint: (v) => v === "long" ? "Slow presses never count as a hold" : v === "short" ? "Holds answer sooner" : "Half a second" }),
    ] },
    { label: "Pointing", rows: [
      ...has("pointer-stick", { kind: "choice", name: "pointer-stick", title: "Stick that points", options: [["left", "Left"], ["right", "Right"]], hint: (v) => v === "right" ? "Point and click with one hand" : "The left stick points, the right one scrolls" }),
      { kind: "action", title: "Bigger pointer", hint: "Windows' own size and colour", label: "Open", run: () => invoke("settings_open_pointer") },
      { kind: "action", title: "Slower and steadier", hint: "", now: "Pointer", sign: "GAUGE", run: () => goTo("Pointer", "Speed") },
      { kind: "action", title: "A bigger keyboard", hint: "", now: "Keyboard", sign: "KEYBOARD", run: () => goTo("Typing", "Size") },
    ] },
  ] },
  { name: "Help", sign: "HELP", about: "Every button, and quick fixes", sections: () => [
    { label: "Something not right?", rows: [
      { kind: "action", title: "One press does two things", hint: "See what else uses your controller", now: "Controller", run: goOther },
      { kind: "action", title: "The pointer is too fast or slow", hint: "Find your speed in about a minute", now: "Pointer", run: () => goTo("Pointer", "Find your speed") },
      { kind: "action", title: "The keyboard opens by itself", hint: "Only [[@OpenKeyboard]] opens it, if you like", now: "Keyboard", run: () => goTo("Typing", "Opens by itself") },
      { kind: "action", title: "Yes and back are swapped", hint: "Press the one you'd call yes", now: "Controller", run: () => goTo("Controller", "Yes and back buttons") },
      { kind: "action", title: "Holding buttons is hard", hint: state.settings["one-press"] !== undefined ? "One button at a time, longer holds" : "Give yourself longer, or a shorter hold", now: "Comfort", sign: "COMFORT", run: () => goTo("Comfort", state.settings["one-press"] !== undefined ? "One button at a time" : "How long a hold takes") },
      ...has("stick-rest", { kind: "action", title: "The pointer creeps on its own", hint: "A worn stick: tell Inlay to ignore more of it", now: "Pointer", sign: "STICK", run: () => goTo("Pointer", "Ignore a drifting stick") }),
      ...(state.settings.programs ? [{ kind: "action", title: "Inlay acts in a game", hint: "Tell it to stay quiet there", now: "Games", sign: "GAMES", run: () => goRow("Games", "") } as Row] : []),
      // Emre's question, 27 Dec 2026: people with their own cursors should know what to expect.
      { kind: "action", title: "Custom mouse pointers", hint: "Inlay uses your own pointer", sign: "POINTER", open: openPointer, run: () => { openPointer = !openPointer; render(); } },
      ...(openPointer ? [{ kind: "steps", items: ["If it's animated or inverts colours, the lit button follows just behind it.", "If another app changes your pointer, it may switch back while Inlay is on."] } as Row] : []),
    ] },
    ...([["Everywhere", "everywhere"], ["Pointer", "pointer"], ["Pointer", "pointer-rt", "rt"], ["Your shortcuts", "pointer-sc", "sc"], ["Keyboard", "keyboard"], ["Keyboard", "keyboard-rt", "rt"]] as [string, string, ("rt" | "sc")?][])
      .filter(([, m]) => (state.map[m] ?? []).length)
      .map(([label, m, held]) => ({ label, held, rows: [{ kind: "list", map: m, col: 112, only: m === "pointer" ? (id: string) => id !== "InlayOnOff" : undefined } as Row] })),
    { label: "Inlay", rows: [
      { kind: "action", title: "Run setup again", hint: "Yes and back, other programs, your speed", run: () => runSetup(false) },
      { kind: "info", title: `Inlay for Windows ${state.version}`, hint: "Free and open source · no account, no internet" },
    ] },
  ] },
];
const labelOf = (t: Tab) => t.label ?? t.name;
/// What a tab is set to, in two or three words (C's doors, and the row that leads there).
function nowOf(t: Tab): string {
  const s = state.settings, cap = (v: unknown) => { const w = String(v ?? ""); return w === "oled" ? "OLED" : w.charAt(0).toUpperCase() + w.slice(1); };
  switch (t.name) {
    case "Pointer": return `${cap(s["pointer-response"])} · edges ${String(s["window-edges"])}`;
    case "Buttons": return state.buttons?.changed ? `${state.buttons.changed} changed` : "Inlay's own";
    case "Typing": return `${["Normal", "Large", "Largest"][+s["keyboard-size"]] ?? ""} · ${s["keyboard-auto-open"] ? "opens by itself" : "opens with a button"}`;
    case "Games": return "Steps aside";
    case "Look": return `${cap(s.theme)} · ${cap(s["highlight-colour"])}`;
    case "Sound & haptics": return `${cap(s["keyboard-sounds"])} · vibration ${String(s.vibration)}`;
    case "Controller": return (state.pads ?? []).length ? "Connected" : "Not connected";
  }
  return "Problems, all buttons, setup";
}
/// To a row on another tab, with the ring on it.
function goTo(name: string, title: string) {
  leaveHome(TABS.findIndex((t) => t.name === name));
  const el = [...content.querySelectorAll<HTMLElement>(".row")].find((x) => x.querySelector(".title")?.textContent === title) ?? focusables()[0];
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "center" });
}

// ---- W37: Find (Ctrl + F), and C's Home ----
let find = "";
let home = shape === "c";
interface Hit { t: number; r: Row; title: string; hint: string; go?: () => void }
function matches(): Hit[] {
  const q = find.trim().toLowerCase().split(/[\s-]+/).filter(Boolean), out: Hit[] = [];
  const hit = (words: string) => { const all = words.toLowerCase().split(/[^\p{L}\p{N}]+/u); return q.every((w) => all.some((x) => x.startsWith(w))); };
  const at = (name: string) => TABS.findIndex((t) => t.name === name);
  const extra = (name: string, title: string, words: string, sg: string, go: () => void) => { if (hit(`${title} ${words}`)) out.push({ t: at(name), r: { kind: "action", title, hint: "", sign: sg, run: go }, title, hint: labelOf(TABS[at(name)]), go }); };
  TABS.forEach((t, k) => {
    for (const sec of t.sections(state.settings)) for (const r of sec.rows) {
      if (!("title" in r) || r.kind === "info" || sec.label.startsWith("Other programs")) continue;
      const picks = r.kind === "choice" ? r.options.map(([, w]) => w).join(" ") : "";
      if (hit(`${r.title} ${picks} ${WORDS[("name" in r ? r.name : r.title)] ?? ""} ${labelOf(t)} ${t.name === "Pointer" ? "mouse cursor" : ""}`)) out.push({ t: k, r, title: r.title, hint: labelOf(t) });
    }
  });
  extra("Buttons", "Change what a button does", "remap shortcut shortcuts mapping reset default restore", "BUTTON_LAYOUT", () => leaveHome(at("Buttons")));
  extra("Controller", "Controller", "battery gamepad connected wireless bluetooth pad", "CONTROLLER", () => leaveHome(at("Controller")));
  extra("Controller", "Other programs using your controller", "steam game bar gamebar xbox joyxoff ds4windows rewasd clash conflict double twice", "PC", goOther);
  extra("Games", "Leave a game", "xbox guide home alt tab exit switch windows", "ARROWS", () => goRow("Games", "Leave a game"));
  extra("Games", "Your programs", "game quiet mute pause exclude ignore block app steam", "GAMES", () => goRow("Games", ""));
  extra("Buttons", "Second jobs card", "hold rt hints overlay", "HINTS", () => leaveHome(at("Buttons")));
  // What a button does: its job leads to the button.
  const seen = new Set<string>();
  for (const l of [...(state.map.pointer ?? []), ...(state.map["pointer-rt"] ?? [])]) if (l.job && !seen.has(l.job)) { seen.add(l.job); extra("Buttons", l.job, "", "BUTTONS", () => goJob(l.job)); }
  return out;
}
/// To the first row about other programs, whatever it says today.
function goOther() {
  leaveHome(TABS.findIndex((t) => t.name === "Controller"));
  const sec = [...content.querySelectorAll<HTMLElement>(".sec")].find((x) => x.querySelector("h2")?.textContent?.startsWith("Other programs"));
  const el = sec?.querySelector<HTMLElement>("[tabindex='0']") ?? focusables()[0];
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "center" });
}
function goRow(name: string, title: string) {
  leaveHome(TABS.findIndex((t) => t.name === name));
  const el = focusables().find((x) => (title ? x.querySelector(".title")?.textContent === title : x.dataset.i?.startsWith("prog:"))) ?? focusables()[0];
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "center" });
}
function goJob(job: string) {
  leaveHome(TABS.findIndex((t) => t.name === "Buttons"));
  const el = focusables().find((x) => x.querySelector(".job, .title")?.textContent?.startsWith(job)) ?? focusables()[0];
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: "center" });
}
/// The words people type for a setting.
const WORDS: Record<string, string> = {
  "pointer-speed": "mouse cursor fast sensitivity", "pointer-slowest": "aim", "pointer-response": "acceleration curve", "scroll-speed": "wheel", "window-edges": "snap magnet move", "pointer-boost": "accelerate",
  "keyboard-auto-open": "popup pop up automatic", "keyboard-size": "bigger small", "keyboard-snap": "snap position top bottom", "button-hints-on-keys": "icons letters",
  theme: "dark light background", "highlight-colour": "accent color blue green red pink purple yellow orange white", "highlight-style": "glow", "highlight-motion": "animation", "key-shape": "corner rounded", "Look code from Android": "copy import",
  "keyboard-sounds": "sound click quiet mute volume loud", vibration: "rumble buzz haptics", "Yes and back buttons": "a b swap nintendo confirm", "button-style": "xbox playstation switch icons",
  "start-with-windows": "startup boot login", "start-switched-on": "startup", "Run setup again": "first run tour",
  "scroll-direction": "natural invert reverse", "one-press": "accessibility disability one hand hold sticky latch impaired easier", "hold-click": "accessibility drag lock clicklock hold tired easier", "hold-time": "accessibility long press slow delay", "pointer-stick": "left handed right hand one hand swap sticks accessibility", "Bigger pointer": "accessibility cursor size see", "In a game, Inlay steps aside": "ludock steam launcher playing", "stick-rest": "drift dead zone deadzone creep moves by itself", "pointer-key": "badge hint icon", "keyboard-suggestions": "predict autocomplete words", "sound-volume": "loud quiet", "Surprise me": "random shuffle", "Save this look": "preset profile favourite", "Put this page back": "reset default restore",
};
function findRows(): Row[] {
  const m = matches();
  if (!m.length) return [{ kind: "info", title: "Nothing found", hint: "Try one word, such as speed, colour or snap" }];
  return m.map((x) => ({ kind: "action", title: x.title, hint: "", now: x.hint, sign: signOf(x.r), run: () => { setFind(""); if (x.go) return x.go(); const n = "title" in x.r ? x.r.title : ""; goTo(TABS[x.t].name, n); } }));
}
function setFind(v: string) {
  const box = document.getElementById("find") as HTMLInputElement | null;
  find = v;
  if (box && box.value !== v) box.value = v;
  render(false);
}
function leaveHome(i: number) { home = false; if (i !== tab) showTab(i); else render(false); }
function goHome() {
  const from = tab;
  home = true; render(false); slideIn(-1);
  content.scrollTop = 0;
  content.querySelector<HTMLElement>(`[data-door="${from}"]`)?.focus({ preventScroll: true });
}
const doorsHtml = () => `<div class="doors">${TABS.map((t, i) => `<div class="row door" tabindex="0" role="button" data-door="${i}">${sign(t.sign, "big")}<div class="words"><div class="title">${esc(labelOf(t))}</div><div class="hint">${esc(nowOf(t))}</div></div><span class="chev">›</span></div>`).join("")}</div>`;

/// The frame round the page: A's side list, the Find box and the status.
let shellMade = false;
function drawShell() {
  if (!shellMade) {
    shellMade = true;
    const box = `<label class="find">${sign("SEARCH")}<input id="find" type="text" placeholder="Find a setting" spellcheck="false" autocomplete="off" aria-label="Find a setting"><span class="fk" aria-hidden="true">${keycap("Ctrl")}${keycap("F")}</span></label>`;
    const status = `<button id="state" class="state" type="button">${sign("POWER")}<span class="sw"><b></b><span></span></span><span class="switch" aria-hidden="true"></span></button>`;
    if (shape === "a") {
      const pane = document.createElement("nav");
      pane.setAttribute("aria-label", "Settings");
      pane.id = "pane";
      pane.innerHTML = `${box}<div id="panelist"><i class="glide still"></i>${TABS.map((t, i) => `<button type="button" tabindex="-1" data-t="${i}" title="${esc(labelOf(t))}">${sign(t.sign)}<span class="nm" data-name="${esc(labelOf(t))}">${esc(labelOf(t))}</span><span class="step" data-step></span></button>`).join("")}</div>${status}`;
      document.body.prepend(pane);
      pane.addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-t]"); if (b) { if (find) setFind(""); showTab(Number(b.dataset.t)); } });
    } else {
      tabsEl.insertAdjacentHTML("afterbegin", shape === "c" ? `<button id="back" type="button" tabindex="-1"><span class="chev">‹</span>Home</button><span class="crumb-t"></span>${status}` : status);
      tabsEl.insertAdjacentHTML("beforeend", box);
      document.getElementById("back")?.addEventListener("click", goHome);
    }
    document.getElementById("find")!.addEventListener("input", (e) => { find = (e.target as HTMLInputElement).value; render(false); });
    document.getElementById("state")!.addEventListener("click", () => { if (state.settings.on !== undefined) set("on", state.settings.on ? "off" : "on"); });
  }
  const on = state.settings.on !== false, st = document.getElementById("state")!, pads = (state.pads ?? []).length;
  st.classList.toggle("on", on);
  st.querySelector("b")!.textContent = on ? "Inlay is on" : "Inlay is off";
  st.querySelector(".sw > span")!.textContent = pads ? "Controller connected" : "No controller";
  st.querySelector(".switch")!.classList.toggle("on", on);
  // Needs Rust: "on" in settings_state, settings_set("on") and an "inlay-on" event. Without it, only the controller shows.
  const can = state.settings.on !== undefined;
  st.classList.toggle("only", !can);
  (st as HTMLButtonElement).disabled = !can;
  if (can) { st.setAttribute("role", "switch"); st.setAttribute("aria-checked", String(on)); st.setAttribute("aria-label", "Inlay"); st.title = on ? "Inlay is on. Click to turn it off" : "Inlay is off. Click to turn it on"; }
  if (shape === "a") {
    document.querySelectorAll<HTMLElement>("#panelist button").forEach((b, i) => {
      b.classList.toggle("on", i === tab && !find);
      b.tabIndex = i === tab ? 0 : -1;
      if (i === tab && !find) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
      const step = i === tab - 1 ? "LB" : i === tab + 1 ? "RB" : "";
      b.querySelector("[data-step]")!.innerHTML = step ? bd(step, 20) : "";
    });
    paneMark();
  }
  if (shape === "c") {
    document.body.classList.toggle("home", home);
    document.querySelector(".crumb-t")!.textContent = home ? "" : labelOf(TABS[tab]);
  }
}
/// The side list's highlight on the chosen page; again on every resize, where the rows' heights change.
function paneMark() {
  const g = document.querySelector<HTMLElement>("#panelist .glide"), b = document.querySelector<HTMLElement>("#panelist button.on");
  if (!g) return;
  g.hidden = !b;
  if (b) { g.style.transform = `translateY(${b.offsetTop}px)`; g.style.height = `${b.offsetHeight}px`; if (g.classList.contains("still")) requestAnimationFrame(() => g.classList.remove("still")); }
}
document.addEventListener("keydown", (e) => {
  const box = document.getElementById("find") as HTMLInputElement | null;
  if (setup.isActive() || !box) return;
  if (e.ctrlKey && e.key.toLowerCase() === "f" && !(TABS[tab].name === "Buttons" && remap.onPicker())) { e.preventDefault(); e.stopImmediatePropagation(); setMode("keys"); box.focus(); box.select(); return; }
  const pane = (e.target as HTMLElement).closest?.("#pane, #state");
  if (pane && e.target !== box && !e.ctrlKey) { // the side list by keyboard: up and down along it, right (or Tab) into the page
    const all = [...document.querySelectorAll<HTMLElement>("#panelist button")], at = all.indexOf(e.target as HTMLElement);
    const to = at < 0 ? null : e.key === "ArrowDown" ? all[at + 1] : e.key === "ArrowUp" ? all[at - 1] : e.key === "Home" ? all[0] : e.key === "End" ? all[all.length - 1] : null;
    if (to) to.focus(); else if (at >= 0 && e.key === "ArrowRight") focusables()[0]?.focus();
    if (to || e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End") e.preventDefault();
    if (e.key !== "Escape" && e.key !== "F1") { e.stopImmediatePropagation(); return; } // Enter and Space press the button itself
  }
  if (e.ctrlKey && e.key.toLowerCase() === "z" && remap.toasting() && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); e.stopImmediatePropagation(); remap.undoToast(); return; }
  if (e.key === "F1") { e.preventDefault(); e.stopImmediatePropagation(); setMode("keys"); if (find) setFind(""); showTab(TABS.findIndex((t) => t.name === "Help")); focusables()[0]?.focus({ preventScroll: true }); return; }
  if (e.target !== box) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); if (find) setFind(""); box.blur(); focusables()[0]?.focus(); }
  else if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); if (find) focusables()[0]?.click(); }
}, true);

let state: State = { settings: {}, map: {}, version: "" };
/// Help › Everywhere: what works in every mode, with a game in front too (leave.rs, the on / off hold).
function everywhere(): Line[] {
  const leave = state.settings["leave-games"] !== false;
  const out: Line[] = [];
  if (leave) {
    const job = state.settings.ludock ? "Ludock's Quick panel" : "Switch windows";
    out.push({ buttons: ["Xbox"], word: null, job, badges: "Xbox", id: "Leave" });
    const pair: string[] = state.settings["leave-hold"] ?? ["L3", "R3"]; // the Xbox button's stand-in (Settings › Buttons › Shortcuts)
    out.push({ buttons: pair, word: null, job: `${job}, in a game`, badges: `hold:${pair.join("+")}`, id: "Leave" });
  }
  out.push(...(state.map.pointer ?? []).filter((l) => l.id === "InlayOnOff"));
  return out;
}
let tab = 0; // Pointer first: the tab most people come for
const tablist = document.getElementById("tablist")!;
const content = document.getElementById("content")!;
const hints = document.getElementById("hints")!;
const tabsEl = document.getElementById("tabs")!;
const tabpill = document.getElementById("tabpill")!;

// ---- Badges: one system for every page (badges.ts, W17 §1) ----
const badge = (b: string) => bd(b, 24);
const KEYCAP = keycap;
const WARN = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 4.6 2.9 17.4a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.6a2 2 0 0 0-3.4 0zM12 9.6v4.2M12 17h.01"/></svg>`;

// ---- Drawing ----
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/// A hint with badges in it: [[spec]] drawn at 16 px, the rest plain text.
const rich = (s: string) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\[\[([^\]]+)\]\]/g, (_, spec: string) => badgeLine(spec.startsWith("@") ? jobSpec(state.map, spec.slice(1), true) : spec, 20));

function value(name: string): any {
  if (name === "button-style" && state.settings["button-style-auto"]) return "auto";
  if (name === "looks") return looks.findIndex((l) => sameLook(l, lookNow()));
  return state.settings[name];
}

/// The notch on a slider: where Inlay has it when it's new.
function mark(r: { name: string; flip?: boolean }): string {
  const d = state.settings.defaults?.[r.name];
  if (d === undefined) return "";
  const [lo, hi] = state.settings.ranges[r.name], p = (d - lo) / (hi - lo);
  return `<i class="was" style="left:${(r.flip ? 1 - p : p) * 100}%"></i>`;
}
/// Slider position 0..1 from the value and its range (flipped: further right = smaller value, "slower").
function pos(row: { name: string; flip?: boolean }): number {
  const [lo, hi] = state.settings.ranges[row.name];
  const p = (value(row.name) - lo) / (hi - lo);
  return row.flip ? 1 - p : p;
}
function fromPos(row: { name: string; flip?: boolean }, p: number): number {
  const [lo, hi] = state.settings.ranges[row.name];
  p = Math.min(1, Math.max(0, p));
  return lo + (row.flip ? 1 - p : p) * (hi - lo);
}

/// Every row carries its sign (W37), except a list of buttons (its badge is its sign), a sheet's buttons and steps.
function rowHtml(r: Row, i: number): string {
  const html = rowInner(r, i), name = r.kind === "list" || r.kind === "steps" || link.sheet ? "" : signOf(r);
  return name ? html.replace('class="row', 'class="row signed').replace(/^(<div [^>]*>)/, `$1${sign(name)}`) : html;
}
function rowInner(r: Row, i: number): string {
  switch (r.kind) {
    case "toggle": {
      const on = !!value(r.name);
      return `<div class="row" tabindex="0" role="switch" aria-checked="${on}" data-i="${i}"><div class="words"><div class="title">${esc(r.title)}</div><div class="hint">${rich(r.hint(on))}</div></div><span class="switch${on ? " on" : ""}"></span></div>`;
    }
    case "choice": {
      const v = String(value(r.name));
      if (r.look) return pickerHtml(r, v, i);
      const opts = r.options.map(([val, label]) => `<span class="opt${val === v ? " on" : ""}" role="radio" aria-checked="${val === v}" data-v="${val}">${esc(label)}</span>`).join("");
      return `<div class="row" tabindex="0" role="radiogroup" aria-label="${esc(r.title)}: ${esc(r.options.find(([o]) => o === v)?.[1] ?? v)}" data-i="${i}"><div class="words"><div class="title">${esc(r.title)}</div><div class="hint">${rich(r.hint(v))}</div></div><span class="seg">${opts}</span></div>`;
    }
    case "slider": {
      const p = pos(r) * 100;
      return `<div class="row" tabindex="0" role="slider" aria-label="${esc(r.title)}" aria-valuenow="${Math.round(p)}" data-i="${i}"><div class="words"><div class="title">${esc(r.title)}</div><div class="hint">${rich(r.hint)}</div></div><span class="track">${mark(r)}<span class="fill" style="width:${p}%"></span><span class="knob" style="left:${p}%"></span></span></div>`;
    }
    case "list":
      // Badges right-aligned in one column per page, so every label starts at the same place (W17 §1 spacing).
      return (state.map[r.map] ?? []).map((l, k) => [l, k] as const).filter(([l]) => !r.only || r.only(l.id ?? "")).map(([l, k]) => {
        // W31 #9: one badge column per page (112 × text size): the main badge in it, the alternatives under the words.
        const [main, ...alt] = (l.badges ?? l.buttons.join("|")).split("|");
        const also = alt.length ? `<span class="also">Also ${alt.map((x) => badgeLine(x, 20)).join("<span class=\"or\">/</span>")}</span>` : "";
        return `<div class="line" tabindex="0" data-i="${r.map}:${k}"><span class="who" style="width:calc(${r.col}px * var(--ts))">${badgeLine(main, 24)}</span><span class="job">${esc(l.job)}${also}</span>${acts(l.acts)}</div>`;
      }).join("");
    case "action":
      // W31 #21: a sheet's own actions are buttons (pill, no chevron, no sub-line), right-aligned under its card.
      if (r.button) return `<div class="row btn ${r.button}" tabindex="0" role="button" data-i="${i}"><span class="title">${esc(r.title)}</span></div>`;
      return `<div class="row action${r.test ? " pad" : ""}" tabindex="0" role="button"${r.open !== undefined ? ` aria-expanded="${r.open}"` : ""} data-i="${i}"><div class="words"><div class="title">${esc(r.title)}</div>${r.hint ? `<div class="hint">${rich(r.hint)}</div>` : ""}</div>${r.warn ? `<span class="chip warn">${WARN}${esc(r.warn)}</span>` : r.soft ? `<span class="soft quiet">${esc(r.soft)}</span>` : ""}${r.open !== undefined ? `<span class="chev${r.open ? " open" : ""}">›</span>` : r.label ? `<span class="pill">${esc(r.label)}</span>` : `${r.now ? `<span class="soft quiet">${esc(r.now)}</span>` : ""}<span class="chev">›</span>`}</div>`;
    case "code":
      return `<div class="row code" tabindex="0" data-i="${i}"><div class="words"><div class="title">${esc(r.title)}</div><div class="hint">${esc(r.hint)}</div></div><input id="lookcode" type="text" maxlength="9" placeholder="ABC 123" spellcheck="false" autocomplete="off" aria-label="${esc(r.title)}"></div>`;
    case "steps":
      return `<div class="row howto"><ol>${r.items.map((t) => `<li>${rich(t)}</li>`).join("")}</ol></div>`;
    case "info":
      return `<div class="row info${r.test ? " pad" : ""}"${r.pv ? ` tabindex="0" data-i="${i}"` : ""}><div class="words"><div class="title">${esc(r.title)}</div><div class="hint">${rich(r.hint)}</div></div>${r.value ? (r.loud ? `<span class="chip warn">${WARN}${esc(r.value)}</span>` : `<span class="soft quiet">${esc(r.value)}</span>`) : ""}</div>`;
  }
}

/// Two more ways to show a choice (Look): colour dots, the picked one ringed white; or ‹ name › for a long list.
/// A theme as a tiny keyboard, one key lit in the colour. Solid keys, no thin lines (Emre, 27 Dec 2026): in the theme's own
/// colour made just bright enough to be seen (3 to 1), white on Light; only Outline, whose keys are lines, has them.
function tileSvg(o: string): string {
  const t = THEME[o], line = keyLine(t), key = t.light || t.edge ? t.key : line;
  return `<span class="tkeys${t.edge ? " lines" : ""}" style="--bg:${t.light ? t.special : t.bg};--key:${key};--line:${line}" aria-hidden="true"><i></i><i class="lit"></i><i></i><i></i><i></i></span>`;
}
function pickerHtml(r: Extract<Row, { kind: "choice" }>, v: string, i: number): string {
  const at = r.options.findIndex(([o]) => o === v);
  const head = `<div class="row" tabindex="0" role="radiogroup" aria-label="${esc(r.title)}: ${esc(r.options[at]?.[1] ?? v)}" data-i="${i}"><div class="words"><div class="title">${esc(r.title)}</div><div class="hint">${rich(r.hint(v))}</div></div>`;
  if (r.look === "dots") {
    return head.replace('class="row"', 'class="row colours"') + `<span class="dots">${r.options.map(([o, label]) => `<span class="opt dot${o === v ? " on" : ""}" role="radio" aria-checked="${o === v}" aria-label="${esc(label)}" data-v="${o}" title="${esc(label)}" style="--c:${HEX[o]}"></span>`).join("")}</span></div>`;
  }
  if (r.look === "looks") {
    return head.replace('class="row"', 'class="row colours"') + `<span class="themes">${looks.map((l, k) => `<span class="opt theme${sameLook(l, lookNow()) ? " on" : ""}" role="radio" aria-checked="${sameLook(l, lookNow())}" aria-label="${esc(lookName(l))}" data-v="${k}" title="${esc(lookName(l))}" style="--accent:${HEX[l["highlight-colour"]]}">${tileSvg(l.theme)}</span>`).join("")}</span></div>`;
  }
  if (r.look === "themes") {
    return head.replace('class="row"', 'class="row colours"') + `<span class="themes">${r.options.map(([o, label]) => {
      return `<span class="opt theme${o === v ? " on" : ""}" role="radio" aria-checked="${o === v}" aria-label="${esc(label)}" data-v="${o}" title="${esc(label)}">${tileSvg(o)}</span>`;
    }).join("")}</span></div>`;
  }
  const prev = r.options[Math.max(0, at - 1)][0], next = r.options[Math.min(r.options.length - 1, at + 1)][0];
  return head + `<span class="seg step"><span class="opt arrow${at <= 0 ? " end" : ""}" data-v="${prev}">‹</span><span class="cur">${esc(r.options[at]?.[1] ?? v)}</span><span class="opt arrow${at >= r.options.length - 1 ? " end" : ""}" data-v="${next}">›</span></span></div>`;
}

/// The user's colour on every page (Settings › Look), setup included.
function paintAccent() {
  const hex = HEX[state.settings["highlight-colour"]];
  if (hex) document.documentElement.style.setProperty("--accent", hex);
}

let rows: Row[] = [];
function render(keepFocus = true) {
  state.map.everywhere = everywhere();
  paintAccent();
  restyle();
  kmap.warm(kmap.kitStyle(getStyle())); // the controller pictures measured in idle time, before they're needed
  const focused = keepFocus ? (document.activeElement as HTMLElement | null)?.dataset.i : undefined;
  // The tab bar is built once and only relit, so nothing in it is redrawn on a change.
  if (tablist.childElementCount !== TABS.length + 1) tablist.innerHTML = `<i class="ind still" aria-hidden="true">${TABS.map((t) => `<span data-name="${esc(labelOf(t))}">${sign(t.sign)}${esc(labelOf(t))}</span>`).join("")}</i>` + TABS.map((t, i) => `<button role="tab" tabindex="-1" data-t="${i}" data-name="${esc(labelOf(t))}">${sign(t.sign)}${esc(labelOf(t))}</button>`).join("");
  tablist.querySelectorAll("button").forEach((b, i) => { b.classList.toggle("on", i === tab); b.setAttribute("aria-selected", String(i === tab)); });
  tabpill.innerHTML = `<span class="name">${sign(TABS[tab].sign)}${esc(labelOf(TABS[tab]))}</span><span class="dots">${TABS.map((_, i) => `<i class="${i === tab ? "on" : ""}"></i>`).join("")}</span><span class="chev">▾</span>`;
  drawShell();
  fold();
  rows = [];
  const finding = !!find.trim(), atHome = home && !finding && !link.sheet;
  const sections: Section[] = link.sheet ? [{ label: "", rows: sheetRows() }] : finding ? [{ label: "", rows: findRows() }] : atHome ? [] : [...TABS[tab].sections(state.settings), { label: "", rows: resetRows(TABS[tab].name) }];
  let html = `<div class="wrap${link.sheet ? " solo" : onHelp() ? " guide" : mapBeside() ? " mapwide" : ""}"><div class="page">` + (link.sheet ? sheetHtml(state.pc ?? "This PC", HANDHELD) : "");
  if (!link.sheet) html += `<h1 class="pt">${finding ? "Find" : atHome ? "Inlay" : esc(labelOf(TABS[tab]))}</h1>`;
  if (!link.sheet && !finding && !atHome && !(onButtons() && remap.inView() !== "list")) html += `<p class="pa">${esc(TABS[tab].about)}</p>`;
  if (onHelp()) html += remap.glanceSlot();
  if (atHome) html += doorsHtml();
  if (onButtons()) { remap.place(TABS[tab].name === "Games"); html += remap.html(); }
  // Help: the lists in two columns, split where both hold about as many rows.
  const guide = onHelp(), half = sections.reduce((n, s) => n + s.rows.length, 0) / 2;
  let split = !guide;
  if (guide) html += `<div class="cols"><div>`;
  for (const s of sections) {
    if (!s.rows.length) continue;
    if (!split && rows.length && rows.length + s.rows.length / 2 > half) { split = true; html += "</div><div>"; }
    const buttons = s.rows.every((r) => r.kind === "action" && r.button);
    html += `<section class="sec">${s.label ? `<h2>${esc(s.label)}${s.held ? `<span class="h2-held">${remap.heldBadge(s.held)}</span>` : ""}</h2>` : ""}<div class="${buttons ? "btns" : "card"}">`;
    for (const r of s.rows) {
      html += rowHtml(r, rows.length);
      rows.push(r);
    }
    html += "</div></section>";
  }
  if (guide) html += "</div></div>";
  content.innerHTML = html + `</div><aside id="preview" aria-hidden="true"></aside></div>`;
  sideCard(false);
  fitColumns();
  drawHints();
  if (focused !== undefined) (content.querySelector(`[data-i="${focused}"]`) as HTMLElement | null)?.focus({ preventScroll: true });
  if (onButtons()) remap.afterRender();
  if (onHelp()) remap.helpRender(undefined, focused);
  preview(true);
  if (TABS[tab].name === "Controller") drawTest();
  if (onButtons()) sideTitle();
  edges();
}
/// The map's card sits on the list's first card, with no header of its own (the page says what it is).
function sideTitle() { const c = content.querySelector<HTMLElement>("#preview .kcard"); if (c) remap.alignSide(content.querySelector<HTMLElement>("#preview")!, c); }

/// W19 §A3: the live preview beside the column (L and XL). Built from the settings in memory. Crossfades (140 ms)
/// only when moving to another row; a value changed on the same row swaps the picture in place (W21 §2).
let pvLast = "", pvRow: string | undefined;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
let pvTab = -1;
function preview(fresh = false) {
  const aside = content.querySelector<HTMLElement>("#preview");
  if (!aside || !two() || setup.isActive() || mapBeside() || onHelp()) { pvLast = ""; return; }
  if (link.sheet) { aside.innerHTML = ""; pvLast = ""; return; } // a sheet stands alone
  const side = onButtons() ? remap.sidePicture() : null;
  if (side !== null) { if (side !== pvLast || !aside.firstElementChild) aside.innerHTML = side; pvLast = side; return; }
  // Nothing in focus yet: the first row's picture, under its own name.
  const i = rowOf(document.activeElement as HTMLElement)?.dataset.i ?? (home ? undefined : "0");
  const r = rows[Number(i)];
  const focus = i?.includes(":") ? i : r?.kind === "info" || (r?.kind === "action" && r.pv) ? r.pv : r && "name" in r ? r.name : r && "title" in r ? r.title : undefined;
  const others = r?.kind === "action" && r.other ? r.other : conflicts ? (conflicts.find((c) => c.on && !c.partner)?.name ?? "") : undefined;
  // Home and Find: the picture of the door or the match in focus.
  const door = (document.activeElement as HTMLElement)?.closest<HTMLElement>("[data-door]")?.dataset.door;
  const at = home ? TABS[Number(door ?? 0)] : TABS[tab], LOOKS: string[] = [];
  if (find.trim()) { aside.innerHTML = ""; pvLast = ""; return; }
  const body = pv.html({ tab: LOOKS.includes(focus ?? "") ? "Look" : at.name, s: state.settings, map: state.map, pads: state.pads ?? [], focus: home ? ({ Pointer: "window-edges", Typing: "keyboard-auto-open", "Sound & haptics": "keyboard-sounds", Controller: "button-style" } as Record<string, string>)[at.name] : focus, link: { device: link.device, reach: link.reach }, others });
  const words = home ? labelOf(at) : r && "title" in r ? r.title : labelOf(at), shown = words + body;
  if (shown === pvLast && !fresh && aside.firstElementChild) return;
  aside.innerHTML = body ? `<div class="pv-card">${body.replace('<p class="pv-cap">', `<div class="pv-t">${esc(words)}</div><p class="pv-cap">`)}</div>` : "";
  { const first = content.querySelector<HTMLElement>(".page .card, .page .doors"), c = aside.querySelector<HTMLElement>(".pv-card");
    if (first && c) { aside.style.position = "static"; c.style.marginTop = ""; const z = c.getBoundingClientRect().width / c.offsetWidth || 1; c.style.marginTop = `${(first.getBoundingClientRect().top - c.getBoundingClientRect().top) / z}px`; aside.style.position = ""; } }
  if (body) pv.sharpen(aside);
  // A new row's picture fades in; a new page's doesn't (W32 #2: the page is at full strength from its first frame).
  if (body && shown !== pvLast && focus !== pvRow && pvTab === tab) aside.querySelector(".pv-card")!.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, easing: "cubic-bezier(0.05, 0.7, 0.1, 1)" });
  if (body && calm.matches) pv.still(aside);
  else if (body && document.hidden) pv.pause(aside, true);
  pvLast = shown;
  pvRow = focus;
  pvTab = tab;
}
content.addEventListener("focusin", (e) => { preview(); drawHints(); const r = (e.target as HTMLElement).dataset?.i; if (onHelp()) remap.helpFocus(r); else kmap.focusRow(r); });
// The map with a mouse: hovering a button lights its row, a click opens it (the picture never needs a pointer).
content.addEventListener("mousemove", (e) => { if (!(e.target as HTMLElement).closest(".kmap")) return; const l = kmap.hit(e); if (l?.row) content.querySelector<HTMLElement>(`[data-i="${l.row}"]`)?.focus({ preventScroll: true }); });
content.addEventListener("click", (e) => { if (!(e.target as HTMLElement).closest(".kmap")) return; const l = kmap.hit(e); if (l?.row) content.querySelector<HTMLElement>(`[data-i="${l.row}"]`)?.click(); });
tauri?.event.listen("seen", (e) => { if (setup.isActive()) return; if (onButtons()) remap.seen(String(e.payload)); else if (TABS[tab].name === "Controller") padPress(String(e.payload)); else if (onHelp()) remap.helpSeen(String(e.payload)); });
// Nothing runs while Settings is hidden or minimised (W21 §2).
document.addEventListener("visibilitychange", () => { const a = content.querySelector("#preview"); if (a && !calm.matches) pv.pause(a, document.hidden); });
calm.addEventListener("change", () => preview(true));

/// Badge columns: the page's width (W17 §1), grown to the widest group in that card so nothing sticks out of it
/// ("LB / RB / R" in Help overflowed the card, Emre 4 Dec). Labels still start at one place per card.
/// The tab fill on the lit tab: slides there (200 ms), or jumps the first time. Its dark labels move with it (W32 #3).
function slideFill() {
  const ind = tablist.querySelector<HTMLElement>(".ind"), b = tablist.querySelector<HTMLElement>("button.on");
  if (!ind || !b) return;
  const top = b.offsetTop, right = ind.offsetWidth - b.offsetLeft - b.offsetWidth, bottom = ind.offsetHeight - top - b.offsetHeight;
  ind.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${b.offsetLeft}px round ${b.offsetHeight / 2}px)`;
  if (ind.classList.contains("still")) requestAnimationFrame(() => ind.classList.remove("still"));
}
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function fitColumns() {
  content.querySelectorAll(".card").forEach((card) => {
    const who = [...card.querySelectorAll<HTMLElement>(".who")];
    let widest = 0;
    for (const w of who) {
      const keep = w.style.width;
      w.style.width = "auto";
      widest = Math.max(widest, w.getBoundingClientRect().width);
      w.style.width = keep;
    }
    who.forEach((w) => (w.style.minWidth = `${Math.ceil(widest)}px`));
  });
  // List lines line up across the whole page, not card by card: one badge column, so every card's words start on
  // the same edge (Emre, 6 Dec 2026: Pointer, Keys and Inlay started at three different places).
  // Buttons and Help (W31 #9: Help's alternatives moved under the words, so one column fits).
  const lines = onButtons() || TABS[tab].name === "Help" ? [...content.querySelectorAll<HTMLElement>(".line > .who")] : []; // W31 #9: Help too
  const col = Math.max(0, ...lines.map((w) => parseFloat(w.style.minWidth) || 0));
  lines.forEach((w) => (w.style.minWidth = `${col}px`)); // small windows keep W23's own column (body.snug)
  // W23 §1–2: large text (150 %+) or a window under 641 wide: the badge stays beside its words in a column 76 × text
  // size wide, right-aligned; only a wider combo widens its own row. The "acts as" then always sits under the words.
  const ts = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1;
  document.body.classList.toggle("snug", innerWidth < 641 || ts >= 1.5);
  // A combo wider than half the row (HOLD L + R at large text) takes the whole line; its words go under it.
  content.querySelectorAll<HTMLElement>(".line").forEach((l) => l.classList.remove("stack"));
  if (document.body.classList.contains("snug")) content.querySelectorAll<HTMLElement>(".line > .who").forEach((w) => { { const l = w.parentElement!, cs = getComputedStyle(l); if (w.scrollWidth > (l.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.columnGap || "0")) / 2) l.classList.add("stack"); } });
  // W22: the "acts as" column sits at the row's end; when it doesn't fit beside the words it goes under them as
  // "Same as …", lined up with the words (the same reflow as every row).
  // Too narrow even there (small window, large text): first from the row's start, then without the mouse words
  // (the picture says it), then without "Same as". Never wrapped or cut.
  content.querySelectorAll<HTMLElement>(".line > .acts").forEach((a) => {
    a.classList.remove("under", "tight", "tighter");
    a.style.paddingLeft = "";
    const job = a.previousElementSibling as HTMLElement;
    if (document.body.classList.contains("snug")) {
      a.classList.add("under");
      const over = () => a.scrollWidth > a.clientWidth + 1;
      if (over()) a.classList.add("tight");
      if (over()) a.classList.add("tighter");
    } else if (a.offsetTop > job.offsetTop + 4) {
      a.classList.add("under");
      a.style.paddingLeft = `${job.offsetLeft - parseFloat(getComputedStyle(a.parentElement!).paddingLeft)}px`;
      const over = () => a.scrollWidth > a.clientWidth + 1;
      if (over()) a.style.paddingLeft = "0px";
      if (over()) a.classList.add("tight");
      if (over()) a.classList.add("tighter");
    }
  });
  // W19 A4: two even lines of eight colours, or four of four when eight don't fit (never a ragged wrap).
  content.querySelectorAll<HTMLElement>(".dots").forEach((d) => { d.classList.remove("four"); d.classList.toggle("four", d.scrollWidth > d.clientWidth + 1); });
}

function focusables(): HTMLElement[] {
  return [...content.querySelectorAll<HTMLElement>(".row[tabindex='0'], .line[tabindex='0']")];
}

const listShown = () => !link.sheet && !home && !find.trim();
/// Buttons and Games: remap.ts draws both and takes their input.
const onButtons = () => (TABS[tab].name === "Buttons" || TABS[tab].name === "Games") && listShown();
const onHelp = () => TABS[tab].name === "Help" && listShown();
/// The controller map sits beside the list (Buttons, Games); Help has its own on top.
const mapBeside = () => (onButtons() && remap.mapBeside());
/// W37: the page moves the way the list does: up and down beside A's side list, left and right under B's row.
function slideIn(dir: number) {
  if (reduced()) return;
  content.querySelector(".wrap")?.animate([{ transform: `translate${shape === "a" ? "Y" : "X"}(${tokens.motion.pageSlide * dir}px)` }, { transform: "none" }], { duration: tokens.motion.move, easing: tokens.motion.ease.decelerate });
}
/// W37: a changed switch or choice glides from where it was, in the frame it changes. The page is redrawn, so the new
/// one starts at the old place and moves. Nothing waits for it: a second press starts from the newest place.
function glideFrom(name: string): () => void {
  const i = rows.findIndex((r) => "name" in r && r.name === name), was = content.querySelector<HTMLElement>(`[data-i="${i}"]`);
  const box = was?.querySelector<HTMLElement>(".seg:not(.step) .opt.on")?.getBoundingClientRect(), sw = was?.querySelector(".switch")?.classList.contains("on");
  return () => {
    if (reduced()) return;
    const now = content.querySelector<HTMLElement>(`[data-i="${i}"]`), o = { duration: tokens.motion.move, easing: tokens.motion.ease.decelerate };
    const on = now?.querySelector<HTMLElement>(".seg:not(.step) .opt.on"), knob = now?.querySelector<HTMLElement>(".switch");
    if (box && on) {
      const r = on.getBoundingClientRect(), z = r.width / on.offsetWidth || 1;
      if (Math.abs(r.left - box.left) > 1 && Math.abs(r.top - box.top) < 2) on.animate([{ transform: `translateX(${(box.left - r.left) / z}px)`, width: `${box.width / z}px` }, { transform: "none", width: `${r.width / z}px` }], { ...o, pseudoElement: "::before" });
    }
    if (knob && sw !== undefined && sw !== knob.classList.contains("on")) {
      const d = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sp-5"));
      knob.animate([{ transform: `translateX(${sw ? d : 0}px)` }, { transform: `translateX(${sw ? 0 : d}px)` }], { ...o, pseudoElement: "::after" });
    }
  };
}
function showTab(i: number) {
  home = false;
  remap.leave();
  if (testing) test(false);
  if (link.sheet) { walkTimers.forEach(clearTimeout); link.sheet = null; }
  const dir = i > tab ? 1 : -1;
  const was = tab;
  if (i !== was) remap.closeToast(); // its Undo belongs to the page it came from
  tab = (i + TABS.length) % TABS.length;
  render(false);
  // W32 #2: the new page is at full strength in its first frame (a fade "strained the eyes", Emre 8 Nov); its words
  // slide 12 px in from the side you moved to, over 200 ms decelerate (guide §13). Never any opacity on the page.
  if (tab !== was) slideIn(dir);
  content.scrollTop = 0;
  if (mode === "pad") focusables()[0]?.focus();
}

/// W24: the button style changed: the badges outside the page (tab bar, hint bar) are drawn again in it.
function restyle() {
  const want = String(state.settings["button-style"] ?? "xbox");
  if (want === getStyle() && document.querySelector("[data-bd]:not(.styled)") === null) return;
  setStyle(want);
  document.querySelectorAll<HTMLElement>("[data-bd]").forEach((el) => {
    const t = document.createElement("template");
    t.innerHTML = bd(el.dataset.bd!, 28); // the tab bar's LB / RB (W31 #4)
    const e = t.content.firstElementChild as HTMLElement;
    e.setAttribute("aria-hidden", "true");
    e.dataset.bd = el.dataset.bd;
    e.classList.add("styled");
    el.replaceWith(e);
  });
  drawHints();
}

// ---- Changing values ----
let saveTimer = 0;
let touched = false; // a value changed during this controller press (for its tick)
async function set(name: string, v: string, save = true) {
  if (name === "looks") return setMany(looks[Number(v)]);
  touched = true;
  if (name === "keyboard-sounds" || (name === "sound-volume" && save)) sample(name === "sound-volume" ? String(state.settings["keyboard-sounds"]) : v);
  if (name.startsWith("link-")) { state.settings[name] = v === "on"; return render(); } // ponytail: in memory until the real link exists
  state.settings = (await invoke("settings_set", { name, value: v, save })) ?? state.settings;
  if (!tauri) state.settings[name] = isNaN(+v) ? (v === "on" ? true : v === "off" ? false : v) : +v; // plain browser preview
  const glide = glideFrom(name);
  render();
  glide();
}
/// The pack just picked, heard: two letters, Space, a letter, Enter (Android's sample), at the keyboard's own level.
let sampling: number[] = [];
function sample(pack: string) {
  sampling.forEach(clearTimeout);
  sampling = pack === "off" ? [] : ([["type", 0], ["type1", 170], ["space", 340], ["type2", 520], ["confirm", 760]] as const).map(([s, at]) => window.setTimeout(() => { const a = new Audio(`./sounds/${pack}_${s}.wav`); a.volume = 0.5 * (state.settings["sound-volume"] ?? 1); a.play().catch(() => {}); }, at));
}
/// A slider moved by keys or the controller: applied at once, saved once the steps stop.
function nudgeSlider(r: Extract<Row, { kind: "slider" }>, dir: number) {
  const v = fromPos(r, pos(r) + dir * 0.05);
  set(r.name, String(v), false);
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => set(r.name, String(value(r.name)), true), 500);
}

function rowOf(el: HTMLElement | null): HTMLElement | null {
  return el?.closest<HTMLElement>(".row[tabindex='0'], .line[tabindex='0']") ?? null;
}

function act(el: HTMLElement, what: "choose" | "left" | "right") {
  const i = el.dataset.i;
  if (onButtons()) { touched = true; remap.act(el, what); return; }
  if (el.dataset.door !== undefined) { // C's Home: two columns of doors
    const all = focusables(), at = all.indexOf(el);
    if (what === "choose") { touched = true; leaveHome(Number(el.dataset.door)); slideIn(1); content.scrollTop = 0; focusables()[0]?.focus({ preventScroll: true }); }
    else if (what === "left" ? at % 2 : !(at % 2)) all[at + (what === "left" ? -1 : 1)]?.focus({ preventScroll: true });
    return;
  }
  if (i === "glance") return remap.glanceStep(what === "left" ? -1 : 1, what === "choose");
  const r = rows[Number(i)];
  if (!r) return;
  if (r.kind === "toggle") {
    const on = !!value(r.name);
    const want = what === "choose" ? !on : what === "right";
    if (want !== on) set(r.name, want ? "on" : "off");
  } else if (r.kind === "choice") {
    const at = r.options.findIndex(([v]) => v === String(value(r.name)));
    const next = what === "left" ? at - 1 : what === "right" ? at + 1 : (at + 1) % r.options.length;
    if (next >= 0 && next < r.options.length && next !== at) set(r.name, r.options[next][0]);
  } else if (r.kind === "code" && what === "choose") {
    el.querySelector("input")?.focus();
    if (mode === "pad") invoke("settings_keyboard");
  } else if (r.kind === "action" && what === "choose") {
    touched = true;
    r.run();
  } else if (r.kind === "slider" && what !== "choose") {
    nudgeSlider(r, what === "left" ? -1 : 1);
  }
}

/// Held down or pressed quickly, the page keeps up with the highlight (no glide); a single press still glides.
let movedAt = 0;
const glide = () => { const now = performance.now(), quick = now - movedAt < 200; movedAt = now; return reduced() || quick ? "auto" : "smooth"; };
function move(dir: number) {
  const list = focusables();
  const at = list.indexOf(rowOf(document.activeElement as HTMLElement) as HTMLElement);
  const step = home && !find.trim() && getComputedStyle(content.querySelector(".doors")!).gridTemplateColumns.includes(" ") ? 2 : 1;
  if (find && at === 0 && dir < 0 && mode === "keys") { document.getElementById("find")?.focus(); return; }
  const next = at < 0 ? list[0] : list[at + dir * step];
  // A row far off screen (button lists in between) is reached by scrolling to it first, so nothing is skipped unread.
  const box = content.getBoundingClientRect(), r = next?.getBoundingClientRect();
  const far = r && (dir > 0 ? r.bottom > box.bottom + 160 : r.top < box.top - 160);
  if (next && !far) {
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "nearest", behavior: glide() });
  } else {
    content.scrollBy({ top: dir * 120, behavior: glide() });
  }
}

/// Out of the look code's box, onto its row.
function leaveBox(): boolean {
  const box = document.activeElement;
  if (box?.id !== "lookcode") return false;
  box.closest<HTMLElement>(".row")?.focus({ preventScroll: true });
  return true;
}
// B or Esc steps out of the innermost thing first: a sheet, a Buttons page, a note, then the window.
const close = () => (leaveBox() ? undefined : testing ? test(false) : link.sheet ? closeSheet() : onButtons() && remap.back() ? undefined : find ? (setFind(""), focusables()[0]?.focus({ preventScroll: true })) : shape === "c" && !home ? goHome() : invoke("settings_close"));

// ---- Input: keyboard, mouse, controller ----
let mode: "pad" | "keys" = "keys";
function setMode(m: "pad" | "keys") {
  if (m === mode) return;
  mode = m;
  document.body.classList.toggle("pad", m === "pad");
  drawHints();
}
/// W31 #17: one order everywhere: the main action · other actions · Back or Close · Tabs, always last so it never
/// moves. A key combination always shows its "+". #25: in a short window only the main action and Back or Close stay
/// (data-keep). Words come from the one verb list (design/tokens.json hintBar.verbs; check mode tests it).
function drawHints() {
  const own = onButtons() ? remap.hintList() : null;
  const KEY: Record<string, string[]> = { A: ["Enter"], B: ["Esc"], X: ["Menu"], Y: ["Ctrl", "F"] };
  const keys = (b: string) => (mode === "pad" ? badge(b) : KEY[b].map((k) => KEYCAP(k)).join('<span class="plus">+</span>'));
  // With a keyboard, Y only means Search (Ctrl+F); finding or trying by pressing needs the controller.
  const list = (own ?? [["A", "Choose"], ...(remap.toasting() ? [["Y", "Undo"] as [string, string]] : []), ["B", link.sheet || (shape === "c" && !home) ? "Back" : "Close"]]).filter(([b, w]) => mode === "pad" || b !== "Y" || w === "Search");
  const rank = (b: string) => (b === "A" ? 0 : b === "B" ? 2 : 1);
  // On a slider Choose does nothing: left and right do.
  const fr = own ? null : rowOf(document.activeElement as HTMLElement), slide = !!fr && rows[Number(fr.dataset.i)]?.kind === "slider";
  const lr = mode === "pad" ? badgeLine("Dpad:LR", 24) : KEYCAP("←") + KEYCAP("→");
  const item = ([b, w]: [string, string]) => `<span data-k="${b}"${b === "A" || b === "B" ? " data-keep" : ' data-drop="2"'}>${b === "A" && slide ? lr : keys(b)}${esc(b === "A" && slide ? "Adjust" : w)}</span>`;
  const sections = mode === "pad" && own && remap.hasSub() ? `<span data-k="LT" data-drop="1">${badge("LT")}${badge("RT")}Sections</span>` : "";
  const others = list.filter(([b]) => rank(b) === 1).map(item).join("") + sections;
  hints.innerHTML = list.filter(([b]) => rank(b) === 0).map(item).join("") + others + list.filter(([b]) => rank(b) === 2).map(item).join("")
    + `<span data-k="tabs" data-drop="1">${mode === "pad" ? badge("LB") + badge("RB") : KEYCAP("Ctrl") + '<span class="plus">+</span>' + KEYCAP("Tab")}Tabs</span>`;
  fitHints();
}

document.addEventListener("keydown", (e) => {
  if (setup.isActive()) return;
  if (testing) return testKey(e);
  if (usedUp(e)) return e.preventDefault();
  setMode("keys");
  if (onButtons() && remap.key(e, true)) return;
  const row = rowOf(document.activeElement as HTMLElement);
  if (e.target instanceof HTMLInputElement && !["Tab", "Escape", "Enter", "ArrowUp", "ArrowDown"].includes(e.key)) return; // typing: the box has it
  if (e.key === "Enter" && leaveBox()) return e.preventDefault();
  if (e.key === "Tab" && e.ctrlKey) {
    showTab(tab + (e.shiftKey ? -1 : 1));
    focusables()[0]?.focus({ preventScroll: true });
  } else if (e.key === "Escape") {
    if (tabsEl.classList.contains("open")) tabsEl.classList.remove("open"); // a pop-up first, then the window (W18 §7)
    else close();
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    move(e.key === "ArrowDown" ? 1 : -1);
  } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && row) {
    act(row, e.key === "ArrowLeft" ? "left" : "right");
  } else if (["Home", "End", "PageUp", "PageDown"].includes(e.key)) {
    const sl = row && rows[Number(row.dataset.i)], list = focusables();
    if (sl && sl.kind === "slider") set(sl.name, String(fromPos(sl, e.key === "Home" ? 0 : e.key === "End" ? 1 : pos(sl) + (e.key === "PageUp" ? 0.2 : -0.2))));
    else if (e.key === "Home" || e.key === "End") { const to = e.key === "Home" ? list[0] : list[list.length - 1]; to?.focus({ preventScroll: true }); if (e.key === "Home") content.scrollTop = 0; else to?.scrollIntoView({ block: "nearest" }); }
    else content.scrollBy({ top: (e.key === "PageDown" ? 1 : -1) * content.clientHeight * 0.8, behavior: reduced() ? "auto" : "smooth" });
  } else if ((e.key === "Enter" || e.key === " ") && row) {
    act(row, "choose");
  } else {
    return;
  }
  e.preventDefault();
});

document.addEventListener("keyup", (e) => { if (onButtons()) remap.key(e, false); });
content.addEventListener("input", (e) => { if (onButtons() && e.target instanceof HTMLInputElement) remap.input(e.target); else if ((e.target as HTMLElement).id === "lookcode") lookCode(e.target as HTMLInputElement); });
content.addEventListener("contextmenu", (e) => { if (onButtons() && remap.context(e.target as HTMLElement)) e.preventDefault(); });
tauri?.event.listen("press", (e) => { if (!setup.isActive() && onButtons()) remap.press(String(e.payload)); });

// The pointer moving (mouse, or the controller's stick through Inlay) hides the controller's focus ring.
addEventListener("pointermove", (e) => { if (e.movementX || e.movementY) setMode("keys"); });

// The preview is only a picture: a click on it keeps the row in focus (it jumped back to the tab's first picture).
content.addEventListener("mousedown", (e) => { if ((e.target as HTMLElement).closest("#preview")) e.preventDefault(); });
// Mouse: a click on a switch row flips it, on an option picks it, on a track sets it (drag to slide).
content.addEventListener("pointerdown", (e) => {
  setMode("keys");
  const t = e.target as HTMLElement;
  if (t.closest("#preview")) return;
  const row = rowOf(t);
  if (!row) return;
  const track = t.closest<HTMLElement>(".track");
  const r = rows[Number(row.dataset.i)];
  if (track && r?.kind === "slider") {
    const box = track.getBoundingClientRect();
    const at = (x: number) => String(fromPos(r, (x - box.left) / box.width));
    set(r.name, at(e.clientX), false);
    const moveTo = (m: PointerEvent) => set(r.name, at(m.clientX), false);
    const up = (u: PointerEvent) => {
      removeEventListener("pointermove", moveTo);
      removeEventListener("pointerup", up);
      set(r.name, at(u.clientX), true);
    };
    addEventListener("pointermove", moveTo);
    addEventListener("pointerup", up);
    e.preventDefault();
    row.focus({ preventScroll: true });
  }
});
content.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  if (onButtons()) { remap.click(t); return; }
  const row = rowOf(t);
  if (!row) return;
  if (row.dataset.door !== undefined) return act(row, "choose");
  const opt = t.closest<HTMLElement>(".opt");
  if (opt?.dataset.m) return remap.glance(opt.dataset.m);
  if (opt) {
    const r = rows[Number(row.dataset.i)];
    if (r?.kind === "choice" && opt.dataset.v !== String(value(r.name))) set(r.name, opt.dataset.v!);
  } else {
    const r = rows[Number(row.dataset.i)];
    if (r?.kind === "toggle" || r?.kind === "action" || r?.kind === "code") act(row, "choose");
  }
});
tablist.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-t]");
  tabsEl.classList.remove("open");
  if (b) showTab(Number(b.dataset.t));
});
tabpill.addEventListener("click", () => tabsEl.classList.toggle("open"));
addEventListener("pointerdown", (e) => { if (!tabsEl.contains(e.target as Node)) tabsEl.classList.remove("open"); });

/// W18 §2: the tab row folds into one pill whenever it doesn't fit, measured (any width, any text size).
function fold() {
  if (shape !== "b") return fitHints();
  tabsEl.classList.remove("folded", "bare", "lean");
  // W37: short of room the signs go first, then the words beside the status and Find, then the row folds into one pill.
  const over = () => {
    const kids = [...tabsEl.children].filter((k) => (k as HTMLElement).offsetParent && k !== tablist) as HTMLElement[], cs = getComputedStyle(tabsEl);
    return tablist.scrollWidth + kids.reduce((w, k) => w + k.offsetWidth + (parseFloat(cs.columnGap) || 0), 0) + parseFloat(cs.paddingLeft) * 2 > tabsEl.clientWidth;
  };
  if (over()) tabsEl.classList.add("lean");
  if (over()) tabsEl.classList.add("bare");
  const folded = over();
  tabsEl.classList.toggle("folded", folded);
  tabsEl.classList.remove("tight");
  const nm = tabpill.querySelector<HTMLElement>(".name");
  if (folded && nm && nm.scrollWidth > nm.clientWidth + 1) tabsEl.classList.add("tight"); // the name would be cut: drop the dots first
  if (!folded) tabsEl.classList.remove("open");
  slideFill();
  fitHints();
}
/// The hint bar never wraps or runs off: when it doesn't fit, the hints marked data-drop go first (the tabs show themselves).
function hintsFit(): boolean {
  const kids = [...hints.children].filter((s) => (s as HTMLElement).offsetParent) as HTMLElement[];
  const cs = getComputedStyle(hints);
  const need = kids.reduce((w, s) => w + s.offsetWidth, 0) + parseFloat(cs.columnGap || "0") * Math.max(0, kids.length - 1) + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  return need <= hints.clientWidth + 1;
}
/// Widths read once, then dropped in sums: measuring the bar again after every drop cost ~5 ms a tab change (W32).
function fitHints() {
  hints.querySelectorAll<HTMLElement>("[data-drop]").forEach((s) => (s.hidden = false));
  const order = [...hints.querySelectorAll<HTMLElement>("[data-drop]")].sort((a, b) => (a.dataset.drop || "1").localeCompare(b.dataset.drop || "1"));
  const kids = [...hints.children].filter((s) => (s as HTMLElement).offsetParent) as HTMLElement[];
  const cs = getComputedStyle(hints), gap = parseFloat(cs.columnGap || "0"), room = hints.clientWidth + 1;
  const w = new Map(kids.map((s) => [s, s.offsetWidth]));
  let n = kids.length, need = [...w.values()].reduce((a, b) => a + b, 0) + gap * Math.max(0, n - 1) + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  for (const s of order) {
    if (need <= room || !w.has(s)) continue;
    s.hidden = true;
    need -= w.get(s)! + (--n > 0 ? gap : 0);
  }
}

/// W33 follow-up: two columns only where the frame fits at the text size: page margins + list 664 + gap 48 + the
/// smallest side card 424, × text size: 1280 × text, in the window's own px (XL's zoom counted). A change redraws.
const two = () => document.body.classList.contains("two");
function frame() {
  const ts = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1, z = document.documentElement.classList.contains("xl") ? 1.25 : 1;
  const pane = shape === "a" ? (document.getElementById("pane")?.offsetWidth ?? 0) / z : 0;
  document.body.classList.toggle("big", ts > 1.15);
  document.body.classList.toggle("rail", innerWidth / z < tokens.windows.size.paneFrom * ts);
  const now = innerWidth / z - pane >= (shape === "a" ? tokens.windows.size.paneTwoFrom : tokens.layout.twoColumnsFrom) * ts, was = two();
  document.body.classList.toggle("two", now);
  if (now !== was && content.querySelector(":scope > .wrap")) render();
  else sideCard();
}
/// One side-card width per window size, the same on every tab (W33 follow-up): the side column's width, at most 624,
/// and never so wide that the window's right margin is under the page's left one. `remount`: redraw the map in it.
function sideCard(remount = true) {
  const wrap = content.querySelector<HTMLElement>(":scope > .wrap");
  if (!wrap || !two()) return;
  const cs = getComputedStyle(content), C = content.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const L = parseFloat(getComputedStyle(wrap).marginLeft), { listColumn, columnGap, sideColumnMax, sideCardMax } = tokens.layout;
  // Right margin = C − (L + list + gap + card) ≥ L, the page's left margin.
  const w = `${Math.floor(Math.max(tokens.layout.sideCardMin, Math.min(sideCardMax, sideColumnMax, C - L - listColumn - columnGap, C - 2 * L - listColumn - columnGap)))}px`;
  if (content.style.getPropertyValue("--side-card") === w) return;
  content.style.setProperty("--side-card", w);
  if (remount && mapBeside()) { if (onButtons()) remap.afterRender(); else if (onHelp()) remap.helpRender(); }
}

/// Windows' Text size and the screen's pixel size (both change while open: Settings › Accessibility, another screen).
function scaleTo(ts: number) {
  document.documentElement.style.setProperty("--ts", String(ts || 1));
  // W32-1A: past 150 % text the smallest window grows with it (560 × 440 × text ÷ 150 %; 840 × 660 at 225 %).
  const grow = Math.max(1, (ts || 1) / 1.5);
  smallest = { w: Math.round(560 * grow), h: Math.round(440 * grow) };
  invoke("settings_min", smallest);
  fitChrome();
  frame();
  fold();
  fitColumns(); // the narrow layout goes by text size too, and nothing resizes when only that changes
}
/// W32-1A: big text (over 150 %) in a window short for it (under 600 tall × text ÷ 150 %): the chrome steps back first.
let smallest = { w: 560, h: 440 };
function fitChrome() {
  // Placed smaller than that by a program (Windows' minimum only holds for dragging): grown back.
  if (!setup.isActive() && (innerWidth < smallest.w - 1 || innerHeight < smallest.h - 1)) invoke("settings_min", smallest);
  const ts = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1;
  document.body.classList.toggle("cramped", ts > 1.5 && innerHeight < 600 * ts / 1.5);
}
function hair() {
  // W19 A2: XL (1800+ wide and 1100+ tall) is L with everything × 1.25, one zoom on the root.
  const z = innerWidth >= 1800 && innerHeight >= 1100 ? 1.25 : 1;
  document.documentElement.classList.toggle("xl", z > 1);
  frame();
  // Whole device pixels, at least one CSS pixel's worth: a single device pixel was too faint on a 150 % 4K screen (Emre, 4 Dec).
  const d = devicePixelRatio * z;
  document.documentElement.style.setProperty("--hair", `${Math.ceil(d) / d}px`);
}
hair();
matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener("change", () => { hair(); });
new ResizeObserver(() => { paneMark(); hair(); fitChrome(); fold(); fitColumns(); edges(); preview(); }).observe(document.body);
addEventListener("focus", async () => scaleTo((await invoke("settings_state"))?.textScale ?? 1));
document.fonts.ready.then(() => { fold(); drawShell(); });

tauri?.event.listen("nav", (e) => {
  if (setup.isActive()) return;
  setMode("pad");
  const { what, amount } = e.payload as { what: string; amount: number };
  if (what === "let-go") { remap.letGo(); return; } // A let go: only a hold in progress cares
  const was = [document.activeElement, tab];
  touched = false;
  const row = rowOf(document.activeElement as HTMLElement);
  if (what === "helper" && !onButtons() && remap.toasting()) { remap.undoToast(); touched = true; }
  else if (what !== "back" && onButtons() && remap.nav(what)) touched = true;
  else if (what === "up" || what === "down") move(what === "down" ? 1 : -1);
  else if ((what === "left" || what === "right" || what === "choose") && row) act(row, what);
  else if (what === "left" || what === "right" || what === "choose") focusables()[0]?.focus();
  else if (what === "prev-sub" || what === "next-sub") touched = onButtons() && remap.sub(what === "next-sub" ? 1 : -1);
  else if (what === "prev-tab" || what === "next-tab") showTab(tab + (what === "next-tab" ? 1 : -1));
  else if (what === "back") close();
  else if ((what === "more" || what === "helper") && onButtons()) { touched = true; remap.nav(what); }
  else if (what === "scroll") content.scrollBy({ top: amount });
  // A light tick in the hand when the press did something (a new row, a value, a tab), never at the end of a list.
  if (what !== "back" && what !== "scroll" && (document.activeElement !== was[0] || tab !== was[1] || touched)) invoke("settings_buzz", { tab: tab !== was[1] });
});

// The soft fade at the scroll edges, only where there is more to see.
function edges() {
  content.classList.toggle("more-up", content.scrollTop > 2);
  content.classList.toggle("more-down", content.scrollTop + content.clientHeight < content.scrollHeight - 2);
}
content.addEventListener("scroll", edges);
addEventListener("resize", edges);

// ---- First-run setup (setup.ts) ----
const setupCtx: setup.SetupCtx = {
  invoke,
  listen: tauri ? (e, f) => tauri.event.listen(e, f) : undefined,
  badge,
  values: () => state.settings,
  pads: () => (state.pads ?? []).length,
  inUse: `<span class="chip warn">${WARN}In use</span>`,
  map: () => state.map,
  done: async (first) => {
    if (first) return close();
    state.settings = (await invoke("settings_state"))?.settings ?? state.settings;
    render(false);
  },
};
setup.wire(setupCtx);
remap.init({
  invoke,
  buttons: () => state.buttons,
  map: () => state.map,
  settings: () => state.settings,
  take: (r) => { state.map = r.map; state.buttons = r.buttons; },
  render,
  set: (n, v) => { set(n, v); },
  hints: drawHints,
  pad: () => mode === "pad",
  focusables,
  connected: () => (state.pads ?? []).length > 0,
});
/// A whole run, or the steps one Settings row asks for.
function runSetup(first: boolean, only?: "yours" | "others" | "fit") {
  setup.start(setupCtx, first, only === "fit" ? ["fit", "compare"] : only ? [only] : undefined);
}
// The controller came or went: Your controller says so at once.
tauri?.event.listen("inlay-on", (e) => { state.settings.on = !!e.payload; if (!setup.isActive()) drawShell(); }); // the hold on the controller, the tray
tauri?.event.listen("pads", async () => { state.pads = (await invoke("settings_state"))?.pads ?? state.pads; if (testing && !state.pads?.length) testNow(STILL); if (testing) drawSoon(); if (!setup.isActive()) render(); });
// Programs that listen: looked up on opening and each time the window comes back to the front.
async function lookAgain() {
  const first = !conflicts;
  const was = JSON.stringify(conflicts);
  conflicts = (await invoke("settings_conflicts")) ?? [];
  if (setup.isActive() || TABS[tab].name !== "Controller" || (!first && JSON.stringify(conflicts) === was)) return;
  render();
  // The value arrives in its own place with a 140 ms crossfade (W19 C1).
  if (first) [...content.querySelectorAll(".sec")].find((s) => s.querySelector("h2")?.textContent === "Other programs using your controller")?.querySelector(".card")?.classList.add("arrive");
}
addEventListener("focus", lookAgain);
// While the Controller tab shows, again every 2 s: a program switched off elsewhere turns "All clear" here by itself.
setInterval(() => { if (!document.hidden && !state.check && TABS[tab].name === "Controller" && !setup.isActive()) lookAgain(); }, 2000);
tauri?.event.listen("setup", () => runSetup(true));

// ---- Start ----
(async () => {
  const got = await invoke("settings_state");
  state = got ?? {
    // Opened in a plain browser (for looking at it): Emre's values and a few lines.
    settings: { "pointer-speed": 1.5, "pointer-response": "straight", "pointer-boost": false, "pointer-slowest": 0.25, "scroll-speed": 130, "second-jobs-card": true, "keyboard-auto-open": true, "keyboard-snap": "close", "keyboard-size": 0, "start-with-windows": true, "start-switched-on": false, "pad-connect-on": true, "pad-gone-off": true, "window-edges": "strong", "vibration": "normal", "yes-button": "bottom", theme: "graphite", "highlight-colour": "inlay", "highlight-style": "glow", "highlight-motion": "subtle", "button-hints-on-keys": true, "key-shape": "soft", "keyboard-sounds": "soft", "button-style": "xbox", ranges: { "pointer-speed": [0.6, 3], "pointer-slowest": [0.1, 0.6], "scroll-speed": [40, 260] } },
    map: { pointer: [{ buttons: ["LeftStick"], word: null, job: "Move the pointer", id: "MovePointer", badges: "LS>ALL", acts: { mouse: "move" } }, { buttons: ["RightStick"], word: null, job: "Scroll", id: "Scroll", badges: "RS>UD", acts: { mouse: "scroll" } }, { buttons: ["A"], word: null, job: "Click · hold to drag", id: "Click", acts: { mouse: "left" } }, { buttons: ["X"], word: null, job: "Right-click", id: "RightClick", acts: { mouse: "right" } }, { buttons: ["B"], word: null, job: "Go back", id: "Escape", acts: { keys: [["Esc"]] } }, { buttons: ["Menu"], word: null, job: "Confirm", id: "Enter", acts: { keys: [["Enter"]] } }, { buttons: ["View"], word: null, job: "All windows", id: "TaskView", acts: { keys: [["Win"], ["Tab"]] } }, { buttons: ["Up", "Down", "Left", "Right"], word: null, job: "Move the selection", id: "Arrows", badges: "Dpad", acts: { keys: [["arrow-left", "arrow-up", "arrow-down", "arrow-right"]] } }, { buttons: ["View", "Menu"], word: "hold", job: "Inlay on / off", id: "InlayOnOff", badges: "hold:View+Menu" }], "pointer-rt": [{ buttons: ["Left", "Right"], word: null, job: "Switch windows", id: "SwitchWindow", badges: "Dpad:LR", acts: { keys: [["Alt"], ["Tab"]] } }, { buttons: ["B"], word: null, job: "Close window", id: "CloseWindow", acts: { keys: [["Alt"], ["F4"]] } }, { buttons: ["LB"], word: null, job: "Copy", id: "Copy", acts: { keys: [["Ctrl"], ["C"]] } }], keyboard: [], "keyboard-rt": [] },
    version: "1.0.0",
  };
  scaleTo(state.textScale ?? 1);
  drawHints();
  render(false);
  lookAgain();
  if (location.hash === "#setup") runSetup(true);
  requestAnimationFrame(() => requestAnimationFrame(() => invoke("settings_ready")));
  if (state.check) checkRun();
})();

// ---- Check mode (INLAY_CHECK, W18 §8): every tab in turn, what doesn't fit reported to the private log ----
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const edgeX: Record<string, number> = {};
const tsNowOf = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1;
function problems(): string[] {
  const out: string[] = [];
  // W31 #5: every view has something to focus. W31 #2: its main element (where focus lands, the code, a dialog's
  // buttons) shows in full without scrolling, at every size down to 560 × 440 at 225 %.
  const any = content.querySelectorAll<HTMLElement>("[tabindex]:not([tabindex='-1']), button, input, textarea");
  if (!any.length && !document.querySelector(".dlg") && !document.body.classList.contains("setup")) out.push("nothing to focus on this view"); // first run answers presses, not focus
  // W32 #5: in a dialog the focused button is the one A acts on.
  if (document.querySelector(".dlg") && !(document.activeElement as HTMLElement | null)?.matches("#modal [data-d=ok]")) out.push("dialog focus isn't on the A button");
  // W32 #8: only what can take the focus wears a ring; a status is a dot plus a word; no sentence twice on one view.
  const accent = getComputedStyle(document.body).getPropertyValue("--accent").trim();
  const probe = document.createElement("i"); probe.style.color = accent; document.body.append(probe);
  const accentRgb = getComputedStyle(probe).color; probe.remove();
  for (const r of content.querySelectorAll<HTMLElement>(".row")) {
    if (r.tabIndex < 0 && !r.matches(".pick.on") && getComputedStyle(r).boxShadow.includes(accentRgb)) out.push(`ring on a row that can't take the focus "${(r.textContent ?? "").trim().slice(0, 30)}"`);
  }
  // W31 #12 (W32 follow-up: "Reset all" in your colour slipped through): words in your colour only where they mean
  // "yours" or "lit": Changed, Now, HOLD, typed code digits, a lit map label, Try it's lit slot, a chosen first-run answer.
  const ALLOWED = ".chg, .chip.now, .box.on, .row.slot.hit, .klbl.lit, .hold, .choice.on";
  for (const e of [...content.querySelectorAll<HTMLElement>("*"), ...document.querySelectorAll<HTMLElement>("#toast *")]) {
    if (!e.offsetParent || e.closest(ALLOWED) || getComputedStyle(e).color !== accentRgb) continue;
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) { out.push(`words in your colour "${(e.textContent ?? "").trim().slice(0, 30)}"`); break; }
  }
  for (const s of content.querySelectorAll<HTMLElement>(".status")) if (!s.querySelector(".tile"))out.push(`status without its dot "${(s.textContent ?? "").trim().slice(0, 30)}"`);
  const said = new Set<string>();
  for (const e of content.querySelectorAll<HTMLElement>("h1, h2, p, .title, .hint, .su-say, .status, .db, .dt")) {
    const t = (e.textContent ?? "").trim().toLowerCase();
    if (t.length < 12 || !e.offsetParent) continue;
    if (said.has(t)) out.push(`said twice "${t.slice(0, 30)}"`);
    said.add(t);
  }
  // W32 #6: the hint bar is never under a scrim (its words keep their 4.5:1).
  for (const s of document.getElementById("bsheet") ? [] : [...hints.querySelectorAll<HTMLElement>(":scope > span")].filter((s) => s.offsetParent)) {
    const r = s.getBoundingClientRect();
    if (!document.getElementById("padtest") && !hints.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) { out.push(`hint bar covered "${s.textContent}"`); break; }
  }
  const view = content.getBoundingClientRect();
  const focused = content.contains(document.activeElement) ? (document.activeElement as HTMLElement) : focusables()[0];
  for (const m of document.getElementById("bsheet") || document.querySelector(".dlg") ? [] : [focused, ...content.querySelectorAll<HTMLElement>("[data-main]")]) {
    const q = m?.getBoundingClientRect();
    if (q?.height && (q.top < view.top - 1 || q.bottom > view.bottom + 1)) out.push(`main element out of view "${((m.textContent ?? "").trim() || (m as HTMLInputElement).value || (m as HTMLInputElement).placeholder || m.tagName).slice(0, 30)}"`);
  }
  // W31 #17: the hint bar's order (main · others · Back or Close · Tabs), its verbs, and "+" in every key combination.
  const VERBS = new Set([...tokens.hintBar.verbs, ...tokens.windows.hintVerbs]);
  const shown = [...hints.querySelectorAll<HTMLElement>(":scope > span")].filter((s) => s.offsetParent);
  const rank = (s: HTMLElement) => ({ A: 0, B: 2, tabs: 3 } as Record<string, number>)[s.dataset.k ?? ""] ?? 1;
  if (shown.some((s, i) => i && rank(s) < rank(shown[i - 1]))) out.push(`hint bar out of order "${hints.textContent}"`);
  for (const s of shown) {
    const w = (s.lastChild?.textContent ?? "").trim();
    if (!VERBS.has(w) && !w.startsWith("Hold to ") && !w.startsWith("Tabs") && w !== "Sections" && !document.querySelector(".dlg")) out.push(`hint verb not in the list "${w}"`);
    if (s.querySelectorAll(".kc").length > 1 && !s.querySelector(".plus") && !/^[←→↑↓]+/.test(s.textContent ?? "")) // two arrows are a choice
      out.push(`key combination without + "${s.textContent}"`);
  }
  const da = document.querySelector<HTMLElement>(".dlg .da")?.getBoundingClientRect();
  if (da && (da.top < 0 || da.bottom > innerHeight)) out.push("dialog buttons out of view");
  const cut = (el: Element) => el.scrollWidth > el.clientWidth + 1;
  content.querySelectorAll(".title").forEach((el) => { if (cut(el)) out.push(`name cut "${el.textContent}"`); });
  // W23 §3: a hint is one line, or up to two from Text size 150 % (cutting it would hide the words enlarged to be read).
  const ts = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1, most = ts >= 1.5 ? 2 : 1;
  content.querySelectorAll(".hint").forEach((el) => { if (el.getClientRects().length && (el as HTMLElement).offsetHeight > parseFloat(getComputedStyle(el).lineHeight || "0") * (most + 0.5)) out.push(`hint on ${most + 1}+ lines "${el.textContent?.slice(0, 40)}…"`); });
  content.querySelectorAll(".who").forEach((el) => { const f = el.firstElementChild, c = el.closest(".card"); if (f && c && f.getBoundingClientRect().left < c.getBoundingClientRect().left) out.push(`badges stick out "${el.parentElement?.textContent?.slice(0, 30)}"`); });
  // Rule: badges in a hint keep 3 px clear of the title above.
  content.querySelectorAll(".hint .hold, .hint .bd").forEach((b) => { const t = b.closest(".words")?.querySelector(".title"); if (t && b.getBoundingClientRect().top - t.getBoundingClientRect().bottom < 3) out.push(`badge touches the line above "${t.textContent}"`); });
  // Rule (Emre, 6 Dec: "always takes spaces and sizing and framing correctly"): words keep 8 px clear of their row's
  // edges (the dividers), and in a card every row that starts with words starts them on the same edge.
  content.querySelectorAll(".row").forEach((row) => { const r = row.getBoundingClientRect(); if (!r.height) return; for (const t of row.querySelectorAll(".title, .hint, li")) { const q = t.getBoundingClientRect(); if (q.height && ((!row.matches(".howto") && q.top - r.top < 8) || r.bottom - q.bottom < 8)) { out.push(`text too close to the row's edge "${t.textContent?.slice(0, 30)}"`); break; } } });
  content.querySelectorAll(".card").forEach((c) => { const lefts = [...c.querySelectorAll(":scope > .row")].map((r) => r.firstElementChild).filter((e) => e && (e.matches(".words") || e.tagName === "OL") && (e as HTMLElement).offsetParent).map((e) => Math.round(e!.getBoundingClientRect().left + (e!.tagName === "OL" ? parseFloat(getComputedStyle(e!).paddingLeft) * (parseFloat(getComputedStyle(document.documentElement).zoom) || 1) : 0))); if (lefts.some((l) => Math.abs(l - lefts[0]) > 1)) out.push(`text not lined up in a card "${c.querySelector(".title")?.textContent?.slice(0, 30)}"`); });
  content.querySelectorAll(".row, .line").forEach((el) => { if (cut(el)) out.push(`row overflows "${el.textContent?.slice(0, 30)}" (${el.scrollWidth} > ${el.clientWidth}; ${[...el.querySelectorAll("*")].filter((k) => k.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).map((k) => k.className || k.tagName).slice(0, 3).join(", ")})`); });
  // Rule: a one-line name sits on its badge's centre line (at large text it once rode 6 px high).
  content.querySelectorAll<HTMLElement>(".line").forEach((l) => {
    const w = l.querySelector(":scope > .who"), j = l.querySelector(":scope > .job");
    const below = (c: Element) => c !== w && c !== j && !!(c as HTMLElement).offsetWidth && !!j && c.getBoundingClientRect().top >= j.getBoundingClientRect().bottom - 2;
    const alone = ![...l.children].some(below); // a second line under the name (W23 "Same as", Give it a job) makes a two-line block: centred as one
    if (!w || !j || !alone || j.getClientRects().length !== 1 || j.getBoundingClientRect().height > parseFloat(getComputedStyle(j).fontSize) * 1.8) return;
    const a = w.getBoundingClientRect(), b = j.getBoundingClientRect();
    if (b.top >= a.bottom - 1) return; // stacked: a wide badge (a HOLD capsule at big text in a small window) sits above its name
    if (Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) > 1.5) out.push(`name off its badge's centre "${j.textContent?.slice(0, 30)}" (${((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2).toFixed(1)} px, badge ${a.height.toFixed(0)} tall, name ${b.height.toFixed(0)})`);
  });
  // Rule: nothing grows out of its card (a clashing class once made a pill fill the window, 4 Dec).
  content.querySelectorAll(".card").forEach((c) => { const r = c.getBoundingClientRect(); for (const k of c.querySelectorAll("*")) { const q = k.getBoundingClientRect(); if (q.width && (q.left < r.left - 1 || q.right > r.right + 1 || q.top < r.top - 1 || q.bottom > r.bottom + 1)) { out.push(`spills out of its card "${(k.textContent ?? k.className).slice(0, 30)}"`); break; } } });
  // W31 #7: the list column starts on the same x on every view (one window size and text size per run).
  const pg = content.querySelector<HTMLElement>(".page");
  if (pg && !document.body.classList.contains("setup")) {
    const x = pg.getBoundingClientRect().left;
    const key = `${innerWidth}x${innerHeight} ${getComputedStyle(document.documentElement).getPropertyValue("--ts")}`;
    edgeX[key] ??= x;
    if (Math.abs(x - edgeX[key]) > 0.5) out.push(`list column starts at ${x.toFixed(1)}, not ${edgeX[key].toFixed(1)}`);
  }
  // W31 #6: no stale "Move onto a button", and the button page / picker never leave the side column empty.
  if (content.textContent?.includes("Move onto a button")) out.push(`stale "Move onto a button" sentence`);
  if (onButtons() && two() && remap.sidePicture() !== null && !content.querySelector("#preview")?.children.length) out.push("side column empty");
  // W31-2A: "Give it a job" lives only in the hint bar.
  if (content.textContent?.includes("Give it a job")) out.push(`"Give it a job" inside the page`);
  // W31 #8: in every card, each row's first mark sits at card edge + 20 (4 inset + 16 padding).
  const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  for (const r of content.querySelectorAll<HTMLElement>(".card:not(.combo) > .row:not(.btn):not(.howto), .card > .line, .row.tryit")) { // steps: on their panel (#23)
    const card = r.classList.contains("tryit") ? r : r.parentElement!, f = [...r.children].find((c) => c.getBoundingClientRect().width) as HTMLElement | undefined;
    if (!f || !r.offsetParent) continue;
    const d = (f.getBoundingClientRect().left - card.getBoundingClientRect().left) / zoom;
    if (Math.abs(d - 20) > 0.5) { out.push(`row starts ${d.toFixed(1)} in from its card, not 20 "${(r.textContent ?? "").trim().slice(0, 24)}"`); break; }
  }
  // W31 #9, W39: on Help every row title starts on one x in each of its two columns.
  if (TABS[tab].name === "Help" && !link.sheet && !document.body.classList.contains("snug")) { // W23: small windows and big text have their own column
    const xs = [...new Set([...content.querySelectorAll<HTMLElement>(".line:not(.stack) > .job")].filter((j) => j.offsetParent).map((j) => Math.round(j.getBoundingClientRect().left * 2) / 2))];
    if (xs.length > 2) out.push(`Help titles start on ${xs.length} edges (${xs.join(", ")})`);
  }
  // W31 #27: two weights, 400 and 600; 700 only in badges and HOLD.
  for (const e of content.querySelectorAll<HTMLElement>("*")) {
    if (e.closest(".bd, .hold, svg") || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
    const w = getComputedStyle(e).fontWeight;
    if (w !== "400" && w !== "600") { out.push(`weight ${w} "${(e.textContent ?? "").trim().slice(0, 24)}"`); break; }
  }
  // W31 #4: no badge under 20 × text size, no badge letter under 10 px (pictures are at text size 1 and scale as a whole).
  const tsNow = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1;
  for (const b of document.querySelectorAll<HTMLElement>(".bd, .hold")) {
    if (b.closest(".pv-st") || !b.offsetParent || (b.classList.contains("bd") && b.parentElement?.closest(".hold"))) continue;
    const h = b.getBoundingClientRect().height, say = (b.textContent ?? "").trim().slice(0, 12) || b.className;
    if (h < 20 * tsNow - 0.5) { out.push(`badge under 20 px "${say}" (${h.toFixed(1)})`); break; }
    const letter = b.querySelector<HTMLElement>(":scope > span:not(.tail), :scope > .w");
    if (letter && parseFloat(getComputedStyle(letter).fontSize) < 9.5) { out.push(`badge letter under 10 px "${say}"`); break; }
  }
  // Rule: every row's preview fits its card and its words never overlap (a picture clips its own drawing).
  const was = document.activeElement as HTMLElement | null;
  for (const row of content.querySelectorAll<HTMLElement>(".page [data-i]")) {
    if (row.tabIndex < 0 || !row.offsetParent) continue;
    row.focus({ preventScroll: true });
    preview();
    const card = content.querySelector(".pv-card");
    if (!card) continue;
    pv.still(card); // measured at the picture's still moment, as motion-off shows it
    // One controller at a time, also while a button is pressed (Emre, 27 Dec 2026: a press drew the big picture inside
    // the small moving one). A lit copy lies exactly on its resting one, so it counts as the same.
    const drawn = () => [...new Set([...card.querySelectorAll("svg")].filter((e) => e.querySelector(":scope > .guide")).map((e) => { const q = e.getBoundingClientRect(); return [q.x, q.y, q.width].map(Math.round).join(" "); }))];
    const rest = drawn().join(" | ");
    if (TABS[tab].name === "Controller") padPress("A");
    const pressed = drawn();
    if (pressed.length > 1 || pressed.join(" | ") !== rest) out.push(`${pressed.length} controllers in the picture, or it moved on a press "${row.dataset.i} ${row.textContent?.trim().slice(0, 24)}"`);
    clearTimeout(padTimer); padLit = []; drawPad();
    for (const b of pv.offRule(card)) out.push(`preview animates more than transform and opacity "${b}"`);
    const r = card.getBoundingClientRect(), say = (row.querySelector(".title")?.textContent ?? row.dataset.i ?? "").slice(0, 30);
    const all = [...card.querySelectorAll("*")];
    if (all.some((e) => { if (e.closest("svg") && e.tagName !== "svg") return false; const q = e.getBoundingClientRect(); return q.width && (q.left < r.left - 1 || q.right > r.right + 1 || q.bottom > r.bottom + 1); })) out.push(`preview spills "${say}"`);
    // Words as drawn: each line of a wrapped phrase on its own, and nothing faded out at the still moment.
    const shown = (e: Element) => { for (let x: Element | null = e; x && x !== card; x = x.parentElement) if (getComputedStyle(x).opacity === "0") return false; return true; };
    const words = all.filter((e) => !e.closest(".pv-dup") && !e.children.length && e.textContent?.trim() && shown(e)).map((e) => [...e.getClientRects()]);
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    if (words.some((A, i) => words.slice(i + 1).some((B) => A.some((a) => B.some((b) => hit(a, b)))))) out.push(`preview words overlap "${say}"`);
    // A dot riding a line (offset-path) has its centre on the line (fill-box once hung it from its corner, 8 Dec 2026).
    for (const e of card.querySelectorAll<SVGGraphicsElement>("svg *")) {
      const cs = getComputedStyle(e), d = cs.offsetPath.match(/path\("([^"]+)"\)/)?.[1];
      const svg = e.ownerSVGElement, m = svg?.getScreenCTM();
      if (!d || !svg || !m) continue;
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", d); svg.append(p);
      const at = p.getPointAtLength(p.getTotalLength() * (parseFloat(cs.offsetDistance) || 0) / 100); p.remove();
      const want = new DOMPoint(at.x, at.y).matrixTransform(m), q = e.getBoundingClientRect(), off = Math.hypot((q.left + q.right) / 2 - want.x, (q.top + q.bottom) / 2 - want.y);
      if (q.width && off > 1 * m.a) out.push(`preview dot ${(off / m.a).toFixed(1)} off its line "${say}"`);
    }
    // Badges in a picture sit in foreignObjects, which clip: every badge, capsule and word fully inside its own.
    for (const f of card.querySelectorAll("foreignObject")) {
      const q = f.getBoundingClientRect();
      const bad = [...f.querySelectorAll(".bd, .hold, .pv-q, .pv-w, .acts")].find((e) => { const z = e.getBoundingClientRect(); return z.width && (z.left < q.left - 0.5 || z.right > q.right + 0.5 || z.top < q.top - 0.5 || z.bottom > q.bottom + 0.5); });
      if (bad) { out.push(`preview badge clipped "${say}" (${(bad.textContent ?? "").trim().slice(0, 20) || bad.className})`); break; }
    }
    // A keyboard on a drawn screen lies fully inside that screen (Emre, 27 Dec 2026: it stood over the handheld's top edge).
    const screens = [...card.querySelectorAll("[data-screen]")].map((e) => e.getBoundingClientRect());
    for (const k of screens.length ? card.querySelectorAll("[data-kb]") : []) {
      const q = k.getBoundingClientRect();
      if (!screens.some((z) => q.left >= z.left - 0.5 && q.right <= z.right + 0.5 && q.top >= z.top - 0.5 && q.bottom <= z.bottom + 0.5)) out.push(`keyboard not inside its screen "${say}"`);
    }
    // Words drawn in a box (a tile, a pill, a panel) stay inside it, 4 px clear of its sides: the box is the smallest
    // drawn rect holding the word's start (Vibration's "Each window you step through" ran out of its tile, 6 Dec 2026).
    // Measured in the picture's own units (viewBox), never the screen's: XL's root zoom skews foreignObject client rects.
    const num = (e: Element, a: string) => parseFloat(e.getAttribute(a) ?? "");
    const boxes = [...card.querySelectorAll("svg.pv-st rect")].filter((e) => !e.closest("foreignObject, .bd, svg[data-kit], svg[data-mini]"))
      .map((e) => new DOMRect(num(e, "x"), num(e, "y"), num(e, "width"), num(e, "height"))).filter((q) => q.width > 30 && q.height > 14);
    const units = (e: Element): DOMRect[] => {
      if (e instanceof SVGTextElement) { const b = e.getBBox(); return [new DOMRect(b.x, b.y, b.width, b.height)]; }
      const f = e.closest("foreignObject"), d = f?.firstElementChild as HTMLElement | null;
      if (!f || !d) return [];
      const o = d.getBoundingClientRect(), k = d.offsetWidth / o.width, r = document.createRange();
      r.selectNodeContents(e);
      return [...r.getClientRects()].map((w) => new DOMRect(num(f, "x") + (w.left - o.left) * k, num(f, "y") + (w.top - o.top) * k, w.width * k, w.height * k));
    };
    for (const e of all) {
      if (e.closest(".pv-dup, .bd, .hold, .acts, svg[data-kit], svg[data-mini]") || e.children.length || !e.textContent?.trim() || !shown(e)) continue;
      const out1 = units(e).find((w) => {
        const y = (w.top + w.bottom) / 2, x = w.left + 1;
        const box = boxes.filter((q) => q.left <= x && x <= q.right && q.top <= y && y <= q.bottom).sort((p, q) => p.width * p.height - q.width * q.height)[0];
        return box && (w.right > box.right - 4 || w.left < box.left + 4 || w.top < box.top || w.bottom > box.bottom);
      });
      if (out1) { out.push(`preview words leave their box "${say}" (${e.textContent.trim().slice(0, 24)})`); break; }
    }
    // W31 #22, #13: building blocks (no blank tile or key), the 24 margin, the group centred, no square status marks.
    out.push(...pv.previewCheck(card.parentElement ?? card).map((x) => `${x} "${say}"`));
  }
  // Put the focus back as found: with nothing focused before, the loop's last row stayed lit off screen (W34 pack).
  if (was && was !== document.body) was.focus({ preventScroll: true }); else (document.activeElement as HTMLElement | null)?.blur();
  preview();
  const pc = content.querySelector(".pv-card");
  if (pc) { pc.getAnimations().forEach((a) => a.finish()); pv.still(pc); } // the picture is taken next: no half faded preview, the still moment
  out.push(...kmap.check(), ...kmap.checkCentred()); // W28 §7
  // Every controller picture at least 260 px wide (W30): the kit's strokes are a fixed width, so smaller looks crowded.
  const zz = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  // A slider's circle sits on its line, its middle where the value is (Emre, 27 Dec 2026: it was 2 px high and left).
  document.querySelectorAll<HTMLElement>(".track").forEach((k) => {
    const r = k.getBoundingClientRect(), n = k.querySelector<HTMLElement>(".knob"), q = n?.getBoundingClientRect(); if (!n || !q || !r.width) return;
    const dy = q.top + q.height / 2 - r.top - r.height / 2, dx = q.left + q.width / 2 - r.left - r.width * parseFloat(n.style.left) / 100;
    if (Math.abs(dy) > 0.5 || Math.abs(dx) > 0.5) out.push(`slider circle off its line by ${dx.toFixed(1)}, ${dy.toFixed(1)} px`);
  });
  // Every key in a theme's small example can be told from what's behind it (27 Dec 2026, OLED): its fill or its line, 3 to 1.
  document.querySelectorAll<HTMLElement>(".opt.theme .tkeys").forEach((v) => {
    const hex = (c: string) => "#" + c.match(/\d+/g)!.slice(0, 3).map((n) => (+n).toString(16).padStart(2, "0")).join(""), bg = hex(getComputedStyle(v).backgroundColor), lines = v.classList.contains("lines");
    const k = v.querySelector("i")!, seen = contrast(lines ? getComputedStyle(v).getPropertyValue("--line").trim() : hex(getComputedStyle(k).backgroundColor), bg), light = contrast(bg, THEME.graphite.bg) > 7;
    if (seen < (light ? 1.7 : tokens.color.contrast.marks - 0.05)) out.push(`theme example hard to see: ${seen.toFixed(2)} to 1 "${v.closest(".opt")?.getAttribute("aria-label")}"`); // Light: white on grey, as it is
    const a = v.getBoundingClientRect(), b = k.getBoundingClientRect(); if (Math.abs(b.left - a.left - (b.top - a.top)) > 0.5) out.push("theme example's corner uneven");
  });
  document.querySelectorAll(".kmini > svg, .su-kit > svg, .kpic > svg, .kdim > svg, svg[data-kit]").forEach((k) => { const w = k.getBoundingClientRect().width / zz; if (w && w < 259) out.push(`controller picture ${Math.round(w)} px`); });
  // W32 follow-up 2: a lit part is always full strength, even on the 45 % picture with no controller (the base under its
  // masked full copy is the only lit shape allowed to be dimmed). Old pictures fading out don't count.
  const acc = accent.toLowerCase();
  for (const e of document.querySelectorAll<SVGElement>(".kpic svg [fill], .kmini svg [fill], .kside svg [fill]")) {
    if (e.getAttribute("fill")!.toLowerCase() !== acc || e.closest(".going, .kdim > svg")) continue;
    let o = 1;
    for (let n: Element | null = e; n && n !== document.body; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
    if (o < 0.99) { out.push(`lit part at ${Math.round(o * 100)} %`); break; }
  }
  // W33: the map's card. Its group centred within 4 both ways and inside it; beside the list its top on the list's first
  // card's top (±0), its header on the first section header's baseline where that header sits right above that card,
  // and the window's right margin never under the page's left margin.
  const kc = content.querySelector<HTMLElement>(".kcard"), gr = kc?.offsetParent ? kmap.groupRect() : null;
  if (kc && gr) {
    const c0 = kc.getBoundingClientRect(), pick = kc.querySelector(".seg")?.getBoundingClientRect().bottom ?? c0.top, c = new DOMRect(c0.left, pick, c0.width, c0.bottom - pick); // Help: under its picker
    if (Math.abs(gr.left + gr.width / 2 - (c.left + c.width / 2)) > 4 || Math.abs(gr.top + gr.height / 2 - (c.top + c.height / 2)) > 4) out.push(`map not centred in its card (${Math.round(gr.left - c.left)} / ${Math.round(c.right - gr.right)} across, ${Math.round(gr.top - c.top)} / ${Math.round(c.bottom - gr.bottom)} down)`);
    if (gr.left < c.left - 0.5 || gr.right > c.right + 0.5 || gr.top < c.top - 0.5 || gr.bottom > c.bottom + 0.5) out.push("map leaves its card");
    const aside = kc.closest<HTMLElement>("#preview"), first = content.querySelector<HTMLElement>(".page .card, .page .btns, .page .tryit");
    if (aside && first) {
      aside.style.position = "static";
      const dt = first.getBoundingClientRect().top - kc.getBoundingClientRect().top, h = aside.querySelector("h2"), fh = first.previousElementSibling;
      if (Math.abs(dt) > 0.5) out.push(`map card ${Math.round(dt)} px off the list's first card`);
      if (h && !h.classList.contains("none") && fh?.tagName === "H2" && Math.abs(h.getBoundingClientRect().bottom - fh.getBoundingClientRect().bottom) > 0.5) out.push("map header off the first section header's line");
      aside.style.position = "";
      const bar = hints.getBoundingClientRect(), page = content.querySelector(".page")!.getBoundingClientRect();
      if (bar.right - c.right < page.left - bar.left - 0.5) out.push(`right margin ${Math.round(bar.right - c.right)} under the left ${Math.round(page.left - bar.left)}`);
    }
  }
  // W31 #23: steps sit on their inset panel, 12 inside its edge.
  for (const ol of content.querySelectorAll<HTMLElement>(".row.howto ol")) {
    const li = ol.querySelector("li");
    if (getComputedStyle(ol).backgroundColor === "rgba(0, 0, 0, 0)" || (li && Math.abs((li.getBoundingClientRect().left - ol.getBoundingClientRect().left) / zoom - tokens.space[3]) > 0.5)) { out.push("steps not on their inset panel"); break; }
  }
  // The hint bar always says something (first run's went blank under 560 tall: no data-keep, W34 pack).
  if (![...document.querySelectorAll<HTMLElement>("#hints > span")].some((s) => s.offsetWidth)) out.push("hint bar empty");
  // Nothing on the drawing: first run's card stays under its picture (560 x 440 laid it on top, W34 pack).
  const suKit = document.querySelector(".su-kit")?.getBoundingClientRect(), suFoot = document.querySelector(".su-foot")?.getBoundingClientRect();
  if (suKit?.height && suFoot && suKit.bottom > suFoot.top + 0.5) out.push("first-run card on the picture");
  // W31 #18: after every move the focused element's ring shows whole: clear of the tab bar's and the hint bar's fades.
  const fe = content.contains(document.activeElement) && !document.querySelector(".dlg") ? (document.activeElement as HTMLElement) : null;
  if (fe && fe !== content && content.scrollHeight > content.clientHeight + 1) {
    const q = fe.getBoundingClientRect(), v = content.getBoundingClientRect(), ring = 3 * zoom;
    const fade = (p: string) => parseFloat(getComputedStyle(content, p).height) * zoom;
    if (q.height < v.height - 64 && ((content.classList.contains("more-up") && q.top - ring < v.top + fade("::before") - 0.5) || (content.classList.contains("more-down") && q.bottom + ring > v.bottom - fade("::after") + 0.5))) out.push(`focus ring under a fade "${(fe.textContent ?? "").trim().slice(0, 30)}"`);
  }
  // W31 #19: a section header never equals the title of its only row.
  for (const h of content.querySelectorAll<HTMLElement>("h2")) {
    const card = h.nextElementSibling, rows = card?.matches(".card") ? card.querySelectorAll(":scope > .row .title") : [];
    if (rows.length === 1 && rows[0].textContent?.trim() === h.textContent?.trim()) out.push(`header repeats its only row "${h.textContent}"`);
  }
  // W31 #21: a chevron only on rows that open something (never on a sheet's own buttons).
  if (content.querySelector(".row.btn .chev")) out.push("chevron on a button");
  // W31 #25: the chrome (tab bar + hint bar) takes 30 % or less of the window's height.
  const chrome = tabsEl.getBoundingClientRect().height + hints.getBoundingClientRect().height;
  if (!document.body.classList.contains("setup") && chrome > innerHeight * 0.3 + 0.5) out.push(`chrome ${Math.round(chrome / innerHeight * 100)} % of the window`);
  // W31 #20: every label, title and sentence starts with a capital (badges and keycaps aside).
  for (const e of content.querySelectorAll<HTMLElement>("h1, h2, h3, .title, .hint, .su-say, .status, li, .chip, .pill, .knote, .kbub .nm, .klbl .nm")) {
    const t = (e.textContent ?? "").trim();
    if (e.offsetParent && /^[a-z]/.test(t)) { out.push(`starts in lower case "${t.slice(0, 30)}"`); break; }
  }
  // W31 #12: your colour as a fill only for focus, selection and "on" (never decoration).
  for (const e of content.querySelectorAll<HTMLElement>("*")) {
    if (!e.offsetParent || e.closest("svg, .bd, .hold, .pv-st, .tkeys") || getComputedStyle(e).backgroundColor !== accentRgb) continue;
    // Allowed: focus, selection, on, a primary button, the fitting's key (lit), and dots and carets (marks, not fills).
    if (e.matches(":focus, :focus-within, .on, .sel, .now, .tile, .cd, [aria-selected=true], [aria-checked=true], [aria-pressed=true], .fill, .knob, .cta, .primary, #key, .drain i") || e.getBoundingClientRect().width <= 12 * zoom) continue;
    out.push(`your colour as decoration "${((e.textContent ?? "").trim() || e.className || e.tagName).slice(0, 30)}"`); break;
  }
  // W31 #15, #16, #24 on the Buttons views (remap.ts).
  if (onButtons() && !document.getElementById("bsheet")) out.push(...remap.emptyWordCheck(), ...remap.buttonWordCheck(), ...(remap.onPicker() ? remap.endIconCheck() : []));
  out.push(...signsPlaced());
  const pt = document.getElementById("padtest");
  if (pt) {
    const seen = [...pt.querySelectorAll<HTMLElement>("[data-t], button")].filter((s) => { const q = s.getBoundingClientRect(); return q.width > 0 && q.left >= 0 && q.top >= 0 && q.right <= innerWidth && q.bottom <= innerHeight; });
    if (seen.length !== PARTS + 1) out.push(`button test shows ${seen.length - 1} of ${PARTS} buttons`);
  }
  if (cut(content)) out.push("page wider than window");
  if (cut(tabsEl)) out.push("tabs don't fit");
  if (tabsEl.classList.contains("folded") && (tabpill.scrollWidth > tabpill.clientWidth + 1 || tabpill.getBoundingClientRect().height > parseFloat(getComputedStyle(tabpill).fontSize) * 3.2)) out.push("tab pill doesn't fit on one line");
  const tops = new Set([...hints.children].filter((s) => (s as HTMLElement).offsetParent).map((s) => (s as HTMLElement).offsetTop));
  if (tops.size > 1 || !hintsFit()) out.push("hint bar doesn't fit");
  return out;
}
let checking = 0, badgesChecked = false;
/// Check views focus a row the way a person reaches it (move(): focus, then scrolled into view), never focus alone.
const land = (el: HTMLElement | null) => { el?.focus({ preventScroll: true }); el?.scrollIntoView({ block: "nearest" }); };
let motionDone = Promise.resolve();
async function checkRun() {
  const run = ++checking;
  setup.stop();
  remap.startCheck();
  if (!badgesChecked && tauri) { const w = await remap.selfTest(); await invoke("settings_check", { report: `${state.check} buttons write path: ${w.length ? w.join("; ") : "ok"}` }); }
  if (!badgesChecked) { badgesChecked = true; const b = await badgeCheck(); await invoke("settings_check", { report: `${state.check} badges: ${b.length ? b.join("; ") : "ok"}` }); }
  link.sheet = null;
  link.device = "";
  const typing = TABS.findIndex((t) => t.name === "Typing");
  // Every tab (Buttons and Help with a button line focused, so the preview shows it), then every linking state (W19 C2).
  const views: [string, () => void][] = [
    ...TABS.map((t, i): [string, () => void] => [t.name, () => { showTab(i); land(content.querySelector<HTMLElement>(".line")); }]),
    ["Games map", () => { showTab(TABS.findIndex((t) => t.name === "Games")); land(content.querySelector<HTMLElement>("[data-i=standin]")); }],
    ["Buttons Hold RT", () => { showTab(TABS.findIndex((t) => t.name === "Buttons")); remap.act(content.querySelector<HTMLElement>("[data-i=sub]")!, "right"); land(content.querySelector<HTMLElement>(".line")); }],
    ...remap.views.map(([n, f]): [string, () => void] => [n, () => { { const to = n.startsWith("Game") || n === "Buttons stand-in" ? "Games" : "Buttons"; if (TABS[tab].name !== to) showTab(TABS.findIndex((t) => t.name === to)); } f(); }]),
    ["Buttons map lit", () => { showTab(TABS.findIndex((t) => t.name === "Buttons")); const r = kmap.rowOf("Menu"); const row = r ? content.querySelector<HTMLElement>(`[data-i="${r}"]`) : null; row?.scrollIntoView({ block: "center" }); row?.focus({ preventScroll: true }); }],
    ["Help map RT held", () => { showTab(TABS.findIndex((t) => t.name === "Help")); const row = content.querySelector<HTMLElement>('[data-i^="pointer-rt:"]'); row?.scrollIntoView({ block: "center" }); row?.focus({ preventScroll: true }); }],
    ["Controller picture", () => { showTab(TABS.findIndex((t) => t.name === "Controller")); content.scrollTop = 0; content.focus({ preventScroll: true }); preview(true); }],
    ["Button test", () => { showTab(TABS.findIndex((t) => t.name === "Controller")); test(true); testNow({ held: ["LT", "Xbox", "L3", "A", "Left"], l: [0, 0], r: [0, 0] }); for (const [b, ms] of [["LT", 200], ["L3", 1400], ["Left", 300], ["A", 12300]] as [string, number][]) downAt.set(b, performance.now() - ms); testNow({ held: ["Xbox", "RightStick", "RB"], l: [-0.3, 0], r: [0.7, 0.7] }); downAt.set("RB", performance.now() - 1200); drawTest(); }],
    ["Help pointers", () => { openPointer = true; showTab(TABS.findIndex((t) => t.name === "Help")); land(focusables().find((r) => r.textContent?.includes("Custom mouse pointers")) ?? null); openPointer = false; }],
    ["Other programs open", () => {
      conflicts = [
        { id: "joyxoff", name: "JoyXoff", on: true, fix: "", undo: false },
        { id: "steam-desktop", name: "Steam also moves the mouse", on: true, fix: "open", undo: false },
        { id: "gamebar-guide", name: "Game Bar on the Xbox button", on: false, fix: "switch", undo: true },
      ];
      openOther = "steam-desktop"; showTab(TABS.findIndex((t) => t.name === "Controller"));
      const open = content.querySelector<HTMLElement>("[aria-expanded=true]"); open?.focus({ preventScroll: true }); open?.scrollIntoView({ block: "start" });
    }],
    ["Other programs open short", () => { openOther = "joyxoff"; render(); const open = content.querySelector<HTMLElement>("[aria-expanded=true]"); open?.focus({ preventScroll: true }); open?.scrollIntoView({ block: "start" }); }],
    ["Link intro", () => { openOther = null; conflicts = null; openSheet("intro"); }],
    ["Link waiting", () => { newCode(); link.since -= 90_000; openSheet("waiting"); }],
    ["Link typing", () => { link.typed = 4; openSheet("typing"); }],
    ["Link ran out", () => { link.typed = 0; openSheet("ranout"); }],
    ["Link linked", () => openSheet("linked")],
    ["Typing linked", () => { link.sheet = null; link.device = HANDHELD; link.reach = true; state.settings["link-clipboard"] = true; showTab(typing); land(focusables().find((r) => r.textContent?.includes(HANDHELD)) ?? null); }],
    ["Typing out of reach", () => { link.reach = false; render(); land(focusables().find((r) => r.textContent?.includes(HANDHELD)) ?? null); }],
    // Every badge at every size, as the page really draws them, in 112 px cells from the window's corner:
    // tools/w18-check/badge-centre.ps1 measures each one's ink against its edge in the picture (device px).
    ["Badge sheet", () => {
      const el = document.createElement("div");
      el.id = "bsheet";
      el.style.cssText = `position:fixed;left:0;top:0;z-index:99;background:var(--c-bg);display:grid;grid-template-columns:repeat(${BADGE_SHEET[1].length},calc(var(--sp-16) * 1.75));grid-auto-rows:calc(var(--sp-16) * 1.75)`;
      el.innerHTML = BADGE_SHEET[0].flatMap((z) => BADGE_SHEET[1].map((n) => `<div style="display:flex;align-items:center;justify-content:center">${bd(n, z)}</div>`)).join("");
      document.body.append(el);
    }],
    // HOLD capsules, as lines draw them (16 in text, 20 in rows): badge-centre.ps1 -Sheet Holdsheet measures both ends.
    ["Hold sheet", () => {
      const el = document.createElement("div");
      el.id = "bsheet";
      el.style.cssText = `position:fixed;left:0;top:0;z-index:99;background:var(--c-bg);display:grid;grid-template-columns:repeat(${HOLD_SHEET[1].length},calc(var(--sp-16) * 3.75));grid-auto-rows:calc(var(--sp-16) * 1.75)`;
      el.innerHTML = HOLD_SHEET[0].flatMap((z) => HOLD_SHEET[1].map((n) => `<div style="display:flex;align-items:center;justify-content:center">${badgeLine(n, z)}</div>`)).join("");
      document.body.append(el);
    }],
    // First run, every step (W32 pack: first run at every size).
    ...setup.ALL.map((st): [string, () => void] => [`First run ${setup.STEP_NAMES[st]}`, () => { document.getElementById("bsheet")?.remove(); setup.checkAt(setupCtx, st); }]),
  ];
  // A resize restarts the run (the window grows to its smallest at big text); an older run's motion checks finish
  // first, or its presses land in the middle of this run's (a View flash once cut the left stick's short).
  await motionDone;
  if (run !== checking) return;
  let done = () => {};
  motionDone = new Promise((r) => (done = r));
  const tm = await tabMotion();
  if (run !== checking) return done();
  const was = tab;
  showTab(TABS.findIndex((t) => t.name === "Buttons"));
  tm.push(...(await remap.foldMotion()).map((x) => `More fold: ${x}`));
  await sleep(300);
  for (const b of ["L3", "View"]) if (run === checking) tm.push(...(await kmap.pressCheck(b)).map((x) => `Map press ${b}: ${x}`));
  tm.push(...remap.toastCheck().map((x) => `Toast: ${x}`));
  showTab(was);
  done();
  if (run !== checking) return;
  await invoke("settings_check", { report: `${state.check} ${innerWidth}x${innerHeight} ts${getComputedStyle(document.documentElement).getPropertyValue("--ts").trim()} dpr${devicePixelRatio} Tab change, fold and map press motion: ${tm.length ? tm.join("; ") : "ok"}` });
  // W33 follow-up: the side card has one x and one width on all seven tabs at this window and text size.
  if (two()) {
    const at: string[] = [], none: string[] = [];
    for (let i = 0; i < TABS.length && run === checking; i++) {
      showTab(i); land(content.querySelector<HTMLElement>(".line"));
      await sleep(300); // the page slide is done
      const c = content.querySelector<HTMLElement>("#preview > .pv-card, #preview > .kcard");
      if (!c) { if (TABS[i].name !== "Help") none.push(TABS[i].name); continue; } // W39: Help has its map on top instead
      const r = c.getBoundingClientRect();
      at.push(`${TABS[i].name} ${r.left.toFixed(1)} + ${r.width.toFixed(1)}`);
    }
    if (run !== checking) return;
    const one = new Set(at.map((x) => x.split(" ").slice(-3).join(" "))).size <= 1;
    await invoke("settings_check", { report: `${state.check} ${innerWidth}x${innerHeight} ts${getComputedStyle(document.documentElement).getPropertyValue("--ts").trim()} dpr${devicePixelRatio} Side card on every tab: ${one && !none.length ? "ok" : [...(none.length ? [`no side card on ${none.join(", ")}`] : []), ...(one ? [] : [at.join("; ")])].join("; ")}` });
    // W33 follow-up 2: which map the side card shows; when quiet, the room one-line labels would need (for the design chat).
    showTab(TABS.findIndex((t) => t.name === "Buttons")); await sleep(300);
    if (run !== checking) return;
    const card = content.querySelector<HTMLElement>("#preview .kcard"), pad = card ? parseFloat(getComputedStyle(card).paddingLeft) : 0;
    await invoke("settings_check", { report: `${state.check} ${innerWidth}x${innerHeight} ts${getComputedStyle(document.documentElement).getPropertyValue("--ts").trim()} dpr${devicePixelRatio} Side map (info): ${kmap.labelsNeed() ? `quiet; one-line labels need ${kmap.labelsNeed()} inside, the card has ${card ? card.clientWidth - 2 * pad : 0}` : kmap.shapeNow() === "beside" ? "labelled" : `${kmap.shapeNow()} (${tsNowOf() >= 1.5 ? "text 150 % and up" : `the card is ${card ? card.clientWidth : 0}, under ${tokens.layout.sideCardMax}`})`}` });
    showTab(was);
  }
  for (const [name, show] of views) {
    if (run !== checking) return;
    document.getElementById("bsheet")?.remove();
    show();
    await sleep(300); // the page slide (160 ms) and crossfade (140 ms) are done
    if (run !== checking) return;
    const p = problems();
    await invoke("settings_check", { report: `${state.check} ${innerWidth}x${innerHeight} ts${getComputedStyle(document.documentElement).getPropertyValue("--ts").trim()} dpr${devicePixelRatio} ${name}: ${p.length ? p.join("; ") : "ok"}` });
    await sleep(500); // time for the check script to take its picture
    // -Full (the design audit pack): a long page is photographed in parts, each 85 % of a window further down.
    for (let k = 2; state.checkFull && !document.getElementById("bsheet") && content.scrollTop + content.clientHeight < content.scrollHeight - 4 && run === checking; k++) {
      content.scrollTop += Math.round(content.clientHeight * 0.85);
      await sleep(300);
      await invoke("settings_check", { report: `${state.check} ${innerWidth}x${innerHeight} ts${getComputedStyle(document.documentElement).getPropertyValue("--ts").trim()} dpr${devicePixelRatio} ${name}, part ${k}: ok` });
      await sleep(500);
    }
  }
  setup.stop();
  // W31 #28 (re-renders every segment, so after the views), then the scratch change put back.
  if (run === checking) {
    showTab(TABS.findIndex((t) => t.name === "Buttons")); await sleep(300);
    const pw = remap.placeWordCheck();
    await invoke("settings_check", { report: `${state.check} ${innerWidth}x${innerHeight} ts${getComputedStyle(document.documentElement).getPropertyValue("--ts").trim()} dpr${devicePixelRatio} Place word for the marks: ${pw.length ? pw.join("; ") : "ok"}` });
    await remap.checkSeed(false);
  }
  if (run === checking) await invoke("settings_check", { report: `${state.check} done` });
  document.getElementById("bsheet")?.remove();
  link.device = "";
  link.sheet = null;
}
/// W32 #2, #3: a tab change, frame by frame. In frames 1–3 the page is at full strength (nothing on the way up from it
/// fades), and every tab label is drawn: the bar's own labels are never the dark ink (dark on the bar is hidden), and
/// the pill's dark copy sits exactly on them.
async function tabMotion(): Promise<string[]> {
  const p: string[] = [], from = tab, dark = getComputedStyle(document.documentElement).getPropertyValue("--ink-dark").trim();
  showTab(tab + 1);
  for (let f = 1; f <= 3; f++) {
    await new Promise(requestAnimationFrame);
    for (let e = content.querySelector<HTMLElement>(".wrap"); e; e = e.parentElement) {
      const o = getComputedStyle(e).opacity;
      if (o !== "1") p.push(`frame ${f}: the page is at ${o} strength`);
    }
    if (tabsEl.classList.contains("folded")) continue;
    const copy = [...tablist.querySelectorAll<HTMLElement>(".ind span")];
    const was = document.createElement("i"); was.style.color = dark; document.body.append(was);
    const darkRgb = getComputedStyle(was).color; was.remove();
    tablist.querySelectorAll<HTMLElement>("button").forEach((b, i) => {
      if (getComputedStyle(b).color === darkRgb) p.push(`frame ${f}: ${b.dataset.name} is dark on the bar`);
      const r = b.getBoundingClientRect(), c = copy[i]?.getBoundingClientRect();
      if (!c || Math.abs(c.left - r.left) > 0.5 || Math.abs(c.width - r.width) > 0.5) p.push(`frame ${f}: the pill's ${b.dataset.name} is off its label`);
    });
  }
  showTab(from);
  return [...new Set(p)];
}
/// The badge sheet's rows (sizes) and columns (names); badge-centre.ps1 reads the same order.
const BADGE_SHEET: [(20 | 24 | 28 | 32)[], string[]] = [[20, 24, 28, 32], ["A", "B", "X", "Y", "View", "Menu", "LB", "RB", "LT", "RT", "Xbox", "Dpad", "LS>ALL", "RS>UD"]];
const HOLD_SHEET: [(20 | 24)[], string[]] = [[20, 24], ["hold:LT", "hold:RT", "hold:View+Menu", "hold:LS+RS"]];
let checkTimer = 0;
// A resize stops the old walk at once (checking++), so no stray report lands after it.
addEventListener("resize", () => { if (state.check) { checking++; clearTimeout(checkTimer); checkTimer = window.setTimeout(checkRun, 500); } });

export {}; // a module: its names stay its own
