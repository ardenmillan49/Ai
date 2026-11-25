# AI Orb — Quantum Flow

Independent visual recreation of a Quantum Orb dashboard based on a user-provided screenshot. The original QuantBot source was not located. This is not the original software.

## Run

Open index.html directly in a modern browser or run `python3 -m http.server 8080` in the repository and open http://localhost:8080. The default renderer is self-contained Canvas 2D with perspective-projected 3D coordinates, and requires no external libraries, Internet connection, or WebGL. Animation starts automatically, with a slower initial speed for reduced-motion preferences. Pause, resume, drag to rotate, trigger a pulse, change speed and density (120–720 visible trajectories). The frame counter shows actual callback cadence. Classic Three.js view remains available in classic.html.

## What is visualized

Seven families of moving, curved paths, colored in cyan, indigo, rose and amber, with moving particles, input/output connectors, telemetry cards, signal history and an illustrative outcome distribution. These are procedural paths, not 20,480 genuine simulated price outcomes. The default dashboard is visibly marked DEMO and all financial-style values are synthetic; no market feed, trained model, trading logic or real financial results are included.

## Data integration

Connect a ws:// or wss:// endpoint (WSS required for HTTPS), or call window.AIOrb.update(data). JSON fields: activity, confidence, pressure (0–1), signal (-1–1), paths (120–720), pulse (boolean). Example: {"activity":0.8,"confidence":0.72,"signal":-0.4,"pressure":0.6,"paths":540,"pulse":true}. Missing fields retain prior values. The local API switches to LOCAL DATA; Demo restores simulated input.

## Verification

The inline JavaScript was syntax checked. A mock DOM/Canvas execution test checks animation phase, moving coordinates, pause/resume and density. Real browser appearance and device performance have not been verified by that mock test.
