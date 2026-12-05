export const TITLE = 'Sleeping Colosseum'; // provisional working title: the ONE place to rename (start screen and tab title derive from it)
// Menu state: 0 start, 1 playing, 2 paused. e: 'lock' (pointer lock taken), 'unlock' (lock lost, blur, Esc), 'err' (lock refused: nothing changes, the menu stays).
export const next = (s, e) => (e == 'lock' ? 1 : e == 'unlock' && s == 1 ? 2 : s);
const el = (t, x) => Object.assign(document.createElement(t), x);
// Builds the overlay content once; returns show(state). `rows` = the pause-menu rows, each [text, [[label, action, active]...]]: touch / gamepad / mute later = one more entry.
export function initUI(o, lock, rows) {
  document.title = TITLE;
  const go = el('button', { onclick: lock });
  const row = ([t, bs]) => { const d = el('div', { textContent: t }); d.append(...bs.map(([l, f, on]) => el('button', { textContent: l, onclick() { const r = f(); if (r) this.className = (this.textContent = r) == 'on' ? 'on' : ''; }, className: on ? 'on' : '' }))); return d; };
  o.append(el('h1', { textContent: TITLE }), go, ...rows.map(row));
  return (s) => { o.className = 'a' + s; o.hidden = s == 1; go.textContent = s ? 'resume' : 'enter'; s - 1 && go.focus(); };
}
// FPS readout: s = [frames, window start ms]; call once per frame, returns the label about every 250 ms (else ''). Only called while the readout is on.
export const fpsTick = (s, now) => { const n = ++s[0], d = now - s[1]; if (d < 250) return ''; s[0] = 0; s[1] = now; return (1000 * n / d).toFixed(0) + ' fps ' + (d / n).toFixed(1) + ' ms'; };
