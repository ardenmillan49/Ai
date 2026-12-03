(function(g,factory){const a=factory();if(typeof module==='object'&&module.exports)module.exports=a;if(g)g.OrbVenuesB=a;})(typeof window==='object'?window:null,function(){
'use strict';
// Public spot prints only. Quantities are always base-asset units, time is epoch ms.
// Gate: https://www.gate.com/docs/developers/apiv4/ws/#public-trades-channel
// Bitget: https://www.bitget.com/zh-CN/api-doc/classic/spot/websocket/public/Trades-Channel
// KuCoin: https://www.kucoin.com/docs-new/3470072w0
// Crypto.com: https://exchange-docs.crypto.com/exchange/v1/rest-ws/index-insto-8556ea5c-4dbb-44d4-beb0-20a4d31f63a7.html
// Bitstamp: https://www.bitstamp.net/websocket/v2/
const allowed = new Set(['BTC','ETH','SOL']);
const nonce = () => Date.now();
const gateSeconds = () => Math.floor(Date.now()/1000);
const gatePair = asset => asset + '_USDT';
const kuPair = asset => asset + '-USDT';
const kuTopic = asset => '/market/match:' + kuPair(asset);
const bitstampChannel = asset => 'live_trades_' + asset.toLowerCase() + 'usd';
const side = raw => typeof raw === 'string' && /^(buy|sell)$/i.test(raw) ? raw.toLowerCase()==='buy' : null;
const positive = value => (typeof value === 'string' || typeof value === 'number') && +value>0 && Number.isFinite(+value) ? +value : NaN;
const validId = raw => (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0)
  || (typeof raw === 'string' && /^[a-zA-Z0-9._:-]{1,100}$/.test(raw));
function print(id,time,price,qty,buy) {
  const values = [time,price,qty].map(positive);
  return validId(id) && typeof buy==='boolean' && values.every(Number.isFinite)
    ? [{id:String(id),time:Math.floor(values[0]),price:values[1],qty:values[2],buy}]
    : [];
}
function sub(asset,message) {
  if (!allowed.has(asset)) throw new RangeError('Unsupported public spot base asset');
  return message;
}
function unixNanoToMs(value) {
  if (typeof value==='string' && /^\d{16,20}$/.test(value)) return +value.slice(0,-6);
  return NaN;
}
const venues=[
  {
    id:'bitget',label:'Bitget',quote:'USDT',url:'wss://ws.bitget.com/v2/ws/public',
    heartbeatMs:25000,heartbeat:()=> 'ping',
    subscribe(asset) {
      return sub(asset,{op:'subscribe',args:[{instType:'SPOT',channel:'trade',instId:asset+'USDT'}]});
    },
    parse(m,asset) {
      // The initial snapshot is historical. Subsequent updates contain newly executed prints.
      if (!allowed.has(asset)||m?.action!=='update'||m.arg?.instType!=='SPOT'
          ||m.arg?.channel!=='trade'||m.arg?.instId!==asset+'USDT'||!Array.isArray(m.data)) return [];
      return m.data.flatMap(t=>t ? print(t.tradeId,t.ts,t.price,t.size,side(t.side)) : []);
    }
  },
  {
    id:'gate',label:'Gate.io',quote:'USDT',url:'wss://api.gateio.ws/ws/v4/',
    heartbeatMs:25000,heartbeat:()=>({time:gateSeconds(),channel:'spot.ping'}),
    subscribe(asset) {
      return sub(asset,{time:gateSeconds(),channel:'spot.trades',event:'subscribe',payload:[gatePair(asset)]});
    },
    parse(m,asset) {
      const t=m?.result;
      if (!allowed.has(asset)||m?.channel!=='spot.trades'||m.event!=='update'||t?.currency_pair!==gatePair(asset)
          ||(t.stock!=null&&t.stock!==asset)||(t.money!=null&&t.money!=='USDT')) return [];
      return print(validId(t.id_market)?t.id_market:t.id,t.create_time_ms??positive(t.create_time)*1000,
        t.price,t.amount,side(t.side));
    }
  },
  {
    id:'kucoin',label:'KuCoin',quote:'USDT',url:null,
    async bootstrap(fetchImpl=globalThis.fetch) {
      // The public token is not an API key and is fetched without account authentication.
      const res=await fetchImpl('https://api.kucoin.com/api/v1/bullet-public',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(7000)
      });
      if (!res.ok) throw new Error('KuCoin public bootstrap HTTP '+res.status);
      const body=await res.json();
      const token=body?.data?.token;
      const servers=body?.data?.instanceServers;
      if (String(body?.code)!=='200000'||typeof token!=='string'||!token||!Array.isArray(servers))
        throw new Error('KuCoin public bootstrap returned no session');
      for (const server of servers) {
        let url;
        try { url=new URL(server?.endpoint); } catch { continue; }
        if (url.protocol!=='wss:'||url.username||url.password
            ||!/(\.|^)kucoin\.com$/.test(url.hostname)
            ||(server.protocol&&server.protocol!=='websocket')) continue;
        const interval=Number(server.pingInterval);
        if (!Number.isFinite(interval)||interval<2000||interval>120000) continue;
        url.searchParams.set('token',token);
        url.searchParams.set('connectId','orb-'+nonce()+'-'+Math.random().toString(36).slice(2,10));
        return {url:url.href,heartbeatMs:Math.floor(interval*.85),heartbeat:()=>({id:String(nonce()),type:'ping'})};
      }
      throw new Error('KuCoin public bootstrap returned no supported websocket endpoint');
    },
    ready:m=>m?.type==='welcome',
    subscribe(asset) {
      return sub(asset,{id:String(nonce()),type:'subscribe',topic:kuTopic(asset),privateChannel:false,response:true});
    },
    parse(m,asset) {
      const t=m?.data;
      if (!allowed.has(asset)||m?.type!=='message'||m.subject!=='trade.l3match'||m.topic!==kuTopic(asset)
          ||t?.type!=='match'||t.symbol!==kuPair(asset)) return [];
      return print(t.tradeId,unixNanoToMs(t.time),t.price,t.size,side(t.side));
    }
  },
  {
    id:'cryptocom',label:'Crypto.com',quote:'USDT',url:'wss://stream.crypto.com/exchange/v1/market',
    subscribeDelayMs:1000,
    subscribe(asset) {
      const now=nonce();
      return sub(asset,{id:now,method:'subscribe',params:{channels:['trade.'+gatePair(asset)]},nonce:now});
    },
    respond(m) {
      if (m?.method==='public/heartbeat'&&validId(m.id)) return {id:m.id,method:'public/respond-heartbeat'};
      return null;
    },
    parse(m,asset) {
      const r=m?.result, symbol=gatePair(asset);
      if (!allowed.has(asset)||m?.method!=='subscribe'||m.code!==0||r?.channel!=='trade'
          ||r.subscription!=='trade.'+symbol||r.instrument_name!==symbol||!Array.isArray(r.data)) return [];
      return r.data.flatMap(t=>t?.i===symbol ? print(t.d,t.t,t.p,t.q,side(t.s)) : []);
    }
  },
  {
    id:'bitstamp',label:'Bitstamp',quote:'USD',url:'wss://ws.bitstamp.net',
    wantsReconnect:m=>m?.event==='bts:request_reconnect',
    subscribe(asset) {
      if (!allowed.has(asset)) throw new RangeError('Unsupported public spot base asset');
      return {event:'bts:subscribe',data:{channel:bitstampChannel(asset)}};
    },
    parse(m,asset) {
      const t=m?.data;
      if (!allowed.has(asset)||m?.event!=='trade'||m.channel!==bitstampChannel(asset)||!t) return [];
      const buy=t.type===0||t.type==='0'?true:t.type===1||t.type==='1'?false:null;
      const time=t.microtimestamp==null?positive(t.timestamp)*1000:positive(t.microtimestamp)/1000;
      return print(t.id,time,t.price_str??t.price,t.amount_str??t.amount,buy);
    }
  }
];
return venues;
});
