(() => {
  'use strict';
  const get = id=>document.getElementById('large-evidence'+id);
  const card = get('');
  if (!card) return;
  const buttons = [...document.querySelectorAll('[data-asset]')];
  const configs = {
    ETH:{sample:'20 largest non-contract addresses',source:'Ethereum data: Blockscout',link:'https://eth.blockscout.com/accounts'},
    SOL:{sample:'Fixed sample of 20 large accounts',source:'Data: Solana mainnet RPC',link:'https://solana.com/docs/rpc/http/getmultipleaccounts'}
  };
  const rankedSol = {sample:'2,000 largest Solscan-ranked native SOL accounts',source:'Ranking: Solscan / balances: Solana mainnet RPC',link:'https://info.solscan.io/exploring-account-leaderboard/'};
  const time = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',dateStyle:'medium',timeStyle:'short'});
  const amount = new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
  const signed = new Intl.NumberFormat('en-US',{maximumFractionDigits:2,signDisplay:'exceptZero'});
  let active='', serial=0, controller, nextPoll=0;
  const status=get('-status'), bands=get('-bands'), dates=get('-dates');

  function reset() {
    bands.hidden=true;
    get('-total').textContent='—';
    get('-change').textContent='—';
    dates.textContent='';
  }

  async function refresh(asset, ticket) {
    if (document.body.dataset.flowCollector !== 'true') {
      status.textContent='Start the dashboard server to collect balances.';
      return;
    }
    const local=controller=new AbortController();
    try {
      const response=await fetch('/api/large-balance-evidence?asset='+asset,
        {signal:AbortSignal.any([local.signal,AbortSignal.timeout(5000)])});
      if (!response.ok) throw Error();
      const p=await response.json();
      const validChange = p.start===null ? p.change===null
        : Number.isSafeInteger(p.start) && p.start>0 && p.start<p.asOf && Number.isFinite(p.change);
      if (p.asset!==asset || ![20,2000].includes(p.count) || !Number.isFinite(p.total) || p.total<=0 ||
          !Number.isSafeInteger(p.asOf) || p.asOf<=0 || !validChange) throw Error();
      if (ticket!==serial) return;
      const cfg=asset==='SOL'&&p.count===2000?rankedSol:configs[asset];
      get('-sample').textContent=asset==='ETH'&&p.count===2000?'2,000 largest Blockscout-ranked non-contract addresses':cfg.sample;
      get('-source').textContent=cfg.source;
      get('-source').href=cfg.link;
      get('-seed').hidden=asset!=='SOL'||p.count!==20;
      bands.hidden=false;
      nextPoll=Date.now()+5*60_000;
      get('-total').textContent=amount.format(p.total)+' '+asset;
      get('-change').textContent=p.change===null ? '—' : signed.format(p.change)+' '+asset;
      status.textContent=p.count===20&&p.target===2000
        ? (p.rankingConfigured?'20-address fallback · waiting for ranked data':'20-address sample · ranked SOL needs API key')
        : (p.change===null?'Gathering 7-day baseline':'Daily on-chain data');
      dates.textContent=p.start===null ? 'Snapshot: '+time.format(p.asOf)+' UTC'
        : time.format(p.start)+' → '+time.format(p.asOf)+' UTC';
    } catch {
      if (ticket!==serial) return;
      reset();
      status.textContent='On-chain snapshot unavailable';
    }
  }

  function sync(force=false) {
    const selected=buttons.find(b=>b.getAttribute('aria-pressed')==='true')?.dataset.asset;
    const asset=Object.hasOwn(configs,selected)?selected:'';
    if (asset===active && !force) return;
    controller?.abort();
    const ticket=++serial;
    card.hidden=!asset;
    if (!asset) { active=''; return; }
    if (asset!==active) {
      reset();
      status.textContent='Loading on-chain snapshot…';
      get('-asset').textContent=asset+' ON-CHAIN';
      get('-sample').textContent=configs[asset].sample;
      get('-source').textContent=configs[asset].source;
      get('-source').href=configs[asset].link;
      get('-seed').hidden=asset!=='SOL';
    }
    active=asset;
    void refresh(asset,ticket);
  }

  const observer=new MutationObserver(()=>sync());
  buttons.forEach(b=>observer.observe(b,{attributes:true,attributeFilter:['aria-pressed']}));
  setInterval(()=>{if(active && Date.now()>=nextPoll)sync(true);},30_000);
  sync();
})();
