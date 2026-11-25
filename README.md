# AI Orb

A cinematic, interactive 3D data-flow orb inspired by quantitative trading visualizations.

## Run locally

From the repository root, run `python3 -m http.server 8080` and open http://localhost:8080. The renderer uses pinned Three.js modules from jsDelivr and needs WebGL 2 and internet access to load them. No build step or credentials required.

## Controls

Drag to orbit, scroll/pinch to zoom. Use the dashboard to adjust speed, density, glow, and palette; pause/resume animation or reset the camera. Reduced-motion preferences are respected. Demo telemetry is simulated, not live financial data.

## Live integration

The optional WebSocket control accepts a `ws://` or `wss://` endpoint (use WSS on HTTPS). Send JSON objects with any of these fields: `activity`, `confidence`, `pressure` (all 0–1), `signal` (-1–1), `paths` (100–1200), and `pulse` (boolean). Example: `{"activity":0.8,"confidence":0.72,"signal":-0.4,"pressure":0.6,"paths":900,"pulse":true}`. Missing fields preserve current state. The orb reflects incoming values without executing trades. A local integration can also call `window.AIOrb.update(data)` from the same page. No server, market feed, or AI model is included.

## Status

Standalone visualizer; no automated trading or inference engine. Browser runtime needs verification on the target device.
