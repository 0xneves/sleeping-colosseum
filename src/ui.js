export const TITLE = 'Sleeping Colosseum'; // provisional working title: the ONE place to rename (start screen and tab title derive from it)
// Menu state: 0 start, 1 playing, 2 paused. e: 'lock' (pointer lock taken), 'unlock' (lock lost, blur, Esc), 'err' (lock refused: nothing changes, the menu stays).
export const next = (s, e) => (e == 'lock' ? 1 : e == 'unlock' && s == 1 ? 2 : s);
// Key -> event while in state s: Enter / Space enter from the start screen, Esc resumes from the pause menu (a refused lock keeps the menu), Esc while playing pauses.
export const evt = (s, c) => (c == 'Escape' ? (s == 2 ? 'lock' : 'unlock') : !s && /^(Ent|Sp)/.test(c) ? 'lock' : '');
// Builds the overlay once; returns show(state). rows = settings: [label, [segment texts], active index, action(index)] (one segmented control each); keys = legend: 'keycaps:action' strings. Touch / gamepad / mute later = one more entry in either list.
export function initUI(o, lock, rows, keys) {
  document.title = TITLE;
  let cur;
  const g = (c, f) => `<div class=${c}>${f}</div>`;
  o.innerHTML = `<div class=i><hr><h1>${TITLE}<small>Ancient moonlit ruin</small></h1><button class=g>Click to enter</button></div><div class=p><button class=r>Resume</button><h3>Settings</h3>${g('w', rows.map(([t, bs, a]) => `<span>${t}</span>` + g('q', bs.map((x, i) => `<button aria-pressed=${i == a}>${x}</button>`).join(''))).join(''))}<p class=n>Changing quality reloads.</p><h3>Controls</h3>${g('w', keys.map((k) => k.replace(/(.*):(.*)/, '<kbd>$1</kbd><span>$2</span>')).join(''))}</div>`;
  const b = [...o.querySelectorAll('.p button')], re = b[0];
  re.onclick = lock;
  o.onclick = () => cur || lock();
  o.querySelectorAll('.q').forEach((q, r) => [...q.children].map((x, i) => (x.onclick = () => { rows[r][3](i); for (const c of q.children) c.ariaPressed = c == x; })));
  // CSS: #o fades between states (.a1 = playing: transparent and hidden at the end of the transition; none of it runs while closed).
  return (s) => { cur = s; o.className = 'a' + s; s == 2 && re.focus(); };
}
// FPS readout: s = [frames, window start ms]; call once per frame, returns the label about every 250 ms (else ''). Only called while the readout is on.
export const fpsTick = (s, now) => { const n = ++s[0], d = now - s[1]; if (d < 250) return ''; s[0] = 0; s[1] = now; return (1000 * n / d).toFixed(0) + ' fps ' + (d / n).toFixed(1) + ' ms'; };
