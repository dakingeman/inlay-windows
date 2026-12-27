// Inlay's keyboard page: Android Inlay's grid (Layouts.kt, English, Grid layout), tool strip, highlight, accents,
// word suggestions and sounds. Rust sends jobs ("type:down", "move:left", …) from the controller; this page decides
// what they mean for the highlighted key and asks Rust to send the text. Never logs what is typed.

import { bd, setStyle, getStyle } from "./badges";
import { THEME } from "./look";
import { keyboard } from "../design/tokens.json";
import { motion as MOTION, keyboard as KB } from "../design/tokens.json";

type Kind = "char" | "shift" | "layer" | "space" | "enter" | "delete" | "tool" | "word" | "gap";
interface Key { kind: Kind; label: string; w: number; job?: string; tool?: string }
type Rows = Key[][];

interface Tauri { core: { invoke: (cmd: string, args?: object) => Promise<unknown> }; event: { listen: (e: string, f: (ev: { payload: any }) => void) => void } }
const tauri = (window as unknown as { __TAURI__?: Tauri }).__TAURI__;
const invoke = (cmd: string, args?: object) => tauri ? tauri.core.invoke(cmd, args) : Promise.resolve();
// Separate calls can reach Rust out of order (a Backspace landing after the accent meant to replace the letter), so
// everything that types waits for the one before it.
let sending: Promise<unknown> = Promise.resolve();
const send = (cmd: string, args: object) => (sending = sending.then(() => invoke(cmd, args), () => invoke(cmd, args)));
const key = (name: string) => send("press", { key: name });

// ---- Layouts (Layouts.kt, Grid): every key on a 10-column grid, so Up and Down land straight above and below ----
const chars = (s: string): Key[] => [...s].map((c) => ({ kind: "char", label: c, w: 1 }));
const bottom = (layer: string): Key[] => [
  { kind: "layer", label: layer, w: 2, job: "Symbols" },
  { kind: "char", label: ",", w: 1 },
  { kind: "space", label: "", w: 4, job: "Space" },
  { kind: "char", label: ".", w: 1 },
  { kind: "enter", label: "", w: 2, job: "Enter" },
];
const LETTERS: Rows = [
  chars("qwertyuiop"),
  chars("asdfghjkl'"),
  [{ kind: "shift", label: "", w: 1, job: "Shift" }, ...chars("zxcvbnm"), { kind: "delete", label: "", w: 2, job: "Delete" }],
  bottom("?123"),
];
const SYMBOLS: Rows = [
  chars("1234567890"),
  chars("@#$%&-+()/"),
  [...chars("*\"':;!?=£"), { kind: "delete", label: "", w: 1, job: "Delete" }],
  bottom("ABC"),
];

/** The tool strip (Layouts.toolRow, without Settings): while a word is being typed, three word slots take the place of
 *  Cut / Copy / Paste, the first one taken with R3. */
function strip(words: string[]): Key[] {
  // Five equal slots (W17 #11).
  const select: Key = { kind: "tool", label: "Select", w: 2, job: "Select", tool: "select" };
  const history: Key = { kind: "tool", label: "", w: 2, tool: "clipboard" };
  if (words.length) {
    return [select, ...[0, 1, 2].map((i): Key => words[i] !== undefined
      ? { kind: "word", label: words[i], w: 2, job: i === 0 ? "TakeWord" : undefined }
      : { kind: "gap", label: "", w: 2 }), history];
  }
  return [select,
    { kind: "tool", label: "Cut", w: 2, tool: "Cut" },
    { kind: "tool", label: "Copy", w: 2, tool: "Copy" },
    { kind: "tool", label: "Paste", w: 2, tool: "Paste" },
    history];
}

// ---- Geometry (KeyGridView: 4 dp gap, Soft corner 9, tool strip 26, rows of 31; one unit = a tenth of the row) ----
const UNIT = 72, ROW = 31, STRIP = 26, GAP = 4;
const rect = (r: number, row: Key[], c: number) => {
  let x = (10 - row.reduce((a, k) => a + k.w, 0)) / 2;
  for (let i = 0; i < c; i++) x += row[i].w;
  const top = r === 0 ? 0 : STRIP + GAP + (r - 1) * (ROW + GAP);
  return { left: x * UNIT + GAP / 2, top, width: row[c].w * UNIT - GAP, height: r === 0 ? STRIP : ROW };
};

// ---- Sound (Feedback.kt, the pack picked in Settings, played 1:1 at the default volume step 7 = 6 dB under the top) ----
const audio = new AudioContext();
void audio.suspend(); // runs only while the keyboard is open: playing silence costs processor time and can keep a PC awake
const buffers: Record<string, AudioBuffer> = {};
const SOUNDS = ["move", "type", "type1", "type2", "type3", "space", "delete", "on", "off", "lock", "confirm", "back", "select_all"];
let pack = "";
/// One pack in memory at a time; "off" is silent. A pack still loading when another is picked is dropped.
function loadPack(p: string) {
  if (p === pack) return;
  pack = p;
  for (const s of SOUNDS) {
    delete buffers[s];
    if (p !== "off") fetch(`./sounds/${p}_${s}.wav`).then((r) => r.arrayBuffer()).then((b) => audio.decodeAudioData(b)).then((d) => { if (pack === p) buffers[s] = d; }).catch(() => {});
  }
}
loadPack("soft");
const LEVEL = Math.pow(10, (2 * (7 - 10)) / 20);
let lastTake = -1;
function play(name: string, gain = 1) {
  if (name === "type") {
    const takes = ["type", "type1", "type2", "type3"];
    let i = Math.floor(Math.random() * (takes.length - 1));
    if (lastTake >= 0 && i >= lastTake) i++; // never the same take twice, so fast typing never sounds machine-gunned
    lastTake = i;
    name = takes[i];
  }
  const b = buffers[name];
  if (!b) return;
  if (audio.state === "suspended") audio.resume();
  const src = audio.createBufferSource();
  const g = audio.createGain();
  g.gain.value = LEVEL * gain * (1 + (Math.random() * 2 - 1) * 0.05); // ±5 % loudness; pitch never moves
  src.buffer = b;
  src.connect(g).connect(audio.destination);
  src.start();
}

// ---- Words (WordSuggester: most common first; the word must be longer than what's typed; case follows it) ----
let WORDS: string[] = [];
fetch("./words_en.txt").then((r) => r.text()).then((t) => {
  WORDS = t.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}).catch(() => {});
function matchCase(word: string, typed: string) {
  if (typed.length > 1 && typed === typed.toUpperCase() && typed !== typed.toLowerCase()) return word.toUpperCase();
  if (typed[0] !== typed[0].toLowerCase()) return word[0].toUpperCase() + word.slice(1);
  return word;
}
function suggest(typed: string): string[] {
  if (!typed || !/\p{L}/u.test(typed)) return [];
  const low = typed.toLowerCase(), out: string[] = [];
  for (const w of WORDS) {
    if (w.length > low.length && w.startsWith(low)) {
      const s = matchCase(w === "i" || w.startsWith("i'") ? "I" + w.slice(1) : w, typed);
      if (!out.includes(s)) out.push(s);
      if (out.length === 3) break;
    }
  }
  return out;
}

// ---- Accents (Languages.kt Accents, English: no language-first accents) ----
const GROUPS = ["aàáâäãåāąæ", "cçćč", "dďđ", "eéèêëēėęě", "gğġ", "iíìîïīįı", "lłľĺ", "nñńň", "oóòôöõøōőœ", "rřŕ", "sśšşß", "tťţ", "uúùûüūůűų", "yýÿ", "zźżž"];
/** Hold A: the letter just typed first, then its accents. Null when it has none. */
function variants(c: string): string[] | null {
  const upper = c !== c.toLowerCase(), lower = c.toLowerCase();
  const g = GROUPS.find((g) => g.includes(lower));
  if (!g) return null;
  let cycle = [...g];
  if (upper) cycle = cycle.filter((x) => x !== "ß" && x !== "ı");
  const list = [lower, ...cycle.filter((x) => x !== lower)];
  return list.map((x) => upper ? x.toUpperCase() : x);
}
function symbolVariants(c: string): string[] | null {
  const money = "$€£¥¢₹";
  const m: Record<string, string> = { "-": "-–—_", '"': "\"“”„«»", "'": "'‘’‚‹›", "?": "?¿", "!": "!¡", "%": "%‰", "+": "+±", "=": "=≠≈", "*": "*•×", "/": "/÷\\", "0": "0°" };
  if (money.includes(c)) return [...new Set([...c + "£" + money])];
  return m[c] ? [...m[c]] : null;
}
const PUNCTUATION = [".", ",", "?", "!", "'", "\"", ":", ";", "…"];
const ACCENT_HOLD = 150;

// ---- State ----
let page: Rows = LETTERS;
let symbols = false;
let shift: "off" | "once" | "lock" = "off";
let shiftAt = 0;
let rtHeld = false, rtUsed = false; // RT held = shift held; let go alone = the shift key
let ltHeld = false, ltTyped = false; // LT held = symbols until let go, if a symbol was typed meanwhile
let selecting = false, selectAt = 0;
let word = ""; // the word being typed, for suggestions (only what Inlay typed; never stored or logged)
let words: string[] = [];
let last = ""; // the last letter typed, for RT + Y
let tray: { list: string[]; i: number; at: { left: number; top: number; width: number }; open: boolean } | null = null;
let trayTimer = 0;
let sel = { r: 2, c: 4 };
let preferredX: number | null = null;
let badges: Record<string, string> = {};
let timing = false; // test runs only: report when each job is on screen
const keysEl = document.getElementById("keys")!;
const panel = document.getElementById("panel")!;
const note = document.getElementById("note")!;
const trayEl = document.getElementById("tray")!;
let keyEls: HTMLElement[][] = [];
const hl = document.createElement("div");
hl.className = "hl";
const ghost = document.createElement("div");
ghost.className = "ghost";
const rows = (): Rows => [strip(words), ...page];
let all: Rows = rows();
const upper = () => shift !== "off" || rtHeld;

/// Android Inlay's own key icons (its Icons.kt, half width 8 in a 24 box): one line weight, round ends. Shift is an
/// outline while off, filled for one letter, filled with a bar under it for caps lock.
const ICONS: Record<string, string> = {
  shift: '<svg viewBox="0 0 24 24"><path d="M12 4 20 12H15.2V19.2H8.8V12H4z"/></svg>',
  shiftOnce: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 4 20 12H15.2V19.2H8.8V12H4z"/></svg>',
  shiftLock: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2 20 10H15.2V17.2H8.8V10H4z"/><path d="M8.1 21h7.8"/></svg>',
  delete: '<svg viewBox="0 0 24 24"><path d="M2.4 12 8 5.6H21.6V18.4H8zM12 9.2l5.6 5.6M17.6 9.2 12 14.8"/></svg>',
  enter: '<svg viewBox="0 0 24 24"><path d="M20 5.6V13.6H4M9.2 8.4 4 13.6l5.2 5.2"/></svg>',
  clipboard: '<svg viewBox="0 0 24 24"><path d="M17 5.8A1.6 1.6 0 0 1 18.24 7.36V18.4A1.6 1.6 0 0 1 16.64 20H7.36A1.6 1.6 0 0 1 5.76 18.4V7.36A1.6 1.6 0 0 1 7 5.8M8.8 11.2h6.4M8.8 15.04h4.64"/><rect x="9.12" y="4" width="5.76" height="3.36" rx=".96"/></svg>',
};
const SHORT: Record<string, string> = { "Right stick click": "RS", "Left stick click": "LS" };

/** The map's button for a job, drawn by the one badge system at 16 px (W17 #12). */
function badgeFor(job?: string): string {
  const b = job && badges[job];
  return b ? bd(SHORT[b] ?? b, 20) : "";
}

function render() {
  all = rows();
  sel.r = Math.min(sel.r, all.length - 1);
  sel.c = Math.min(sel.c, all[sel.r].length - 1);
  if (all[sel.r][sel.c].kind === "gap") sel.c = 0;
  keysEl.replaceChildren();
  keyEls = [];
  keysEl.append(ghost);
  all.forEach((row, r) => {
    keyEls.push(row.map((k, c) => {
      const el = document.createElement("div");
      const p = rect(r, row, c);
      Object.assign(el.style, { left: `${p.left}px`, top: `${p.top}px`, width: `${p.width}px`, height: `${p.height}px` });
      if (k.kind === "gap") { el.className = "gapslot"; return el; }
      el.className = "key" + (k.kind === "char" || k.kind === "space" ? "" : " special") + (r === 0 ? " tool" : "");
      if (k.kind === "shift" && shift === "once") el.className = "key soft";
      if (k.kind === "shift" && (shift === "lock" || rtHeld)) el.className = "key lock";
      if (k.tool === "select" && selecting) el.className = "key tool soft";
      const label = k.kind === "char" ? `<span class="char">${upper() ? k.label.toUpperCase() : k.label}</span>`
        : k.kind === "layer" || k.kind === "tool" || k.kind === "word" ? (k.tool === "clipboard" ? ICONS.clipboard : `<span class="label">${esc(k.label)}</span>`)
        : k.kind === "shift" ? ICONS[shift === "lock" ? "shiftLock" : shift === "once" || rtHeld ? "shiftOnce" : "shift"]
        : k.kind === "delete" ? ICONS.delete : k.kind === "enter" ? ICONS.enter : "";
      // Tool strip: the badge before the word; other keys: in the corner.
      el.innerHTML = r === 0 ? badgeFor(k.job) + label : label + badgeFor(k.job);
      el.addEventListener("mousedown", (e) => { e.preventDefault(); moveTo(r, c, false); press(); release(); });
      keysEl.append(el);
      return el;
    }));
  });
  keysEl.insertBefore(hl, keysEl.children[1] ?? null);
  stepAside();
  place(false);
}

/** W32 #1 (Android's rule): a key's icon or word that would run into its corner badge steps left first, keeping 3 clear. */
const BADGE_GAP = 3;
function stepAside() {
  const found = keyEls.flat().flatMap((el) => {
    const b = el.querySelector<HTMLElement>(":scope > .bd"), c = el.firstElementChild as HTMLElement | null;
    if (!b || !c || c === b || el.classList.contains("tool")) return [];
    const k = el.getBoundingClientRect(), z = k.width / el.offsetWidth; // the page's zoom: rects are zoomed, styles aren't
    const over = (c.getBoundingClientRect().right - b.getBoundingClientRect().left) / z + BADGE_GAP;
    const room = (c.getBoundingClientRect().left - k.left) / z - BADGE_GAP;
    return over > 0 ? [[c, Math.min(over, room)] as const] : [];
  });
  for (const [c, dx] of found) c.style.transform = `translateX(${-dx}px)`;
}

/** Check (W32 #1): every corner badge wholly inside its key, 3 or more from its edges, clear of the key's word or icon.
 *  Every button on every badged key, every style, both pages, every keyboard size. `inlayCheck()` from DevTools. */
(window as unknown as { inlayCheck: () => string[] }).inlayCheck = () => {
  const problems: string[] = [], keep = { badges, page, zoom: document.documentElement.style.zoom, style: getStyle() };
  const BUTTONS = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "Left stick click", "Right stick click", "Up", "Down", "Left", "Right"];
  const JOBS = ["Shift", "Symbols", "Space", "Enter", "Delete"];
  for (const st of ["xbox", "playstation", "switch"]) for (const zoom of [1, 1.2, 1.4]) for (const pg of [LETTERS, SYMBOLS]) for (const b of BUTTONS) {
    setStyle(st); document.documentElement.style.zoom = String(zoom); page = pg;
    badges = Object.fromEntries(JOBS.map((j) => [j, b]));
    render();
    keyEls.forEach((row, ri) => row.forEach((el, ci) => {
      const bd = el.querySelector<HTMLElement>(":scope > .bd");
      if (!bd || el.classList.contains("tool")) return;
      const k = el.getBoundingClientRect(), r = bd.getBoundingClientRect(), z = k.width / el.offsetWidth;
      const c = (el.firstElementChild !== bd ? el.firstElementChild : null)?.getBoundingClientRect();
      const tag = `${st} ${zoom}× ${pg === LETTERS ? "letters" : "symbols"} ${b} on row ${ri} key ${ci}`;
      const edge = Math.min(r.left - k.left, r.top - k.top, k.right - r.right, k.bottom - r.bottom) / z;
      if (edge < BADGE_GAP - 0.5) problems.push(`${tag}: badge ${edge.toFixed(1)} from the key's edge`);
      if (c && c.right > r.left && c.left < r.right && c.bottom > r.top && c.top < r.bottom) problems.push(`${tag}: badge overlaps the word or icon`);
    }));
  }
  // W32 #4: the window's motion. Open: opacity and position both move over 140 ms, from a third visible and 12 px off;
  // close: both over 120 ms, ending 8 px off and gone.
  document.documentElement.style.zoom = "1";
  const was = panel.className;
  for (const top of [false, true]) {
    panel.classList.toggle("from-top", top);
    const side = `opening ${top ? "from above" : "from below"}`;
    rise();
    const motion = (want: number, what: string) => {
      const a = panel.getAnimations() as CSSTransition[];
      for (const prop of ["opacity", "transform"]) {
        const t = a.find((x) => x.transitionProperty === prop);
        const from = t?.effect && (t.effect as KeyframeEffect).getKeyframes();
        if (!t) problems.push(`${what}: ${prop} doesn't move`);
        else if (t.effect?.getTiming().duration !== want) problems.push(`${what}: ${prop} takes ${t.effect?.getTiming().duration} ms, not ${want}`);
        else if (what.startsWith("opening") && prop === "opacity" && Number(from?.[0].opacity) < 0.3) problems.push(`${what}: the first frame is invisible`);
        // (computed px include the page's own zoom, so only where it starts: off its place, on the right side)
        else if (what.startsWith("opening") && prop === "transform" && !(top ? /translateY\(-[1-9]/ : /translateY\([1-9]/).test(String(from?.[0].transform))) problems.push(`${what}: starts at ${from?.[0].transform}, not 12 px off`);
      }
    };
    motion(MOTION.keyboardOpen, side);
    panel.classList.add("leaving");
    motion(MOTION.keyboardClose, `closing ${top ? "upwards" : "downwards"}`);
  }
  panel.className = was;
  ({ badges, page } = keep); setStyle(keep.style); document.documentElement.style.zoom = keep.zoom; render();
  return problems;
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/// Settings › Look: theme colours, your colour, highlight style and motion, badges on or off.
type Look = { theme: string; accent: string; style: string; motion: string; hints: boolean; buttons?: string; shape?: string; sounds?: string };
let motion = "subtle";
function applyLook(l?: Look) {
  if (!l) return;
  const t = THEME[l.theme] ?? THEME.graphite, s = document.documentElement.style;
  s.setProperty("--bg", t.bg); s.setProperty("--key", t.key); s.setProperty("--special", t.special);
  s.setProperty("--key-edge", t.edge ?? "transparent"); s.setProperty("--accent", l.accent);
  Object.assign(document.body.dataset, { style: l.style, motion: l.motion, hints: l.hints ? "on" : "off", light: t.light ? "on" : "off" });
  motion = l.motion;
  s.setProperty("--corner", `${(keyboard.shapes as Record<string, number>)[l.shape ?? "soft"]}px`);
  loadPack(l.sounds ?? "soft");
  setStyle(l.buttons ?? "xbox"); // W24: the corner badges in the user's button style
}

/** Puts the highlight on the selected key at once (Subtle: the spot it left fades over 90 ms). */
function place(fromOld: boolean) {
  const el = keyEls[sel.r]?.[sel.c];
  if (!el) return;
  if (fromOld && hl.style.width && motion === "subtle") {
    for (const p of ["left", "top", "width", "height"] as const) ghost.style[p] = hl.style[p];
    ghost.getAnimations().forEach((a) => a.cancel());
    ghost.animate([{ opacity: 0.55 }, { opacity: 0 }], { duration: MOTION.focusLeave, easing: "linear" });
  }
  for (const p of ["left", "top", "width", "height"] as const) hl.style[p] = el.style[p];
  keyEls.flat().forEach((k) => k.classList.remove("on"));
  el.classList.add("on");
}

function moveTo(r: number, c: number, sound = true) {
  if (r === sel.r && c === sel.c) return;
  sel = { r, c };
  place(true);
  if (sound) play("move");
}

const usable = (k: Key) => k.kind !== "gap";
function move(dir: string) {
  const row = all[sel.r];
  if (dir === "left" || dir === "right") {
    preferredX = null;
    const n = row.length;
    let c = sel.c;
    do c = (c + (dir === "left" ? n - 1 : 1)) % n; while (!usable(row[c])); // wraps round, like Android
    moveTo(sel.r, c);
    return;
  }
  const r = sel.r + (dir === "up" ? -1 : 1);
  if (r < 0 || r >= all.length) return;
  const here = rect(sel.r, row, sel.c);
  const x = preferredX ?? here.left + here.width / 2;
  preferredX = x;
  const target = all[r];
  let best = 0, bestD = Infinity;
  target.forEach((k, c) => {
    if (!usable(k)) return;
    const p = rect(r, target, c);
    const d = x < p.left ? p.left - x : x > p.left + p.width ? x - p.left - p.width : 0;
    if (d < bestD) { bestD = d; best = c; }
  });
  moveTo(r, best);
}

function squeeze() {
  const el = keyEls[sel.r]?.[sel.c];
  for (const e of [el, hl]) {
    if (!e) continue;
    e.classList.add("pressed");
    requestAnimationFrame(() => requestAnimationFrame(() => e.classList.remove("pressed")));
  }
}

function setShift(s: typeof shift) {
  shift = s;
  render();
}

function doShift() {
  const now = performance.now();
  if (shift === "off") { setShift("once"); play("on"); }
  else if (shift === "once" && now - shiftAt < 400) { setShift("lock"); play("lock"); }
  else { setShift("off"); play("off"); }
  shiftAt = now;
}

function doSymbols() {
  symbols = !symbols;
  page = symbols ? SYMBOLS : LETTERS;
  play(symbols ? "on" : "off");
  render(); // the highlight stays where it is, as far as the new page allows
}

/** The words on the strip follow what's being typed. */
function setWord(w: string) {
  word = w;
  const next = suggest(word);
  if (next.join("\n") === words.join("\n")) return;
  const wasStrip = sel.r === 0;
  words = next;
  if (wasStrip) sel = { r: 0, c: 0 };
  render();
}

function endSelect() {
  if (selecting) { selecting = false; render(); }
}

function typeText(text: string, sound = "type") {
  send("type_text", { text });
  play(sound);
}

function typeChar(label: string) {
  const text = upper() ? label.toUpperCase() : label;
  typeText(text);
  if (ltHeld) ltTyped = true;
  last = /\p{L}/u.test(text) ? text : "";
  endSelect();
  if (shift === "once") setShift("off");
  setWord(/[\p{L}'’]/u.test(text) ? word + text : "");
  return text;
}

function backspace(gain = 1) {
  key("Backspace");
  play("delete", gain);
  last = "";
  endSelect();
  setWord(word.slice(0, -1));
}

/** R3 or A on a word: the rest of it, then a space. */
function takeWord(w?: string) {
  if (!w) return;
  if (w.startsWith(word)) typeText(w.slice(word.length) + " ", "confirm");
  else {
    for (let i = 0; i < word.length; i++) key("Backspace");
    typeText(w + " ", "confirm");
  }
  last = "";
  if (shift === "once") shift = "off";
  setWord("");
}

/** RT + Y: the letter just typed becomes its next accented form (e → é → è … → e). */
function accentLast() {
  const v = last && variants(last);
  if (!v) return;
  const base = v[0], group = [...(GROUPS.find((g) => g.includes(base.toLowerCase())) ?? "")].map((x) => base === base.toLowerCase() ? x : x.toUpperCase());
  const i = group.indexOf(last);
  const next = group[(i + 1) % group.length];
  key("Backspace");
  typeText(next);
  last = next;
  setWord(word.slice(0, -1) + next);
}

function selectJob() {
  const now = performance.now();
  if (now - selectAt < 400) { // pressed twice: select all
    key("SelectAll");
    play("select_all");
    selecting = false;
  } else {
    selecting = !selecting;
    play(selecting ? "on" : "off");
  }
  selectAt = now;
  render();
}

function tool(t: string) {
  if (t === "select") return selectJob();
  if (t === "clipboard") { key("Clipboard"); play("confirm"); return; }
  key(t);
  play(t === "Paste" ? "type" : "confirm");
  selecting = false;
  setWord("");
  render();
}

/** A pressed: whatever the highlighted key is. Letters with accents get a tray if A stays down. */
function press() {
  const k = all[sel.r][sel.c];
  squeeze();
  switch (k.kind) {
    case "char": {
      const typed = typeChar(k.label);
      const list = symbols ? symbolVariants(typed) : variants(typed) ?? (typed === "." ? PUNCTUATION : null);
      if (list) {
        const el = keyEls[sel.r][sel.c];
        tray = { list, i: 0, at: { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth }, open: false };
        trayTimer = window.setTimeout(openTray, ACCENT_HOLD);
      }
      break;
    }
    case "space": typeText(" ", "space"); last = ""; endSelect(); setWord(""); break;
    case "delete": backspace(); break;
    case "enter": key("Enter"); play("confirm"); last = ""; endSelect(); setWord(""); break;
    case "shift": doShift(); break;
    case "layer": doSymbols(); break;
    case "tool": tool(k.tool!); break;
    case "word": takeWord(k.label); break;
  }
}

/** A let go: a tray that rose keeps whatever is showing. */
function release() {
  clearTimeout(trayTimer);
  if (tray?.open) closeTray(true);
  else tray = null;
}

// ---- The accents tray: rises above the key, the plain letter first, the D-pad moves along it ----
function openTray() {
  if (!tray) return;
  tray.open = true;
  drawTray();
  trayEl.classList.add("show");
  play("on");
}
function drawTray() {
  if (!tray) return;
  const cell = KB.size.trayCellW, pad = KB.size.pad; // the same numbers style.css draws with
  const width = tray.list.length * cell + 2 * KB.size.trayPad;
  const left = Math.max(0, Math.min(UNIT * 10 - width, tray.at.left + tray.at.width / 2 - width / 2));
  Object.assign(trayEl.style, { left: `${left + pad}px`, top: `${tray.at.top + pad - 40}px`, width: `${width}px` });
  trayEl.innerHTML = tray.list.map((c, i) => `<span class="cell${i === tray!.i ? " on" : ""}">${esc(c)}</span>`).join("");
}
function closeTray(keep: boolean) {
  const t = tray;
  tray = null;
  trayEl.classList.remove("show");
  if (!t?.open) return;
  if (keep && t.i !== 0) {
    key("Backspace");
    typeText(t.list[t.i]);
    const was = word;
    last = /\p{L}/u.test(t.list[t.i]) ? t.list[t.i] : "";
    setWord(was ? was.slice(0, -1) + t.list[t.i] : "");
  } else play("off");
}

let noteTimer = 0;
let closeTimer = 0;
function say(text: string) {
  note.textContent = text;
  note.classList.add("show");
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => note.classList.remove("show"), 3500);
}

function cursor(dir: string, words: boolean) {
  const name = (words ? "Word" : "") + (dir === "back" ? "Left" : "Right");
  key(selecting ? "Shift" + name : name);
  play("move");
  last = "";
  setWord("");
}

function job(name: string) {
  if (timing) requestAnimationFrame(() => requestAnimationFrame(() => invoke("painted", { audio: audio.state })));
  const [what, arg] = name.split(":");
  // An open tray: the D-pad moves along it, B puts the plain letter back, anything else keeps the one showing.
  if (tray?.open) {
    if (what === "move" && (arg === "left" || arg === "right")) {
      tray.i = (tray.i + (arg === "left" ? tray.list.length - 1 : 1)) % tray.list.length;
      drawTray();
      play("move");
      return;
    }
    if (what === "move") return;
    if (what === "type" && arg === "up") return release();
    if (what === "close") { tray.i = 0; return closeTray(false); }
    closeTray(true);
  } else if (tray && what !== "type") {
    clearTimeout(trayTimer); // something else happened before the tray rose: it never will
    tray = null;
  }
  if (rtHeld && what !== "shift") rtUsed = true;
  switch (what) {
    case "move": move(arg); break;
    case "type": arg === "up" ? release() : press(); break;
    case "delete": backspace(arg === "repeat" ? 0.6 : 1); break;
    case "space": typeText(" ", "space"); last = ""; endSelect(); setWord(""); break;
    case "shift":
      if (arg === "down") { rtHeld = true; rtUsed = false; render(); }
      else { rtHeld = false; if (rtUsed) render(); else doShift(); }
      break;
    case "symbols":
      if (arg === "down") { ltHeld = true; ltTyped = false; doSymbols(); }
      else { ltHeld = false; if (ltTyped && symbols) doSymbols(); }
      break;
    case "enter": key("Enter"); play("confirm"); last = ""; endSelect(); setWord(""); break;
    case "cursor": cursor(arg, false); break;
    case "word": cursor(arg, true); break;
    case "line": key((selecting ? "Shift" : "") + (arg === "up" ? "Up" : "Down")); play("move"); last = ""; setWord(""); break;
    case "select": selectJob(); break;
    case "takeword": takeWord(words[0]); break;
    case "undo": key("Undo"); play("back"); last = ""; setWord(""); break;
    case "accent": accentLast(); break;
    case "close": invoke("close_keyboard"); break;
    case "admin": say("This window runs as administrator, so Windows won't let Inlay type into it."); break;
  }
}

function size(s: number) {
  document.documentElement.style.zoom = String(s);
  play("on");
}

function open(p: { badges: Record<string, string>; low: boolean; size?: number; timing?: boolean; look?: Look }) {
  applyLook(p.look);
  if (pack !== "off") void audio.resume();
  clearTimeout(closeTimer); // reopened before the close motion ended
  badges = p.badges;
  timing = !!p.timing;
  document.documentElement.style.zoom = String(p.size ?? 1);
  page = LETTERS; symbols = false; shift = "off"; rtHeld = ltHeld = selecting = false;
  word = ""; words = []; last = ""; tray = null; trayEl.classList.remove("show");
  sel = { r: 2, c: 4 };
  render();
  panel.classList.toggle("from-top", !p.low);
  rise();
  if (timing) requestAnimationFrame(() => requestAnimationFrame(() => invoke("painted", { audio: "open" })));
}

/** Opening (hand-over §4): rise 12 px and fade in over 140 ms, from a first frame already a third visible. The start
 *  look is jumped to, never eased into (W32 #4: easing into it from closed left the panel faded out and not moved). */
function rise() {
  panel.classList.remove("leaving", "gone");
  panel.classList.add("hidden");
  void panel.offsetWidth; // the start look, applied at once
  panel.classList.remove("hidden");
}

function close() {
  play("back");
  panel.classList.add("leaving");
  closeTimer = window.setTimeout(() => {
    panel.classList.remove("leaving");
    panel.classList.add("gone");
    note.classList.remove("show");
    void audio.suspend();
    invoke("closed");
  }, MOTION.keyboardClose + 10); // just after the close motion
}

if (tauri) {
  tauri.event.listen("open", (e) => open(e.payload));
  tauri.event.listen("close", () => close());
  tauri.event.listen("job", (e) => job(e.payload));
  tauri.event.listen("size", (e) => size(e.payload));
  tauri.event.listen("look", (e) => { applyLook(e.payload); render(); });
  tauri.event.listen("side", (e) => panel.classList.toggle("from-top", !e.payload)); // moved by hand: close towards its edge
} else {
  // Opened in a plain browser (for looking at it): show it with Android's default badges.
  open({ badges: { Type: "A", Delete: "X", Space: "Y", Shift: "RT", Symbols: "LT", Enter: "Menu", Select: "View", TakeWord: "Right stick click" }, low: true });
  document.body.style.background = "var(--kb-preview-backdrop)";
}
export {};
