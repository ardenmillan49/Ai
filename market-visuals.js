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
  const flowButtons=Array.from(document.querySelectorAll('[data-flow-minutes]'));
  const sourceButtons=Array.from(document.querySelectorAll('[data-flow-source]'));
  const shareLabels = Array.from($('mv-share-labels').children);
  const shareSegments = Array.from($('mv-share-bar').children);
  const chart=$('mv-chart'), zones=$('mv-zones'), retry=$('mv-retry');
  let activeAsset='', lookback=365, sequence=0, controller, history=null, lastDraw=0, lastRef=null, lastLive=false;
  let dominancePending=false, dominance=null, lastDominanceAttempt=0;
  let flowMinutes=60, flowSerial=0, flowController, flowData=null, flowPending=false, flowAttempt=0;
  let flowSource=document.body?.dataset.flowCollector==='true'?'combined':'binance';
  let lastBookPaint=0, lastProbe=0;
  const book=window.OrbFlow.bookSampler(), flowCache=new Map();
  const historyCache=new Map();
  const linkedAsset=()=> assetButtons.find(b=>b.getAttribute('aria-pressed')==='true')?.dataset.asset || 'BTC';

  function paintExecuted(data,state) {
    const mood=$('mv-book-state'), bar=$('mv-book-bar'), cap=$('mv-book-caption');
    const duration=flowMinutes===60?'Last 1h':'Last 24h';
    const combined=flowSource==='combined', unit=combined?activeAsset:'USDT';
    const providers=combined&&Array.isArray(data?.venues)?data.venues:[];
    const included=providers.filter(v=>v.included).length;
    const origin=combined?(providers.length?included+' / '+providers.length+' sources included':'Combined spot'): 'Binance Spot';
    $('mv-coverage').hidden=!providers.length;
    $('mv-coverage-label').textContent=origin;
    $('mv-venues').replaceChildren(...providers.map(v=>{
      const row=el('li'), info=v.included?'Included':v.minutes?v.minutes+' / '+flowMinutes+' min observed':v.state==='collecting'?'Collecting':'Unavailable';
      row.dataset.included=String(v.included);
      row.append(el('strong',v.label),el('span',v.pair+' · '+info));return row;
    }));
    if(!data || data.bidShare===null){
      mood.textContent=data?(included||!combined?'No executed volume':'Waiting for full coverage'):state; mood.removeAttribute('data-state');
      for(const id of ['mv-bid-pct','mv-ask-pct','mv-bid-usdt','mv-ask-usdt'])$(id).textContent='—';
      $('mv-buy').style.width=$('mv-sell').style.width='0%';
      bar.setAttribute('aria-label','Executed trade flow unavailable');
      cap.textContent=duration+' · '+origin+' · '+unit+' traded'+(data?.collector==='browser'?' · browser feed':'');
      return;
    }
    const p=pct(data.bidShare*100),q=pct(data.askShare*100),lead=window.OrbFlow.leader(data.bidShare);
    mood.textContent=state || (lead==='buy'?'Buy volume leads':lead==='sell'?'Sell volume leads':'Near balanced');
    mood.dataset.state=state?'even':lead;
    $('mv-bid-pct').textContent=p; $('mv-ask-pct').textContent=q;
    const qty=n=>combined?new Intl.NumberFormat('en-US',{maximumFractionDigits:4}).format(n):axis(n);
    $('mv-bid-usdt').textContent=qty(data.buy)+' '+unit; $('mv-ask-usdt').textContent=qty(data.sell)+' '+unit;
    $('mv-buy').style.width=(data.bidShare*100)+'%'; $('mv-sell').style.width=(data.askShare*100)+'%';
    bar.setAttribute('aria-label',duration+', '+p+' aggressive buys, '+q+' aggressive sells by executed '+(combined?'quantity':'value'));
    cap.textContent=duration+' · '+origin+' · through '+utc.format(data.asOf)+' UTC'+(combined?' · '+qty(data.buy+data.sell)+' '+unit+' total':' · closed minutes')+(data.collector==='browser'?' · browser feed':'');
  }

  async function loadCombined(asset,minutes,signal){
    let d;
    // Hosted collectors keep running when the tab is closed. Static pages use the same
    // public feeds and coverage rules directly, without calling a missing endpoint.
    const hosted=document.body?.dataset.flowCollector==='true'||!window.OrbBrowserFlow;
    if(hosted){
      try{
        const res=await fetch('./api/market-flow?asset='+asset+'&minutes='+minutes,{signal,credentials:'same-origin',cache:'no-store'});
        if(!res.ok)throw Error('Collector unavailable');
        d=await res.json();
      }catch(e){if(signal.aborted||!window.OrbBrowserFlow)throw e;}
    }
    if(!d&&window.OrbBrowserFlow)d=await window.OrbBrowserFlow.snapshot(asset,minutes,{signal});
    const now=Date.now();
    if(d?.asset!==asset||d?.minutes!==minutes||d?.units!=='base'||!Number.isFinite(d.asOf)||d.asOf>now||
       now-d.asOf>150000||!Array.isArray(d.venues)||d.venues.length!==10||
       ![d.buy,d.sell].every(n=>Number.isFinite(n)&&n>=0))throw Error('Invalid combined snapshot');
    const total=d.buy+d.sell;
    if(!Number.isFinite(total))throw Error('Invalid combined totals');
    return {...d,bidShare:total?d.buy/total:null,askShare:total?d.sell/total:null};
  }

  function resetFlow(){
    flowSerial++;flowController?.abort();flowPending=false;flowAttempt=0;
    const cached=flowCache.get(flowSource+':'+activeAsset+':'+flowMinutes);
    flowData=cached && Date.now()-cached.asOf<=120000?cached:null;
    paintExecuted(flowData,flowData?'':'Loading executed trades…');
    void refreshFlow();
  }

  async function refreshFlow(){
    const now=Date.now(), target=Math.floor((now-(flowSource==='combined'?10000:4000))/window.OrbFlow.MINUTE)*window.OrbFlow.MINUTE;
    if(!activeAsset||flowPending||flowData?.asOf===target||now-flowAttempt<10000)return;
    const mode=flowSource, key=mode+':'+activeAsset+':'+flowMinutes, serial=++flowSerial;
    flowAttempt=now;flowPending=true;flowController=new AbortController();
    try{
      const data=await (mode==='combined'?loadCombined(activeAsset,flowMinutes,flowController.signal):window.OrbFlow.load(activeAsset,flowMinutes,{signal:flowController.signal,now:target}));
      if(serial!==flowSerial)return;
      flowData=data;flowCache.set(key,data);paintExecuted(data,'');
    }catch(error){
      if(serial!==flowSerial)return;
      flowAttempt=Date.now()+50000;
      if(flowData && Date.now()-flowData.asOf>180000)flowData=null;
      paintExecuted(flowData,flowData?'Last available reading':mode==='combined'?'Combined feed unavailable':'Trade history unavailable');
    }finally{
      if(serial===flowSerial)flowPending=false;
    }
  }

  function paintBook(d,label){
    const ready=d?.ready;
    const p=ready?pct(d.bidShare*100):'',q=ready?pct(d.askShare*100):'';
    $('mv-flow-text').textContent=ready?p+' bids · '+q+' asks':label;
    $('mv-flow-buy').style.width=ready?(d.bidShare*100)+'%':'0%';
    $('mv-flow-sell').style.width=ready?(d.askShare*100)+'%':'0%';
    $('mv-flow-bar').setAttribute('aria-label',ready?'60-second average resting order value: '+p+' bids, '+q+' asks':'Resting order-book average unavailable');
  }

  function sampleBook(now){
    if(now-lastProbe<1000)return;
    lastProbe=now;
    const source=window.spotFeed?.getBookPressure?.(), valid=source?.asset===activeAsset;
    book.add(valid?source:null,now);
    if(!valid){paintBook(null,'Waiting for fresh book');lastBookPaint=0;return;}
    const reading=book.read(now);
    if(!reading.ready){
      const seconds=Math.min(reading.covered,59);
      paintBook(null,'Collecting '+seconds+' / 60s');return;
    }
    if(now-lastBookPaint>=10000){paintBook(reading);lastBookPaint=now;}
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
      if(activeAsset){activeAsset='';sequence++;controller?.abort();history=null;lastRef=null;book.reset();flowSerial++;flowController?.abort();window.OrbBrowserFlow?.stop();}
      return;
    }
    const asset=linkedAsset(), now=Date.now();
    if(asset!==activeAsset){
      activeAsset=asset;book.reset();lastProbe=lastBookPaint=0;paintBook(null,'Collecting order book…');
      paintDominance();resetFlow();void loadHistory();
    }
    sampleBook(now);showHistory();void loadDominance();void refreshFlow();
  }
  assetButtons.forEach(b=>b.addEventListener('click',()=>queueMicrotask(tick)));
  const syncSources=()=>sourceButtons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.flowSource===flowSource)));
  sourceButtons.forEach(b=>b.addEventListener('click',()=>{
    flowSource=b.dataset.flowSource;if(flowSource!=='combined')window.OrbBrowserFlow?.stop();syncSources();resetFlow();
  }));
  syncSources();
  flowButtons.forEach(b=>b.addEventListener('click',()=>{
    flowMinutes=Number(b.dataset.flowMinutes);flowButtons.forEach(p=>p.setAttribute('aria-pressed',String(p===b)));resetFlow();
  }));
  dayButtons.forEach(b=>b.addEventListener('click',()=>{
    lookback=Number(b.dataset.days);dayButtons.forEach(p=>p.setAttribute('aria-pressed',String(p===b)));void loadHistory();
  }));
  retry.addEventListener('click',()=>void loadHistory(true));
  if(window.addEventListener){
    window.addEventListener('pagehide',()=>window.OrbBrowserFlow?.stop());
    window.addEventListener('pageshow',e=>{if(e.persisted && activeAsset && flowSource==='combined')resetFlow();});
  }
  tick();setInterval(tick,250);
})();
