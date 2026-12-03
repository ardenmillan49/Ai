(() => {
  'use strict';
  const card = document.getElementById('btc-evidence');
  if (!card) return;
  const btc = document.querySelector('[data-asset="BTC"]');
  const state = document.getElementById('btc-evidence-status');
  const details = document.getElementById('btc-evidence-bands');
  const range = document.getElementById('btc-evidence-range');
  const output = {
    large: document.getElementById('btc-evidence-large'),
    largest: document.getElementById('btc-evidence-largest')
  };
  const day = new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric'});
  const amount = new Intl.NumberFormat('en-US', {signDisplay: 'exceptZero', maximumFractionDigits: 2});
  const HOUR = 3_600_000;
  let nextRequest = 0, pending = false;

  async function refresh() {
    if (card.hidden || pending || Date.now() < nextRequest) return;
    if (document.body.dataset.flowCollector !== 'true') {
      state.textContent = 'Start the dashboard server to load the on-chain reading.';
      return;
    }
    pending = true;
    nextRequest = Date.now() + HOUR;
    try {
      const response = await fetch('/api/btc-balance-evidence', {signal: AbortSignal.timeout(11_000)});
      if (!response.ok) throw Error();
      const data = await response.json();
      const start = Date.parse(data.start), end = Date.parse(data.asOf);
      const values = new Map(data.bands.map(band => [band.id, band.changeBtc]));
      if (end - start !== 7 * 24 * HOUR || !Object.keys(output).every(id => Number.isFinite(values.get(id)))) throw Error();
      for (const [id, node] of Object.entries(output)) node.textContent = amount.format(values.get(id)) + ' BTC';
      range.textContent = day.format(start) + ' → ' + day.format(end) + ' UTC';
      state.textContent = 'Daily on-chain data';
      details.hidden = false;
    } catch {
      for (const node of Object.values(output)) node.textContent = '—';
      range.textContent = '';
      details.hidden = true;
      state.textContent = 'On-chain data unavailable';
    } finally { pending = false; }
  }

  function sync() {
    card.hidden = btc?.getAttribute('aria-pressed') !== 'true';
    if (!card.hidden) void refresh();
  }
  if (btc) new MutationObserver(sync).observe(btc, {attributes: true, attributeFilter: ['aria-pressed']});
  setInterval(sync, 5 * 60_000);
  sync();
})();
