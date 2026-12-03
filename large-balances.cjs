'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const solPanel = require('./sol-panel.json');

const ASSETS = ['ETH', 'SOL'];
const COUNT = 20;
const DAY = 86_400_000;
const MINUTE = 60_000;
const ETH = 'https://eth.blockscout.com/api/v2/addresses';
const SOL = 'https://api.mainnet.solana.com';
const SOL_FALLBACK = 'https://solana-rpc.publicnode.com';
const units = {ETH: 10n ** 18n, SOL: 10n ** 9n};
const observedDate = ms => new Date(ms).toISOString().slice(0, 10);
const asCoin = (value, asset) => Number(value) / Number(units[asset]);
const limit = {ETH: 1_000_000_000n * units.ETH, SOL: 2_000_000_000n * units.SOL};
const scope = {ETH: 'blockscout-top20-noncontract-v1', SOL: 'coinlore-2026-10-15-verified-panel-v1'};

function nativeAmount(raw) {
  if (typeof raw === 'bigint') return raw;
  if (typeof raw === 'string' && /^\d{1,32}$/.test(raw)) return BigInt(raw);
  if (Number.isSafeInteger(raw) && raw >= 0) return BigInt(raw);
  throw Error('Invalid base-unit balance');
}

function ethTotal(data) {
  const rows = data?.items;
  if (!Array.isArray(rows) || rows.length < COUNT) throw Error('Missing Ethereum addresses');
  const seen = new Set();
  let sum = 0n, prior = limit.ETH;
  for (const row of rows) {
    if (!/^0x[\da-f]{40}$/i.test(row?.hash) || typeof row.is_contract !== 'boolean') throw Error('Invalid Ethereum address');
    const balance = nativeAmount(row.coin_balance);
    if (balance > prior || balance <= 0n) throw Error('Unsorted Ethereum ranking or invalid balance');
    prior = balance;
    if (row.is_contract) continue;
    const address = row.hash.toLowerCase();
    if (seen.has(address)) throw Error('Duplicate Ethereum address');
    seen.add(address);
    sum += balance;
    if (seen.size === COUNT) return sum;
  }
  throw Error('Incomplete Ethereum address sample');
}

function solTotal(data, size=COUNT) {
  const rows = data?.result?.value;
  if (data?.error || data?.id !== 1 || !Number.isSafeInteger(data?.result?.context?.slot) ||
      data.result.context.slot <= 0 || !Array.isArray(rows) || rows.length !== size) throw Error('Incomplete Solana account sample');
  let sum = 0n;
  for (const row of rows) {
    // A JSON-RPC null in the correct response position means that account no longer exists.
    if (row === null) continue;
    if (typeof row?.executable !== 'boolean') throw Error('Invalid Solana account');
    sum += nativeAmount(row.lamports);
  }
  if (sum <= 0n || sum > limit.SOL) throw Error('Invalid Solana total');
  return sum;
}

async function fetchTotal(asset, fetcher, {signal}={}) {
  const requestSignal=()=>{const t=AbortSignal.timeout(10_000);return signal?AbortSignal.any([signal,t]):t;};
  const opts = {redirect:'error', signal:requestSignal()};
  if (asset === 'ETH') {
    const res = await fetcher(ETH, opts);
    if (!res.ok) throw Error('Ethereum source unavailable');
    return ethTotal(await res.json());
  }
  async function accounts(endpoint, addresses) {
    const res = await fetcher(endpoint, {...opts, signal:requestSignal(),
      method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0', id:1, method:'getMultipleAccounts', params:[addresses,
        {commitment:'finalized',encoding:'base64',dataSlice:{offset:0,length:0}}]})});
    if (!res.ok) throw Error('Solana source unavailable');
    const result = JSON.parse(await res.text(), (key,value,context) =>
      key === 'lamports' && typeof value === 'number' && /^\d+$/.test(context?.source ?? '')
        ? BigInt(context.source) : value);
    return {total:solTotal(result,addresses.length),slot:result.result.context.slot};
  }
  try {
    return (await accounts(SOL,solPanel)).total;
  } catch {
    signal?.throwIfAborted();
    // The fallback limits each request to 10 addresses. Require both batches close in slot.
    const [a,b] = await Promise.all([accounts(SOL_FALLBACK,solPanel.slice(0,10)),accounts(SOL_FALLBACK,solPanel.slice(10))]);
    if (Math.abs(a.slot-b.slot)>256 || a.total+b.total>limit.SOL) throw Error('Inconsistent Solana snapshots');
    return a.total+b.total;
  }
}

function createLargeBalanceCollector({stateDir, now=Date.now, fetcher=globalThis.fetch,
  readTotal=(asset,opts)=>fetchTotal(asset,fetcher,opts), assets=ASSETS, count=COUNT,
  fileTag='', scopes=scope, retryMinutes=60} = {}) {
  const records = new Map(assets.map(asset=>[asset,new Map()]));
  const cancel=new AbortController();
  const jobs = new Map(), retryAt = new Map();
  let timer, stopping = false;
  const file = asset => path.join(stateDir,'large-balance-'+asset.toLowerCase()+fileTag+'.json');

  async function restore(asset) {
    if (!stateDir) return;
    try {
      const data = JSON.parse(await fs.readFile(file(asset),'utf8'));
      if (data?.scope !== scopes[asset] || !Array.isArray(data.points)) return;
      const points = records.get(asset);
      for (const p of data.points.slice(-32)) {
        if (!Number.isSafeInteger(p?.at) || p.at > now() || p.at < now() - 32 * DAY) continue;
        const total = nativeAmount(p.raw);
        if (total > 0n && total <= limit[asset]) points.set(observedDate(p.at),{at:p.at,raw:total.toString()});
      }
    } catch (e) {
      if (e.code !== 'ENOENT') console.warn(asset+' on-chain snapshot file not fully loaded');
    }
  }

  function collect(asset) {
    const time = now(), pts = records.get(asset), date = observedDate(time);
    if (stopping) return;
    if (jobs.has(asset)) return jobs.get(asset);
    if (pts.has(date) || time < (retryAt.get(asset) ?? -Infinity)) return;
    retryAt.set(asset,time+retryMinutes*MINUTE);
    const job = Promise.resolve().then(()=>readTotal(asset,{signal:cancel.signal})).then(async raw=>{
      const at = now();
      if (typeof raw!=='bigint' || raw<=0n || raw>limit[asset]) throw Error('Invalid capture');
      const next = new Map([...pts].filter(([,p])=>p.at>=at-30*DAY));
      next.set(observedDate(at),{at,raw:raw.toString()});
      if (stateDir) {
        const name = file(asset);
        await fs.writeFile(name+'.tmp',JSON.stringify({scope:scopes[asset],points:[...next.values()]}),{mode:0o600});
        await fs.rename(name+'.tmp',name);
      }
      records.set(asset,next);
    }).catch(()=>{if(!stopping)console.warn(asset+' on-chain snapshot unavailable ('+count+' addresses); retrying later');})
      .finally(()=>jobs.delete(asset));
    jobs.set(asset,job);
    return job;
  }

  function snapshot(asset) {
    const pts = records.get(asset), time = now();
    if (!pts) return null;
    const recent = [...pts.values()].filter(p=>p.at<=time).sort((a,b)=>b.at-a.at)[0];
    if (!recent || time-recent.at>36*60*MINUTE) return null;
    const baseline = pts.get(observedDate(recent.at-7*DAY));
    const total = BigInt(recent.raw);
    return {asset,count,asOf:recent.at,total:asCoin(total,asset),
      start:baseline?.at ?? null,change:baseline ? asCoin(total-BigInt(baseline.raw),asset) : null};
  }

  const tick = ()=>Promise.all(assets.map(collect));
  async function begin() {
    await Promise.all(assets.map(restore));
    if (stopping) return;
    void tick();
    timer=setInterval(()=>void tick(),15*MINUTE);
    timer.unref();
  }
  async function stop() {
    stopping=true;
    cancel.abort();
    clearInterval(timer);
    await Promise.allSettled(jobs.values());
  }
  return {begin,stop,snapshot,tick};
}

module.exports={ethTotal,solTotal,fetchTotal,createLargeBalanceCollector};
