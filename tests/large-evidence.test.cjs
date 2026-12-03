'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const vm=require('node:vm');
const os=require('node:os');
const {join}=require('node:path');
const {ethTotal,solTotal,fetchTotal,createLargeBalanceCollector}=require('../large-balances.cjs');
const {makeServer}=require('../server.cjs');
const solPanel=require('../sol-panel.json');

const DAY=86_400_000, now=Date.parse('2026-12-03T02:00:00Z');
const rows=Array.from({length:21},(_,i)=>({hash:'0x'+i.toString(16).padStart(40,'0'),is_contract:i===0,coin_balance:String(1000-i)}));
const solSample={id:1,result:{context:{slot:1234},value:Array.from({length:20},()=>({lamports:10,executable:false}))}};

test('accepts a complete ETH ranked sample, skips contracts, and rejects incomplete or unordered rankings',()=>{
  assert.equal(ethTotal({items:rows}),19_790n);
  assert.throws(()=>ethTotal({items:rows.slice(0,20)}));
  assert.throws(()=>ethTotal({items:[rows[1],rows[0],...rows.slice(2)]}));
  assert.throws(()=>ethTotal({items:[...rows.slice(0,20),rows[19]]}));
});

test('SOL requests only the fixed panel, using native account balances and preserving full integer precision',async()=>{
  assert.equal(solPanel.length,20);
  assert.equal(new Set(solPanel).size,20);
  assert.equal(solTotal(solSample),200n);
  assert.throws(()=>solTotal({id:1,error:{code:410}}));
  const result=await fetchTotal('SOL',async (url,opts)=>{
    assert.equal(url,'https://api.mainnet.solana.com');
    const req=JSON.parse(opts.body);
    assert.deepEqual(req.params[0],solPanel);
    assert.equal(req.method,'getMultipleAccounts');
    assert.equal(req.params[1].commitment,'finalized');
    const json=JSON.stringify(solSample).replace('"lamports":10','"lamports":10000000000000003');
    return {ok:true,text:async()=>json};
  });
  assert.equal(result,10_000_000_000_000_193n);
});

test('keeps state across a restart and does not invent a missing weekly baseline',async t=>{
  const dir=await fs.mkdtemp(join(os.tmpdir(),'large-evidence-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  let time=now; const readTotal=async asset=>asset==='ETH'
    ? (time===now ? 1000n : 1010n)*10n**18n : 1000n*10n**9n;
  const create=()=>createLargeBalanceCollector({stateDir:dir,now:()=>time,readTotal});
  let c=create();
  await c.begin();await c.tick();
  assert.equal(c.snapshot('ETH').change,null);
  assert.equal(c.snapshot('SOL').total,1000);
  await c.stop();
  time+=6*DAY;
  assert.equal(c.snapshot('ETH'),null);
  c=create();
  await c.begin();await c.tick();
  assert.equal(c.snapshot('ETH').change,null);
  time+=DAY;
  await c.tick();
  assert.deepEqual(c.snapshot('ETH'),{asset:'ETH',count:20,total:1010,asOf:time,start:now,change:10});
  assert.equal(c.snapshot('SOL').change,0);
  assert.match(await fs.readFile(join(dir,'large-balance-eth.json'),'utf8'),/blockscout-top20/);
  await c.stop();
});

test('serves both source snapshots through the existing Node entrypoint without publishing state',async t=>{
  const server=makeServer({snapshot:async()=>({ok:true})},{
    readBalances:async()=>({btc:true}),
    readLargeBalances:async asset=>({asset,count:20,total:123,asOf:now,start:null,change:null})
  });
  t.after(()=>server.close());
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const get=path=>fetch(base+path);
  for(const asset of ['ETH','SOL']) {
    const res=await get('/api/large-balance-evidence?asset='+asset);
    assert.equal(res.status,200);
    assert.equal((await res.json()).asset,asset);
  }
  assert.equal((await get('/api/large-balance-evidence?asset=BTC')).status,400);
  assert.equal((await get('/.orb-data/large-balance-eth.json')).status,404);
  assert.deepEqual(await (await get('/api/btc-balance-evidence')).json(),{btc:true});
  assert.match(await (await get('/')).text(),/large-evidence.js\?v=1/);
  assert.equal((await get('/large-evidence.js')).status,200);
});

test('asset switch discards a late response and withholds weekly delta until ready',async()=>{
  const script=await fs.readFile(join(__dirname,'..','large-evidence.js'),'utf8');
  const elements=new Map(), queued=new Map();
  let selected='BTC', change;
  const byId=id=>{if(!elements.has(id))elements.set(id,{textContent:'',hidden:true});return elements.get(id);};
  vm.runInNewContext(script,{
    document:{body:{dataset:{flowCollector:'true'}},getElementById:byId,
      querySelectorAll:()=>['BTC','ETH','SOL'].map(asset=>({dataset:{asset},getAttribute:()=>String(asset===selected)}))},
    AbortSignal,AbortController,setInterval:()=>{},
    MutationObserver:class {constructor(cb){change=cb;}observe(){}},
    fetch:url=>new Promise(resolve=>queued.set(url.split('=').at(-1),resolve))
  });
  selected='ETH';change();
  selected='SOL';change();
  const resolve=(asset,total)=>queued.get(asset)({ok:true,json:async()=>({asset,total,count:20,start:null,change:null,asOf:now})});
  resolve('SOL',777);resolve('ETH',999);
  await new Promise(setImmediate);
  assert.equal(byId('large-evidence-total').textContent,'777 SOL');
  assert.equal(byId('large-evidence-change').textContent,'—');
  assert.equal(byId('large-evidence-status').textContent,'Gathering 7-day baseline');
  selected='BTC';change();
  assert.equal(byId('large-evidence').hidden,true);
});

test('fallback includes both batches only when finalized slots are consistent',async()=>{
  async function sample(maxGap) {
    return fetchTotal('SOL',async (url,opts)=>{
      if (url==='https://api.mainnet.solana.com') return {ok:false};
      const batch=JSON.parse(opts.body).params[0];
      assert.equal(batch.length,10);
      const slot=batch[0]===solPanel[0]?2000:2000+maxGap;
      return {ok:true,text:async()=>JSON.stringify({id:1,result:{context:{slot},value:
        batch.map(()=>({lamports:10,executable:false}))}})};
    });
  }
  assert.equal(await sample(5),200n);
  await assert.rejects(sample(1000),/Inconsistent/);
});
