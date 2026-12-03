const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const test=require('node:test');
const support=require('../market-support.js');
const flow=require('../market-flow.js');
class Element {
  constructor(){this.children=[];this.style={};this.dataset={};this.events={};this.attrs={};this.textContent='';this.classList={toggle(){}};}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  getAttribute(k){return this.attrs[k]??null;}
  setAttribute(k,v){this.attrs[k]=String(v);}
  removeAttribute(k){delete this.attrs[k];}
  addEventListener(k,f){this.events[k]=f;}
  querySelector(){return this.children[0];}
}
test('dashboard integrates dominance, pressure, flow, history, asset changes and error states',async()=>{
  const keys=[...fs.readFileSync(require.resolve('../index.html'),'utf8').matchAll(/id="(mv-[^"]+)"/g)].map(a=>a[1]);
  const nodes=Object.fromEntries(keys.map(k=>[k,new Element()]));
  for(let i=0;i<4;i++){const lab=new Element();lab.append(new Element());nodes['mv-share-labels'].append(lab);nodes['mv-share-bar'].append(new Element());}
  const assets=['BTC','ETH','SOL'].map((asset,i)=>{const a=new Element();a.dataset.asset=asset;a.setAttribute('aria-pressed',!i);return a;});
  const periods=[180,365,730].map(days=>{const a=new Element();a.dataset.days=String(days);return a;});
  const candleTime=Math.floor(Date.now()/support.DAY)*support.DAY;
  const candles=Array.from({length:42},(_,i)=>({time:candleTime-(42-i)*support.DAY,open:110,high:114,low:[6,17,28].includes(i)?100+i*.01:105+i%3,close:112}));
  const flowPeriods=[60,1440].map(minutes=>{const a=new Element();a.dataset.flowMinutes=String(minutes);return a;});
  const sourceModes=['binance','combined'].map(mode=>{const a=new Element();a.dataset.flowSource=mode;return a;});
  const flowRequests=[];
  let asset='BTC',live=true,haveBook=true,callback;
  const window={OrbFlow:{...flow,load:async (asset,minutes,{now})=>{flowRequests.push([asset,minutes]); if(asset==='SOL')throw Error('offline');return {asOf:now,asset,minutes,bidShare:.57,askShare:.43,buy:57,sell:43};}},spotFeed:{get active(){return live;},getBookPressure:()=>haveBook?{asset,bidShare:.75,askShare:.25,bidNotional:120,askNotional:40,depth:10,asOf:Date.now()}:null,
    getTradeFlow:()=>({asset,buyShare:.4,sellShare:.6}),getLastTrade:()=>({asset,price:120})},
    OrbSupport:{...support,load:async id=>{if(id==='SOL')throw Error('offline');return{asset:id,candles,lastClose:112};}}};
  const context={window,document:{getElementById:k=>nodes[k],querySelectorAll:s=>s==='[data-asset]'?assets:s==='[data-flow-minutes]'?flowPeriods:s==='[data-flow-source]'?sourceModes:periods,createElement:()=>new Element(),
    createElementNS:()=>new Element(),createDocumentFragment:()=>new Element()},AbortController,queueMicrotask,
    setTimeout:()=>0,clearTimeout(){},setInterval(f){callback=f;},
    location:{protocol:'http:'},
    fetch:async url=>{
      if(url.startsWith('./api/')){
        const asset=/asset=([A-Z]+)/.exec(url)[1],minutes=Number(/minutes=(\d+)/.exec(url)[1]);
        return {ok:true,json:async()=>({asset,minutes,units:'base',asOf:Math.floor(Date.now()/60000)*60000,buy:3,sell:1,
          venues:Array.from({length:10},(_,i)=>({label:'Venue '+i, included:i<2, pair:asset+'/USD',minutes:i<2?minutes:0,state:'collecting'}))})};
      }
      return {ok:true,json:async()=>({data:{updated_at:Math.floor(Date.now()/1000),market_cap_percentage:{btc:58,eth:16,sol:3}}})};
    }};
  vm.runInNewContext(fs.readFileSync(require.resolve('../market-visuals.js'),'utf8'),context);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nodes['mv-book-state'].textContent,'Buy volume leads');
  assert.match(nodes['mv-flow-text'].textContent,/Collecting/);
  flowPeriods[1].events.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(flowRequests.slice(0,2),[['BTC',60],['BTC',1440]]);
  assert.match(nodes['mv-book-caption'].textContent,/Last 24h/);
  sourceModes[1].events.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nodes['mv-bid-usdt'].textContent,'3 BTC');
  assert.match(nodes['mv-book-caption'].textContent,/2 \/ 10 sources included/);
  assert.equal(nodes['mv-venues'].children.length,10);
  sourceModes[0].events.click();
  await new Promise(resolve=>setImmediate(resolve));
  window.OrbBrowserFlow={stop(){},snapshot:async(asset,minutes)=>({asset,minutes,collector:'browser',units:'base',asOf:Math.floor(Date.now()/60000)*60000,buy:7,sell:3,
    venues:Array.from({length:10},(_,i)=>({label:'Venue '+i, included:i<1, pair:asset+'/USD',minutes:i<1?minutes:0,state:'collecting'}))})};
  flowPeriods[0].events.click();
  sourceModes[1].events.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nodes['mv-bid-usdt'].textContent,'7 BTC');
  assert.match(nodes['mv-book-caption'].textContent,/browser feed/);
  sourceModes[0].events.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nodes['mv-share-labels'].children[3].children[0].textContent,'23.0%');
  assert.match(nodes['mv-chart'].getAttribute('aria-label'),/^BTC .* 1 historical support zones/);
  asset='ETH';assets[0].setAttribute('aria-pressed',false);assets[1].setAttribute('aria-pressed',true);callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(nodes['mv-chart'].getAttribute('aria-label'),/^ETH /);
  asset='SOL';assets[1].setAttribute('aria-pressed',false);assets[2].setAttribute('aria-pressed',true);haveBook=false;callback();
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(nodes['mv-history-status'].textContent,/unavailable/);
  assert.equal(nodes['mv-buy'].style.width,'0%');
  live=false;callback();
});
