# AI Orb — Quantum Flow V4

Independent visual recreation of the reference screenshot, focused on beauty and animation. Not the original QuantBot software.

## Launch

Run `python3 -m http.server 8080` in the repository and open http://localhost:8080, or open index.html directly in a modern browser. No network or external library is required by V4 or GPU Lab.

## V4 dashboard

- 120–2,400 requested procedural trajectories, perspective projection, three depth layers, counter-flow, organic deformation and soft color fields.
- Moving energy packets, persistent offscreen trail buffer, breathing and pulse rings, animated input/output links.
- Thinking, Processing, Quantum, Overload and Auto sequence modes with eased transitions.
- Light/dark theme, Cinema full-window mode (Escape exits), drag orbit, Ctrl+wheel zoom or wheel in Cinema, reset, pause/resume, speed and trail controls.
- Adaptive quality reduces actual rendered threads when frame cadence falls; High renders the requested count with up to 2× device-pixel ratio; Economy caps rendering at 540. The header shows rendered/requested threads and observed FPS. Performance depends on the device.
- GPU Lab (gpu.html) is an optional, separate native WebGL 2 renderer: up to 4,000 instanced curves and 20,480 moving points evaluated on the GPU, independent modes, camera, pulse and theme. If WebGL fails, use the Canvas dashboard.
- V3 remains available at v3.html and branch backup/quantum-flow-v3. The older Three.js page is classic.html (requires its CDN).

## Telemetry

V4 retains the WebSocket and local interface: window.AIOrb.update(data). Fields: activity, confidence, pressure (0–1), signal (-1–1), paths (120–2400), pulse (boolean). Example: {"activity":0.8,"confidence":0.72,"signal":-0.4,"pressure":0.6,"paths":1200,"pulse":true}. Missing fields preserve prior values. Demo restores synthetic telemetry. The GPU Lab is standalone visual simulation.

All curves and financial-style values are procedural/illustrative, not real market forecasts or trading results. No market feed, trained AI model or trading logic is included.

## Verification

Both JavaScript scripts were syntax checked and exercised using mock DOM/Canvas or WebGL APIs. V4 checks geometry changes, pause/resume, density, themes, modes, finite coordinates and animation scheduling. GPU Lab checks animation, pause, draw counts and scheduling. Mock GL does not compile shaders or measure real FPS; actual visual quality and device compatibility require a real browser test.
