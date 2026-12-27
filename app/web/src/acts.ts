// W22 "acts as": what a controller job is on a mouse or keyboard, from the job map (settings_window.rs key_name gives
// the key names in the user's keyboard language). Filled plate = press this; hollow outline = what it acts as.
// The icons are the design chat's files as they are (docs/design-W22/icons).
import "./acts/acts.css";
import left from "./acts/mouse-left.svg?raw";
import right from "./acts/mouse-right.svg?raw";
import middle from "./acts/mouse-middle.svg?raw";
import move from "./acts/mouse-move.svg?raw";
import scroll from "./acts/mouse-scroll.svg?raw";
import aLeft from "./acts/arrow-left.svg?raw";
import aUp from "./acts/arrow-up.svg?raw";
import aDown from "./acts/arrow-down.svg?raw";
import aRight from "./acts/arrow-right.svg?raw";

export type Acts = { mouse: string } | { keys: string[][] } | null | undefined;

// Keys with no printed name are drawn (W31 #1): settings_window.rs key_name names them "arrow-…" and "media-…".
// Media icons in the arrows' family: 24 box, 1.8 stroke, round caps and joins.
const ico = (d: string, label: string) => `<svg role="img" aria-label="${label}" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
// The mouse's other buttons on the same body (W39: one thinner body, no cross lines): an arrow, or two strokes for a double-click.
const BODY = "M6.4 8.6a5.6 5.6 0 0 1 11.2 0v6.8a5.6 5.6 0 0 1-11.2 0z";
const MOUSE: Record<string, [string, string, string]> = {
  left: [left, "left click", "left mouse button"],
  right: [right, "right click", "right mouse button"],
  middle: [middle, "middle click", "middle mouse button"],
  move: [move, "moving the mouse", "moving the mouse"],
  scroll: [scroll, "the scroll wheel", "the mouse's scroll wheel"],
  back: [ico(`${BODY} M14.6 12H9.6M11.7 9.9L9.6 12L11.7 14.1`, "Back mouse button"), "back", "the mouse's back button"],
  forward: [ico(`${BODY} M9.4 12H14.4M12.3 9.9L14.4 12L12.3 14.1`, "Forward mouse button"), "forward", "the mouse's forward button"],
  // RT + a right-stick flick (Emre, 10 Dec 2026): both side buttons, back then forward.
  "back-forward": [ico(`${BODY} M14.6 12H9.6M11.7 9.9L9.6 12L11.7 14.1`, "Back mouse button") + ico(`${BODY} M9.4 12H14.4M12.3 9.9L14.4 12L12.3 14.1`, "Forward mouse button"), "back / forward", "the mouse's back and forward buttons"],
  double: [ico(`${BODY} M10.4 6.8v3.4M13.6 6.8v3.4`, "Double-click"), "double-click", "a double-click"],
};
const SPEAKER = "M4 9.5H7L11 6V18L7 14.5H4Z";
const ARROWS: Record<string, [string, string]> = {
  "arrow-left": [aLeft, "left arrow"], "arrow-up": [aUp, "up arrow"], "arrow-down": [aDown, "down arrow"], "arrow-right": [aRight, "right arrow"],
  "media-volume-up": [ico(`${SPEAKER}M15 12H20M17.5 9.5V14.5`, "Volume up"), "volume up"],
  "media-volume-down": [ico(`${SPEAKER}M15 12H20`, "Volume down"), "volume down"],
  "media-mute": [ico(`${SPEAKER}M15.5 9.5L20 14M20 9.5L15.5 14`, "Mute"), "mute"],
  "media-play-pause": [ico("M5 6.5V17.5L12 12Z M15.5 7V17M19.5 7V17", "Play / pause"), "play / pause"],
  "media-next": [ico("M6 6.5V17.5L14 12Z M18 6.5V17.5", "Next track"), "next track"],
  "media-previous": [ico("M18 6.5V17.5L10 12Z M6 6.5V17.5", "Previous track"), "previous track"],
  "media-stop": [ico("M7 7H17V17H7Z", "Stop"), "stop"],
  "media-back": [ico("M12 3.8A8.2 8.2 0 1 0 12 20.2A8.2 8.2 0 1 0 12 3.8Z M15.5 12H8.5M11 9.5L8.5 12L11 14.5", "Browser back"), "browser back"],
  "media-forward": [ico("M12 3.8A8.2 8.2 0 1 0 12 20.2A8.2 8.2 0 1 0 12 3.8Z M8.5 12H15.5M13 9.5L15.5 12L13 14.5", "Browser forward"), "browser forward"],
  "media-refresh": [ico("M18.5 12A6.5 6.5 0 1 1 16.6 7.4M17 4V7.6H13.4", "Refresh"), "refresh"],
  "media-home": [ico("M5 11L12 5L19 11M7 9.5V19H17V9.5", "Browser home"), "browser home"],
};
/// One keycap's insides: the key's name, or its picture for keys with no printed name. Every keycap goes through here.
export const capInner = (k: string) => (ARROWS[k] ? quiet(ARROWS[k][0]) : esc(k));
export const isDrawn = (k: string) => !!ARROWS[k];
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
// The label is said once for the whole group, so the pictures inside are hidden from screen readers.
const quiet = (svg: string) => svg.replace(/ role="img" aria-label="[^"]*"/g, ' aria-hidden="true"');

/// For screen readers: "Same as left mouse button", "Same as Ctrl plus C".
export function say(a: Acts): string {
  if (!a) return "";
  if ("mouse" in a) return `Same as ${MOUSE[a.mouse]?.[2] ?? a.mouse}`;
  return "Same as " + a.keys.map((g) => g.map((k) => ARROWS[k]?.[1] ?? k).join(" or ")).join(" plus ");
}

/// The quiet "acts as" group. `words`: always with "Same as" first and the mouse action named (previews); in Settings
/// they show only when the group sits under the words (class "under").
export function acts(a: Acts, words = false): string {
  if (!a) return "";
  let inner: string;
  if ("mouse" in a) {
    const m = MOUSE[a.mouse];
    if (!m) return "";
    inner = quiet(m[0]) + `<span class="acts-w">${m[1]}</span>`; // the words show only under the words or in pictures (CSS)
  } else {
    inner = a.keys.map((g) => g.map((k) => `<span class="acts-key${isDrawn(k) ? " arrow" : ""}">${capInner(k)}</span>`).join("")).join(`<span class="plus">+</span>`);
  }
  return `<span class="acts${words ? " acts-words" : ""}" role="img" aria-label="${esc(say(a))}"><span class="acts-same">Same as</span>${inner}</span>`;
}
