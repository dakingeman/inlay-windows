// Guide / Home button variant of the device kit. The kit's drawings stay untouched; one round button is added
// in the kit's own button style (fill #0F1115, edge #A7AEBC 2.5, pressed = accent + the kit's masked ring).
const GUIDE_GLYPH={
  house:(c)=>`<path d="M-7.5 0.5 L0 -6.5 L7.5 0.5 M-5 -1.6 V6.5 H5 V-1.6" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`,
  ring:(c)=>`<circle r="6.5" fill="none" stroke="${c}" stroke-width="2.4" vector-effect="non-scaling-stroke"/><circle r="2.2" fill="${c}"/>`,
  none:()=>''
};
function _kitFrame(style){
  // button centres in the kit's 657-wide frame, measured by lighting each once
  const W=657, P=kitPositions(style,W), tmp=document.createElement('div'); tmp.innerHTML=kitController(style,{},W);
  const vb=tmp.firstChild.getAttribute('viewBox').split(' ').map(Number), f={};
  for(const k in P) f[k]={x:P[k].x+vb[0], y:P[k].y+vb[1], w:P[k].w, h:P[k].h};
  return f;
}
// Where the guide / Home button sits, in the kit's 657 frame. One rule on every controller (W29, 5 Dec 2026):
// on the body's centre line (the middle of View and Menu), at the height with the most open space around it,
// measured on the kit's own drawing (guide-fit.py: distance to the nearest line or button, on a 2x render).
// One size everywhere: r 17 (the PlayStation face buttons; a touch smaller than Xbox and Switch faces, so it reads
// as the system button, not a fifth face button). Clearance to the nearest part, edge to edge: Xbox 25, PS 30, Switch 45
// (the tightest gap between face buttons in the kit is 14).
const GUIDE_SPOT={xbox:{x:357.5,y:132.5,r:17}, ps:{x:329.4,y:242.0,r:17}, switch:{x:328.5,y:164.7,r:17}};
function guideSpot(style){ return GUIDE_SPOT[style]; }
let _gid=0;
function kitControllerGuide(style,on,W,glyph){ const mid='ringG'+(++_gid);
  on=on||{}; let svg=kitController(style,on,W); const s=guideSpot(style), lit=!!on.Guide, g=GUIDE_GLYPH[glyph||'house'];
  let add='';
  if(lit){
    add+=`<mask id="${mid}" maskUnits="userSpaceOnUse" x="-5000" y="-5000" width="10000" height="10000"><rect x="-5000" y="-5000" width="10000" height="10000" fill="#fff"/><circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="#000" stroke="#000" stroke-width="7"/></mask>`+
         `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="none" stroke="#72D6E8" stroke-width="12" mask="url(#${mid})"/>`+
         `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="#72D6E8" stroke="#72D6E8" stroke-width="2.5" vector-effect="non-scaling-stroke"/>`;
  } else add+=`<circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="#0F1115" stroke="#A7AEBC" stroke-width="2.5" vector-effect="non-scaling-stroke"/>`;
  add+=`<g transform="translate(${s.x} ${s.y-0.45*s.r/15}) scale(${s.r/15})">${g(lit?'#0B0F17':'#C9CCD3')}</g>`;
  return svg.replace(/<\/svg>\s*$/, `<g class="guide" data-for="Guide">${add}</g></svg>`);
}
