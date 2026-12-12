export const promptText = (played) => played ? 'Click to continue' : 'Click to enter'; // the start prompt: the first visit enters, a game already played continues
export const TITLE = 'Sleeping Colosseum'; // provisional working title: the ONE place to rename (start screen and tab title derive from it)
// Menu state: 0 start, 1 playing, 2 paused. e: 'lock' (pointer lock taken), 'unlock' (lock lost, blur, Esc), 'err' (a lock refused after a click on Resume: nothing changes, the menu stays).
// 'idle' (Esc closed the menu and the browser refused the lock): the paused menu falls to the click prompt (state 0, the world and walker untouched); mid-game it reads "Click to continue", the first visit "Click to enter" (promptText).
export const next = (s, e) => (e == 'lock' ? 1 : e > 'u' && s == 1 ? 2 : e == 'idle' && s == 2 ? 0 : s); // e > 'u' is 'unlock' ('lock', 'err' and 'idle' sort below it)
// Key -> event while in state s: Enter / Space enter from the start screen, Esc resumes from the pause menu (a refused lock falls to the click prompt: 'idle'), Esc while playing pauses.
export const evt = (s, c) => (c == 'Escape' ? (s > 1 ? 'lock' : 'unlock') : !s && /^(Ent|Sp)/.test(c) ? 'lock' : '');
// Builds the overlay once; returns show(state). rows = settings: [label, [segment texts], active index, action(index)] (one segmented control each); keys = legend: 'keycaps:action' strings. Touch / gamepad / mute later = one more entry in either list.
// Keydown router for the menus: Enter / Space on the start screen enter (preventDefault stops the focused prompt button's own synthesized click, so exactly one lock request), arrows move focus through the pause controls in DOM order (wrapping, queried at keypress time). Esc while playing hands 'unlock' to go.
export function menuKey(o, s, e, lock, go) {
  const c = e.code, v = evt(s, c);
  if (v == 'lock') e.preventDefault(), s > 1 ? lock().then((r) => r === 0 && go('idle')) : lock(); // Esc in the menu closes it: a granted lock resumes play, a refused one (resolves 0) falls to the click prompt
  else if (v) go(v);
  else if (s > 1 && /^Ar/.test(c)) { const b = [...o.querySelectorAll('.p button')], i = b.indexOf(e.target); e.preventDefault(); b.at(/[DR]/.test(c) ? i + 1 - b.length : i - 1).focus(); }
}
export function initUI(o, lock, rows, keys, seed) { // seed: the maze seed, shown as plain small text under the pause menu
  document.title = TITLE;
  let cur;
  o.innerHTML = `<a><h1>${TITLE}<small>Ancient moonlit ruin</small></h1><button class=g>Click to enter</button></a><div class=p><h1>${TITLE}</h1><button class=r>Resume</button><div><h3>Settings</h3><div class=s>${rows.map(([t, bs, a]) => `<span>${t}</span><div class=q>${bs.map((x, i) => `<button aria-pressed=${i == a}>${x}</button>`).join('')}</div>`).join('')}</div><p>Changing quality reloads.</div><div><h3>Controls</h3><div class=w>${keys.join('\n').replace(/(.*):(.*)/g, '<kbd>$1</kbd><span>$2</span>')}</div></div><small style="flex-basis:100%;opacity:.55;font-size:11px">seed ${seed}</small></div>`;
  const re = o.querySelector('.r'), g = o.querySelector('.g');
  let played; // set once the game has been played: the prompt then says "continue" and the canvas fade-in (CSS: .a0 without .c) does not replay
  re.onclick = lock;
  o.onclick = () => cur || lock();
  o.querySelectorAll('.q').forEach((q, r) => [...q.children].map((x, i) => (x.onclick = () => { rows[r][3](i); for (const c of q.children) c.ariaPressed = c == x; })));
  // CSS: only .a1 (playing) carries the fade-out, so the paused state appears at once (transparent and hidden at the end of the transition; none of it runs while closed).
  return (s) => { cur = s; played ||= s == 1; g.textContent = promptText(played); o.className = 'a' + s + (played ? ' c' : ''); s > 1 && re.focus(); };
}
// FPS readout: s = [frames, window start ms], k = render scale vs native pixels; call once per frame, returns the label about every 250 ms (else ''). Only called while the readout is on.
export const seedUrl = (l, s) => { const u = new URL(l.href); u.searchParams.set('seed', s); u.hash = ''; return u.href; }; // the quality-change reload replays this maze
export const fpsTick = (s, now, k) => { const n = ++s[0], d = now - s[1]; if (d < 250) return ''; s[0] = 0; s[1] = now; return `${(1e3 * n / d).toFixed(0)} fps · ${(d / n).toFixed(1)} ms · ${k.toFixed(2)}x`; };
