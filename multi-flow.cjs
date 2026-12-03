'use strict';
const fs=require('node:fs/promises');
const {randomInt}=require('node:crypto');
const {MINUTE,load:loadBinance}=require('./market-flow.js');
const ASSETS=['BTC','ETH','SOL'];
const ORDER=['coinbase','okx','kraken','binance','gate','bitget','cryptocom','bitstamp','kucoin','bitvavo'];
const HOLD=1600, GRACE=10000, INACTIVE=35000;
const minute=t=>Math.floor(t/MINUTE)*MINUTE;
const cut=t=>minute(t-GRACE);
const key=(id,asset)=>id+':'+asset;
function safe(v){return typeof v==='number'&&Number.isFinite(v)&&v>=0;}
function add(a,b){return {buy:a.buy+b.buy,sell:a.sell+b.sell};}
class Tape {
  constructor(){this.minutes=new Map();this.pending=new Map();this.seen=new Map();this.open=false;this.since=0;this.lastReceived=0;this.lastTrade=0;}
  disconnect(){this.open=false;this.since=this.lastReceived=this.lastTrade=0;this.pending.clear();}
  begin(){this.disconnect();this.open=true;}
  observe(trades,now){
    if(!this.open)return;
    for(const t of trades){
      if(typeof t?.buy!=='boolean'||typeof t.id!=='string'||!t.id||!safe(t.qty)||t.qty<=0||
         !safe(t.time)||t.time>now+3000||t.time<now-2*MINUTE||this.seen.has(t.id))continue;
      if(this.lastReceived && now-this.lastReceived>INACTIVE){this.since=this.lastTrade=this.lastReceived=0;this.pending.clear();}
      if(!this.since){
        if(t.time<now-GRACE)continue;
        // The minute where the connection first becomes observable may be partial.
        this.since=minute(now)+MINUTE;
      }
      this.seen.set(t.id,now);
      this.lastReceived=now;this.lastTrade=Math.max(this.lastTrade,t.time);
      const slot=minute(t.time);
      if(slot<this.since)continue;
      const row=this.minutes.get(slot)||this.pending.get(slot)||{buy:0,sell:0};
      row[t.buy?'buy':'sell']+=t.qty;
      if(!this.minutes.has(slot))this.pending.set(slot,row);
    }
    for(const [id,t] of this.seen){if(t>=now-2*MINUTE&&this.seen.size<=180000)break;this.seen.delete(id);}
  }
  advance(now){
    const edge=cut(now), end=edge-MINUTE;
    if(this.open&&this.since&&end>=this.since&&this.lastTrade>=edge-INACTIVE&&this.lastReceived>=now-INACTIVE){
      if(!this.minutes.has(end))this.minutes.set(end,this.pending.get(end)||{buy:0,sell:0});
    }
    for(const t of this.pending.keys())if(t<edge)this.pending.delete(t);
    for(const t of this.minutes.keys())if(t<edge-HOLD*MINUTE)this.minutes.delete(t);
  }
  window(end,count){
    let result={buy:0,sell:0},covered=0;
    for(let i=1;i<=count;i++){
      const row=this.minutes.get(end-i*MINUTE);
      if(!row||!safe(row.buy)||!safe(row.sell))continue;
      covered++;result=add(result,row);
    }
    return {covered,...result};
  }
}
function createCollector(adapters,{now=Date.now,stateFile=null,binanceLoad=loadBinance,WebSocketImpl=globalThis.WebSocket}={}){
  const pool=new Map(adapters.map(v=>[v.id,v]));
  const tapes=new Map(), memo=new Map(), connections=new Set(), timers=new Set();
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
  function connect(adapter,asset,tape){
    let fails=0;
    async function open(){
      if(halted)return;
      let config=adapter,ws,done=false,heartbeat,delay,lastFrame=now(),delayTimer,watch,timer,subscribed=false;
      const cleanup=()=>{
        if(done)return;
        done=true;clearInterval(heartbeat);clearInterval(watch);clearTimeout(delayTimer);clearTimeout(timer);
        tape.disconnect();
        if(ws){connections.delete(ws);try{ws.close();}catch{}}
        const next=Math.min(60000,1000*2**Math.min(fails++,6))+randomInt(100,950);
        later(open,next);
      };
      try{
        if(adapter.bootstrap)config={...adapter,...await adapter.bootstrap()};
        if(halted)return;
        const url=typeof config.url==='function'?config.url(asset):config.url;
        ws=new WebSocketImpl(url);connections.add(ws);
        timer=setTimeout(cleanup,10000);
      }catch{cleanup();return;}
      const send=data=>{if(data!==undefined&&data!==null&&ws.readyState===1)try{ws.send(typeof data==='string'?data:JSON.stringify(data));}catch{cleanup();}};
      const subscribe=()=>{if(subscribed||done)return;subscribed=true;const m=config.subscribe(asset);for(const d of Array.isArray(m)?m:[m])send(d);};
      ws.addEventListener('open',()=>{
        if(done||halted)return;
        clearTimeout(timer);
        tape.begin();lastFrame=now();
        if(!config.ready){
          delay=config.subscribeDelayMs||0;
          if(delay)delayTimer=setTimeout(subscribe,delay);else subscribe();
        }
        const hb=config.heartbeat, interval=config.heartbeatMs||hb?.intervalMs;
        if(interval)heartbeat=setInterval(()=>send(typeof hb==='function'?hb():typeof hb?.message==='function'?hb.message():hb?.message),interval);
        watch=setInterval(()=>{if(now()-lastFrame>45000)cleanup();},5000);
      });
      ws.addEventListener('message',async event=>{
        let raw=event.data;
        if(typeof raw!=='string'){
          if(typeof raw?.text!=='function')return;
          raw=await raw.text();
        }
        if(done||halted||raw.length>2000000)return;
        let msg;try{msg=JSON.parse(raw);}catch{msg=raw;}
        lastFrame=now();
        try{
          if(config.wantsReconnect?.(msg)||config.status?.(msg,asset)==='error'){cleanup();return;}
          if(config.ready?.(msg))subscribe();
          send(config.respond?.(msg));
          const trades=config.parse(msg,asset);
          if(trades.length){tape.observe(trades,lastFrame);fails=0;}
        }catch{/* An invalid frame never becomes an execution. */}
      });
      ws.addEventListener('error',cleanup);
      ws.addEventListener('close',cleanup);
    }
    return open;
  }
  async function begin(){
    await restore();if(halted)return;
    let i=0;
    for(const id of ORDER)if(id!=='binance')for(const asset of ASSETS)later(connect(pool.get(id),asset,tapes.get(key(id,asset))),i++*160);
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
    let qty={buy:0,sell:0};
    const venues=ORDER.map((id,i)=>{
      const adapter=pool.get(id), tape=tapes.get(key(id,asset)),r=id==='binance'?fromBinance:tape.window(end,count);
      const complete=r?.covered===count;
      if(complete)qty=add(qty,r);
      return {id,rank:i+1,label:adapter?.label||'Binance',included:complete,minutes:r?.covered||0,
        pair:adapter?.pair?.(asset)||asset+'/'+(adapter?.quote||'USDT'),state:complete?'included':tape?.open?'collecting':'unavailable'};
    });
    const total=qty.buy+qty.sell;
    return {asset,minutes:count,asOf:end,units:'base',buy:qty.buy,sell:qty.sell,total,
      buyShare:total?qty.buy/total:null,venues};
  }
  async function stop(){
    halted=true;
    for(const t of timers){clearTimeout(t);clearInterval(t);}
    for(const ws of connections){try{ws.close();}catch{}}
    await save();
  }
  return {begin,stop,snapshot,restore,save,tapes,advance};
}
module.exports={ASSETS,ORDER,Tape,createCollector,cut};
