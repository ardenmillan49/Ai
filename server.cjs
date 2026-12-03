'use strict';
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createCollector}=require('./multi-flow.cjs');
const {createBalanceReader}=require('./btc-balances.cjs');
const {createLargeBalanceCollector}=require('./large-balances.cjs');
const {COUNT:rankedCount,ethRanked,solRanked}=require('./ranked-balances.cjs');
const assets=new Map([
 ['/', ['index.html','text/html']],['/index.html',['index.html','text/html']],
 ['/classic.html',['classic.html','text/html']],['/v3.html',['v3.html','text/html']],['/gpu.html',['gpu.html','text/html']],
 ['/orb.js',['orb.js','text/javascript']],['/orb-motion.webp',['orb-motion.webp','image/webp']],
 ['/large-evidence.js',['large-evidence.js','text/javascript']],
 ['/btc-evidence.js',['btc-evidence.js','text/javascript']],
 ['/spot.js',['spot.js','text/javascript']],['/terminal.js',['terminal.js','text/javascript']],
 ['/market-flow.js',['market-flow.js','text/javascript']],['/market-visuals.js',['market-visuals.js','text/javascript']],
 ['/venues-a.js',['venues-a.js','text/javascript']],['/venues-b.js',['venues-b.js','text/javascript']],
 ['/market-stream.js',['market-stream.js','text/javascript']],['/browser-flow.js',['browser-flow.js','text/javascript']],
 ['/market-support.js',['market-support.js','text/javascript']],['/terminal.css',['terminal.css','text/css']],
 ['/market-visuals.css',['market-visuals.css','text/css']]
]);
function json(res,status,body){
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});
  res.end(JSON.stringify(body));
}
function makeServer(collector,{readBalances=createBalanceReader(),readLargeBalances=()=>null}={}){
  return http.createServer(async(req,res)=>{
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{'allow':'GET, HEAD'});res.end();return;}
    let url;try{url=new URL(req.url,'http://localhost');}catch{json(res,400,{error:'Invalid URL'});return;}
    if(url.pathname==='/api/market-flow'){
      const asset=url.searchParams.get('asset'),minutes=Number(url.searchParams.get('minutes'));
      if(!['BTC','ETH','SOL'].includes(asset)||![60,1440].includes(minutes)){json(res,400,{error:'Invalid asset or window'});return;}
      try{json(res,200,await collector.snapshot(asset,minutes));}catch{json(res,503,{error:'Market flow currently unavailable'});}
      return;
    }
    if(url.pathname==='/api/btc-balance-evidence'){
      let result=null;
      try{result=await readBalances();}catch{}
      if(req.method==='HEAD'){
        res.writeHead(result?200:503,{'cache-control':'no-store','content-type':'application/json; charset=utf-8'});
        res.end();
      }else if(result){json(res,200,result);}
      else{json(res,503,{error:'On-chain balances currently unavailable'});}
      return;
    }
    if(url.pathname==='/api/large-balance-evidence'){
      const asset=url.searchParams.get('asset');
      if(!['ETH','SOL'].includes(asset)){json(res,400,{error:'Invalid asset'});return;}
      let result=null;
      try{result=await readLargeBalances(asset);}catch{}
      if(req.method==='HEAD'){
        res.writeHead(result?200:503,{'cache-control':'no-store','content-type':'application/json; charset=utf-8'});
        res.end();
      }else if(result){json(res,200,result);}
      else{json(res,503,{error:'On-chain snapshot currently unavailable'});}
      return;
    }
    const asset=assets.get(url.pathname);
    if(!asset){res.writeHead(404);res.end();return;}
    try{
      let data=await fs.readFile(path.join(__dirname,asset[0]));
      if(asset[0]==='index.html')data=data.toString('utf8').replace('<body class=','<body data-flow-collector="true" class=');
      res.writeHead(200,{'content-type':asset[1]+(asset[1].startsWith('text/')?'; charset=utf-8':''),'cache-control':'no-cache','x-content-type-options':'nosniff'});
      res.end(req.method==='HEAD'?undefined:data);
    }catch{res.writeHead(404);res.end();}
  });
}
async function run(){
  if(!globalThis.WebSocket)throw Error('Use Node.js 22+ with global WebSocket support.');
  const adapters=[...require('./venues-a.js'),...require('./venues-b.js')];
  const stateDir=path.resolve(process.env.ORB_STATE_DIR||'.orb-data');
  await fs.mkdir(stateDir,{recursive:true,mode:0o700});
  const collector=createCollector(adapters,{stateFile:path.join(stateDir,'minute-flow.json')});
  await collector.begin();
  const largeBalances=createLargeBalanceCollector({stateDir});
  const token=process.env.SOLSCAN_API_KEY?.trim();
  const rankedBalances=createLargeBalanceCollector({stateDir,assets:token?['ETH','SOL']:['ETH'],
    count:rankedCount,fileTag:'-ranked',retryMinutes:180,
    scopes:{ETH:'blockscout-top2000-noncontract-v1',SOL:'solscan-native-sol-top2000-v1'},
    readTotal:(asset,{signal})=>asset==='ETH'?ethRanked(fetch,{signal}):solRanked(fetch,{signal,token})});
  await Promise.all([largeBalances.begin(),rankedBalances.begin()]);
  const readLargeBalances=asset=>{
    const snapshot=rankedBalances.snapshot(asset)||largeBalances.snapshot(asset);
    return snapshot&&{...snapshot,target:rankedCount,rankingConfigured:asset==='ETH'||Boolean(token)};
  };
  const server=makeServer(collector,{readLargeBalances});
  server.listen(Number(process.env.PORT||8080),process.env.HOST||'127.0.0.1',()=>console.log('Market dashboard listening at '+JSON.stringify(server.address())));
  let stopping=false;
  async function stop(){
    if(stopping)return;stopping=true;
    server.close();try{await Promise.all([collector.stop(),largeBalances.stop(),rankedBalances.stop()]);}catch(e){console.error(e.message);}
  }
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={makeServer};
