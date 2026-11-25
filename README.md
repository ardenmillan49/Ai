# AI Orb — Quantum Flow V4

Independent visual recreation of the reference screenshot, focused on beauty and animation. Not the original QuantBot software.

## Launch

Run `python3 -m http.server 8080` in the repository and open http://localhost:8080, or open index.html directly in a modern browser. The default Binance Spot view requires a network connection. Select Demo under Display & telemetry settings to run the offline simulation.

## Live Binance Spot

Select BTC, ETH or SOL above the terminal. The browser opens a public market-data WebSocket for the selected USDT pair. No credentials are used. The two streams are aggregate trades and ten-level order-book snapshots. The panels show the last observed execution price, spread, recent trades, and observed taker notional and fill counts over up to 60 seconds. A 250 ms batch of aggressive buys sends a left pulse. Aggressive sells send a right pulse. Larger batches brighten the packets relative to recent volume. Switching symbols or reconnecting starts a fresh observation window. The status and UTC timestamp show feed health. The browser retries lost connections automatically.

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

Live mode visualizes observed market activity. Demo mode supplies synthetic data. Neither mode submits trades.

## Verification

Both JavaScript scripts were syntax checked and exercised using mock DOM/Canvas or WebGL APIs. V4 checks geometry changes, pause/resume, density, themes, modes, finite coordinates and animation scheduling. GPU Lab checks animation, pause, draw counts and scheduling. Mock GL does not compile shaders or measure real FPS; actual visual quality and device compatibility require a real browser test.
