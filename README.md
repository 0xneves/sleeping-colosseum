# Hypogeum

A procedural, walkable megalithic catacomb in one self-contained `dist/index.html` (<= 97,000 bytes), raw WebGPU/WGSL, no engine, no assets. Work in progress (slice S1: moonlit test hall).

    npm install
    npm run build       # release -> dist/index.html, size-gated
    npm run build:dev   # unminified, window.__dbg hook
    npm run check       # node tests + size-gate test

Open `dist/index.html` in Chrome or Edge (WebGPU required).

Debug camera (S1): click the canvas for pointer lock (or drag), WASD move, Q/E down/up, Shift faster, no collision. Night scene: fixed moon key light, no shadows yet, so the moon also lights surfaces it should not reach.

Dev build only: `#dbg` / `document.title` / `window.__dbg` show `gpu ok | gen N ms | maxdiff X | PASS/FAIL | tris T` (GPU density vs CPU `evalDensityCPU` on a sampled grid, PASS <= 1e-3), readable with `chrome --headless=new --enable-unsafe-webgpu --dump-dom file://.../dist/index.html`.

Screenshots (real GPU): `npm run shots -- --label v0` builds the release and drives a headed system Chrome (puppeteer-core, throwaway profile in the OS temp dir) to write `shots/<label>/<pose>.png` at 1600x900, printing console errors, adapter and ms/frame. `--bench` renders 2560x1440 with vsync/frame limit off (ms is the rAF interval, i.e. CPU submit rate, not GPU time); `--poses nave,door` selects poses; `--server` uses localhost instead of file://. Poses live in `src/poses.js`: open `dist/index.html?pose=nave` (or `?pose=1`..`5`), keys 1-5 jump at runtime. Page hooks: `window.__ready`, `window.__ms`.

Originality: all code is original; the technique (single-file raw WebGPU) is inspired by a public MIT WebGPU demo, no code or assets copied.
