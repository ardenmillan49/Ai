'use strict';
const assert=require('node:assert/strict');
const venues=require('../venues-a.cjs');
const verify=(venueList, assert)=>{
  const [coinbase,kraken,okx,bitvavo]=venueList;
  const iso='2026-03-03T11:02:03.123456Z',time=1772535723123;
  const take=(id,price,qty,buy)=>({id,time,price,qty,buy});
  const cb=(type='update',trades=[])=>({channel:'market_trades',events:[{type,trades}]});
  const cbtrade=(side='SELL',extra={})=>({product_id:'BTC-USD',trade_id:'3457376',time:iso,price:'29524.34',size:'0.002',side,...extra});
  assert.deepEqual(coinbase.subscribe('BTC'),[{type:'subscribe',channel:'market_trades',product_ids:['BTC-USD']},{type:'subscribe',channel:'heartbeats'}]);
  assert.deepEqual(coinbase.parse(cb('update',[cbtrade()]),'BTC'),[take('3457376',29524.34,0.002,true)]);
  assert.deepEqual(coinbase.parse(cb('update',[cbtrade('BUY')]),'BTC'),[take('3457376',29524.34,0.002,false)]);
  assert.deepEqual(coinbase.parse(cb('snapshot',[cbtrade()]),'BTC'),[]);
  assert.deepEqual(coinbase.parse(cb('update',[cbtrade('SELL',{product_id:'BTC-USDT'}),cbtrade('OTHER'),cbtrade('BUY',{trade_id:''})]),'BTC'),[]);
  assert.equal(coinbase.status({channel:'heartbeats'},'BTC'),'heartbeat');

  const ktrade={symbol:'ETH/USD',side:'buy',qty:1.04,price:2000,trade_id:42,timestamp:iso};
  assert.equal(kraken.subscribe('ETH').params.snapshot,false);
  assert.deepEqual(kraken.parse({channel:'trade',type:'update',data:[ktrade]},'ETH'),[take('42',2000,1.04,true)]);
  assert.deepEqual(kraken.parse({channel:'trade',type:'snapshot',data:[ktrade]},'ETH'),[]);
  assert.deepEqual(kraken.parse({channel:'trade',type:'update',data:[ktrade]},'BTC'),[]);
  assert.equal(kraken.status({channel:'heartbeat'},'ETH'),'heartbeat');
  assert.equal(kraken.status({method:'subscribe',success:true,result:{channel:'trade',symbol:'ETH/USD'}},'ETH'),'subscribed');

  const msg={arg:{channel:'trades',instId:'SOL-USDT'},data:[{instId:'SOL-USDT',tradeId:'130639474',px:'142.80',sz:'5',ts:String(time),side:'sell',count:'4'}]};
  assert.deepEqual(okx.parse(msg,'SOL'),[take('130639474',142.8,5,false)]);
  assert.deepEqual(okx.parse({...msg,action:'snapshot'},'SOL'),[]);
  assert.deepEqual(okx.parse({...msg,data:[{...msg.data[0],sz:'0x10'}]},'SOL'),[]);
  assert.equal(okx.status('pong','SOL'),'heartbeat');
  assert.equal(okx.heartbeat.message,'ping');

  const b={event:'trade',id:'391f4d94-485f-4fb0-b11f-39da1cfcfc2d',amount:'0.00096361',price:'9311.2',timestamp:time,market:'BTC-EUR',side:'sell',timestampNs:1752139200000000000};
  assert.deepEqual(bitvavo.parse(b,'BTC'),[take(b.id,9311.2,0.00096361,false)]);
  assert.deepEqual(bitvavo.parse({...b,market:'BTC-USDC'},'BTC'),[]);
  assert.deepEqual(bitvavo.parse({...b,amount:null},'BTC'),[]);
  assert.equal(bitvavo.status({event:'subscribed',subscriptions:{trades:['BTC-EUR']}},'BTC'),'subscribed');
};
verify(venues,assert);
console.log('Coinbase, Kraken, OKX and Bitvavo adapter tests passed');
