/* Historical price zones from closed Binance Spot daily candles. Read-only. */
(function (root) {
  'use strict';
  const DAY = 86400000;
  const ASSETS = new Set(['BTC','ETH','SOL']);
  const PERIODS = new Set([180,365,730]);
  const HOSTS = ['https://data-api.binance.vision','https://api.binance.com'];

  function clean(candles) {
    const byTime = new Map();
    if (!Array.isArray(candles)) return [];
    for (const raw of candles) {
      if (!raw) continue;
      const c = Array.isArray(raw)
        ? {time:+raw[0],open:+raw[1],high:+raw[2],low:+raw[3],close:+raw[4],closeTime:+raw[6]}
        : {time:+raw.time,open:+raw.open,high:+raw.high,low:+raw.low,close:+raw.close,
           closeTime:raw.closeTime == null ? +raw.time + DAY - 1 : +raw.closeTime};
      if (!Number.isSafeInteger(c.time) || c.time < 0 || !Number.isSafeInteger(c.closeTime)
          || c.closeTime !== c.time + DAY - 1
          || ![c.open,c.high,c.low,c.close].every(n => Number.isFinite(n) && n > 0)
          || c.low > Math.min(c.open,c.close) || c.high < Math.max(c.open,c.close)) continue;
      byTime.set(c.time,c);
    }
    return [...byTime.values()].sort((a,b) => a.time-b.time);
  }

  function median(xs) {
    const s = xs.slice().sort((a,b) => a-b), i = Math.floor(s.length/2);
    return s.length % 2 ? s[i] : (s[i-1]+s[i])/2;
  }

  function analyze(candles,currentPrice,{limit=5}={}) {
    const c = clean(candles);
    const ref = Number(currentPrice);
    if (!Number.isFinite(ref) || ref <= 0 || c.length < 14 || !Number.isFinite(limit) || limit < 1) return [];
    const moves = c.slice(-30).map(x => (x.high-x.low)/x.close);
    // Keep volatility-aware clustering within 0.6–2% of the current group center.
    const tolerance = Math.min(.02,Math.max(.006,median(moves)*.45));
    const groups = [];
    for (let i=3;i<c.length-3;i++) {
      const pivot = c[i], before=c.slice(i-3,i), after=c.slice(i+1,i+4);
      if (after[2].time-before[0].time !== 6*DAY) continue;
      // Ties belong to the first day; several neighbouring lows are not several touches.
      if (before.some(x=>x.low<=pivot.low) || after.some(x=>x.low<pivot.low)) continue;
      const rebound = Math.max(...after.map(x=>x.close))/pivot.low-1;
      if (rebound < Math.max(.012,tolerance)) continue;
      let nearest=null, gap=Infinity;
      for (const group of groups) {
        const d=Math.abs(pivot.low/group.center-1);
        if (d<=tolerance && d<gap) { nearest=group; gap=d; }
      }
      const touch={time:pivot.time,price:pivot.low,rebound};
      if (!nearest) {groups.push({center:pivot.low,touches:[touch]});continue;}
      const last=nearest.touches[nearest.touches.length-1];
      if (touch.time-last.time<7*DAY) {
        if (touch.rebound<=last.rebound) continue;
        nearest.touches.pop();
      }
      nearest.touches.push(touch);
      nearest.center=median(nearest.touches.map(x=>x.price));
    }
    const lastTime=c[c.length-1].time;
    const relevant = [];
    for (const group of groups) {
      const hits=group.touches;
      if (hits.length<2) continue;
      const price=group.center;
      const low=Math.min(price*(1-.003),...hits.map(x=>x.price));
      const high=Math.max(price*(1+.003),...hits.map(x=>x.price));
      if (low>ref) continue;
      const last=hits[hits.length-1].time;
      // Two successive completed closes below the entire band mark a break until it is retested.
      const since=c.filter(x=>x.time>last);
      if (since.some((x,i)=>i>0 && x.time-since[i-1].time===DAY
            && x.close<low*(1-.005) && since[i-1].close<low*(1-.005))) continue;
      const age=Math.max(0,(lastTime-last)/DAY);
      const averageRebound=hits.reduce((s,x)=>s+x.rebound,0)/hits.length;
      const distancePct=100*Math.max(0,(ref-high)/ref);
      // An evidence ranking, not a probability or a prediction.
      const score=Math.round(Math.min(100,hits.length*13+22*Math.exp(-age/180)
        +Math.min(18,averageRebound*150)+12*Math.exp(-distancePct/16)));
      relevant.push({price,low,high,touches:hits.length,score,
        strength:score>=72?'strong':score>=56?'established':'emerging',
        firstTouch:hits[0].time,lastTouch:last,distancePct,insideZone:ref>=low&&ref<=high,
        averageReboundPct:100*averageRebound,touchDates:hits.map(x=>x.time)});
    }
    const chosen=[];
    for (const zone of relevant.sort((a,b)=>b.score-a.score||a.distancePct-b.distancePct)) {
      if (chosen.length>=Math.min(10,Math.floor(limit))) break;
      if (!chosen.some(other=>other.low<=zone.high&&other.high>=zone.low)) chosen.push(zone);
    }
    return chosen;
  }

  function abortError() {
    const error=new Error('History request aborted');
    error.name='AbortError';
    return error;
  }

  async function load(asset,{days=365,signal,fetchImpl,now=Date.now(),timeoutMs=6500}={}) {
    asset=String(asset).toUpperCase();
    if (!ASSETS.has(asset)) throw new RangeError('Unsupported Binance spot pair');
    if (!PERIODS.has(days)) throw new RangeError('Choose 180, 365 or 730 calendar days');
    if (signal && signal.aborted) throw abortError();
    const get=fetchImpl || (typeof fetch==='function' && fetch.bind(globalThis));
    if (!get) throw new Error('Public market history is unavailable in this browser');
    const end=Math.floor(now/DAY)*DAY-1;
    const first=end+1-days*DAY;
    const params=new URLSearchParams({symbol:asset+'USDT',interval:'1d',
      startTime:String(first),endTime:String(end),limit:String(days)});
    let candidate=null;
    for (const host of HOSTS) {
      if (signal && signal.aborted) throw abortError();
      const controller=typeof AbortController==='function' ? new AbortController() : null;
      const onAbort=()=>controller?.abort();
      signal?.addEventListener('abort',onAbort,{once:true});
      const timer=controller && setTimeout(onAbort,timeoutMs);
      try {
        const response=await get(host+'/api/v3/klines?'+params,{
          signal:controller?.signal||signal,credentials:'omit'});
        if (signal?.aborted) throw abortError();
        // Honor rate limits rather than retrying the same service through an alternate host.
        if (response.status===429 || response.status===418) {
          const error=new Error('Binance history is rate limited');
          error.code='RATE_LIMITED';
          throw error;
        }
        if (!response.ok) continue;
        const candles=clean(await response.json()).filter(c=>c.time%DAY===0
          && c.time>=first && c.closeTime<=end);
        if (signal?.aborted) throw abortError();
        if (candles.length<14) continue;
        const startTime=candles[0].time,endTime=candles[candles.length-1].closeTime;
        const history={asset,days,candles,source:'Binance Spot',startTime,endTime,
          stale:endTime!==end,partial:candles.length!==days,lastClose:candles[candles.length-1].close};
        if (!history.stale&&!history.partial) return history;
        if (!candidate||history.endTime>candidate.endTime||
            (history.endTime===candidate.endTime&&candles.length>candidate.candles.length)) candidate=history;
      } catch(error) {
        if (signal?.aborted) throw abortError();
        if (error.code==='RATE_LIMITED') {
          if (candidate) return candidate;
          throw error;
        }
      } finally {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort',onAbort);
      }
    }
    if (candidate) return candidate;
    throw new Error('Binance daily history is temporarily unavailable');
  }

  const api={DAY,analyze,load};
  if (typeof module!=='undefined'&&module.exports) module.exports=api;
  if (root) root.OrbSupport=api;
})(typeof window!=='undefined'?window:null);
