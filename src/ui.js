export const TITLE = 'Hypogeum'; // the one place to rename (template.html <title> is only the pre-script fallback; a test keeps it equal)
// Menu state: 0 start, 1 playing, 2 paused. e: 'lock' (pointer lock taken), 'unlock' (lock lost, blur, Esc), 'err' (lock refused: nothing changes, the menu stays).
export const next = (s, e) => (e == 'lock' ? 1 : e == 'unlock' && s == 1 ? 2 : s);
const el = (t, x) => Object.assign(document.createElement(t), x);
// Builds the overlay content once; returns show(state). `rows` = the pause-menu rows, each [text, [[label, action, active]...]]: touch / gamepad / mute later = one more entry.
export function initUI(o, lock, rows) {
  document.title = TITLE;
  const go = el('button', { onclick: lock });
  const row = ([t, bs]) => { const d = el('div', { textContent: t }); d.append(...bs.map(([l, f, on]) => el('button', { textContent: l, onclick: f, className: on ? 'on' : '' }))); return d; };
  o.append(el('h1', { textContent: TITLE }), go, ...rows.map(row));
  return (s) => { o.className = 'a' + s; o.hidden = s == 1; go.textContent = s ? 'resume' : 'enter'; s - 1 && go.focus(); };
}
