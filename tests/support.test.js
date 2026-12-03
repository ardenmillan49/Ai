/* node --test tests/support.test.js */
const assert=require('node:assert/strict');
const test=require('node:test');
const {DAY,analyze,load}=require('../market-support.js');

function series() {
  const c=Array.from({length:42},(_,i)=>({time:i*DAY,open:110,high:114,low:105+i%3,close:112}));
  [6,17,28].forEach((i,j)=>{c[i].low=100+j*.1;});
  return c;
}
test('distinct confirmed swings form a ranked support area below market',()=>{
  const zones=analyze(series(),120);
  const zone=zones.find(x=>x.touches===3);
  assert.ok(zone && zone.low<=100 && zone.high>=100.2 && zone.distancePct>0);
  assert.deepEqual(zone.touchDates,[6,17,28].map(x=>x*DAY));
  assert.equal(analyze(series(),90).length,0);
  assert.equal(analyze(series(),NaN).length,0);
  assert.equal(analyze(series().slice(0,12),120).length,0);
});
test('a confirmed break removes the active-looking zone',()=>{
  const c=series();
  for(const i of [35,36]) c[i]={time:i*DAY,open:97,high:99,low:95,close:96};
  assert.ok(!analyze(c,120).some(x=>x.price<101));
});
test('requests official history, drops open/bad candles and labels coverage',async()=>{
  const now=1000*DAY+DAY/2;
  const rows=Array.from({length:182},(_,i)=>{
    const start=(820+i)*DAY; return [start,'10','12','9','11','0',start+DAY-1];
  });
  const called=[];
  const h=await load('eth',{days:180,now,fetchImpl:async url=>{
    called.push(url);
    if(called.length===1)return {ok:false,status:503};
    return {ok:true,status:200,json:async()=>rows};
  }});
  assert.equal(called.length,2);
  assert.match(called[0],/^https:\/\/data-api\.binance\.vision\/api\/v3\/klines\?/);
  assert.match(called[1],/^https:\/\/api\.binance\.com\//);
  assert.equal(new URL(called[1]).searchParams.get('symbol'),'ETHUSDT');
  assert.equal(h.asset,'ETH');
  assert.equal(h.endTime,1000*DAY-1);
  assert.equal(h.candles.length,180);
  assert.equal(h.partial,false);
  assert.equal(h.stale,false);
  assert.equal(h.lastClose,11);
});
test('a stale response is never presented as full and current',async()=>{
  const now=1000*DAY+DAY/2;
  const rows=Array.from({length:30},(_,i)=>{
    const start=(820+i)*DAY;return [start,'10','12','9','11',0,start+DAY-1];
  });
  const h=await load('SOL',{days:180,now,fetchImpl:async()=>({ok:true,status:200,json:async()=>rows})});
  assert.equal(h.partial,true);
  assert.equal(h.stale,true);
});
test('rate limit and user abort do not start fallback request',async()=>{
  let calls=0;
  await assert.rejects(load('BTC',{fetchImpl:async()=>{calls++;return {ok:false,status:429};}}),{code:'RATE_LIMITED'});
  const ctl=new AbortController();
  ctl.abort();
  await assert.rejects(load('BTC',{signal:ctl.signal,fetchImpl:async()=>{calls++;}}),{name:'AbortError'});
  assert.equal(calls,1);
});
