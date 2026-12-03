'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const core=require('../market-stream.js');
const {create}=require('../browser-flow.js');
const all=[...require('../venues-a.js'),...require('../venues-b.js')];
const clock=1700000040000+240*60000+18000;
test('browser collection can show Binance immediately, excludes incomplete streams, and keeps base units',async()=>{
 const taps=new Map(),assets=[],closed=[];
 const c=create(all,{now:()=>clock,connectImpl:(a,asset,t)=>{assets.push(asset);taps.set(a.id,t);t.begin();return ()=>{closed.push(asset);t.disconnect();};},
   loadBinance:async (asset,minutes,options)=>{assert.equal(options.units,'base');return {asOf:options.now,buy:12,sell:8};},setTimer:()=>1,clearTimer(){}});
 const first=await c.snapshot('BTC',60);
 assert.deepEqual(first.venues.filter(v=>v.included).map(v=>v.id),['binance']);assert.equal(first.buyShare,.6);assert.equal(first.collector,'browser');
 const end=core.cut(clock);
 for(let i=1;i<=60;i++)taps.get('okx').minutes.set(end-i*60000,{buy:0,sell:1});
 taps.get('kraken').minutes.set(end-60000,{buy:500000,sell:0});
 const next=await c.snapshot('BTC',60);
 assert.deepEqual(next.venues.filter(v=>v.included).map(v=>v.id),['okx','binance']);
 assert.equal(next.buy,12);assert.equal(next.sell,68);assert.equal(next.buyShare,.15);
 await c.snapshot('ETH',60);assert.equal(closed.length,9);assert.equal(assets.filter(v=>v==='ETH').length,9);c.stop();
});
test('restores complete browser minutes with no duplication across reloads',async()=>{
 const records=new Map(),storage=()=>({getItem:k=>records.get(k),setItem:(k,v)=>records.set(k,v)});
 const d={storage,now:()=>clock,loadBinance:async()=>null,setTimer:()=>1,clearTimer(){}};
 const end=core.cut(clock);
 records.set('ai-orb:combined:v1:ETH',JSON.stringify({coinbase:Array.from({length:60},(_,i)=>[end-(i+1)*60000,2,1])}));
 const c=create(all,{...d,connectImpl:(a,r,t)=>{t.begin();return ()=>t.disconnect();}});
 const r=await c.snapshot('ETH',60);assert.deepEqual(r.venues.filter(v=>v.included).map(v=>v.id),['coinbase']);
 assert.equal(r.buy,120);assert.equal(r.sell,60);c.stop();
 const p=await c.snapshot('ETH',60);assert.equal(p.buy,120);assert.equal(p.sell,60);c.stop();
});
test('static script order loads the real browser modules without CommonJS or a Node API',async()=>{
 const scripts=['market-flow.js','venues-a.js','venues-b.js','market-stream.js','browser-flow.js'];
 const page=fs.readFileSync(require.resolve('../index.html'),'utf8');
 for(let i=1;i<scripts.length;i++)assert(page.indexOf('src="'+scripts[i])>page.indexOf('src="'+scripts[i-1]));
 const window={}, requests=[];
 const context={window,URL,URLSearchParams,AbortController,DOMException,setTimeout,clearTimeout,setInterval,clearInterval,
   fetch:async u=>{
     assert.equal(u.hostname,'data-api.binance.vision');requests.push(u.pathname);
     const start=+u.searchParams.get('startTime'),n=+u.searchParams.get('limit');
     return {ok:true,status:200,json:async()=>Array.from({length:n},(_,i)=>{const a=start+i*60000;return [a,'1','1','1','1','2',a+59999,'4',1,'0.8','1.6'];})};
   }};
 for(const name of scripts)vm.runInNewContext(fs.readFileSync(require.resolve('../'+name),'utf8'),context);
 try{
   const r=await window.OrbBrowserFlow.snapshot('BTC',60);
   assert.equal(r.venues.filter(v=>v.included).map(v=>v.id).join(','),'binance');
   assert.ok(Math.abs(r.buyShare-.4)<1e-10);
   assert.deepEqual(requests,['/api/v3/klines']);
 }finally{window.OrbBrowserFlow.stop();}
});
