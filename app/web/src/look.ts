// Settings › Look: Android Inlay's themes and highlight colours (Palette.tones, Palette.accents), shared by the
// Settings page (names) and the keyboard (colours). Rust keeps the same names in settings.rs and sends the picked hex.
// The colours live in design/tokens.json (W32): keyboard.themes and color.accents.
import { keyboard, color } from "../design/tokens.json";

export interface Theme { bg: string; key: string; special: string; light?: boolean; edge?: string }
export const THEME: Record<string, Theme> = keyboard.themes; // graphite's window is the same as Settings' (W17 #14)
export const THEMES: [string, string][] = Object.keys(THEME).map((n) => [n, n === "oled" ? "OLED" : n[0].toUpperCase() + n.slice(1)]);

const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/// The fine line round a key drawn too small for letters (27 Dec 2026: OLED's examples were hard to see on his OLED
/// screen): the theme's own key colour, made just bright (on Light, dark) enough to be seen. The themes don't change.
export const keyLine = (t: Theme): string => {
  if (t.edge) return t.edge;
  const from = [1, 3, 5].map((i) => parseInt((t.light ? t.special : t.key).slice(i, i + 2), 16));
  for (let k = 1; ; k *= t.light ? 0.98 : 1.02) {
    const hex = "#" + from.map((c) => Math.min(255, Math.round(c * k)).toString(16).padStart(2, "0")).join("");
    if (contrast(hex, t.bg) >= color.contrast.marks) return hex;
  }
};

/// Same names and order as settings.rs COLOURS (Rust draws the pointer's key, chips and tray in them).
export const HEX: Record<string, string> = Object.fromEntries(Object.entries(color.accents).map(([n, hex]) => [n.toLowerCase(), hex]));
export const COLOURS: [string, string][] = Object.keys(HEX).map((n) => [n, n[0].toUpperCase() + n.slice(1)]);

export const STYLE_HINT: Record<string, string> = {
  glow: "Your colour with a soft ring round it",
  solid: "Your colour, nothing else. The simplest",
  outline: "The key stays dark with a ring of your colour",
  lift: "The key rises, tinted, with a bar under its letter",
};
export const MOTION_HINT: Record<string, string> = {
  instant: "Jumps straight to the next key",
  subtle: "Leaves a quick trace of where it was",
  fluid: "Glides from key to key",
};
/// Android Inlay's sound packs, its order and words.
export const SOUND_HINT: Record<string, string> = {
  off: "The keyboard stays silent",
  soft: "A gentle thud with a crisp click",
  thock: "A deep, rounded mechanical key",
  tactile: "Dry, crisp switch clicks, no notes",
  typewriter: "A metal strike, with a small bell on Enter",
  felt: "Very soft taps for playing at night",
  chime: "Wooden mallet notes",
  glass: "Tiny tuned taps on glass",
  pop: "Round little drops, each on its own note",
  retro: "Short 8-bit blips, like a handheld's menus",
};
