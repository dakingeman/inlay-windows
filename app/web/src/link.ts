// W19 B3 + C2: linking with Inlay on Android, the PC's side. Every screen and state is here; the link itself (finding
// each other on the home network, the code check, encryption) is not built yet, so a stand-in walks the states.
// ponytail: stand-in only. Settings shows this section in the browser preview and check mode until the real link exists.
export type Phase = "intro" | "waiting" | "typing" | "ranout" | "linked";
export const LIFE = 300_000; // a code lasts 5 minutes and works once

export const link = {
  sheet: null as Phase | null,
  device: "", // the linked handheld's name, "" when not linked
  typed: 0, // digits the handheld has typed so far
  code: "",
  since: 0, // when this code was made
  reach: true,
};

export function newCode() {
  link.code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  link.typed = 0;
  link.since = performance.now();
}

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const PATH = "Inlay › Settings › Typing › Link with your PC";

/// The sheet's top part (title, line, card); its rows (Show the code, New code, Cancel) are ordinary Settings rows.
export function sheetHtml(pc: string, handheld: string): string {
  const p = link.sheet!;
  const boxes = () => `<div data-main class="code${p === "ranout" ? " gone" : ""}">${[...link.code].map((d, i) =>
    `<span class="box${i < link.typed ? " on" : ""}${i === 3 ? " gap" : ""}">${d}</span>`).join("")}</div>`;
  const left = Math.max(0, LIFE - (performance.now() - link.since));
  const drain = `<div class="drain"><i style="animation-duration:${LIFE}ms;animation-delay:${left - LIFE}ms"></i></div>`;
  const [title, sub, card] = {
    intro: ["Link your Android handheld", "Share the clipboard between this PC and Inlay on your handheld.",
      `<ol class="steps"><li>On your handheld: <b>${PATH}</b></li><li>Pick <b>${esc(pc)}</b>, then type the code this PC shows. It lasts 5 minutes and works once.</li></ol>` +
      `<p class="note">Nothing goes to the internet, no account. Windows will ask once if Inlay may use your home network. Say yes so your handheld can find this PC.</p>`],
    waiting: ["Type this code on your handheld", `${PATH} › ${esc(pc)}`,
      boxes() + `<div class="status"><i class="tile tile-wait"></i>Waiting for your handheld</div>` + drain],
    typing: ["Type this code on your handheld", `${PATH} › ${esc(pc)}`,
      boxes() + `<div class="status"><i class="tile tile-wait"></i>${esc(handheld)} is typing · ${link.typed} of 6</div>` + drain],
    ranout: ["This code ran out", "Codes last 5 minutes and work once. Make a new one when your handheld is ready.",
      boxes() + `<div class="status quiet"><i class="tile off"></i>No longer works</div>`],
    linked: ["Linked", "Text you copy now shows on the other device for an hour.",
      `<div class="link-pill"><i class="tile"></i>${esc(pc)} and ${esc(handheld)}</div>`],
  }[p];
  // W31 #2: a sub-page like the others: breadcrumb, a 20/26 title, the card (the code) straight under it.
  return `<div class="sheet ${p}"><p class="crumb">Typing › Link your handheld</p><h1>${title}</h1><p class="sheet-sub">${sub}</p><div class="card link-card">${card}</div></div>`;
}
