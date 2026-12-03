'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const venues=require('../venues-b.cjs');
const byId=Object.fromEntries(venues.map(v=>[v.id,v]));
const time=1729843222921;
test('Bitget accepts only explicit spot updates and retains full string trade IDs',()=>{
  const v=byId.bitget;
  const x={action:'update',arg:v.subscribe('BTC').args[0],data:[
    {tradeId:'1491081597299703808',ts:String(time),price:'67523',size:'0.003',side:'buy'},
    {tradeId:'2',ts:String(time),price:'67524',size:'0.002',side:'sell'}]};
  assert.deepEqual(v.parse(x,'BTC').map(t=>[t.id,t.time,t.price,t.qty,t.buy]),[
    ['1491081597299703808',time,67523,.003,true],['2',time,67524,.002,false]]);
  assert.deepEqual(v.parse({...x,action:'snapshot'},'BTC'),[]);
  assert.deepEqual(v.parse(x,'SOL'),[]);
  assert.equal(v.heartbeat(),'ping');
});
test('Gate chooses market trade ID and nominal pair must match actual quote',()=>{
  const v=byId.gate, x={channel:'spot.trades',event:'update',result:{
    id:309143071,id_market:2390902,create_time_ms:String(time)+'.4578',side:'sell',
    currency_pair:'ETH_USDT',stock:'ETH',money:'USDT',amount:'0.11',price:'2400.5'}};
  assert.deepEqual(v.parse(x,'ETH'),[{id:'2390902',time,price:2400.5,qty:.11,buy:false}]);
  assert.deepEqual(v.parse({...x,result:{...x.result,money:'USDC'}},'ETH'),[]);
  assert.deepEqual(v.subscribe('ETH').payload,['ETH_USDT']);
  assert.equal(v.heartbeat().channel,'spot.ping');
});
test('KuCoin filters match message, floors fractional nanos and sends ping after bootstrap',async()=>{
  const v=byId.kucoin;
  const x={type:'message',subject:'trade.l3match',topic:'/market/match:BTC-USDT',
    data:{type:'match',symbol:'BTC-USDT',tradeId:'11067996711960577',
      time:String(time)+'999999',price:'67523',size:'0.003',side:'buy'}};
  assert.deepEqual(v.parse(x,'BTC'),[{id:'11067996711960577',time,price:67523,qty:.003,buy:true}]);
  assert.deepEqual(v.parse({...x,subject:'trade.l3open'},'BTC'),[]);
  assert.deepEqual(v.parse(x,'ETH'),[]);
  assert.equal(v.ready({type:'welcome'}),true);
  const bootstrap=await v.bootstrap(async (url,options)=>{
    assert.match(url,/api\.kucoin\.com\/api\/v1\/bullet-public$/);
    assert.equal(options.method,'POST');
    return {ok:true,json:async()=>({code:'200000',data:{token:'publicTokenTest',
      instanceServers:[{endpoint:'wss://evil.invalid',pingInterval:18000},
        {endpoint:'wss://ws-api-spot.kucoin.com/',pingInterval:18000,protocol:'websocket'}]}})};
  });
  const url=new URL(bootstrap.url);
  assert.equal(url.host,'ws-api-spot.kucoin.com');
  assert.equal(url.searchParams.get('token'),'publicTokenTest');
  assert.equal(bootstrap.heartbeatMs,15300);
  assert.equal(bootstrap.heartbeat().type,'ping');
});
test('Crypto.com requires configured spot product and responds to heartbeat ID',()=>{
  const v=byId.cryptocom, i='SOL_USDT';
  const x={method:'subscribe',code:0,result:{
    channel:'trade',subscription:'trade.'+i,instrument_name:i,
    data:[{i,d:'2030407068',s:'SELL',p:'153.5',q:'5.1',t:time}]}};
  assert.deepEqual(v.subscribe('SOL').params.channels,['trade.SOL_USDT']);
  assert.deepEqual(v.parse(x,'SOL'),[{id:'2030407068',time,price:153.5,qty:5.1,buy:false}]);
  assert.deepEqual(v.parse({...x,code:1},'SOL'),[]);
  assert.deepEqual(v.respond({id:9,method:'public/heartbeat'}),{id:9,method:'public/respond-heartbeat'});
});
test('Bitstamp consumes USD trade type and rejects unrelated channels and sizes',()=>{
  const v=byId.bitstamp;
  const x={event:'trade',channel:'live_trades_ethusd',data:{
    id:501,time,microtimestamp:String(time)+'950',price_str:'2000.5',amount_str:'.1',type:0}};
  assert.equal(v.quote,'USD');
  assert.equal(v.subscribe('ETH').data.channel,'live_trades_ethusd');
  assert.deepEqual(v.parse(x,'ETH'),[{id:'501',time,price:2000.5,qty:.1,buy:true}]);
  assert.deepEqual(v.parse({...x,channel:'live_trades_ethusdt'},'ETH'),[]);
  assert.deepEqual(v.parse({...x,data:{...x.data,amount_str:'0'}},'ETH'),[]);
  assert.equal(v.wantsReconnect({event:'bts:request_reconnect'}),true);
});
