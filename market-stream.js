(function(g,factory){const a=factory();if(typeof module==='object'&&module.exports)module.exports=a;if(g)g.OrbStream=a;})(typeof window==='object'?window:null,function(){
'use strict';
const MINUTE=60000;
const ASSETS=['BTC','ETH','SOL'];
const ORDER=['coinbase','okx','kraken','binance','gate','bitget','cryptocom','bitstamp','kucoin','bitvavo'];
const HOLD=1600, GRACE=10000, INACTIVE=35000;
const minute=t=>Math.floor(t/MINUTE)*MINUTE;
const cut=t=>minute(t-GRACE);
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
function connect(adapter,asset,tape,{now=Date.now,WebSocketImpl=globalThis.WebSocket}={}){
  let stopped=false, failure=0,retry,cleanup=()=>{},generation=0;
  async function open(){
    if(stopped)return;
    const run=++generation;
    let config=adapter,ws,done=false,heartbeat,lastFrame=now(),delayTimer,watch,timer,subscribed=false;
    cleanup=()=>{
      if(done)return;
      done=true;clearInterval(heartbeat);clearInterval(watch);clearTimeout(delayTimer);clearTimeout(timer);
      tape.disconnect();
      if(ws)try{ws.close();}catch{}
      if(!stopped)retry=setTimeout(open,Math.min(60000,1000*2**Math.min(failure++,6))+Math.floor(Math.random()*850));
    };
    try{
      if(adapter.bootstrap)config={...adapter,...await adapter.bootstrap()};
      if(stopped||run!==generation||done)return;
      ws=new WebSocketImpl(typeof config.url==='function'?config.url(asset):config.url);
      timer=setTimeout(cleanup,10000);
    }catch{cleanup();return;}
    const send=data=>{if(data!==undefined&&data!==null&&ws.readyState===1)try{ws.send(typeof data==='string'?data:JSON.stringify(data));}catch{cleanup();}};
    const subscribe=()=>{if(subscribed||done)return;subscribed=true;const m=config.subscribe(asset);for(const d of Array.isArray(m)?m:[m])send(d);};
    ws.addEventListener('open',()=>{
      if(done||stopped)return;
      clearTimeout(timer);tape.begin();lastFrame=now();
      if(!config.ready){
        const delay=config.subscribeDelayMs||0;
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
        try{raw=await raw.text();}catch{return;}
      }
      if(done||stopped||raw.length>2000000)return;
      let msg;try{msg=JSON.parse(raw);}catch{msg=raw;}
      lastFrame=now();
      try{
        if(config.wantsReconnect?.(msg)||config.status?.(msg,asset)==='error'){cleanup();return;}
        if(config.ready?.(msg))subscribe();
        send(config.respond?.(msg));
        const trades=config.parse(msg,asset);
        if(trades.length){tape.observe(trades,lastFrame);failure=0;}
      }catch{/* An invalid frame never becomes an execution. */}
    });
    ws.addEventListener('error',cleanup);ws.addEventListener('close',cleanup);
  }
  void open();
  return ()=>{stopped=true;generation++;clearTimeout(retry);cleanup();};
}
function summarize(pool,findTape,asset,count,end,fromBinance){
  let qty={buy:0,sell:0};
  const venues=ORDER.map((id,i)=>{
    const adapter=pool.get(id),tape=findTape(id),r=id==='binance'?fromBinance:tape?.window(end,count);
    const complete=r?.covered===count&&safe(r.buy)&&safe(r.sell);
    if(complete)qty=add(qty,r);
    return {id,rank:i+1,label:adapter?.label||'Binance',included:complete,minutes:r?.covered||0,
      pair:adapter?.pair?.(asset)||asset+'/'+(adapter?.quote||'USDT'),state:complete?'included':tape?.open?'collecting':'unavailable'};
  });
  const total=qty.buy+qty.sell;
  return {asset,minutes:count,asOf:end,units:'base',buy:qty.buy,sell:qty.sell,total,
    buyShare:total?qty.buy/total:null,venues};
}
return {ASSETS,ORDER,Tape,cut,HOLD,MINUTE,safe,connect,summarize};
});
