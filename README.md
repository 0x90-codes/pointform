# POINTFORM

A local-first image reconstruction and visual simulation tool.

Pointform transforms ordinary images into interactive particle systems, depth reliefs, geometric structures, and animated abstract fields. It combines a custom WebGL 2 transform-feedback simulation with a small, dependency-free browser application. It is designed to run on your own machine, without accounts, remote image processing or an external runtime service.

![Pointform running in the browser with its built-in torus knot](docs/browser-preview.jpg)

*Version 0.2.0, actual browser screenshot using the Canvas 2D fallback. The WebGL 2 renderer is selected automatically where supported.*

## Quick start

Requires Node.js 20 or newer and a recent browser. WebGL 2 is preferred; a Canvas 2D fallback is available.

```sh
# From the extracted repository:
cd pointform
npm run dev
```

Open **http://127.0.0.1:5173** (or `http://localhost:5173`). No `npm install` is required. The server has no runtime packages.

Alternative port:

```sh
npm run dev -- --port 8080
```

On Arch Linux / Omarchy, use a recent Chromium or Firefox with hardware acceleration enabled. If the port is occupied, choose another port. The server intentionally binds to the loopback address only.

## Workbench

The image takes up the workspace. The bottom tray shows the rendering mode and three context-sensitive adjustments, while **Adjust** reveals the other image, tone, view, motion, and tool settings. Drag a number horizontally to change it; hold Shift for finer changes. Click to type a value and press Enter, or double-click a value to restore its default.

Seven output families appear in the mode selector. Relief and Flow are treatments within Particles; choose them under Adjust or with keys 2 and 3. All nine rendering paths are retained, including in existing JSON presets. Four visually distinct studies replace the old long preset menu. Source colors are not restricted by the neutral user interface.

## What it does

| Mode | Implementation |
| --- | --- |
| Particle field | GPU-rendered, antialiased points that preserve sampled image colors |
| Depth relief | Luminance-derived height field with orbit, pan, and zoom |
| Flow field | Animated 3D vector field, integrated by the particle simulator |
| Wire mesh | Indexed edges connecting neighboring valid image samples |
| Contours | Interpolated marching-squares isolines, rendered as GPU line segments |
| Constellation | Sparse, seeded local edges with weighted stars |
| Chromatic | Instanced RGB layers separated along the depth axis |
| Voronoi cells | Fragment-shader nearest-site tessellation with source-color sampling |
| ASCII | Colored, intensity-mapped glyphs rendered by Canvas 2D |

The original source specimen is a procedurally shaded torus knot, generated at startup. You can replace it with any supported local image (PNG, JPEG, WebP, GIF, BMP, AVIF; browser decoding support varies). Drop an image into the viewport, paste it, or use the import button.

### Simulation and controls

The GPU simulator maintains a position and velocity vector per particle in two ping-pong buffers. For each simulation substep it integrates:

- Spring attraction towards the original image sample.
- Velocity damping and gravity.
- Coherent trigonometric vector fields and global swirl.
- Local repulsion, attraction, and vortex forces around the pointer.
- Expanding radial shockwaves.
- Seeded dispersal and spring-driven reassembly.

With **Morph on replacement** enabled, the new image's sample positions begin from the previous simulation's positions. The geometry transitions into the new image with spring motion. Colors switch immediately; this is not optical-flow morphing. Morphing applies to running particle geometry modes only.

The UI exposes sample budget (up to 450,000 samples before alpha/darkness masking on WebGL 2), point diameter, elevation, exposure, palette, background, physics parameters, camera orientation, simulation speed, seed and source masking. Chromatic mode draws up to three instances per valid sample. Actual counts and frame cadence are available under Adjust → Tools → Renderer information, not shown over the image. Larger sources are downscaled to a maximum 1,400 pixels per side, and image files are limited to 32 MB.

Mode-dependent controls are disabled or hidden where they do not apply. Contours are static geometry; Voronoi and ASCII are camera-aligned 2D modes with lightweight pointer-responsive displacement rather than the particle simulator.

### Keyboard and pointer

| Input | Action |
| --- | --- |
| `1` through `9` | Change reconstruction mode |
| Space | Pause / resume playback |
| `D` | Disperse / reassemble |
| `F` | Shockwave from view center |
| `R` | Restart current particle simulation |
| `O` | Import image |
| `0` | Reset camera |
| `A` | Open adjustments |
| `?` | Show keyboard shortcuts |
| Double-click image | Reset camera |
| Drag a number | Adjust value (Shift for fine adjustment) |
| Double-click number | Restore its default |
| Drag | Orbit geometry (pan in 2D modes) |
| Shift + drag | Pan |
| Wheel | Zoom |
| Hover | Apply the selected pointer force |
| Click in viewport | Emit a shockwave in particle geometry modes |

### Custom shader

Under Adjust → Tools, use the vertex shader editor to implement your own GLSL position transformation:

```glsl
vec3 customEffect(vec3 p, vec3 base, float time) {
    p.z += sin(base.x * 14.0 + time * 2.0) * 0.13;
    return p;
}
```

The function receives the simulated world position, the immutable image sample, and playback time. The app compiles the new shader before replacing the current program and reports GLSL compiler/linker errors. Invalid edits retain the previous working program. Custom code is local and affects rendered GPU geometry, not the simulated positions or PLY export. Avoid expensive or unbounded loops because they can make the GPU unresponsive.

### Export

- **PNG**: current viewport raster, including the optional grid.
- **2× PNG**: the same view rendered at twice the viewport resolution, capped at 4096 px on the longest edge. Interface elements are not included.
- **WebM**: silent canvas recording, up to 20 seconds, using the browser's MediaRecorder and WebM codec support. Click Record again to stop. Changing source or render mode stops the recording.
- **PLY**: binary little-endian positions and palette-transformed RGB of the current base simulation, suitable for point-cloud tooling like Blender or MeshLab. No camera transform, chromatic instances, line topology, or custom vertex shader deformation is baked in.
- **JSON**: versioned and validated preset containing parameters, camera, palette, and custom shader. The source image itself is intentionally excluded.

## Architecture

```text
image decode + procedural specimen
             |
             v
    stratified RGBA sampling -----> marching-squares contours
             |
             +-----> immutable image positions + sample colors
             |
             v
   transform feedback (ping-pong position + velocity buffers)
             |
             +-----> points / indexed lines / RGB instances
             |
             v
     vertex transform -> camera -> fragment shader -> framebuffer
             |
             +-----> PNG / WebM / binary PLY

  2D alternate paths:
      source texture -> Voronoi fragment shader
      source pixels  -> Canvas 2D ASCII renderer
```

| File | Responsibility |
| --- | --- |
| `src/model.js` | Pure sampling, topology, contours, palettes, validation and binary export |
| `src/shaders.js` | GLSL ES 3.00 simulation, geometry and screen programs |
| `src/renderer.js` | WebGL 2 resource ownership, transform feedback, recovery, drawing and export |
| `src/renderer-common.js`, `src/simulation-spec.js` | Shared projection, ASCII, frame metrics, numerical constants and seeded scatter |
| `src/settings-store.js`, `src/control-panel.js` | Immutable settings and DOM adjustment controls |
| `src/image-worker.js`, `src/image-jobs.js`, `src/image-processor.js` | Worker RPC, transferable geometry and latest-only scheduling |
| `src/source-controller.js`, `src/exports.js` | Source lifetime and export/recording coordination |
| `src/cpu-renderer.js` | Software spring dynamics, projected points and lines, clipped Voronoi cells, and exports |
| `src/controls.js` | Pure numeric scrubbing and snapping |
| `src/demo.js` | Procedural specimen and bounded image decoding |
| `src/app.js` | Application orchestration, pointer/keyboard events and dialogs |
| `server.mjs` | Loopback-only static HTTP server, content security policy and MIME handling |

Image decode, the procedural specimen, sample generation and contour extraction run in a dedicated module worker when Worker and OffscreenCanvas are supported. Typed geometry buffers transfer directly to the rendering thread; a latest-only queue coalesces rapid edits and discards obsolete results. A main-thread fallback remains available for older browsers.

The settings store publishes immutable, validated snapshots; the control panel, source pipeline, renderer and export controller have separate lifetimes. On WebGL context loss, Pointform stops drawing and rebuilds GPU resources from the most recent committed source, geometry and valid shader when the browser restores the context. The simulation restarts from its base positions; source, settings and playback state remain intact.

The source uses modern JavaScript ES modules and GLSL rather than a framework or TypeScript build step. This keeps the repository easy to inspect and makes launch independent of external package availability.

## Testing

```sh
npm run check
npm test
```

The Node suite covers deterministic sampling and topology, validation, contour interpolation, binary PLY, the loopback server, settings snapshots, worker RPC and coalescing, stale source replacement, and shared simulation functions.

On Linux, the following compiles the actual runtime GLSL ES shaders using EGL/GLES, checks framebuffer output, and compares transform-feedback results against the JavaScript integrator under seeded scatter, motion, vortex and shockwave forces.

```sh
python3 scripts/check-gles.py
```

Full Chromium integration tests explicitly require the selected backend (no silent fallback). They exercise both renderer paths, the image worker, empty/invalid imports, all output families, adjustment and preset controls, custom shader errors, synthetic WebGL context loss/recovery, export formats and mobile layout. WebM is tested when the browser advertises support.

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -r scripts/requirements-test.txt
python -m playwright install chromium
python scripts/browser-smoke.py --backend webgl
python scripts/browser-smoke.py --backend cpu
```

GitHub Actions runs Node 20/22/24, native Mesa GLES, and separate strict browser jobs for WebGL 2 (via SwiftShader) and Canvas 2D. The browser jobs also produce screenshots, exports and small benchmark reports as workflow artifacts.

### Reproducible performance measurements

Run against the GPU in your own machine (hardware acceleration must be enabled, and the browser must actually select that GPU):

```sh
python scripts/benchmark.py --headed --backend webgl --engine native \
  --budgets 30000,120000,450000 --output artifacts/hardware.json
# Compare against the software renderer:
python scripts/benchmark.py --backend cpu --budgets 3000,30000,60000 \
  --output artifacts/cpu.json
```

The benchmark imports a deterministic 760 × 760 opaque RGB image, sweeps requested sample budgets at a fixed viewport, warms up, and measures rolling render cadence, frame-interval p95, CPU draw submission p95 and geometry update latency. Each JSON report includes the actual sample count, browser version and graphics renderer identity. CPU submission does **not** measure GPU execution time. SwiftShader and llvmpipe are software drivers, not discrete-GPU benchmarks. There are no claimed RTX or other hardware FPS numbers without measurements from that hardware.

## Known limitations

- The software renderer uses Canvas 2D and caps its sample budget at 60,000 and drawing cadence at 30 fps. Its projection and rasterization are approximate; custom GLSL requires the GPU path. No specific frame rate is guaranteed.
- Depth relief represents image luminance, not true inferred 3D depth or a recovered 3D object.
- This is a first-release visual laboratory, not a physically accurate fluid solver. Interaction is approximate in rotated 3D views.
- Seeded sampling and targets are reproducible; browser frame timing and floating-point GPU behavior can affect the simulation trajectory.
- Voronoi uses a local nearest-site neighborhood in a fragment shader, not a mesh with explicitly exported polygon boundaries.
- Animated source files are decoded as a single still frame. GIF export, audio, learned depth estimation and remote image processing are not included.
- Browser GPU and MediaRecorder support vary. Reduce sample budget or point diameter on lower-powered hardware.
- Importing a different source changes sample count; geometric morphing does not perform image feature matching.
- Browser CI uses Chromium; Firefox, Safari, real mobile devices and discrete-GPU performance require additional validation.

## License

MIT. See [LICENSE](LICENSE). The locally bundled DM Mono typeface is under the SIL Open Font License; see [assets/FONT-LICENSE.txt](assets/FONT-LICENSE.txt).
