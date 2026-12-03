'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const {join}=require('node:path');
const {COUNT,ethRanked,solRanked}=require('../ranked-balances.cjs');
const {createLargeBalanceCollector}=require('../large-balances.cjs');
const row=(i,contract=false)=>({hash:'0x'+i.toString(16).padStart(40,'0'),is_contract:contract,coin_balance:String(50_000-i)});
const cursor=i=>({hash:row(i).hash,fetched_coin_balance:row(i).coin_balance,transactions_count:5});
const pause=async()=>{};
const ok=body=>({ok:true,json:async()=>body,text:async()=>JSON.stringify(body)});
const chars='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const solAddress=i=>{let s='';do{s+=chars[i%58];i=Math.floor(i/58);}while(i);return s.padEnd(44,'1');};

test('paginates to exactly 2,000 non-contract Ethereum addresses and ignores page-boundary duplicates',async()=>{
  let page=0, sum=0n, expected=[];
  for(let i=0;expected.length<COUNT;i++) if(i%11!==0)expected.push(i);
  for(const i of expected) sum+=BigInt(row(i).coin_balance);
  const total=await ethRanked(async req=>{
    assert.equal(req.origin,'https://eth.blockscout.com');
    if(page) assert.equal(req.searchParams.get('hash'),cursor(page*50-1).hash);
    const i=page++*50;
    return ok({items:Array.from({length:50},(_,j)=>row(i+j,(i+j)%11===0)).concat(i?[row(i+49,(i+49)%11===0)]:[]),next_page_params:cursor(i+49)});
  },{pause});
  assert.equal(total,sum);
  assert.ok(page>40);
});

test('rejects partial, repeated or invalid Ethereum results',async()=>{
  await assert.rejects(ethRanked(async()=>ok({items:[row(1)],next_page_params:null}),{pause}),/fewer than/);
  await assert.rejects(ethRanked(async()=>ok({items:[row(1)],next_page_params:cursor(1)}),{pause}),/Repeated/);
  await assert.rejects(ethRanked(async()=>ok({items:[row(3),row(1)]}),{pause}),/order/);
});

test('gets SOL ranked addresses through twenty authenticated pages and never adds indexed USD values',async()=>{
  let pages=0, batches=0;
  const total=await solRanked(async (url,opts)=>{
    if(url instanceof URL){
      assert.equal(url.origin,'https://pro-api.solscan.io');
      assert.equal(url.searchParams.get('sort_by'),'sol_values');
      assert.equal(opts.headers.token,'unit-test');
      const p=++pages;
      return ok({success:true,data:{data:Array.from({length:100},(_,j)=>({account:solAddress((p-1)*100+j+1),sol_values:100000-j}))}});
    }
    assert.equal(url,'https://api.mainnet.solana.com');
    assert.equal(opts.headers.token,undefined);
    const req=JSON.parse(opts.body);
    const n=++batches;
    if(n>1) assert.equal(req.params[1].minContextSlot,10000+n-1);
    assert.deepEqual(req.params[0],Array.from({length:100},(_,j)=>solAddress((n-1)*100+j+1)));
    return ok({id:1,result:{context:{slot:10000+n},value:req.params[0].map(()=>({executable:false,lamports:400}))}});
  },{token:'unit-test',pause});
  assert.equal(total,800_000n);
  assert.equal(pages,20);
  assert.equal(batches,20);
});

test('does not request SOL rank without a key or emit a partial ranked total',async()=>{
  await assert.rejects(solRanked(()=>assert.fail(),{pause}),/key required/);
  await assert.rejects(solRanked(async (url,opts)=>url instanceof URL
    ? ok({success:true,data:{data:[{account:solAddress(1),sol_values:99}]}})
    : ok({id:1,result:{context:{slot:10000},value:[null]}}),
  {target:1,token:'unit-test',pause}),/Missing or closed/);
});

test('separates ranked history from legacy history and cancels in-progress reads on restart',async t=>{
  const dir=await fs.mkdtemp(join(os.tmpdir(),'ranked-state-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const now=Date.parse('2026-12-03T02:00:00Z');
  const basic=createLargeBalanceCollector({stateDir:dir,assets:['ETH'],now:()=>now-7*86400000,readTotal:async()=>10n**18n});
  await basic.begin();await basic.tick();await basic.stop();
  const expanded=createLargeBalanceCollector({stateDir:dir,assets:['ETH'],count:COUNT,fileTag:'-ranked',
    scopes:{ETH:'new-ranked'},now:()=>now,readTotal:async()=>100n*10n**18n});
  await expanded.begin();await expanded.tick();await expanded.stop();
  assert.equal(expanded.snapshot('ETH').change,null);
  assert.equal(expanded.snapshot('ETH').count,COUNT);
  assert.equal((await fs.readdir(dir)).sort().join(','),'large-balance-eth-ranked.json,large-balance-eth.json');
  const c=createLargeBalanceCollector({assets:['ETH'],readTotal:(_,opts)=>new Promise((res,rej)=>{
    opts.signal.addEventListener('abort',()=>rej(opts.signal.reason),{once:true});
  })});
  await c.begin();await c.stop();
  assert.equal(c.snapshot('ETH'),null);
});
