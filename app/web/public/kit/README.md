# Inlay's device kit (copied, never edit)

Read-only copies of Android Inlay's device kit (`GridKeyboard/tools/video/brand-kit`, agreed 26 Oct 2026): `tokens.js`
(from `GridKeyboard/design`), `controller.prem.js`, `controller.merged.js`, `premium.js`, `kit.js`, `handhelds2.js` (the handheld in the Typing preview, copied 7 Dec 2026). `guide.js` is the
design chat's Home button add-on (`docs/design-W29/W29-guide.js`). Copied 6 Dec 2026.

**Copied from:** Android Inlay `v1.3.0-1-g8bd9e66` (commit `8bd9e66`, 8 Nov 2026); checked identical 7 Dec 2026.
`app/web/scripts/kit.mjs` compares every copied file with Android's byte for byte before each build and fails on any
difference; `README.md` and `guide.js` are Windows' own and listed there. Without Android's folder the check is skipped.

- Never change a shape here. If Android's kit changes, copy the files again.
- Loaded as plain scripts before Settings (`settings.html`); `src/kitmap.ts` draws the map around them.
- The PlayStation outline is after Tokyoship's "Dualshock 4 Layout" (Wikimedia Commons, CC BY 3.0): see CREDITS.md.
