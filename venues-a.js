(function(g,factory){const a=factory();if(typeof module==='object'&&module.exports)module.exports=a;if(g)g.OrbVenuesA=a;})(typeof window==='object'?window:null,function(){
'use strict';

// Public, read-only exchange adapters. parse() normalizes taker direction,
// execution time in epoch milliseconds, venue ID and base-asset quantity.
function validId(id) {
  if(typeof id==='string' && id.length<=128 && /^\S+$/.test(id))return id;
  if(Number.isSafeInteger(id) && id>=0)return String(id);
  return null;
}
function positive(value) {
  if(typeof value==='string' && !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value))return NaN;
  if(typeof value!=='string' && typeof value!=='number')return NaN;
  const n=Number(value);
  return Number.isFinite(n) && n>0?n:NaN;
}
function timestamp(value) {
  if(typeof value==='number' || typeof value==='string' && /^\d{13}$/.test(value)){
    const n=Number(value);
    return Number.isSafeInteger(n) && n>0 && n<=8640000000000000?n:NaN;
  }
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return NaN;
  const ms=Date.parse(value);
  return ms>0?ms:NaN;
}
function trade(id,time,price,qty,buy){
  id=validId(id);time=timestamp(time);price=positive(price);qty=positive(qty);
  return id!==null && Number.isFinite(time) && Number.isFinite(price) &&
    Number.isFinite(qty) && Number.isFinite(price*qty) && typeof buy==='boolean'
    ?{id,time,price,qty,buy}:null;
}
const isSide=side=>side==='buy'||side==='sell';
const only=(rows,fn)=>Array.isArray(rows)?rows.map(fn).filter(Boolean):[];

const coinbase={
  id:'coinbase',label:'Coinbase',quote:'USD',url:'wss://advanced-trade-ws.coinbase.com',
  subscribe(asset){return [{type:'subscribe',channel:'market_trades',product_ids:[asset+'-USD']},{type:'subscribe',channel:'heartbeats'}];},
  status(m,asset){
    if(m?.type==='error')return 'error';
    if(m?.channel==='heartbeats')return 'heartbeat';
    if(m?.channel==='subscriptions' && Array.isArray(m.events) &&
      m.events.some(e=>Array.isArray(e?.subscriptions?.market_trades)&&e.subscriptions.market_trades.includes(asset+'-USD')))return 'subscribed';
    return null;
  },
  parse(m,asset){
    if(m?.channel!=='market_trades'||!Array.isArray(m.events))return [];
    const pair=asset+'-USD';
    return m.events.flatMap(e=>e?.type==='update'?only(e.trades,t=>
      t?.product_id===pair&&(t.side==='BUY'||t.side==='SELL')?
        // Coinbase reports the maker side; the taker is on the other side.
        trade(t.trade_id,t.time,t.price,t.size,t.side==='SELL'):null):[]);
  },
};

const kraken={
  id:'kraken',label:'Kraken',quote:'USD',url:'wss://ws.kraken.com/v2',
  subscribe(asset){return {method:'subscribe',params:{channel:'trade',symbol:[asset+'/USD'],snapshot:false}};},
  status(m,asset){
    if(m?.method==='subscribe'&&m.success===false)return 'error';
    if(m?.method==='subscribe'&&m.success===true&&m.result?.channel==='trade'&&m.result.symbol===asset+'/USD')return 'subscribed';
    if(m?.channel==='heartbeat')return 'heartbeat';
    return null;
  },
  parse(m,asset){
    if(m?.channel!=='trade'||m.type!=='update')return [];
    const pair=asset+'/USD';
    return only(m.data,t=>t?.symbol===pair&&isSide(t.side)?trade(t.trade_id,t.timestamp,t.price,t.qty,t.side==='buy'):null);
  },
};

const okx={
  id:'okx',label:'OKX',quote:'USDT',url:'wss://ws.okx.com/ws/v5/public',
  subscribe(asset){return {op:'subscribe',args:[{channel:'trades',instId:asset+'-USDT'}]};},
  heartbeat:{intervalMs:20000,message:'ping'},
  status(m,asset){
    if(m==='pong')return 'heartbeat';
    if(m?.event==='error')return 'error';
    if(m?.event==='subscribe'&&m.arg?.channel==='trades'&&m.arg.instId===asset+'-USDT')return 'subscribed';
    return null;
  },
  parse(m,asset){
    const pair=asset+'-USDT';
    if(m?.arg?.channel!=='trades'||m.arg.instId!==pair||m.event||m.action==='snapshot')return [];
    // The reported size is already aggregated; multiplying it by count would inflate flow.
    return only(m.data,t=>t?.instId===pair&&isSide(t.side)?trade(t.tradeId,t.ts,t.px,t.sz,t.side==='buy'):null);
  },
};

const bitvavo={
  id:'bitvavo',label:'Bitvavo',quote:'EUR',url:'wss://ws.bitvavo.com/v2',
  subscribe(asset){return {action:'subscribe',channels:[{name:'trades',markets:[asset+'-EUR']}]};},
  status(m,asset){
    if(m?.event==='error')return 'error';
    if(m?.event==='subscribed'&&Array.isArray(m.subscriptions?.trades)&&m.subscriptions.trades.includes(asset+'-EUR'))return 'subscribed';
    return null;
  },
  parse(m,asset){
    if(m?.event!=='trade'||m.market!==asset+'-EUR'||!isSide(m.side))return [];
    const t=trade(m.id,m.timestamp,m.price,m.amount,m.side==='buy');
    return t?[t]:[];
  },
};

return [coinbase,kraken,okx,bitvavo];
});
