'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {join} = require('node:path');
const {createBalanceReader, summarize} = require('../btc-balances.cjs');
const {makeServer} = require('../server.cjs');
const now = Date.parse('2026-12-03T14:00:00Z');
const fields = ['coinsAddr10Kto1Kbtc','coinsAddr10Kbtc'];
const data = (i, start, end) => [
  {d:'2026-12-03',[fields[i]]:'999'},
  {d:'2026-12-02',[fields[i]]:String(end)},
  {d:'2026-11-25',[fields[i]]:String(start)}
];
const payload = [data(0, 1000000, 1023400), data(1, 2000000, 1987500)];
const expected = {
  start:'2026-11-25',asOf:'2026-12-02',
  bands:[{id:'large',changeBtc:23400},{id:'largest',changeBtc:-12500}]
};

test('uses closed matching daily snapshots exactly seven days apart, preserves signs', () => {
  assert.deepEqual(summarize(payload, now), expected);
  assert.throws(() => summarize([payload[0],payload[1].slice(0,2)],now));
  assert.throws(() => summarize([payload[0],data(1, '', 2000000)],now));
  assert.throws(() => summarize([payload[0],data(1, 2000000,'NaN')],now));
  assert.throws(() => summarize(payload, Date.parse('2026-12-06')));
  assert.equal(summarize([payload[0],data(1,2000000,2000000)],now).bands[1].changeBtc,0);
});

test('one shared refresh for multiple viewers and rate-limited retries', async () => {
  let time=now, calls=0, failed=false;
  const read = createBalanceReader({now:()=>time,fetcher:async url=>{
    calls++;
    assert.equal(url.origin,'https://api.bitcoin-data.com');
    assert.equal(url.searchParams.get('endday'),'2026-12-02');
    const i = url.pathname.includes('10K-1K')?0:1;
    return {ok:!failed,json:async()=>payload[i]};
  }});
  assert.deepEqual(await Promise.all([read(),read(),read()]),[expected,expected,expected]);
  assert.equal(calls,2);
  assert.deepEqual(await read(),expected);
  assert.equal(calls,2);
  time+=6*3600000;
  failed=true;
  assert.equal(await read(),null);
  assert.equal(await read(),null);
  assert.equal(calls,4);
});

test('Node entrypoint serves the card, script, and on-chain data or no-data response', async t => {
  let result=expected;
  const server=makeServer({snapshot:async()=>({ok:true})},{readBalances:async()=>result});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const html=await (await fetch(base)).text();
  assert.match(html,/data-flow-collector="true"/);
  assert.match(html,/id="btc-evidence"[\s\S]*Accumulation clues/);
  assert.match(html,/src="btc-evidence.js\?v=1"/);
  assert.equal((await fetch(base+'/btc-evidence.js')).status,200);
  assert.deepEqual(await (await fetch(base+'/api/btc-balance-evidence')).json(),expected);
  assert.equal((await fetch(base+'/api/market-flow?asset=BTC&minutes=60')).status,200);
  result=null;
  const bad=await fetch(base+'/api/btc-balance-evidence');
  assert.equal(bad.status,503);
  assert.deepEqual(await bad.json(),{error:'On-chain balances currently unavailable'});
});

test('card shows the signed data for BTC only and hides the amounts when missing', async () => {
  const script=fs.readFileSync(join(__dirname,'..','btc-evidence.js'),'utf8');
  for(const hasData of [true,false]){
    let btc='false', change, requests=0;
    const elements=new Map();
    const document={
      body:{dataset:{flowCollector:'true'}},
      getElementById(id){if(!elements.has(id))elements.set(id,{hidden:true,textContent:''});return elements.get(id);},
      querySelector:()=>({getAttribute:()=>btc})
    };
    vm.runInNewContext(script,{document,AbortSignal,setInterval:()=>{},
      MutationObserver:class {constructor(cb){change=cb;}observe(){}},
      fetch:async()=>{requests++;return {ok:hasData,json:async()=>expected};}
    });
    const node=id=>elements.get('btc-evidence'+id);
    assert.equal(node('').hidden,true);
    assert.equal(requests,0);
    btc='true'; change();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(node('').hidden,false);
    assert.equal(node('-bands').hidden,!hasData);
    assert.equal(node('-large').textContent,hasData?'+23,400 BTC':'—');
    assert.equal(node('-largest').textContent,hasData?'-12,500 BTC':'—');
    btc='false'; change();
    assert.equal(node('').hidden,true);
  }
});
