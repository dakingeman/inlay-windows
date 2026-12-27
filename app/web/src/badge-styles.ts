// W24: the three button styles (DESIGN_GUIDE §6). Shapes from Android Inlay's BadgePainter (traced from KDE's gamepad
// icon set), redrawn in this badge system: 16-unit box at 70 % of the badge, one 1.5 stroke, round caps and joins.
import tokens from "../design/tokens.json";
const B = tokens.badge, PS = tokens.color.face.ps;
export type ButtonStyle = "xbox" | "playstation" | "switch";
export const FACE_COLOUR: Record<ButtonStyle, Record<string, string>> = {
  xbox: { A: B.xboxA, B: B.xboxB, X: B.xboxX, Y: B.xboxY },
  playstation: { A: PS.A, B: PS.B, X: PS.X, Y: PS.Y },   // cross, circle, square, triangle (Android Design.FACE_PLAYSTATION)
  switch: { A: B.ink, B: B.ink, X: B.ink, Y: B.ink },       // Nintendo letters stay white, as on the pad
};
/// Positions, not jobs: A = bottom, B = right, X = left, Y = top. Switch prints B at the bottom and A on the right.
export const FACE_LETTER: Record<"xbox" | "switch", Record<string, string>> = {
  xbox: { A: "A", B: "B", X: "X", Y: "Y" }, switch: { A: "B", B: "A", X: "Y", Y: "X" },
};
export const PS_GLYPH: Record<string, string> = { A: `<svg viewBox="0 0 16 16"><path d="M3.17 3.17L12.83 12.83M12.83 3.17L3.17 12.83" fill="none" stroke="${PS.A}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`, B: `<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.38" fill="none" stroke="${PS.B}" stroke-width="1.5"/></svg>`, X: `<svg viewBox="0 0 16 16"><rect x="3.61" y="3.61" width="8.78" height="8.78" rx=".4" fill="none" stroke="${PS.X}" stroke-width="1.5" stroke-linejoin="round"/></svg>`, Y: `<svg viewBox="0 0 16 16"><path d="M8 2.26L14.03 12.70L1.97 12.70Z" fill="none" stroke="${PS.Y}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`, View: `<svg viewBox="0 0 16 16"><path d="M4.60 11.23L2.65 6.40 M8.00 10.61L8.00 5.39 M11.40 11.23L13.35 6.40" fill="none" stroke="${B.ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`, Menu: `<svg viewBox="0 0 16 16"><path d="M3.5 4.5h9M3.5 8h9M3.5 11.5h9" fill="none" stroke="${B.ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>` };
export const SWITCH_GLYPH: Record<string, string> = { View: `<svg viewBox="0 0 16 16"><path d="M2.51 8H13.49" fill="none" stroke="${B.ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`, Menu: `<svg viewBox="0 0 16 16"><path d="M2.51 8H13.49M8 2.51V13.49" fill="none" stroke="${B.ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>` };   // View = minus, Menu = plus
export const SHOULDER: Record<ButtonStyle, Record<string, string>> = {
  xbox: { LB: "LB", RB: "RB", LT: "LT", RT: "RT" }, playstation: { LB: "L1", RB: "R1", LT: "L2", RT: "R2" }, switch: { LB: "L", RB: "R", LT: "ZL", RT: "ZR" },
};
export const STICK_LABEL: Record<ButtonStyle, { LS: string; RS: string }> = {
  xbox: { LS: "L", RS: "R" }, playstation: { LS: "L3", RS: "R3" }, switch: { LS: "L", RS: "R" },
};
// The D-pad, sticks, arrows, HOLD, ×2 and "+" are the same in every style.

// W24 centring (measured in Chromium with atkinson_next.ttf): glyph box 0.64 of the badge for every icon (badges.css `.bd svg`),
// and each glyph or label moved by (x, y) × the badge height so its ink sits on the centre. Keys: style:button.
export const GLYPH_BOX = 0.64;
// Re-measured in the app on Windows (5 Dec 2026, WebView2's Chromium, DirectWrite font metrics, at 480 px): the design's
// figures came from Chromium on Linux, where the font's line box differs; here they set letters ~1.7 % low. The
// PlayStation triangle keeps Android's placement (no nudge). badges.ts `check` measures these every check run.
export const NUDGE: Record<string, [number, number]> = {"XBOX:A":[0,-0.001],"XBOX:B":[-0.0094,-0.001],"XBOX:X":[0.01,-0.001],"XBOX:Y":[0,-0.001],"XBOX:View":[0,0.0198],"XBOX:Menu":[0,0],"XBOX:LB":[-0.0031,0.001],"XBOX:RB":[-0.0042,0.001],"XBOX:LT":[-0.0063,0.001],"XBOX:RT":[-0.0052,0.001],"PS:A":[0,0],"PS:B":[0,0],"PS:X":[0,0],"PS:View":[0,-0.0125],"PS:Menu":[0,0],"PS:LB":[0.0125,0.001],"PS:RB":[0.0125,0.001],"PS:LT":[0,0.0031],"PS:RT":[0,0.0031],"SW:A":[-0.0094,-0.001],"SW:B":[0,-0.001],"SW:X":[0,-0.001],"SW:Y":[0,-0.001],"SW:View":[0,0],"SW:Menu":[0,0],"SW:LB":[-0.0042,0.001],"SW:RB":[-0.0052,0.001],"SW:LT":[0.001,0.001],"SW:RT":[0,0.001]};

/// A button's name in words, in a style (paths at the top of the button pages; never typed by hand elsewhere).
export function buttonWord(b: string, st: ButtonStyle): string {
  const face: Record<ButtonStyle, Record<string, string>> = { xbox: FACE_LETTER.xbox, switch: FACE_LETTER.switch, playstation: { A: "Cross", B: "Circle", X: "Square", Y: "Triangle" } };
  const mid: Record<ButtonStyle, Record<string, string>> = { xbox: { View: "View", Menu: "Menu", Xbox: "Xbox" }, playstation: { View: "Create", Menu: "Options", Xbox: "PS" }, switch: { View: "Minus", Menu: "Plus", Xbox: "Home" } };
  const pad: Record<string, string> = { Up: "D-pad up", Down: "D-pad down", Left: "D-pad left", Right: "D-pad right", LeftStick: "Left stick", RightStick: "Right stick" };
  const stick = (s: "L" | "R") => (st === "playstation" ? `${s}3` : `${s === "L" ? "Left" : "Right"} stick click`);
  return face[st][b] ?? mid[st][b] ?? SHOULDER[st][b] ?? pad[b] ?? (b === "L3" ? stick("L") : b === "R3" ? stick("R") : b);
}
