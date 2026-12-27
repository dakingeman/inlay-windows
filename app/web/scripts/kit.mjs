// The device kit is a one-way copy from Android Inlay (public/kit/README.md). Runs before every build: every copied
// file must match its Android original byte for byte, so a hand edit or a stale copy fails the build. Android's folder
// is only read. On a PC without it (anyone else's build) the check says it was skipped and passes.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
const android = process.env.INLAY_ANDROID ?? `${homedir()}/AndroidStudioProjects/GridKeyboard`;
const kit = new URL("../public/kit/", import.meta.url);
const copied = {
  "tokens.js": "design/tokens.js",
  "controller.prem.js": "tools/video/brand-kit/controller.prem.js",
  "controller.merged.js": "tools/video/brand-kit/controller.merged.js",
  "premium.js": "tools/video/brand-kit/premium.js",
  "kit.js": "tools/video/brand-kit/kit.js",
  "handhelds2.js": "tools/video/brand-kit/handhelds2.js",
};
// Windows' own files, not from Android: guide.js is the design chat's Home button (docs/design-W29/W29-guide.js).
const ours = ["README.md", "guide.js"];

const bad = [];
for (const f of readdirSync(kit)) if (!(f in copied) && !ours.includes(f)) bad.push(`${f}: not listed in scripts/kit.mjs`);
if (!existsSync(android)) {
  console.log(`kit: Android's folder isn't on this PC, byte check skipped (${Object.keys(copied).length} files)`);
} else {
  for (const [f, src] of Object.entries(copied)) {
    const a = `${android}/${src}`;
    if (!existsSync(a)) bad.push(`${f}: ${src} is gone from Android`);
    else if (!existsSync(new URL(f, kit))) bad.push(`${f}: missing here`);
    else if (!readFileSync(a).equals(readFileSync(new URL(f, kit)))) bad.push(`${f}: differs from Android's ${src} (edited, or Android changed: copy it again)`);
  }
}
if (bad.length) { console.error("kit check failed:\n  " + bad.join("\n  ")); process.exit(1); }
if (existsSync(android)) console.log(`kit: ${Object.keys(copied).length} files match Android byte for byte`);
