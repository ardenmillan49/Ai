# AI Orb — Quantum Flow V4

Independent visual recreation of the reference screenshot, focused on beauty and animation. Not the original QuantBot software.

## Launch

Run `python3 -m http.server 8080` in the repository and open http://localhost:8080, or open index.html directly in a modern browser. The default Binance Spot view requires a network connection. Select Demo under Display & telemetry settings to run the offline simulation.

## Combined spot volume (ten venues)

Run `node server.cjs` with Node.js 22+ and open http://127.0.0.1:8080. No API credentials, packages or exchange accounts are required. The server binds to localhost by default; for deployment, keep it running behind an HTTPS reverse proxy. `PORT`, `HOST`, and `ORB_STATE_DIR` are optional. Keep the state directory on a persistent volume. Opening the static page also supports Combined: it starts public WebSocket collection in the browser for the selected asset. No Node service is required for this fallback. Leave the Combined tab open while it collects; browsers may suspend background tabs. Completed minutes may be retained on the same origin when local storage is available. Use the Node server for continuous collection across assets and while the tab is closed. The footer of the flow meter says `browser feed` when the fallback is in use.

- The **Combined** button uses the same flow meter. It displays the absolute quantity of the selected asset bought or sold by aggressors and the corresponding share of total executed quantity. Quote currencies may differ; quantities are summed directly in the base asset (BTC, ETH or SOL). Venue percentages are never averaged.
- Coverage is one selected spot pair per exchange, not all products, digital-asset markets, or DEXs. Expand **sources included** to see venue, pair and whether that window is complete. Sources are displayed in [CoinGecko spot Trust Score order](https://www.coingecko.com/en/exchanges) as checked on 2026-12-03: Coinbase, OKX, Kraken, Binance, Gate, Bitget, Crypto.com, Bitstamp, KuCoin, Bitvavo. This isn't a claim about their current volume ranking.
- Binance backfills from official minute candles. The other nine use public trade streams and need to accumulate a complete hour or day before inclusion. Gaps, recent restarts, blocked feeds, or unavailable pairs are not extrapolated. Completed minutes are checkpointed locally; spikes in relative source coverage can legitimately shift the total. The latest incomplete minute is excluded, with a short grace period for late prints.
- The small order-book bar and the animated orb still use Binance only. Combined is for executed trades, not resting orders, futures, wallet transfers, or investment signals.

## Live Binance Spot

Select BTC, ETH or SOL above the terminal. The browser opens a public market-data WebSocket for the selected USDT pair. No credentials are used. The two streams are aggregate trades and ten-level order-book snapshots. The panels show the last observed execution price, spread, recent trades, and observed taker notional and fill counts over up to 60 seconds. A 250 ms batch of aggressive buys sends a left pulse. Aggressive sells send a right pulse. Larger batches brighten the packets relative to recent volume. Switching symbols or reconnecting starts a fresh observation window. The status and UTC timestamp show feed health. The browser retries lost connections automatically.

## Market visual overlays

- **Market share** compares BTC, ETH and SOL with the rest of the global crypto market by market capitalization. Ratios and timestamps come from the public CoinGecko global endpoint. The dashboard refreshes at most once per five minutes. It labels an older snapshot, or leaves the values blank if data is unavailable. The bar is unrelated to trading volume.
- **Executed buy vs. sell flow** defaults to 1 hour, with a 24-hour option. It adds traded USDT and taker-buy USDT from completed Binance Spot 1-minute candles and obtains taker-sell USDT by difference. The display checks for new data every 10 seconds and advances on a completed minute. Shares from 47% to 53% are marked near balanced. It does not substitute short-window inputs for missing history.
- **Resting book** shows the average quote-value split of up to ten nearest visible levels each side over the last 60 seconds of browser observations. It samples roughly once a second, waits for coverage before displaying a result, and redraws about every 10 seconds. Stale data is cleared. Orb pulses still follow executed trades, not resting orders.
- **Accumulation clues (BTC)** compares the on-chain balances of addresses holding 1,000–10,000 BTC and over 10,000 BTC with their levels seven days earlier. BGeometrics provides daily address balance data without credentials. This is not a Glassnode score or proof of buying: exchanges, custody, internal transfers, and addresses changing size bands can affect it. Use the Node server to load the numbers. It uses shared caching, and the card leaves numbers blank when either series lacks matching recent snapshots. The flow meter is unchanged.
- **Accumulation clues (ETH, SOL)** compare daily native balances on the selected network. ETH totals Blockscout's 20 highest-ranked non-contract addresses at each capture; the membership can change. SOL uses a fixed sample of 20 large accounts selected from CoinLore's 2026-10-15 ranking and verified on mainnet on 2026-12-03. It reads their finalized native balances via the public Solana mainnet RPC, with PublicNode as a fallback. The SOL sample is not promised to remain the live top 20, and neither sample identifies whale owners or excludes all custody or exchange accounts. It reports balances, not confirmed purchases. The Node service collects both networks in the background, including with the page closed; the current snapshot total appears as soon as the first read succeeds. A weekly change only appears once comparable captures for dates seven calendar days apart are present (no backfill). The files `large-balance-eth.json` and `large-balance-sol.json` are written atomically in `ORB_STATE_DIR` and are separate from the existing exchange-flow checkpoint.
- **Expanded ranked evidence (2,000 addresses)**: ETH uses Blockscout's native balance ranking, skipping contracts and requiring 2,000 distinct addresses before publishing a snapshot. SOL's expanded mode requires a server-side `SOLSCAN_API_KEY` with access to Solscan's account leaderboard; the rank is by native SOL (not stake value or token holdings), and the native balances are independently read in finalized mainnet batches. Its live authenticated ranking is not verified without a key. The 20-address fallback is labeled as such. Expanded mode history uses separate `large-balance-eth-ranked.json` and `large-balance-sol-ranked.json` files. It never compares a 20-address snapshot with a 2,000-address snapshot, never uses a partial 2,000-address result, and leaves the existing flow and small-sample checkpoints intact.
- **Historical support zones** use 6 months, 1 year (default), or 2 years of closed Binance Spot daily candles. Zones group nearby confirmed swing lows with at least two touches, a week or more apart. Zones are ranked by evidence, not by probability; confirmed breaks are excluded. The dashed line marks the latest observed spot trade, or the last completed daily closing price when spot is unavailable. Missing history produces an unavailable state, not synthetic levels.
- The dashboard stays read-only and requires no account, keys, or trading permissions. It works as a static page; the viewer’s browser must be able to reach the public market-data sources directly.

Run the fixture tests with `node --test tests/*.test.js tests/*.test.cjs`.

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
