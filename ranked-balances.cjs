'use strict';

const {setTimeout: wait} = require('node:timers/promises');
const {solTotal} = require('./large-balances.cjs');
const COUNT = 2000;
const ETH_URL = 'https://eth.blockscout.com/api/v2/addresses';
const SOL_RANK = 'https://pro-api.solscan.io/v2.0/account/leaderboard';
const SOL_RPC = 'https://api.mainnet.solana.com';
const ETH_ADDRESS = /^0x[\da-f]{40}$/i;
const SOL_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DAY_CAP = 80;

function requestSignal(cancel) {
  const timeout=AbortSignal.timeout(8_000);
  return cancel ? AbortSignal.any([cancel,timeout]) : timeout;
}

async function json(fetcher, url, params, signal, exactIntegers=false) {
  for(let attempt=0;attempt<2;attempt++){
    signal?.throwIfAborted();
    let res;
    try { res=await fetcher(url,{...params,redirect:'error',signal:requestSignal(signal)}); }
    catch (error) { if(attempt||signal?.aborted) throw error; }
    if(res?.ok){
      if (!exactIntegers) return res.json();
      return JSON.parse(await res.text(),(key,val,ctx)=>
        key==='lamports' && typeof val==='number' && /^\d+$/.test(ctx?.source??'')?BigInt(ctx.source):val);
    }
    // Never retry authentication errors or the provider's rate-limit response here.
    if(attempt || (res && ![408,500,502,503,504].includes(res.status))) throw Error('Ranked on-chain source unavailable');
    await wait(1000,undefined,{signal});
  }
}

async function ethRanked(fetcher,{signal,target=COUNT,pause=ms=>wait(ms,undefined,{signal})}={}) {
  const seen=new Set(), visited=new Set();
  let total=0n, next=new URL(ETH_URL);
  for(let page=0;page<DAY_CAP && next;page++) {
    if(visited.has(next.href)) throw Error('Repeated ranking cursor');
    visited.add(next.href);
    const payload=await json(fetcher,next,{},signal);
    if (!Array.isArray(payload?.items) || !payload.items.length || payload.items.length>100) throw Error('Invalid ETH page');
    let prior=null;
    for (const row of payload.items) {
      if (!ETH_ADDRESS.test(row?.hash) || typeof row.is_contract!=='boolean' ||
          typeof row.coin_balance!=='string' || !/^\d{1,32}$/.test(row.coin_balance)) throw Error('Invalid ETH ranking row');
      const raw=BigInt(row.coin_balance);
      if (raw<=0n || (prior!==null && raw>prior)) throw Error('Invalid ETH order within page');
      prior=raw;
      const addr=row.hash.toLowerCase();
      if(row.is_contract || seen.has(addr)) continue;
      seen.add(addr);
      total+=raw;
      if(seen.size===target) return total;
    }
    const cursor=payload.next_page_params;
    if(!cursor || !ETH_ADDRESS.test(cursor.hash) || !/^\d{1,32}$/.test(cursor.fetched_coin_balance)) break;
    next=new URL(ETH_URL);
    for(const k of ['hash','fetched_coin_balance','transactions_count','items_count']) {
      const value=cursor[k];
      if ((typeof value==='number' || typeof value==='string') && String(value).length<=64) next.searchParams.set(k,value);
    }
    await pause(450);
  }
  throw Error('ETH ranking has fewer than '+target+' unique addresses');
}

async function solRanked(fetcher,{signal,token,target=COUNT,pause=ms=>wait(ms,undefined,{signal})}={}) {
  if (!token) throw Error('Solscan key required');
  const seen=new Set();
  for(let p=1;p<=24 && seen.size<target;p++){
    const url=new URL(SOL_RANK);
    url.search=new URLSearchParams({sort_by:'sol_values',sort_order:'desc',page:String(p),page_size:'100'});
    const payload=await json(fetcher,url,{headers:{token}},signal);
    const rows=payload?.data?.data;
    if (payload?.success!==true || !Array.isArray(rows) || !rows.length || rows.length>100) throw Error('Invalid Solscan ranking');
    for(const r of rows) {
      if (!SOL_ADDRESS.test(r?.account) || !Number.isFinite(r.sol_values) || r.sol_values<=0) throw Error('Invalid native SOL ranking row');
      seen.add(r.account);
      if(seen.size===target) break;
    }
    if(seen.size<target) await pause(450);
  }
  if(seen.size!==target) throw Error('Incomplete Solana ranking');
  const addresses=[...seen];
  let total=0n, min=Infinity, max=0;
  for(let i=0;i<addresses.length;i+=100){
    const slice=addresses.slice(i,i+100);
    const config={commitment:'finalized',encoding:'base64',dataSlice:{offset:0,length:0}};
    if(max) config.minContextSlot=max;
    const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'getMultipleAccounts',params:[slice,config]});
    const p=await json(fetcher,SOL_RPC,{method:'POST',headers:{'content-type':'application/json'},body},signal,true);
    const count=p?.result?.value?.filter(row=>row && !row.executable && row.lamports>0n).length;
    if(count!==slice.length) throw Error('Missing or closed account in SOL ranking');
    total+=solTotal(p,slice.length);
    const slot=p.result.context.slot;
    min=Math.min(min,slot);max=Math.max(max,slot);
    if(max-min>1024) throw Error('Inconsistent Solana capture');
    if(i+100<addresses.length) await pause(450);
  }
  return total;
}

module.exports={COUNT,ethRanked,solRanked};
