const assert=require('node:assert/strict');
const test=require('node:test');
const {MINUTE,sum,load,bookSampler,leader}=require('../market-flow.js');
function rows(a,n,buy='70',total='200'){
  return Array.from({length:n},(_,i)=>{const t=a+i*MINUTE;return [t,'1','1','1','1','0',t+MINUTE-1,total,0,'0',buy];});
}
test('uses quote values, not counts, and refuses broken minute coverage',()=>{
 const start=10*MINUTE,end=start+3*MINUTE, data=rows(start,3);
 assert.deepEqual(sum(data,start,end),{buy:210,sell:390,total:600,bidShare:.35,askShare:.65,asOf:end});
 assert.throws(()=>sum(data.slice(1),start,end),/Incomplete/);
 data[1][10]='201';assert.throws(()=>sum(data,start,end),/Invalid/);
 assert.equal(leader(.51),'even');assert.equal(leader(.53),'even');assert.equal(leader(.54),'buy');assert.equal(leader(.46),'sell');
});
test('backfills 24h with aligned, non-overlapping chunks of completed minutes',async()=>{
 const now=1500*MINUTE+1000,logs=[];
 const r=await load('ETH',1440,{now,fetchImpl:async url=>{
   assert.equal(url.searchParams.get('symbol'),'ETHUSDT');assert.equal(url.searchParams.get('interval'),'1m');
   const a=+url.searchParams.get('startTime'),n=+url.searchParams.get('limit'),b=+url.searchParams.get('endTime');
   assert.equal(a+n*MINUTE-1,b);logs.push([a,n,b]);
   return {ok:true,status:200,json:async()=>rows(a,n)};
 }});
 assert.deepEqual(logs,[[60*MINUTE,1000,1060*MINUTE-1],[1060*MINUTE,440,1500*MINUTE-1]]);
 assert.equal(r.asOf,1500*MINUTE);assert.equal(r.bidShare,.35);
});
test('a provider rate limit is not retried on another hostname',async()=>{
 let calls=0;
 await assert.rejects(load('BTC',60,{fetchImpl:async()=>{calls++;return {status:429};}}),/Rate limited/);
 assert.equal(calls,1);
});
test('book needs a full minute and clears old readings when freshness is lost',()=>{
 const b=bookSampler(), start=1700000000000;
 for(let i=0;i<60;i++)b.add({asOf:start+i*1000-(i%2)*100,bidNotional:200,askNotional:100},start+i*1000);
 assert.equal(b.read(start+59000).ready,false);
 b.add({asOf:start+60000,bidNotional:200,askNotional:100},start+60000);
 const s=b.read(start+60000);
 assert.equal(s.ready,true);assert.equal(s.bidShare,2/3);
 b.add(null,start+66000);assert.deepEqual(b.read(start+66000),{ready:false,covered:0});
});
