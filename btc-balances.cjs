'use strict';

const DAY = 86_400_000;
const ORIGIN = 'https://api.bitcoin-data.com';
const BANDS = Object.freeze([
  ['large', 'coins-addr-10K-1K-BTC', 'coinsAddr10Kto1Kbtc'],
  ['largest', 'coins-addr-10K-BTC', 'coinsAddr10Kbtc']
]);
const iso = ms => new Date(ms).toISOString().slice(0, 10);

function parseDays(rows, field, today) {
  if (!Array.isArray(rows)) throw new Error('Invalid on-chain response');
  const points = new Map();
  for (const row of rows) {
    if (typeof row?.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.d)) continue;
    const time = Date.parse(row.d);
    const raw = row[field];
    const value = typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : raw;
    if (!Number.isFinite(time) || iso(time) !== row.d || time >= today || time < today - 12 * DAY ||
        !Number.isFinite(value) || value <= 0 || value > 21_000_000) continue;
    if (points.has(time) && points.get(time) !== value) throw new Error('Conflicting on-chain observations');
    points.set(time, value);
  }
  return points;
}

function summarize(payloads, now) {
  const today = Math.floor(now / DAY) * DAY;
  const [large, largest] = BANDS.map(([, , field], i) => parseDays(payloads[i], field, today));
  // Use matching dates and exactly seven days between snapshots. No interpolation.
  for (let asOf = today - DAY; asOf >= today - 3 * DAY; asOf -= DAY) {
    const start = asOf - 7 * DAY;
    if (![large, largest].every(series => series.has(asOf) && series.has(start))) continue;
    const bands = [large, largest].map((series, i) => ({
      id: BANDS[i][0], changeBtc: series.get(asOf) - series.get(start)
    }));
    return {start: iso(start), asOf: iso(asOf), bands};
  }
  throw new Error('No recent matching seven-day on-chain observations');
}

function createBalanceReader({fetcher = globalThis.fetch, now = Date.now} = {}) {
  let nextAttempt = -Infinity, cached = null, pending = null;
  return function read() {
    if (pending) return pending;
    const time = now();
    if (time < nextAttempt) return Promise.resolve(cached);
    // Shared across viewers. At most 12 upstream requests per 24h even on failures.
    nextAttempt = time + 4 * 3_600_000;
    const today = Math.floor(time / DAY) * DAY;
    const request = async path => {
      const url = new URL('/v1/' + path, ORIGIN);
      url.searchParams.set('startday', iso(today - 12 * DAY));
      url.searchParams.set('endday', iso(today - DAY));
      const response = await fetcher(url, { signal: AbortSignal.timeout(8_000), redirect: 'error' });
      if (!response.ok) throw new Error('On-chain source unavailable');
      return response.json();
    };
    pending = Promise.all(BANDS.map(([, path]) => request(path)))
      .then(result => summarize(result, time))
      .then(result => { nextAttempt = time + 6 * 3_600_000; return cached = result; })
      .catch(() => cached = null)
      .finally(() => { pending = null; });
    return pending;
  };
}

module.exports = {createBalanceReader, summarize};
