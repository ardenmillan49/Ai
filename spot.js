// Public Binance Spot market data. One combined subscription per selected pair.
(() => {
  const assets=['BTC','ETH','SOL'];
  const BOOK_FRESH_MS=5000,TRADE_FRESH_MS=15000;
  const marketLabel=[['LAST · USDT','BEST BID','BID SIZE','BUY · USDT / 60S','BUY FILLS / 60S','BUY SHARE','BID QTY · 10 LEVELS'],
    ['LAST · USDT','BEST ASK','ASK SIZE','SELL · USDT / 60S','SELL FILLS / 60S','SELL SHARE','ASK QTY · 10 LEVELS']];
  const fmt=(n,d=2)=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:d}):'—';
  const utc=n=>n?new Date(n).toISOString().slice(11,19):'—';
  let active=false,asset='',ws=null,retry=null,attempt=0,health=null,lastSeen=0,lastStamp=0,sessionStart=0;
  let lastId=-1,bookId=-1,price=null,book=null,log=[],seconds=new Map(),status='';
  let bookPressure=null,bookReceivedAt=null,lastTrade=null,tradeReceivedAt=null;
  let pending=[0,0],sequence=[0,0],packets=[[],[]],activity=0,signal=0,tradeSeen=false;

  function clearSession(){
    lastId=bookId=-1;price=null;book=null;seconds.clear();log=[];lastSeen=0;
    bookPressure=bookReceivedAt=lastTrade=tradeReceivedAt=null;
    pending=[0,0];sequence=[0,0];packets=[[],[]];activity=signal=0;tradeSeen=false;
    sessionStart=performance.now();
    rails.flat().forEach(tile=>{tile.history=[];});
  }
  function release(){
    clearTimeout(retry);clearTimeout(health);
    if(ws){const old=ws;ws=null;old.onclose=old.onerror=old.onmessage=old.onopen=null;old.close();}
    pending=[0,0];packets=[[],[]];
  }
  function getBookPressure(){
    return active&&ws&&status==='LIVE'&&bookPressure&&
      performance.now()-bookReceivedAt<=BOOK_FRESH_MS?bookPressure:null;
  }
  function getLastTrade(){
    return active&&ws&&status==='LIVE'&&lastTrade&&
      performance.now()-tradeReceivedAt<=TRADE_FRESH_MS?lastTrade:null;
  }
  function measureBook(bids,asks,asOf){
    // Compare the same number of nearest visible levels on each side, not fills or all resting orders.
    const depth=Math.min(10,bids.length,asks.length);
    if(!depth)return null;
    const ordered=(rows,direction)=>rows.slice(1,depth).every((row,i)=>direction*(row[0]-rows[i][0])>0);
    if(!ordered(bids,-1)||!ordered(asks,1))return null;
    const notional=rows=>rows.slice(0,depth).reduce((sum,[p,q])=>sum+p*q,0);
    const bidNotional=notional(bids),askNotional=notional(asks),total=bidNotional+askNotional;
    if(!Number.isFinite(total)||!(bidNotional>0&&askNotional>0))return null;
    return Object.freeze({asset,bidShare:bidNotional/total,askShare:askNotional/total,bidNotional,askNotional,depth,asOf});
  }
  function mark(value){
    status=value;$('feedStatus').textContent=value;
    $('conn').textContent=asset+'/USDT · '+value+' · last received '+utc(lastStamp)+' UTC';
  }
  function retryFeed(){
    release();mark('OFFLINE · RETRYING');render();
    retry=setTimeout(openFeed,Math.min(30000,1000*2**Math.min(5,attempt++)));
  }
  function armWatchdog(){
    clearTimeout(health);health=setTimeout(retryFeed,15000);
  }
  function openFeed(){
    clearSession();mark('CONNECTING');render();armWatchdog();
    const sym=asset.toLowerCase()+'usdt';
    let connection;
    const host=attempt%2?'stream.binance.com:443':'data-stream.binance.vision';
    try{connection=new WebSocket('wss://'+host+'/stream?streams='+sym+'@aggTrade/'+sym+'@depth10@100ms');}
    catch{retryFeed();return;}
    ws=connection;
    connection.onclose=connection.onerror=()=>{if(ws===connection)retryFeed();};
    connection.onmessage=event=>{
      if(ws!==connection)return;
      let msg;try{msg=JSON.parse(event.data);}catch{return;}
      if(!msg||!msg.data)return;
      const d=msg.data,now=performance.now(),receivedAt=Date.now();
      if(msg.stream===sym+'@aggTrade'){
        if(d.s!==asset+'USDT'||d.e!=='aggTrade'||!Number.isSafeInteger(d.a)||d.a<=lastId||
           typeof d.m!=='boolean'||!Number.isFinite(d.T)||d.T<0||d.T>8.64e15||
           !Number.isSafeInteger(d.f)||!Number.isSafeInteger(d.l)||d.l<d.f)return;
        const p=Number(d.p),q=Number(d.q),amount=p*q;
        if(!(p>0&&q>0&&Number.isFinite(amount)))return;
        lastId=d.a;price=p;tradeSeen=true;
        lastTrade=Object.freeze({asset,price:p,asOf:d.T});tradeReceivedAt=now;
        const side=d.m?1:0,key=Math.floor(now/1000);
        let bin=seconds.get(key);
        if(!bin){bin={buy:0,sell:0,buyFills:0,sellFills:0,price:p};seconds.set(key,bin);}
        bin.price=p;bin[side?'sell':'buy']+=amount;bin[side?'sellFills':'buyFills']+=d.l-d.f+1;
        if(!paused)pending[side]+=amount;
        log.unshift({time:d.T,side,p,q,amount});log.length=Math.min(log.length,16);
      }else if(msg.stream===sym+'@depth10@100ms'){
        if(!Number.isSafeInteger(d.lastUpdateId)||d.lastUpdateId<=bookId)return;
        const levels=rows=>Array.isArray(rows)?rows.slice(0,10).map(row=>Array.isArray(row)?row.map(Number):[]).filter(row=>row.length===2&&row.every(n=>n>0&&Number.isFinite(n))):[];
        const bids=levels(d.bids),asks=levels(d.asks);
        if(!bids.length||!asks.length||bids[0][0]>asks[0][0])return;
        book={bids,asks};bookId=d.lastUpdateId;
        bookPressure=measureBook(bids,asks,receivedAt);bookReceivedAt=now;
      }else return;
      if(status!=='LIVE'){attempt=0;mark('LIVE');}
      lastSeen=now;lastStamp=receivedAt;armWatchdog();
    };
  }
  function setMarket(name){
    if(!assets.includes(name))return;
    release();disconnect();asset=name;active=true;source='BINANCE';attempt=0;lastStamp=0;
    document.body.classList.add('spot-active');
    document.querySelectorAll('[data-asset]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.asset===asset)));
    $('pairName').textContent=asset+'/USDT';
    rails.forEach((rail,k)=>rail.forEach((tile,i)=>{tile.el.firstChild.textContent=marketLabel[k][i];}));
    openFeed();fitSheet();
  }
  function stop(){
    if(!active)return;
    active=false;release();document.body.classList.remove('spot-active');
    document.querySelectorAll('[data-asset]').forEach(b=>b.setAttribute('aria-pressed','false'));
    rails.forEach((rail,k)=>rail.forEach((tile,i)=>{tile.el.firstChild.textContent=(k?rightNames:leftNames)[i];tile.history=Array(28).fill(.5);}));
    fitSheet();
  }
  function windowData(){
    const now=Math.floor(performance.now()/1000);
    for(const key of seconds.keys())if(key<=now-60)seconds.delete(key);
    let buy=0,sell=0,bc=0,sc=0,recent=0;
    seconds.forEach((b,key)=>{buy+=b.buy;sell+=b.sell;bc+=b.buyFills;sc+=b.sellFills;if(key>now-3)recent+=b.buy+b.sell;});
    return {buy,sell,bc,sc,recent,total:buy+sell};
  }
  setInterval(()=>{
    if(!active||status!=='LIVE'||paused){pending=[0,0];return;}
    const {total,recent,buy,sell}=windowData();
    const span=Math.min(60,Math.max(1,(performance.now()-sessionStart)/1000));
    const avg=total/span;
    activity=avg?Math.min(1,recent/(Math.min(span,3)*avg*2)):0;
    signal=total?(buy-sell)/total:0;
    pending.forEach((amount,side)=>{
      if(!amount)return;
      const lane=sequence[side]++%14;
      packets[side][lane]={start:flowClock,strength:Math.min(1,.25+Math.log1p(amount/Math.max(1,avg*.25))*.48)};
    });
    pending=[0,0];
  },250);
  function trace(id,values,color){
    const c=$(id);
    if(values.length<2){c.getContext('2d').clearRect(0,0,c.width,c.height);return;}
    const low=Math.min(...values),range=Math.max(...values)-low;
    spark(c,values.map(n=>range?(n-low)/range:.5),color,true);
  }
  function rows(id,values){
    const list=$(id);list.textContent='';
    values.forEach(([label,value])=>{const row=document.createElement('div'),a=document.createElement('span'),b=document.createElement('b');
      row.className='event';a.textContent=label;b.textContent=value;row.append(a,b);list.append(row);});
  }
  function render(){
    if(!active)return;
    const {buy,sell,bc,sc,total}=windowData(),share=total?buy/total:null;
    const live=status==='LIVE';
    const priceLabel=p=>fmt(p,asset==='SOL'?4:2);
    const bid=book?.bids[0],ask=book?.asks[0],spread=bid&&ask?ask[0]-bid[0]:null;
    $('livePrice').textContent=priceLabel(price);$('liveSpread').textContent=priceLabel(spread);
    $('feedTime').textContent=utc(lastStamp);
    $('conn').textContent=asset+'/USDT · '+status+' · last received '+utc(lastStamp)+' UTC';
    $('phase').textContent=(t%TAU).toFixed(2);$('paths').textContent=asset+'/USDT';
    $('visualCaption').textContent='TAKER BUY → ORB ← TAKER SELL';
    $('spotFeedWindow').textContent='OBSERVED '+Math.min(60,Math.floor((performance.now()-sessionStart)/1000))+'s / 60s';
    $('spotVolume').textContent=tradeSeen?fmt(total):'—';
    $('spotBuys').textContent=tradeSeen?fmt(buy):'—';$('spotSells').textContent=tradeSeen?fmt(sell):'—';
    $('spotBuyPct').textContent=share===null?'—':fmt(share*100,1)+'%';
    $('spotMeter').style.width=(share===null?0:share*100)+'%';
    rows('spotTape',log.slice(0,11).map(z=>[utc(z.time)+' '+(z.side?'SELL':'BUY'),priceLabel(z.p)+' × '+fmt(z.q,6)]));
    rows('spotBids',(book?.bids||[]).map(([p,q])=>[priceLabel(p),fmt(q,5)]));
    rows('spotAsks',(book?.asks||[]).map(([p,q])=>[priceLabel(p),fmt(q,5)]));
    const bins=Array.from(seconds.values());
    trace('spotPriceLine',bins.map(b=>b.price),'#6950a4');
    trace('spotVolumeLine',bins.map(b=>b.buy+b.sell),'#168b91');
    const vals=[[price,bid?.[0],bid?.[1],tradeSeen?buy:null,tradeSeen?bc:null,share===null?null:share*100,book?.bids.reduce((a,r)=>a+r[1],0)],
      [price,ask?.[0],ask?.[1],tradeSeen?sell:null,tradeSeen?sc:null,share===null?null:(1-share)*100,book?.asks.reduce((a,r)=>a+r[1],0)]];
    rails.forEach((rail,k)=>rail.forEach((tile,i)=>{
      const value=vals[k][i];tile.val.textContent=Number.isFinite(value)?fmt(value,i===2||i===6?5:2)+(i===5?'%':''):'—';
      if(live&&Number.isFinite(value)){tile.history.push(value);if(tile.history.length>28)tile.history.shift();}
      const h=tile.history,lo=Math.min(...h),range=Math.max(...h)-lo;
      spark(tile.spark,h.length===1?[.5,.5]:h.map(v=>range?(v-lo)/range:.5),k?'#b84d79':'#158c98');
    }));
    state.activity=live?activity:0;state.signal=live?signal:0;
  }
  function getTradeFlow(){
    if(!getLastTrade())return null;
    const {buy,sell,total}=windowData();
    return total?{asset,buyShare:buy/total,sellShare:sell/total}:null;
  }
  window.spotFeed={get active(){return active;},get activity(){return status==='LIVE'?activity:0;},get signal(){return status==='LIVE'?signal:0;},
    packet:(side,lane)=>status==='LIVE'?packets[side][lane]:null,render,stop,getBookPressure,getLastTrade,getTradeFlow};
  document.querySelectorAll('[data-asset]').forEach(b=>b.onclick=()=>setMarket(b.dataset.asset));
  setMarket('BTC');
})();
