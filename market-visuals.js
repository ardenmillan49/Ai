(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (name, value, cls) => {const node=document.createElement(name); if(value) node.textContent=value; if(cls) node.className=cls; return node;};
  const svgEl = (name, attrs={}, value='') => {const node=document.createElementNS('http://www.w3.org/2000/svg',name); for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,v); if(value)node.textContent=value; return node;};
  const day = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'2-digit'});
  const utc = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',hour:'2-digit',minute:'2-digit',hour12:false});
  const price = n => Number.isFinite(n) ? new Intl.NumberFormat('en-US',{maximumFractionDigits:2,minimumFractionDigits:2}).format(n) : '—';
  const axis = n => new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2}).format(n);
  const pct = n => Number.isFinite(n) ? n.toFixed(1)+'%' : '—';
  const sourceTime = stamp => day.format(stamp)+' · '+utc.format(stamp)+' UTC';
  const assetButtons = Array.from(document.querySelectorAll('[data-asset]'));
  const dayButtons = Array.from(document.querySelectorAll('[data-days]'));
  const shareLabels = Array.from($('mv-share-labels').children);
  const shareSegments = Array.from($('mv-share-bar').children);
  const chart=$('mv-chart'), zones=$('mv-zones'), retry=$('mv-retry');
  let activeAsset='', lookback=365, sequence=0, controller, history=null, lastDraw=0, lastRef=null, lastLive=false;
  let lastBook=null, lastFlow='', dominancePending=false, dominance=null, lastDominanceAttempt=0;
  const historyCache=new Map();
  const linkedAsset=()=> assetButtons.find(b=>b.getAttribute('aria-pressed')==='true')?.dataset.asset || 'BTC';

  function updateBook() {
    const d=window.spotFeed?.getBookPressure?.();
    const mood=$('mv-book-state'), bar=$('mv-book-bar');
    if (!d || d.asset!==activeAsset) {
      if(lastBook===null) return;
      lastBook=null; mood.textContent='Waiting for fresh book'; mood.removeAttribute('data-state');
      for(const id of ['mv-bid-pct','mv-ask-pct','mv-bid-usdt','mv-ask-usdt']) $(id).textContent='—';
      $('mv-buy').style.width=$('mv-sell').style.width='0%';
      bar.setAttribute('aria-label','Order book data unavailable');
      $('mv-book-caption').textContent='Resting order value, not completed trades. Limited to visible price levels.';
      return;
    }
    const p=d.bidShare*100, q=d.askShare*100;
    const k=[p.toFixed(1),q.toFixed(1),Math.round(d.bidNotional),Math.round(d.askNotional),d.depth,Math.floor(d.asOf/60000)].join(':');
    if(lastBook===k)return;
    const leader=p>51?'buy':q>51?'sell':'even';
    const label=leader==='buy'?'Buy orders lead':leader==='sell'?'Sell orders lead':'Near balanced';
    if(mood.textContent!==label)mood.textContent=label;
    mood.dataset.state=leader; lastBook=k;
    $('mv-bid-pct').textContent=pct(p); $('mv-ask-pct').textContent=pct(q);
    $('mv-bid-usdt').textContent=axis(d.bidNotional)+' USDT'; $('mv-ask-usdt').textContent=axis(d.askNotional)+' USDT';
    $('mv-buy').style.width=p+'%'; $('mv-sell').style.width=q+'%';
    bar.setAttribute('aria-label',pct(p)+' buy orders, '+pct(q)+' sell orders, top '+d.depth+' price levels each side');
    $('mv-book-caption').textContent='Resting order value, not completed trades · '+d.depth+' price levels each side · '+utc.format(d.asOf)+' UTC';
  }

  function updateTradeFlow() {
    const d=window.spotFeed?.getTradeFlow?.(), ready=d?.asset===activeAsset;
    const label=ready?pct(d.buyShare*100)+' buy · '+pct(d.sellShare*100)+' sell':'Waiting for trades';
    if(lastFlow===label)return;
    lastFlow=label; $('mv-flow-text').textContent=label;
    $('mv-flow-bar').setAttribute('aria-label',ready?'Executed trades by value: '+label:'Executed trade data unavailable');
    $('mv-flow-buy').style.width=ready?d.buyShare*100+'%':'0%';
    $('mv-flow-sell').style.width=ready?d.sellShare*100+'%':'0%';
  }

  function paintDominance() {
    const state=$('mv-share-state');
    const data=dominance;
    shareLabels.forEach((element,i) => element.classList.toggle('current', ['BTC','ETH','SOL'][i]===activeAsset));
    if(!data || Date.now()-data.asOf>86400000) {
      state.textContent=dominancePending?'Loading CoinGecko…':'CoinGecko data unavailable';
      shareSegments.forEach((segment,i)=> {segment.style.width='0%';shareLabels[i].querySelector('b').textContent='—';});
      $('mv-share-bar').setAttribute('aria-label','Market share data unavailable'); return;
    }
    const fresh=Date.now()-data.asOf<15*60000;
    state.textContent=(fresh?'':'Last available · ')+'CoinGecko · '+sourceTime(data.asOf);
    shareSegments.forEach((segment,i)=>{segment.style.width=data.shares[i]+'%';shareLabels[i].querySelector('b').textContent=pct(data.shares[i]);});
    $('mv-share-bar').setAttribute('aria-label',data.shares.map((n,i)=>['Bitcoin','Ethereum','Solana','Other assets'][i]+' '+pct(n)).join(', ')+', share of global market capitalization');
  }

  async function loadDominance() {
    if(dominancePending || Date.now()-lastDominanceAttempt<300000) return;
    dominancePending=true; lastDominanceAttempt=Date.now(); paintDominance();
    const abort=new AbortController(), timer=setTimeout(()=>abort.abort(),7000);
    try {
      const response=await fetch('https://api.coingecko.com/api/v3/global',{signal:abort.signal,credentials:'omit'});
      if(!response.ok) throw Error('HTTP '+response.status);
      const data=(await response.json()).data, raw=data?.market_cap_percentage;
      const shares=['btc','eth','sol'].map(t=>raw?.[t]), asOf=Number(data?.updated_at)*1000;
      const sum=shares.reduce((a,b)=>a+b,0);
      if(!shares.every(n=>Number.isFinite(n)&&n>=0&&n<=100) || sum>100 || !Number.isFinite(asOf) || asOf>Date.now()+60000 || Date.now()-asOf>86400000) throw Error('Invalid percentages');
      dominance={shares:[...shares,100-sum],asOf};
    } catch { /* Leave a recent snapshot explicitly timestamped; never invent shares. */ }
    finally {clearTimeout(timer); dominancePending=false; paintDominance();}
  }

  function emptyHistory(message, showRetry=false) {
    $('mv-history-status').textContent=message; retry.hidden=!showRetry;
    chart.replaceChildren(); chart.setAttribute('aria-label','Historical chart unavailable');
    zones.replaceChildren(el('li',showRetry?'No verified history to show.':'Waiting for daily candles.','mv-empty'));
  }

  function drawChart(candles, candidates, reference) {
    const src=candles.filter(c=>Number.isFinite(c.close)&&Number.isFinite(c.time));
    if(src.length<2){chart.replaceChildren();return;}
    const X0=8, X1=678, Y0=11, Y1=279;
    const dates=src.map(c=>c.time), prices=src.map(c=>c.close);
    const values=[...prices,reference,...candidates.flatMap(z=>[z.low,z.high])];
    let low=Math.min(...values), high=Math.max(...values);
    const margin=Math.max((high-low)*.055,high*.001); low-=margin; high+=margin;
    const x=t=>X0+(t-dates[0])/(dates[dates.length-1]-dates[0])*(X1-X0);
    const y=n=>Y1-(n-low)/(high-low)*(Y1-Y0);
    const point=(c,i)=>(i?'L':'M')+x(c.time).toFixed(2)+' '+y(c.close).toFixed(2);
    const line=src.map(point).join(' ');
    const f=document.createDocumentFragment(), add=(type,attrs,value)=>f.append(svgEl(type,attrs,value));
    for(let i=0;i<5;i++){
      const n=low+(high-low)*i/4, yy=y(n);
      add('line',{x1:X0,x2:X1,y1:yy,y2:yy,stroke:'#27354e'});
      add('text',{x:X1+8,y:yy+4,fill:'#a9b5cf','font-size':15},axis(n));
    }
    candidates.forEach(z=>{
      const top=y(z.high), bottom=y(z.low);
      add('rect',{x:X0,y:top,width:X1-X0,height:Math.max(3,bottom-top),fill:'#42d9a8','fill-opacity':'.18',stroke:'#61e2b9','stroke-opacity':'.5','stroke-width':'1'});
    });
    add('path',{d:line+' L '+X1+' '+Y1+' L '+X0+' '+Y1+' Z',fill:'#a99bff','fill-opacity':'.07'});
    add('path',{d:line,fill:'none',stroke:'#c2b5ff','stroke-width':2,'vector-effect':'non-scaling-stroke'});
    const refY=y(reference);
    add('line',{x1:X0,x2:X1,y1:refY,y2:refY,stroke:'#ffc97b','stroke-dasharray':'7 5','stroke-width':1.5});
    add('circle',{cx:X1,cy:refY,r:4,fill:'#ffc97b'});
    for(const i of [0,Math.floor((dates.length-1)/2),dates.length-1]){
      add('text',{x:x(dates[i]),y:304,fill:'#a9b5cf','font-size':16,'text-anchor':i===0?'start':i===dates.length-1?'end':'middle'},day.format(dates[i]));
    }
    chart.replaceChildren(f);
    chart.setAttribute('aria-label',activeAsset+' daily closing price chart with '+candidates.length+' historical support zones and a '+price(reference)+' USDT reference');
  }

  function showHistory(force=false) {
    if(!history || history.asset!==activeAsset)return;
    const now=Date.now(), trade=window.spotFeed?.getLastTrade?.();
    const live=trade?.asset===activeAsset && Number.isFinite(trade.price);
    const reference=live?trade.price:(history.lastClose??history.candles.at(-1)?.close);
    if(!Number.isFinite(reference))return;
    if(!force && lastLive===live && (now-lastDraw<5000 || (lastRef && Math.abs(lastRef-reference)/reference<.0005)))return;
    lastDraw=now;lastRef=reference;lastLive=live;
    const candidates=window.OrbSupport.analyze(history.candles,reference,{limit:5});
    const stamp=history.candles.at(-1)?.time;
    const tags=[history.stale?'History may be stale':'Daily candles through '+day.format(stamp)+' UTC',history.partial?history.candles.length+' days available':null,(live?'Live reference ':'Last daily close ')+price(reference)+' USDT'].filter(Boolean);
    $('mv-history-status').textContent=tags.join(' · ');retry.hidden=!history.stale;
    const list=candidates.map((z,i)=>{
      const item=el('li');
      const detail=[z.touches+' touches',z.insideZone?'Inside zone':pct(Math.abs(z.distancePct))+' below reference',Number.isFinite(z.lastTouch)?'Last '+day.format(z.lastTouch):null].filter(Boolean).join(' · ');
      item.append(el('strong',String(i+1).padStart(2,'0')+'  '+price(z.low)+'–'+price(z.high)+' USDT'),el('small',z.strength+' · '+detail));
      return item;
    });
    if(!list.length)list.push(el('li','No intact zone with enough confirmed touches below or near the reference.','mv-empty'));
    zones.replaceChildren(...list);drawChart(history.candles,candidates,reference);
  }

  async function loadHistory(force=false) {
    if(!window.spotFeed?.active || !activeAsset)return;
    const asset=activeAsset, days=lookback, key=asset+':'+days, ticket=++sequence;
    controller?.abort();controller=new AbortController();history=null;lastRef=null;
    $('mv-history-asset').textContent='· '+asset;
    emptyHistory('Loading '+asset+' daily candles…');
    const cached=historyCache.get(key);
    if (!force && cached && Date.now()-cached.at<300000) {history=cached.data;showHistory(true);return;}
    try {
      const data=await window.OrbSupport.load(asset,{days,signal:controller.signal});
      if(ticket!==sequence || !window.spotFeed?.active)return;
      if(!data?.candles?.length) throw Error('Empty history');
      historyCache.set(key,{at:Date.now(),data});history=data;showHistory(true);
    } catch {
      if(ticket!==sequence || !window.spotFeed?.active)return;
      emptyHistory('Binance daily history unavailable. No support levels estimated.',true);
    }
  }

  function tick() {
    if(!window.spotFeed?.active){
      if(activeAsset){activeAsset='';sequence++;controller?.abort();history=null;lastRef=null;updateBook();}
      return;
    }
    const asset=linkedAsset();
    if(asset!==activeAsset){activeAsset=asset;paintDominance();void loadHistory();}
    updateBook();updateTradeFlow();showHistory();void loadDominance();
  }
  assetButtons.forEach(b=>b.addEventListener('click',()=>queueMicrotask(tick)));
  dayButtons.forEach(b=>b.addEventListener('click',()=>{
    lookback=Number(b.dataset.days);dayButtons.forEach(p=>p.setAttribute('aria-pressed',String(p===b)));void loadHistory();
  }));
  retry.addEventListener('click',()=>void loadHistory(true));
  tick();setInterval(tick,250);
})();
