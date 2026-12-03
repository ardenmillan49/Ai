'use strict';
const fs=require('node:fs/promises');
const {load:loadBinance}=require('./market-flow.js');
const {ASSETS,ORDER,Tape,cut,HOLD,MINUTE,safe,connect,summarize}=require('./market-stream.js');
const key=(id,asset)=>id+':'+asset;
function createCollector(adapters,{now=Date.now,stateFile=null,binanceLoad=loadBinance,WebSocketImpl=globalThis.WebSocket}={}){
  const pool=new Map(adapters.map(v=>[v.id,v]));
  const tapes=new Map(), memo=new Map(), sockets=new Set(), timers=new Set();
  for(const id of ORDER)if(id!=='binance'&&!pool.has(id))throw Error('Missing venue: '+id);
  for(const id of ORDER)if(id!=='binance')for(const asset of ASSETS)tapes.set(key(id,asset),new Tape());
  let halted=false, saveInFlight=false;
  function later(fn,ms){const t=setTimeout(()=>{timers.delete(t);if(!halted)fn();},ms);timers.add(t);return t;}
  function repeat(fn,ms){const t=setInterval(fn,ms);timers.add(t);return t;}
  function advance(t=now()){for(const tape of tapes.values())tape.advance(t);}
  async function restore(){
    if(!stateFile)return;
    let data;
    try{data=JSON.parse(await fs.readFile(stateFile,'utf8'));}catch(e){if(e.code!=='ENOENT')console.warn('Market flow state not loaded:',e.message);return;}
    if(data?.version!==1||!data.tapes)return;
    const edge=cut(now());
    for(const [k,tape] of tapes){
      for(const row of Array.isArray(data.tapes[k])?data.tapes[k].slice(-HOLD):[]){
        if(!Array.isArray(row)||row.length!==3)continue;
        const [t,buy,sell]=row;
        if(Number.isSafeInteger(t)&&t%MINUTE===0&&t<edge&&t>=edge-HOLD*MINUTE&&safe(buy)&&safe(sell))tape.minutes.set(t,{buy,sell});
      }
    }
  }
  async function save(){
    if(!stateFile||saveInFlight)return;
    saveInFlight=true;
    try{
      const payload={version:1,tapes:Object.fromEntries([...tapes].map(([k,t])=>[k,[...t.minutes].sort((a,b)=>a[0]-b[0]).map(([a,r])=>[a,r.buy,r.sell])]))};
      await fs.writeFile(stateFile+'.tmp',JSON.stringify(payload),{mode:0o600});
      await fs.rename(stateFile+'.tmp',stateFile);
    }finally{saveInFlight=false;}
  }
  async function begin(){
    await restore();if(halted)return;
    let i=0;
    for(const id of ORDER)if(id!=='binance')for(const asset of ASSETS)later(()=>sockets.add(connect(pool.get(id),asset,tapes.get(key(id,asset)),{now,WebSocketImpl})),i++*160);
    repeat(advance,1000);
    repeat(()=>void save().catch(e=>console.warn('Market flow checkpoint:',e.message)),15000);
  }
  function binance(asset,count,end){
    const k=asset+':'+count,t=now(),prior=memo.get(k);
    if(prior?.end===end&&t-prior.when<30000)return prior.job;
    const job=binanceLoad(asset,count,{now:end,units:'base'}).then(d=>{
      if(d.asOf!==end||!safe(d.buy)||!safe(d.sell))return null;
      return {buy:d.buy,sell:d.sell,covered:count};
    }).catch(()=>null);
    memo.set(k,{end,when:t,job});return job;
  }
  async function snapshot(asset,count){
    if(!ASSETS.includes(asset)||![60,1440].includes(count))throw Error('Unsupported asset or window');
    const end=cut(now());advance(now());
    const fromBinance=await binance(asset,count,end);
    return summarize(pool,id=>tapes.get(key(id,asset)),asset,count,end,fromBinance);
  }
  async function stop(){
    halted=true;
    for(const t of timers){clearTimeout(t);clearInterval(t);}
    for(const cancel of sockets)cancel();
    await save();
  }
  return {begin,stop,snapshot,restore,save,tapes,advance};
}
module.exports={ASSETS,ORDER,Tape,createCollector,cut};
