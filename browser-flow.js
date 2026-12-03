(function(g,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./market-stream.js'),require('./market-flow.js').load);
  if(g){const api=factory(g.OrbStream,g.OrbFlow.load);g.OrbBrowserFlow=api.create([...g.OrbVenuesA,...g.OrbVenuesB],{
    storage:()=>{try{return g.localStorage;}catch{return null;}}
  });}
})(typeof window==='object'?window:null,function(core,defaultLoad){
'use strict';
function create(adapters,{loadBinance=defaultLoad,storage=()=>null,now=Date.now,connectImpl=core.connect,
  WebSocketImpl=globalThis.WebSocket,setTimer=setInterval,clearTimer=clearInterval}={}){
  const pool=new Map(adapters.map(v=>[v.id,v]));
  const states=new Map(), prefix='ai-orb:combined:v1:';
  let active='', timer=null;
  function market(asset){
    if(states.has(asset))return states.get(asset);
    const m={tapes:new Map(),stoppers:[],lastSaved:0};
    for(const id of core.ORDER)if(id!=='binance'&&pool.has(id))m.tapes.set(id,new core.Tape());
    states.set(asset,m);restore(asset,m);return m;
  }
  function stored(asset){
    try{return JSON.parse(storage()?.getItem(prefix+asset)||'null');}catch{return null;}
  }
  function validRow(row,end){
    if(!Array.isArray(row)||row.length!==3)return false;
    const [t,buy,sell]=row;
    return Number.isSafeInteger(t)&&t%core.MINUTE===0&&t<end&&t>=end-core.HOLD*core.MINUTE&&core.safe(buy)&&core.safe(sell);
  }
  function restore(asset,m){
    const from=stored(asset), end=core.cut(now());
    for(const [id,tape] of m.tapes)for(const row of Array.isArray(from?.[id])?from[id].slice(-core.HOLD):[]){
      if(validRow(row,end)&&!tape.minutes.has(row[0]))tape.minutes.set(row[0],{buy:row[1],sell:row[2]});
    }
  }
  function checkpoint(asset,m){
    const end=core.cut(now());
    // Merge nonoverlapping minutes from another tab, never add duplicate totals.
    restore(asset,m);
    const output=Object.fromEntries([...m.tapes].map(([id,tape])=>[id,[...tape.minutes]
      .map(([t,r])=>[t,r.buy,r.sell]).filter(row=>validRow(row,end)).sort((a,b)=>a[0]-b[0])]));
    try{storage()?.setItem(prefix+asset,JSON.stringify(output));}catch{/* Public page still works in private mode. */}
    m.lastSaved=end;
  }
  function tick(){
    if(!active)return;
    const m=market(active),t=now(),end=core.cut(t);
    for(const tape of m.tapes.values())tape.advance(t);
    if(m.lastSaved!==end)checkpoint(active,m);
  }
  function stop(){
    if(timer!==null){clearTimer(timer);timer=null;}
    if(!active)return;
    const m=market(active);
    for(const close of m.stoppers)close();m.stoppers=[];
    checkpoint(active,m);active='';
  }
  function start(asset){
    if(!core.ASSETS.includes(asset)||active===asset)return;
    stop();active=asset;
    const m=market(asset);restore(asset,m);
    if(typeof WebSocketImpl==='function'||connectImpl!==core.connect)for(const [id,tape] of m.tapes){
      m.stoppers.push(connectImpl(pool.get(id),asset,tape,{now,WebSocketImpl}));
    }
    timer=setTimer(tick,1000);
  }
  async function snapshot(asset,count,{signal}={}){
    signal?.throwIfAborted();start(asset);tick();
    const m=market(asset),end=core.cut(now());
    let binance=null;
    try{
      const data=await loadBinance(asset,count,{signal,now:end,units:'base'});
      if(data?.asOf===end&&core.safe(data.buy)&&core.safe(data.sell))binance={buy:data.buy,sell:data.sell,covered:count};
    }catch{signal?.throwIfAborted();}
    signal?.throwIfAborted();
    return {...core.summarize(pool,id=>m.tapes.get(id),asset,count,end,binance),collector:'browser'};
  }
  return {start,stop,snapshot};
}
return {create};
});
