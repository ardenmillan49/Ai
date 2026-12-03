(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.OrbFlow=api;
})(typeof window==='object'?window:null,function(){
  'use strict';
  const MINUTE=60000,hosts=['https://data-api.binance.vision','https://api.binance.com'];
  const windows={60:60,1440:1440};
  function sum(rows,start,end,units='quote'){
    const [totalIndex,buyIndex]=units==='base'?[5,9]:[7,10];
    if(!Array.isArray(rows)||rows.length!==(end-start)/MINUTE)throw Error('Incomplete minute coverage');
    let buy=0,total=0;
    rows.forEach((row,i)=>{
      const t=start+i*MINUTE, all=Number(row?.[totalIndex]), buys=Number(row?.[buyIndex]);
      if(!Array.isArray(row)||row.length<11||row[0]!==t||row[6]!==t+MINUTE-1||
         row[totalIndex]===''||row[totalIndex]==null||row[buyIndex]===''||row[buyIndex]==null||
         !Number.isFinite(all)||!Number.isFinite(buys)||all<0||buys<0||buys>all)throw Error('Invalid minute coverage');
      buy+=buys;total+=all;
    });
    if(!Number.isFinite(total)||!Number.isFinite(buy))throw Error('Invalid totals');
    return {buy,sell:total-buy,total,bidShare:total?buy/total:null,askShare:total?(total-buy)/total:null,asOf:end};
  }
  async function load(asset,minutes,{signal,now=Date.now(),fetchImpl=fetch,units='quote'}={}){
    if(!['BTC','ETH','SOL'].includes(asset)||!windows[minutes])throw Error('Invalid market window');
    const end=Math.floor(now/MINUTE)*MINUTE,start=end-minutes*MINUTE;
    const slices=[];
    for(let a=start;a<end;a+=1000*MINUTE)slices.push([a,Math.min(end,a+1000*MINUTE)]);
    const ctl=new AbortController();
    const abort=()=>ctl.abort();
    signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,8000);
    if(signal?.aborted)abort();
    async function read(a,b){
      for(const host of hosts){
        if(ctl.signal.aborted)throw new DOMException('Aborted','AbortError');
        try {
          const url=new URL('/api/v3/klines',host);
          url.search=new URLSearchParams({symbol:asset+'USDT',interval:'1m',startTime:String(a),endTime:String(b-1),limit:String((b-a)/MINUTE)});
          const r=await fetchImpl(url,{credentials:'omit',signal:ctl.signal});
          if(r.status===429||r.status===418){const e=Error('Rate limited');e.rateLimit=true;throw e;}
          if(!r.ok)throw Error('HTTP '+r.status);
          const rows=await r.json();sum(rows,a,b,units);return rows;
        }catch(e){if(e.rateLimit||ctl.signal.aborted||host===hosts.at(-1))throw e;}
      }
    }
    try {
      const blocks=[];
      for(const [a,b] of slices)blocks.push(await read(a,b));
      return {...sum(blocks.flat(),start,end,units),asset,minutes};
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  function bookSampler(){
    let rows=[],first=0,last=0;
    function reset(){rows=[];first=last=0;}
    return {
      reset,
      add(s,now=Date.now()){
        rows=rows.filter(v=>v.asOf>now-MINUTE);
        if(!s||s.asOf>now||s.asOf<=now-5000){if(last&&now-last>5000)reset();return;}
        if(last&&s.asOf-last>5000)reset();
        if(last&&s.asOf<=last)return;
        if(!Number.isFinite(s.bidNotional)||!Number.isFinite(s.askNotional)||s.bidNotional<=0||s.askNotional<=0)return;
        last=s.asOf;if(!first)first=last;rows.push(s);
      },
      read(now=Date.now()){
        const covered=Math.min(60,first?Math.max(0,Math.floor((now-first)/1000)):0);
        const valid=rows.filter(v=>v.asOf>now-MINUTE);
        if(!last||now-last>5000||covered<60||valid.length<42)return {ready:false,covered};
        const buy=valid.reduce((a,s)=>a+s.bidNotional,0),sell=valid.reduce((a,s)=>a+s.askNotional,0),all=buy+sell;
        return {ready:true,bidShare:buy/all,askShare:sell/all,buy:buy/valid.length,sell:sell/valid.length,asOf:now};
      }
    };
  }
  function leader(share){return share>.53?'buy':share<.47?'sell':'even';}
  return {MINUTE,sum,load,bookSampler,leader};
});
