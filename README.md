# Hypogeum

A procedural, walkable megalithic catacomb in one self-contained `dist/index.html` (<= 97,000 bytes), raw WebGPU/WGSL, no engine, no assets. Work in progress (slice S0: skeleton and gates).

    npm install
    npm run build       # release -> dist/index.html, size-gated
    npm run build:dev   # unminified, window.__dbg hook
    npm run check       # node tests + size-gate test

Open `dist/index.html` in Chrome or Edge (WebGPU required).

Originality: all code is original; the technique (single-file raw WebGPU) is inspired by a public MIT WebGPU demo, no code or assets copied.
