# Hypogeum

A procedural, walkable megalithic catacomb in one self-contained `dist/index.html` (<= 97,000 bytes), raw WebGPU/WGSL, no engine, no assets. Work in progress (slice V1a: one crisp megalithic hall under a neutral readable light).

    npm install
    npm run build       # release -> dist/index.html, size-gated
    npm run build:dev   # unminified, window.__dbg hook
    npm run check       # node tests + size-gate test

Open `dist/index.html` in Chrome or Edge (WebGPU required).

Debug camera (S1): click the canvas for pointer lock (or drag), WASD move, Q/E down/up, Shift faster, no collision. The hall (src/layout.js) is a basilica: nave, two arcades of 7 stacked-drum columns with bases and capitals, round arches, aisles with niches and pilasters, a doorway at -x, an apse arch and a dais at +x, and a roof slab open to the sky with two collapsed breaches. Form: field at 0.25 m, surface nets, then a GPU pass (`proj` in the density shader) Newton-projects every vertex onto the zero set of the same analytic field and writes gradient normals (16 B vertex; the 4th normal byte holds the id of the primitive that made that surface). Light is a temporary neutral key + hemisphere ambient + tone curve (no shadows, no sky yet).

Dev build only: `#dbg` / `document.title` / `window.__dbg` show `gpu ok | gen N ms | maxdiff X proj Y | PASS/FAIL | tris T` (GPU density vs CPU `evalDensityCPU` on a sampled grid, PASS <= 1e-3; GPU-projected vertices vs `projectCPU`, <= 5e-3), readable with `chrome --headless=new --enable-unsafe-webgpu --dump-dom file://.../dist/index.html`.

Screenshots (real GPU): `npm run shots -- --label v0` builds the release and drives a headed system Chrome (puppeteer-core, throwaway profile in the OS temp dir) to write `shots/<label>/<pose>.png` at 1600x900, printing console errors, adapter and ms/frame. `--bench` renders 2560x1440 and reports `window.__bench(120)`: 120 frames, each awaited on `queue.onSubmittedWorkDone()`, average ms (real GPU frame cost, not the rAF interval); `--poses nave,door` selects poses; `--server` uses localhost instead of file://. Poses live in `src/poses.js`: open `dist/index.html?pose=nave` (or `?pose=1`..`5`), keys 1-5 jump at runtime. Page hooks: `window.__ready`, `window.__ms` (rAF interval), `window.__bench(n)`, `window.__gpu` (the page's adapter info, printed by the harness).

Material (V1b): no textures on disk. `proj` also writes the nearest primitive id (lowest index within 6 cm of the nearest surface; CPU twin `primAt`). The solid fragment shader reads that prim record from a storage buffer and builds joints in the prim's own frame: planar running-bond ashlar on walls/floors (world coordinates, so courses align across prims), cylindrical rings of voussoir-like blocks on vaults, radial joints on arches (angle about the arch axis), end joints on column drums, 3D Voronoi cells on rubble and breach rock. On top: recessed bevelled grooves with chipped edges, per-block tint and tilt, grain, pits and cracks from a 64^3 rgba16f tileable noise volume baked on the GPU at load (`src/bake.js`, 7 mips, band-limited per level), bump normals from screen-space derivatives, moss/lichen (`mossM`, takes an openness term for the light slice), stains, puddle+halo (`wetM`), dust. 4x MSAA on the scene pass. `?cam=x,y,z,yaw,pitch[,fov]` and `npm run shots -- --cam ...` give ad-hoc close-ups.

Originality: all code is original; the technique (single-file raw WebGPU) is inspired by a public MIT WebGPU demo, no code or assets copied.
