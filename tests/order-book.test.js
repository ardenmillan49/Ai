'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(join(__dirname,'..','spot.js'),'utf8');
const run=(source, assert, evaluate)=>{
  let elapsed=100, stamp=1760000000000;
  const tick=ms=>{elapsed+=ms;stamp+=ms;};
  class FakeDate extends Date {static now(){return stamp;}}
  const item=()=>({textContent:'',style:{},firstChild:{},append(){},setAttribute(){},getContext(){return {clearRect(){}};}});
  const nodes=new Map();
  const button=asset=>Object.assign(item(),{dataset:{asset}});
  const buttons=['BTC','ETH','SOL'].map(button);
  const sockets=[];
  class Socket {constructor(url){this.url=url;sockets.push(this);} close(){}}
  const scope={
    window:{}, rails:Array.from({length:2},()=>Array.from({length:7},()=>({el:item(),val:item(),history:[],spark:item()}))),
    $:id=>{if(!nodes.has(id))nodes.set(id,item());return nodes.get(id);},
    performance:{now:()=>elapsed}, Date:FakeDate, WebSocket:Socket,
    document:{body:{classList:{add(){},remove(){}}},querySelectorAll:()=>buttons,createElement:item},
    paused:false,t:0,TAU:Math.PI*2,state:{},flowClock:0,spark(){},source:'',disconnect(){},fitSheet(){},
    leftNames:Array(7).fill('L'),rightNames:Array(7).fill('R'),
    clearTimeout(){},setTimeout(){},setInterval(){}
  };
  evaluate(source,scope);
  const feed=scope.window.spotFeed;
  const push=(stream,data,socket=sockets.at(-1))=>socket.onmessage({data:JSON.stringify({stream,data})});
  const depth=(symbol,id,bids,asks)=>push(symbol+'usdt@depth10@100ms',{lastUpdateId:id,bids,asks});
  const trade=(symbol,id)=>push(symbol.toLowerCase()+'usdt@aggTrade',{s:symbol+'USDT',e:'aggTrade',a:id,T:stamp,m:false,f:1,l:1,p:'100',q:'1'});
  assert.equal(feed.getBookPressure(),null);
  trade('BTC',1); // a live trade cannot create a book reading
  assert.equal(feed.getLastTrade().price,100);
  assert.equal(feed.getBookPressure(),null);
  depth('btc',1,[[100,2],[99,4],[98,90]],[[101,1],[102,2]]);
  let book=feed.getBookPressure();
  assert.equal(book.depth,2);
  assert.equal(book.bidNotional,596);
  assert.equal(book.askNotional,305);
  assert.equal(book.bidShare,596/901);
  assert.equal(book.askShare,305/901);
  assert.equal(book.asOf,stamp);
  assert.equal(Object.isFrozen(book),true);
  depth('btc',1,[[99,20]],[[101,20]]); // old sequence cannot replace the snapshot
  assert.equal(feed.getBookPressure(),book);
  tick(5000);
  assert.equal(feed.getBookPressure(),book);
  tick(1);
  trade('BTC',2); // a fresh trade cannot keep an old order-book snapshot alive
  assert.equal(feed.getBookPressure(),null);
  depth('btc',2,[[103,1]],[[102,1]]); // crossed snapshot ignored
  assert.equal(feed.getBookPressure(),null);
  depth('btc',3,[[100,1],[101,1]],[[102,1],[103,1]]); // wrongly ordered book ignored for this metric
  assert.equal(feed.getBookPressure(),null);
  depth('btc',4,[[100,1]],[[101,2]]);
  assert.equal(feed.getBookPressure().askNotional,202);
  const oldMessage=sockets.at(-1).onmessage;
  buttons[1].onclick();
  assert.equal(feed.getLastTrade(),null);
  assert.equal(feed.getBookPressure(),null);
  oldMessage({data:JSON.stringify({stream:'btcusdt@depth10@100ms',data:{lastUpdateId:5,bids:[[100,100]],asks:[[101,3]]}})});
  assert.equal(feed.getBookPressure(),null);
  const bids=Array.from({length:11},(_,i)=>[100-i,1]);
  const asks=Array.from({length:11},(_,i)=>[101+i,2]);
  depth('eth',1,bids,asks);
  assert.equal(feed.getBookPressure().asset,'ETH');
  assert.equal(feed.getBookPressure().depth,10);
  assert.equal(feed.getBookPressure().bidNotional,955);
  assert.equal(feed.getBookPressure().askNotional,2110);
  sockets.at(-1).onerror(); // even a recent snapshot must disappear immediately
  assert.equal(feed.getBookPressure(),null);
  feed.stop();
  assert.equal(feed.getBookPressure(),null);
};
run(source,assert,(source,scope)=>vm.runInNewContext(source,scope,{filename:'spot.js'}));
console.log('Order-book pressure tests passed');
