// Dev only: draws every Settings preview from preview.ts with Emre's values, labelled, for the design chat.
import * as pv from "./preview";

const s: Record<string, unknown> = { "pointer-speed": 1.5, "pointer-response": "straight", "pointer-boost": false, "pointer-slowest": 0.25, "scroll-speed": 130, "keyboard-auto-open": true, "keyboard-snap": "close", "keyboard-size": 0, "start-with-windows": true, "start-switched-on": false, "pad-connect-on": true, "pad-gone-off": true, "window-edges": "strong", vibration: "normal", "yes-button": "bottom", theme: "graphite", "highlight-colour": "inlay", "highlight-style": "glow", "highlight-motion": "subtle", "button-hints-on-keys": true, "link-clipboard": true };
const map = { pointer: [{ buttons: ["LeftStick"], job: "Move the pointer" }, { buttons: ["A"], job: "Click · hold to drag" }, { buttons: ["View", "Menu"], job: "Inlay on / off", badges: "hold:View+Menu" }], "pointer-rt": [], keyboard: [{ buttons: ["A"], job: "Type · hold for accents" }], "keyboard-rt": [] };
const pads = ["wired"];
const views: [string, string, string?, { device: string; reach: boolean }?][] = [
  ["Pointer", "Find your speed"], ["Pointer", "pointer-speed"], ["Pointer", "pointer-response"], ["Pointer", "pointer-slowest"],
  ["Pointer", "scroll-speed"], ["Pointer", "pointer-boost"], ["Pointer", "window-edges"],
  ["Controller", ""], ["Controller", "Yes and back buttons"], ["Controller", "Other programs using your controller"], ["Controller", "start-with-windows"],
  ["Controller", "start-switched-on"], ["Controller", "pad-connect-on"], ["Controller", "pad-gone-off"],
  ["Buttons", "pointer:1"], ["Look", ""], ["Typing", "keyboard-auto-open"], ["Typing", "keyboard-snap"],
  ["Typing", "link-clipboard", "not linked", { device: "", reach: true }], ["Typing", "link-clipboard", "linked", { device: "Odin 2 Portal", reach: true }],
  ["Typing", "link-clipboard", "out of reach", { device: "Odin 2 Portal", reach: false }], ["Sound & haptics", ""], ["Help", "Run setup again"],
];
const g = document.getElementById("g")!;
g.innerHTML = views.map(([tab, focus, note, link]) =>
  `<div><h3>${tab} · ${focus || "default"}${note ? ` (${note})` : ""}</h3><div class="pv-card">${pv.html({ tab, s, map, pads, focus: focus || undefined, link, others: "Steam" } as unknown as pv.Ctx)}</div></div>`).join("");
// ?still: every picture paused at its still moment (what motion-off shows), for review pictures.
if (location.search.includes("still")) g.querySelectorAll(".pv-card").forEach((c) => pv.still(c));
