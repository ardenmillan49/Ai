'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {Tape,ORDER,cut,createCollector}=require('../multi-flow.cjs');
const {makeServer}=require('../server.cjs');
const F=require('../market-flow.js');
const adapters=[...require('../venues-a.cjs'),...require('../venues-b.cjs')];
const start=1700000040000, minute=60000;
const trade=(i,t,qty,buy)=>({id:String(i),time:t,qty,buy});
test('deduplicates trade IDs, excludes first partial minute and rejects a disconnected minute',()=>{
 const tape=new Tape();tape.begin();
 tape.observe([trade(1,start+5000,50,true)],start+5000);
 tape.observe([trade(2,start+62000,4,true),trade(2,start+62000,4,true)],start+62000);
 tape.observe([trade(3,start+118000,2,false)],start+118000);
 // The gap across these two prints makes this interval incomplete.
 tape.advance(start+130000);
 assert.equal(tape.window(start+2*minute,1).covered,0);
 tape.observe([trade(4,start+125000,5,true)],start+125000);
 tape.observe([trade(5,start+183000,5,true)],start+183000);
 tape.disconnect();
 tape.advance(start+250000);
 assert.equal(tape.window(start+4*minute,2).covered,0);
});
test('sums only covered minutes, including late unique prints and explicit zero buckets',()=>{
 const tape=new Tape();tape.begin();
 tape.observe([trade(1,start+45000,1,true)],start+45000);
 for(const [i,t,q,b] of [[2,65000,3,true],[3,85000,1,false],[4,100000,1,true],[5,119000,2,false],[6,128000,5,true]])tape.observe([trade(i,start+t,q,b)],start+t);
 tape.advance(start+130000);
 tape.observe([trade(7,start+119500,2,true),trade(7,start+119500,2,true)],start+131000);
 assert.deepEqual(tape.window(start+2*minute,1),{covered:1,buy:6,sell:3});
});
test('aggregate weights by base quantities, ranks ten and excludes partially covered venues',async()=>{
 const now=start+10000000,end=cut(now);
 let binanceCalls=0;
 const c=createCollector(adapters,{now:()=>now,binanceLoad:async(asset,count,opts)=>{
   binanceCalls++;assert.equal(opts.units,'base');return {asOf:opts.now,buy:60,sell:40};}});
 for(let i=1;i<=60;i++)c.tapes.get('coinbase:ETH').minutes.set(end-i*minute,{buy:0,sell:1});
 c.tapes.get('okx:ETH').minutes.set(end-minute,{buy:100000,sell:0});
 const d=await c.snapshot('ETH',60);
 assert.deepEqual(d.venues.map(v=>v.id),ORDER);
 assert.deepEqual(d.venues.filter(v=>v.included).map(v=>v.id),['coinbase','binance']);
 assert.equal(d.buy,60);assert.equal(d.sell,100);assert.equal(d.buyShare,.375);
 assert.equal(d.venues.find(v=>v.id==='okx').pair,'ETH/USDT');
 await c.snapshot('ETH',60);assert.equal(binanceCalls,1);
});
test('Binance base volume uses kline indexes 5 and 9 rather than USD or trade count',()=>{
 const t=start, r=[t,'1','1','1','1','3',t+minute-1,'400',50,'1','150'];
 assert.equal(F.sum([r],t,t+minute,'base').buy,1);
 assert.equal(F.sum([r],t,t+minute,'base').sell,2);
 assert.equal(F.sum([r],t,t+minute).buy,150);
});
test('persists completed data but not pending minutes',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'orb-test-'));
 try{
   const now=start+10000000,end=cut(now),stateFile=path.join(dir,'state.json');
   const a=createCollector(adapters,{now:()=>now,stateFile}), t=a.tapes.get('kraken:BTC');
   t.minutes.set(end-minute,{buy:1,sell:3});t.pending.set(end,{buy:100,sell:0});await a.save();
   const b=createCollector(adapters,{now:()=>now,stateFile});await b.restore();
   const u=b.tapes.get('kraken:BTC');
   assert.deepEqual(u.window(end,1),{covered:1,buy:1,sell:3});assert.equal(u.pending.size,0);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('server exposes a read-only endpoint and never publishes collector state files',async()=>{
 const s=makeServer({snapshot:async(asset,minutes)=>({asset,minutes})});
 try{
   await new Promise((ok,no)=>s.listen(0,'127.0.0.1',ok).once('error',no));
   const u='http://127.0.0.1:'+s.address().port;
   assert.deepEqual(await (await fetch(u+'/api/market-flow?asset=BTC&minutes=60')).json(),{asset:'BTC',minutes:60});
   assert.equal((await fetch(u+'/api/market-flow?asset=DOGE&minutes=60')).status,400);
   assert.equal((await fetch(u+'/api/market-flow',{method:'POST'})).status,405);
   assert.equal((await fetch(u+'/.orb-data/minute-flow.json')).status,404);
   assert.match(await (await fetch(u)).text(),/data-flow-collector="true"/);
 }finally{await new Promise(ok=>s.close(ok));}
});
