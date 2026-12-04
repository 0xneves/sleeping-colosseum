# Hypogeum

A procedural, walkable megalithic catacomb in one self-contained `dist/index.html` (<= 97,000 bytes), raw WebGPU/WGSL, no engine, no assets. Work in progress (slice S1: moonlit test hall).

    npm install
    npm run build       # release -> dist/index.html, size-gated
    npm run build:dev   # unminified, window.__dbg hook
    npm run check       # node tests + size-gate test

Open `dist/index.html` in Chrome or Edge (WebGPU required).

Debug camera (S1): click the canvas for pointer lock (or drag), WASD move, Q/E down/up, Shift faster, no collision. Night scene: fixed moon key light, no shadows yet, so the moon also lights surfaces it should not reach.

Dev build only: `#dbg` / `document.title` / `window.__dbg` show `gpu ok | gen N ms | maxdiff X | PASS/FAIL | tris T` (GPU density vs CPU `evalDensityCPU` on a sampled grid, PASS <= 1e-3), readable with `chrome --headless=new --enable-unsafe-webgpu --dump-dom file://.../dist/index.html`.

Originality: all code is original; the technique (single-file raw WebGPU) is inspired by a public MIT WebGPU demo, no code or assets copied.
