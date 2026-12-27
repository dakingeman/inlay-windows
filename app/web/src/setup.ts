// First run (design hand-over §6, W17 §3): six short steps in the Settings window, each skippable, any of them
// redone from Settings. 1 which buttons are yours · 2 other programs that listen · 3 the fitting · 4 this one or that
// one · 5 start with Windows · 6 five buttons to start. Every step: dots and "3 of 6", a title and one line, then a
// stage card that fills the window, then the hint bar.
// ponytail: "Show me where" on step 2 waits for Emre's screenshots of each program (rule: steps written only from
// real screenshots); separate desk and sofa fittings wait for streaming detection (hand-over §9.2).
//
// While setup shows, Rust sends every controller press as it is ("press" events, no clicks), so A on a key is read
// here with the pointer's position. The sticks still move the real pointer, so the fitting feels exactly like use.

import { bd, line as badgeLine, keycap, jobSpec, getStyle, type JobMap } from "./badges";
import { picture as kitPicture, kitStyle } from "./kitmap";

export interface SetupCtx {
  invoke: (cmd: string, args?: object) => Promise<any>;
  listen: ((e: string, f: (ev: { payload: any }) => void) => void) | undefined;
  badge: (b: string) => string;
  pads?: () => number;
  inUse?: string; // the amber chip Controller uses
  values: () => Record<string, any>;
  /// The job map, so the buttons named here are the user's own.
  map: () => JobMap;
  /// Setup finished or left: back to Settings (or close the window, on the first run).
  done: (firstRun: boolean) => void;
}

export type Step = "yours" | "others" | "fit" | "compare" | "start" | "buttons";
export const ALL: Step[] = ["yours", "others", "fit", "compare", "start", "buttons"];
/// Each step's short name (the Help preview draws the real list from these).
export const STEP_NAMES: Record<Step, string> = { yours: "Yes and back", others: "Other programs", fit: "Find your speed", compare: "This or that", start: "Start with Windows", buttons: "Five buttons" };
/// The steps of this run: all six, or the ones a Settings row asked for.
let steps: Step[] = ALL;

/// The keys to reach: where (0..1 of the stage) and how big (half the side, px): 30–56 px, far and near mixed, the
/// last three small (W17 C7: size and distance vary).
const KEYS: [number, number, number][] = [
  [0.82, 0.22, 23], [0.14, 0.7, 28], [0.52, 0.46, 20], [0.88, 0.76, 25],
  [0.1, 0.16, 23], [0.64, 0.3, 15], [0.36, 0.62, 15], [0.72, 0.72, 16],
];
const SMALL = 17; // half sizes under this are the small keys
const SPEED = [0.6, 3];
const clampSpeed = (v: number) => Math.min(SPEED[1], Math.max(SPEED[0], v));
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches; // Windows' Animation effects off: fades only

let ctx: SetupCtx;
let active = false;
let firstRun = false;
let step = 0;
let original = 1.5; // the speed before setup: skipping keeps it
let speed = 1.5;
let saved = false;
let padHere = true;
const pointer = { x: -1, y: -1 };

// Fitting state
let key = 0;
let at: { x: number; y: number } = { x: 0, y: 0 }; // where the current key really sits (0..1), after "never under the pointer"
let nudge = 0.14; // how much one "too fast / too slow" changes the speed; halves when the answer flips
let lastVote = 0;
let sameVotes = 0; // adjustments in one direction since the pill last showed
/// One trip to a key. `pinned` / `pushing`: seconds with the stick at full push / pushed at all, before arriving;
/// `slowed`: LT was used on the way; `exits`: slid off the key again after reaching it.
let trip = { start: { x: 0, y: 0 }, at: 0, moved: 0, arrived: 0, far: 0, d: 0, pinned: 0, pushing: 0, slowed: false, exits: 0, on: false };
const stick = { tilt: 0, lt: 0, at: 0 };
/// Small keys that took long fiddling to land on (many little corrections, no big overshoot): the response curve,
/// not the speed, is what's off. Two of the three small keys like that and step 4 offers Gentle instead.
let fiddly = 0;
let pillTimer = 0;
// Compare state
let trying: "quick" | "calm" = "quick";
let base = 1.5;
/// Step 4 compares the response curve instead of the speed (small keys were fiddly): Straight as it is, or Gentle.
let curveMode = false;
let response0 = "straight";
let kept = false;
function setResponse(v: string, save = false) {
  ctx.invoke("settings_set", { name: "pointer-response", value: v, save });
}
function tryOption(k: "quick" | "calm") {
  trying = k;
  if (curveMode) setResponse(k === "quick" ? response0 : "gentle");
  else apply(base * (k === "quick" ? 1.12 : 1 / 1.12));
  drawCompare();
}
// Which-buttons state: the yes button as it was, which press we wait for (0 yes, 1 back), the button pressed for yes.
let yes0 = "bottom";
let yesNow = "bottom";
let yesPhase = 0;
let yesKept = false;
let yesSeen = "A";
let yesLit = ""; // the button just pressed, where it really is on the controller (W30: it lights on the picture)
function setYes(v: string, save = false) {
  yesNow = v;
  ctx.invoke("settings_set", { name: "yes-button", value: v, save });
}
// Other programs (conflicts.rs): what each one would do, in a line.
interface Conflict { id: string; name: string; on: boolean | null; partner?: boolean }
let found: Conflict[] = [];
let looked = false; // the first lookup has answered (an empty answer is an answer)
export const WOULD: Record<string, string> = {
  "steam-desktop": "One press can count twice on the desktop",
  "steam-guide": "Tapping the Xbox button also brings up Steam",
  "gamebar-guide": "Tapping the Xbox button also opens Game Bar",
  joyxoff: "Also makes your controller a mouse",
  ds4windows: "Can turn presses into keys as well",
  rewasd: "Can turn presses into keys as well",
  antimicrox: "Can turn presses into keys as well",
  joytokey: "Can turn presses into keys as well",
  "windows-nav": "Windows' own controller controls: Start and its on-screen keyboard react too",
  "gamebar-chord": "Opens on [[@InlayOnOff]], Inlay's on / off hold",
};
// Start-with-Windows state
let pick = 0;

const content = () => document.getElementById("content")!;
const hints = () => document.getElementById("hints")!;

function apply(v: number, save = false) {
  speed = clampSpeed(v);
  ctx.invoke("settings_set", { name: "pointer-speed", value: String(speed), save });
}

export function isActive() {
  return active;
}

/// A whole run, or just some steps (`only`: from a Settings row). A first run left half way resumes at that step.
export function start(c: SetupCtx, first: boolean, only?: Step[]) {
  ctx = c;
  padHere = ctx.pads ? ctx.pads() > 0 : true;
  if (!padHere) inputMode = "keys"; // no controller: the hints name keys
  if (!active) original = speed = Number(ctx.values()["pointer-speed"] ?? 1.5);
  active = true;
  firstRun = first;
  saved = false;
  yesKept = false;
  steps = only ?? ALL;
  step = 0;
  const resume = only ? -1 : ALL.indexOf(localStorage.getItem("setup-at") as Step);
  if (resume > 0) step = resume;
  document.body.classList.add("setup");
  ctx.invoke("settings_raw", { on: true });
  if (!only) ctx.invoke("settings_set", { name: "setup-done", value: "on", save: true }); // offered once; closing counts as no
  enter(0);
}

/// Check mode: one step as a whole run shows it (its place in the dots and words), and leaving it.
export function checkAt(c: SetupCtx, s: Step) { start(c, false, ALL); step = ALL.indexOf(s); enter(0); }
export function stop() { if (active) finish(); }

function finish() {
  if (!saved) apply(original, false); // left half way: what they had
  if (!yesKept) setYes(yes0);
  if (curveMode && !kept) setResponse(response0);
  if (steps === ALL) localStorage.removeItem("setup-at");
  active = false;
  document.body.classList.remove("setup");
  ctx.invoke("settings_raw", { on: false });
  ctx.done(firstRun);
}

function next() {
  step++;
  if (step >= steps.length) finish();
  else enter(1);
}

// ---- Drawing ----
/// One step: dots and "n of 6", title, one line, the stage. `dir` 1 = arrived from the previous step: the stage
/// slides in from 24 px right (W17 C7, `state` motion).
function frame(title: string, sub: string, stage: string, hintList: [string, string, string][], dir = 0) {
  const many = steps.length > 1;
  const dots = steps.map((_, i) => `<span class="${i === step ? "now" : i < step ? "done" : ""}"></span>`).join("");
  const top = many ? `<div class="su-top"><span class="su-dots">${dots}</span><span class="su-count">${step + 1} of ${steps.length}</span></div>` : `<div class="su-top"></div>`;
  const wait = padHere ? "" : `<div class="su-wait">${steps[step] === "yours" ? "No controller yet. Connect one, or skip this" : "No controller yet. Keyboard and mouse work too"}</div>`;
  content().innerHTML = `<div class="su">${top}<h1>${title}</h1><p class="su-sub">${sub}</p>${wait}<div class="stage${dir ? " in" : ""}" id="stage">${stage}</div></div>`;
  hints().innerHTML = hintList.map(([spec, words, act]) => hint(spec, words, act)).join("");
}
/// One hint: badges for the controller, keys for keyboard and mouse.
/// The last input used (§11 C): the hint bar shows badges for the controller, keys for keyboard and mouse. Here the
/// stick moves the real pointer, so only a key or a real click means keyboard and mouse.
let inputMode: "pad" | "keys" = "pad";
function useInput(m: "pad" | "keys") {
  if (m === inputMode) return;
  inputMode = m;
  if (active) redraw();
}
const KEYS_FOR: Record<string, string> = { A: "Enter", B: "Esc", Menu: "Esc", LB: "←", RB: "→", "Dpad:LR": "← →", "Dpad:UD": "↑ ↓" };
function hint(spec: string, words: string, act: string) {
  const mark = inputMode === "pad" ? badgeLine(spec, 24) : KEYS_FOR[spec].split(" ").map(keycap).join("");
  // A, B and Menu (the yes step's Skip) stay in a short hint bar, like Settings' A and B (without the mark first
  // run's bar went blank under 560 tall).
  return `<span data-act="${act}"${["A", "B", "Menu"].includes(spec) ? " data-keep" : ""}>${mark}${words}</span>`;
}
const SKIP: [string, string, string] = ["B", "Skip", "B"];

function enter(dir: number) {
  const s = steps[step];
  if (steps === ALL) localStorage.setItem("setup-at", s);
  if (s === "yours") {
    yes0 = String(ctx.values()["yes-button"] ?? "bottom");
    yesPhase = 0;
    yesLit = "";
    setYes("bottom"); // neutral while asking: the buttons as they really are
    drawYours("", dir);
  } else if (s === "others") {
    // The first time: nothing for 200 ms (most answers come sooner), then the placeholders; after that, the last answer at once.
    const asked = performance.now();
    if (looked) drawOthers(dir);
    const wait = looked ? 0 : window.setTimeout(() => { if (active && steps[step] === "others") drawOthers(dir); }, 200);
    ctx.invoke("settings_conflicts").then((list: Conflict[] | undefined) => settle(asked, () => {
      clearTimeout(wait);
      const first = !looked, quick = performance.now() - asked < 200;
      found = list ?? [];
      looked = true;
      if (active && steps[step] === "others") drawOthers(first && quick ? dir : 0, first && !quick);
    }));
  } else if (s === "fit") {
    key = 0;
    fiddly = 0;
    nudge = 0.14;
    lastVote = 0;
    sameVotes = 0;
    frame(fitTitle(), "Big and small, near and far. Inlay adjusts the speed as you go.",
      `<div class="area" id="area"></div><div class="su-progress" id="progress"></div><div class="su-pill" id="pill"></div>`,
      [["Dpad:LR", "Faster / slower", ""], SKIP], dir);
    drawKey(true);
  } else if (s === "compare") {
    base = speed;
    kept = false;
    response0 = String(ctx.values()["pointer-response"] ?? "straight");
    curveMode = fiddly >= 2 && response0 === "straight";
    trying = "quick";
    tryOption("quick");
    slideIn(dir);
  } else if (s === "start") {
    pick = 0;
    drawStart(dir);
  } else {
    const five: [string, string][] = [
      [jobSpec(ctx.map(), "MovePointer"), "Move the pointer"],
      [jobSpec(ctx.map(), "Click"), "Click · hold to drag"],
      [jobSpec(ctx.map(), "OpenKeyboard"), "Open the keyboard"],
      [jobSpec(ctx.map(), "SecondJobs"), "Hold for more, a card shows them"],
      [jobSpec(ctx.map(), "InlayOnOff"), "Inlay on / off"],
    ];
    // W37: the same controller as the first step, with the five lit, beside their words where there is room.
    const room = innerWidth >= 1000 && innerHeight >= 600 && (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1) < 1.5;
    const set = room ? kitPicture(kitStyle(getStyle()), ["LeftStick", "A", "Y", "RT", "View", "Menu"], 420) : "";
    frame("You're set", "Five buttons to start. The rest is one press away.",
      `<div class="su-set">${set ? `<div class="su-kit">${set}</div>` : ""}<div class="su-five">${five.map(([b, w]) => `<div class="line"><span class="who">${badgeLine(b, 24)}</span><span class="job">${w}</span></div>`).join("")}</div></div>`,
      [["A", "Done", "A"]], dir);
  }
}
function slideIn(dir: number) {
  if (dir) document.getElementById("stage")?.classList.add("in");
}

const fitTitle = () => `Move onto the lit key and press ${inputMode === "pad" ? badgeLine(jobSpec(ctx.map(), "Click", true), 28) : keycap("Enter")}`;
/// Step 1: press yes, then back. Once yes is known Inlay swaps A and B if needed, so back always arrives as B.
function drawYours(line: string, dir = 0) {
  // W30: the controller as Inlay's device kit (360–420 px, smaller only when the window is), the press lit on it.
  const w = Math.max(260, Math.min(520, innerWidth - 80, (innerHeight - (innerHeight < 600 ? 316 : 500)) / 0.72));
  const ts = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1, bare = ts > 1.6 && innerHeight < 480 * ts;
  const pic = bare ? "" : kitPicture(kitStyle(getStyle()), yesLit ? [yesLit] : [], w);
  const where = yesSeen === "B" ? "the right-hand button" : "the bottom button";
  // W32 #8: no sentence twice on one view (the subtitle already says "press").
  const say = line || (yesPhase === 0 ? "" : `That's ${where}: your yes`);
  const tile = `<div class="su-hero">${bare ? "" : pic ? `<div class="su-kit" style="width:${w}px">${pic}</div>` : `<span class="su-tile${yesPhase ? " lit" : " wait"}"></span>`}${say ? `<div class="su-say">${say}</div>` : ""}</div>`;
  const ask = yesPhase === 0 ? ["Your yes button", "The one you press to choose or confirm"] : ["Your back button", "Press it now"];
  frame("Which button means yes?", yesPhase === 0 ? "Press the button you use to say yes." : "Now the one you use to go back.",
    `${tile}<div class="su-foot"><div class="card"><div class="row"><div class="words"><div class="title">${ask[0]}</div><div class="hint">${ask[1]}</div></div><span class="soft quiet status"><i class="tile tile-wait"></i>Waiting…</span></div></div></div>`,
    [["Menu", "Skip", "Menu"]], dir);
}

const SKEL = `<div class="skel"><i></i><i></i></div>`;
/// W19 C1: a wait shows only after 200 ms and, once shown, stays at least 400 ms, so nothing flashes.
export function settle(since: number, f: () => void) {
  const t = performance.now() - since;
  if (t < 200 || t >= 600) f();
  else window.setTimeout(f, 600 - t);
}

/// Step 2: who else listens to the controller. Nothing is changed for them; Inlay checks again on coming back.
function drawOthers(dir = 0, arrive = false) {
  const on = found.filter((c) => c.on === true && !c.partner);
  const words = ["Nothing else", "One program", "Two programs", "Three programs", "Four programs"];
  const title = on.length === 0 ? "No other program uses your controller" : `${words[Math.min(on.length, 4)] ?? `${on.length} programs`} also ${on.length === 1 ? "uses" : "use"} your controller`;
  const sub = on.length === 0 ? "Each press acts once." : "Settings › Controller shows what you can do about it.";
  // Still looking: two placeholder rows at the real size, shown only after 200 ms (W19 C1, see start); the answer crossfades in.
  const rows = !looked ? SKEL + SKEL : found.filter((c) => !c.partner && c.on !== false && !(c.on === null && c.id === "steam-desktop")).map((c) =>
    `<div class="row"><div class="words"><div class="title">${c.name}</div><div class="hint">${c.on !== false ? (WOULD[c.id] ?? "Also uses your controller").replace(/\[\[([^\]]+)\]\]/g, (_, b: string) => badgeLine(b, 20)) : "Already off"}</div></div>${c.on ? ctx.inUse ?? "" : `<span class="soft quiet">Can't tell</span>`}</div>`).join("");
  // W37: nothing found: what was checked, each one clear (it was an empty box).
  const kind = (id: string, name: string) => id.startsWith("steam") ? "Steam" : id.startsWith("gamebar") ? "Game Bar" : id === "windows-nav" ? "Windows" : name;
  const clear = looked && !rows ? [...new Set(found.filter((c) => !c.partner).map((c) => kind(c.id, c.name)))].map((n) => `<div class="row"><div class="words"><div class="title">${n}</div></div><span class="soft quiet">All clear</span></div>`).join("") : "";
  frame(looked ? title : "Checking for other programs using your controller…", looked ? sub : "One moment.",
    `<div class="su-pad"><div class="card${arrive ? " arrive" : ""}">${rows || clear}</div><p class="su-note">Nothing is changed for you.</p></div>`,
    [["A", "Next", "A"], SKIP], dir);
}

function drawKey(newTrip: boolean) {
  const area = document.getElementById("area");
  if (!area) return;
  const w = area.clientWidth, h = area.clientHeight;
  const [x0, y0, r] = KEYS[key];
  if (newTrip) {
    // Never where the pointer is: if it already sits near the planned spot, the key goes to the other side.
    const b = area.getBoundingClientRect();
    const near = Math.hypot(pointer.x - (b.left + x0 * w), pointer.y - (b.top + y0 * h)) < r + 60;
    at = near ? { x: 1 - x0, y: 1 - y0 } : { x: x0, y: y0 };
  }
  area.innerHTML = `<span class="key${newTrip && !reduced() ? " appear" : ""}" id="key" style="left:${at.x * w}px;top:${at.y * h}px;width:${2 * r}px;height:${2 * r}px"></span>`;
  drawProgress();
  if (newTrip) {
    trip = { start: { ...pointer }, at: performance.now(), moved: 0, arrived: 0, far: 0, d: 0, pinned: 0, pushing: 0, slowed: false, exits: 0, on: false };
  }
}
function drawProgress() {
  const p = document.getElementById("progress");
  if (p) p.innerHTML = KEYS.map((_, i) => `<span class="${i < key ? "done" : ""}"></span>`).join("") + `<em>${Math.min(key, KEYS.length)} of ${KEYS.length}</em>`;
}

/// Where the current key is on the page (px).
function target(): { x: number; y: number; r: number } | null {
  const area = document.getElementById("area");
  if (!area) return null;
  const b = area.getBoundingClientRect();
  return { x: b.left + at.x * b.width, y: b.top + at.y * b.height, r: KEYS[key][2] };
}

/// Every pointer move during the fitting: how far past the key it went, when it got there, and "you're on it".
function track(now: number) {
  const t = target();
  if (!t || steps[step] !== "fit") return;
  const dist = Math.hypot(pointer.x - t.x, pointer.y - t.y);
  document.getElementById("key")?.classList.toggle("over", dist <= t.r);
  if (!trip.moved) trip.moved = now;
  const dx = t.x - trip.start.x, dy = t.y - trip.start.y;
  trip.d = Math.hypot(dx, dy);
  if (trip.d < 1) return;
  const along = ((pointer.x - trip.start.x) * dx + (pointer.y - trip.start.y) * dy) / trip.d;
  trip.far = Math.max(trip.far, along);
  if (!trip.arrived && dist <= t.r * 2) trip.arrived = now;
  if (dist <= t.r + 4) trip.on = true;
  else if (trip.on && dist > t.r + 10) {
    trip.on = false;
    trip.exits++;
  }
}

/// The stick as Inlay reads it (about 60 a second, setup only): time at full push on the way to the key.
function onStick(tilt: number, lt: number) {
  const now = performance.now();
  const dt = stick.at ? Math.min(0.05, (now - stick.at) / 1000) : 0;
  if (steps[step] === "fit" && trip.moved && !trip.arrived) {
    if (stick.tilt > 0.2) trip.pushing += dt;
    if (stick.tilt > 0.9) trip.pinned += dt;
    if (lt > 0.3) trip.slowed = true;
  }
  Object.assign(stick, { tilt, lt, at: now });
}

/// After each key: +1 too slow, -1 too fast, 0 fine (or too close to tell). Like a sensitivity finder: overshooting
/// or sliding off the key means too fast; holding full push most of the way and still taking a while means too slow.
function vote(): number {
  const t = target();
  if (!t || !trip.arrived || !trip.moved) return 0;
  const now = performance.now();
  const over = trip.far - trip.d - t.r;
  const homing = (now - trip.arrived) / 1000;
  if (t.r < SMALL && over < 20 && homing > 0.8 && trip.exits >= 1) fiddly++; // fine control, not speed
  if (trip.d < 140) return 0; // too close to tell
  if (over > Math.max(14, 0.07 * trip.d) || trip.exits >= 2) return -1;
  const took = (trip.arrived - trip.moved) / 1000;
  // Held at full push for a good while (not a quick flick) and for most of the trip: it should go further per push.
  if (!trip.slowed && took > 0.5 && trip.pinned > 0.4 && trip.pinned / trip.pushing > 0.6) return 1;
  return 0;
}

const STD = "cubic-bezier(0.2, 0, 0, 1)";
const DEC = "cubic-bezier(0.05, 0.7, 0.1, 1)";
function hitKey() {
  const t = target();
  const el = document.getElementById("key");
  if (!t || !el) return;
  if (Math.hypot(pointer.x - t.x, pointer.y - t.y) > t.r + 8) {
    // A miss: nothing loud. The key nudges 6 px towards the pointer and back, so the eye finds it.
    const a = Math.atan2(pointer.y - t.y, pointer.x - t.x);
    const n = `translate(calc(-50% + ${6 * Math.cos(a)}px), calc(-50% + ${6 * Math.sin(a)}px))`;
    if (!reduced()) el.animate([{ transform: "translate(-50%, -50%)" }, { transform: n }, { transform: "translate(-50%, -50%)" }], { duration: 160, easing: DEC });
    return;
  }
  const v = vote();
  if (v !== 0) {
    if (lastVote !== 0 && v !== lastVote) nudge = Math.max(0.04, nudge / 2);
    sameVotes = v === lastVote ? sameVotes + 1 : 1;
    lastVote = v;
    apply(speed * (v > 0 ? 1 + nudge : 1 / (1 + nudge))); // only ever between keys, never under the stick
    if (sameVotes >= 3) {
      pill(v > 0 ? "Speed: a touch quicker" : "Speed: a touch calmer");
      sameVotes = 0;
    }
  }
  // A hit: the key presses in (82 %, darker, 110 ms), then flies into its progress tile (260 ms).
  const tile = document.querySelectorAll<HTMLElement>("#progress span")[key];
  key++;
  const last = key >= KEYS.length;
  const fly = () => {
    if (tile && !reduced()) {
      const a = el.getBoundingClientRect(), b = tile.getBoundingClientRect();
      const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
      el.animate([{ transform: "translate(-50%, -50%) scale(0.82)", filter: "brightness(0.8)" }, { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${b.width / a.width})`, filter: "brightness(1)" }], { duration: 260, easing: STD, fill: "forwards" });
    }
    window.setTimeout(() => {
      drawProgress();
      if (!last) drawKey(true);
      else found_();
    }, reduced() ? 0 : 260);
  };
  if (reduced()) fly();
  else el.animate([{ transform: "translate(-50%, -50%) scale(1)", filter: "brightness(1)" }, { transform: "translate(-50%, -50%) scale(0.82)", filter: "brightness(0.8)" }], { duration: 110, easing: DEC, fill: "forwards" }).onfinish = fly;
}
/// All eight: the row fills, "Speed found" in your colour for 600 ms, then the next step.
function found_() {
  apply(speed, true); // that's their speed
  saved = true;
  const area = document.getElementById("area");
  if (area) area.innerHTML = `<div class="su-found">Speed found</div>`;
  window.setTimeout(next, 600);
}

/// A quiet pill bottom-right for 2 s, D-pad left/right lit: never numbers.
function pill(text: string) {
  const p = document.getElementById("pill");
  if (!p) return;
  p.innerHTML = `${bd("Dpad:LR", 20)}<span>${text}</span>`;
  p.classList.add("show");
  clearTimeout(pillTimer);
  pillTimer = window.setTimeout(() => p.classList.remove("show"), 2000);
}

function drawCompare() {
  const [q, c] = curveMode ? ["Straight", "Gentle"] : ["Quicker", "Calmer"];
  const half = (k: "quick" | "calm", name: string, bump: string) =>
    `<div class="choice${trying === k ? " on" : ""}" data-try="${k}"><b>${name}</b><span>${trying === k ? "You're trying this one" : "Switch to feel it"}</span>${bd(bump, 24)}</div>`;
  frame("This one or that one?", curveMode ? "The small targets took some fiddling: try a gentler start, then keep the one that feels right." : "Move around with each, then keep the one that feels right.",
    `<div class="pair">${half("quick", q, "LB")}${half("calm", c, "RB")}</div>`,
    [["LB", q, "LB"], ["RB", c, "RB"], ["A", "Keep", "A"], SKIP]);
}

function drawStart(dir = 0) {
  const row = (i: number, words: string, sub: string) => `<div class="row pick${pick === i ? " on" : ""}" data-pick="${i}"><div class="words"><div class="title">${words}</div><div class="hint">${sub}</div></div></div>`;
  frame("Start Inlay with Windows?", "Ready whenever you pick up the controller.",
    `<div class="su-pad"><div class="card">${row(0, "Yes, start with Windows", "Inlay waits quietly beside the clock")}${row(1, "Not now", "Start it yourself when you want it")}</div><p class="su-note">You can change this any time in Settings › Controller.</p></div>`,
    [["Dpad:UD", "Pick", ""], ["A", "Choose", "A"], SKIP], dir);
}

/// Redraw the step as it is (the hint bar after a change of input, the controller coming or going).
function redraw() {
  const s = steps[step];
  if (s === "yours") drawYours("");
  else if (s === "others") drawOthers();
  else if (s === "compare") drawCompare();
  else if (s === "start") drawStart();
  else if (s === "fit") {
    const w = document.querySelector(".su-wait");
    if (padHere) w?.remove();
    else if (!w) document.getElementById("stage")?.insertAdjacentHTML("beforebegin", `<div class="su-wait">No controller yet. Keyboard and mouse work too</div>`);
    const h1 = document.querySelector(".su h1");
    if (h1) h1.innerHTML = fitTitle();
    hints().innerHTML = [["Dpad:LR", "Faster / slower", ""], SKIP].map(([a, b, c]) => hint(a, b, c)).join("");
  } else hints().innerHTML = hint("A", "Done", "A");
}

// ---- Input: controller presses (from Rust), keys and the mouse all end up here ----
function press(b: string) {
  if (!active) return;
  const s = steps[step];
  if (s === "yours") {
    if (b === "Menu") {
      setYes(yes0);
      yesKept = true;
      return next();
    }
    // Where the press really is: from the second press on, A and B arrive swapped when yes is on the right.
    yesLit = yesPhase === 1 && yesNow === "right" && (b === "A" || b === "B") ? (b === "A" ? "B" : "A") : b;
    if (yesPhase === 0 && (b === "A" || b === "B")) {
      yesSeen = b;
      setYes(b === "B" ? "right" : "bottom"); // the right-hand button reads as A from now on
      yesPhase = 1;
      drawYours("");
    } else if (yesPhase === 1 && b === "B") {
      setYes(yesNow, true);
      yesKept = true;
      next();
    } else {
      drawYours(yesPhase === 0 ? `That's ${b}. Press the one you use to say yes.` : b === "A" ? "That's yes. Now the one you use to go back." : `That's ${b}. Press the one you use to go back.`);
    }
    return;
  }
  if (b === "B") {
    if (s === "fit") apply(original);
    if (s === "compare") {
      apply(base, true);
      if (curveMode) setResponse(response0);
      kept = true;
    }
    if (s === "buttons") return finish();
    return next();
  }
  if (s === "others") {
    if (b === "A") next();
  } else if (s === "fit") {
    if (b === "A") hitKey();
    else if (b === "Left" || b === "Right") {
      apply(speed * (b === "Right" ? 1.1 : 1 / 1.1));
      pill(b === "Right" ? "Speed: a touch quicker" : "Speed: a touch calmer");
    }
  } else if (s === "compare") {
    if (b === "LB" || b === "Left") tryOption("quick");
    else if (b === "RB" || b === "Right") tryOption("calm");
    else if (b === "A") {
      apply(speed, true);
      if (curveMode) setResponse(trying === "quick" ? response0 : "gentle", true);
      saved = kept = true;
      next();
    }
  } else if (s === "start") {
    if (b === "Up" || b === "Down") {
      pick = b === "Up" ? 0 : 1;
      drawStart();
    } else if (b === "A") {
      ctx.invoke("settings_set", { name: "start-with-windows", value: pick === 0 ? "on" : "off", save: true });
      next();
    }
  } else if (b === "A") {
    finish();
  }
}

export function wire(c: SetupCtx) {
  ctx = c;
  c.listen?.("press", (e) => { useInput("pad"); press(String(e.payload)); });
  c.listen?.("stick", (e) => onStick(Number(e.payload.tilt), Number(e.payload.lt)));
  c.listen?.("pads", (e) => { padHere = !!e.payload; inputMode = padHere ? "pad" : "keys"; if (active) redraw(); });
  addEventListener("pointermove", (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    if (active) track(performance.now());
  });
  addEventListener("keydown", (e) => {
    if (!active) return;
    const keys: Record<string, string> = { Enter: "A", " ": "A", Escape: steps[step] === "yours" ? "Menu" : "B", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right" };
    const b = keys[e.key];
    if (b) {
      e.preventDefault();
      e.stopImmediatePropagation();
      useInput("keys");
      press(b);
    }
  }, true);
  // The mouse: a key, a half, a row, or a hint at the bottom.
  addEventListener("pointerdown", (e) => {
    if (!active) return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    const t = e.target as HTMLElement;
    const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
    const tr = t.closest<HTMLElement>("[data-try]")?.dataset.try;
    const pk = t.closest<HTMLElement>("[data-pick]")?.dataset.pick;
    useInput("keys");
    if (act) press(act);
    else if (tr) press(tr === "quick" ? "LB" : "RB");
    else if (pk !== undefined) { pick = Number(pk); press("A"); }
    else if (steps[step] === "fit" && t.closest("#stage")) press("A");
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  addEventListener("resize", () => { if (active && steps[step] === "fit" && key < KEYS.length) drawKey(false); });
  // Back in front (from another program's settings): look again for programs that listen.
  addEventListener("focus", () => {
    if (active && steps[step] === "others") ctx.invoke("settings_conflicts").then((l: Conflict[] | undefined) => { found = l ?? found; drawOthers(); });
  });
  // Closed half way (the window's ×): never leave a half-fitted speed behind.
  addEventListener("pagehide", () => { if (active && !saved) ctx.invoke("settings_set", { name: "pointer-speed", value: String(original), save: false }); });
}
