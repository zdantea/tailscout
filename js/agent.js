// The TailScout agent: investigation pipeline + transparent scoring engine.
//
// Pipeline (Research): market data + mint inspection run in parallel, then
// liquidity, holder concentration and activity in parallel, then price history.
// Decision: weighted factor scores → 0–100 score + verdict + reasons.
// Every step emits a trace event so the UI can show the agent's tool calls.

import { cg, gt, solana } from './api.js?v=20261214c';
import { config } from './config.js?v=20261214c';

export const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function dexStatsFromTickers(tickers = []) {
  const dex = tickers.filter(t => {
    const name = (t.market?.name || '').toLowerCase();
    const isDex = ['raydium', 'orca', 'meteora', 'pump.fun', 'pumpswap', 'jupiter', 'phoenix', 'openbook', 'lifinity', 'fluxbeam', 'saros', 'crema', 'invariant', 'goosefx', 'aldrin'].some(d => name.includes(d));
    return isDex || t.target === 'SOL' || t.target === 'USDC' || t.target === 'USDT';
  });
  const volume = dex.reduce((s, t) => s + (t.converted_volume?.usd || 0), 0);
  const bestTrust = dex.reduce((m, t) => Math.max(m, t.trust_score === 'green' ? 3 : t.trust_score === 'yellow' ? 2 : t.trust_score === 'red' ? 1 : 0), 0);
  const topDex = [...dex].sort((a, b) => (b.converted_volume?.usd || 0) - (a.converted_volume?.usd || 0))[0];
  return { volume, pairs: dex.length, bestTrust, topDexName: topDex?.market?.name || null, dexCount: dex.length };
}

async function investigate(mint, { coinId = null, onTrace = () => {} } = {}) {
  const trace = [];
  const mkStep = (id, label) => { const s = { id, label, state: 'running', detail: '' }; trace.push(s); return s; };
  const done = (s, detail, warn = false) => { s.state = warn ? 'warn' : 'done'; s.detail = detail; onTrace([...trace]); };

  const result = { mint, trace, sources: {} };

  // Create all steps upfront so the trace order is stable while groups run in parallel.
  const sMarket = mkStep('market', 'Fetching live market data (CoinGecko)');
  const sMint = mkStep('mint', 'Inspecting mint account on Solana (authority & supply)');
  const sLiq = mkStep('liquidity', config.isPro ? 'Reading DEX pools (CoinGecko on-chain API)' : 'Reading actual pool reserves (GeckoTerminal keyless API, no key)');
  const sHolders = mkStep('holders', 'Analyzing holder concentration');
  const sActivity = mkStep('activity', 'Checking recent on-chain activity');
  const sChart = mkStep('chart', 'Loading 7-day price history');
  const sPeers = mkStep('peers', 'Benchmarking against same-category peers');
  const sMove = mkStep('movement', 'Explaining the 24h move (movement context)');
  onTrace([...trace]);
  result.citations = [];
  const cite = (label, value, source, endpoint, fetchedAt, link = '') =>
    result.citations.push({ label, value, source, endpoint, fetchedAt: fetchedAt || Date.now(), link });

  async function marketStep() {
    try {
      const { data, stale, fetchedAt, endpoint } = await cg.contract(mint);
      result.sources.market = stale ? 'CoinGecko (cached)' : 'CoinGecko';
      result.categories = data.categories || [];
      result.marketFetchedAt = fetchedAt; result.marketEndpoint = endpoint;
      const md = data.market_data || {};
      result.coinId = data.id;
      result.name = data.name;
      result.symbol = (data.symbol || '').toUpperCase();
      result.image = data.image?.small || data.image?.thumb || '';
      result.price = md.current_price?.usd ?? null;
      result.change24h = md.price_change_percentage_24h ?? null;
      result.change7d = md.price_change_percentage_7d ?? null;
      result.change30d = md.price_change_percentage_30d ?? null;
      result.marketCap = md.market_cap?.usd ?? null;
      result.fdv = md.fully_diluted_valuation?.usd ?? null;
      result.volume24h = md.total_volume?.usd ?? null;
      result.circulating = md.circulating_supply ?? null;
      result.athChange = md.ath_change_percentage?.usd ?? null;
      result.description = (data.description?.en || '').replace(/<[^>]+>/g, '').slice(0, 600);
      result.homepage = data.links?.homepage?.find(Boolean) || '';
      result.twitter = data.links?.twitter_screen_name ? `https://x.com/${data.links.twitter_screen_name}` : '';
      result.dex = dexStatsFromTickers(data.tickers || []);
      const cgLink = result.coinId ? `https://www.coingecko.com/en/coins/${result.coinId}` : '';
      cite('Price / market cap / FDV / 24h volume', `$${result.price ?? 'n/a'} · MC $${Math.round(result.marketCap || 0).toLocaleString()}`, 'CoinGecko contract endpoint', endpoint, fetchedAt, cgLink);
      done(sMarket, `${result.name} (${result.symbol}) · ${result.dex.pairs} DEX pairs · top venue ${result.dex.topDexName || 'n/a'}`);
    } catch (err) {
      // Fallback chain: resolve identity via search → coin detail, so a
      // transient contract-endpoint failure never turns a known token into
      // "Unknown token" with $0 liquidity.
      try {
        let id = coinId || null;
        if (!id) {
          const { data: sr } = await cg.search(mint);
          const hit = (sr.coins || []).find(c => c.platforms?.solana === mint) || (sr.coins || [])[0];
          id = hit?.id || null;
        }
        if (!id) throw new Error('search found no CoinGecko coin for this mint');
        const { data, fetchedAt, endpoint } = await cg.coinById(id);
        const md = data.market_data || {};
        result.coinId = data.id;
        result.name = data.name;
        result.symbol = (data.symbol || '').toUpperCase();
        result.image = data.image?.small || data.image?.thumb || '';
        result.categories = data.categories || [];
        result.price = md.current_price?.usd ?? null;
        result.change24h = md.price_change_percentage_24h ?? null;
        result.change7d = md.price_change_percentage_7d ?? null;
        result.change30d = md.price_change_percentage_30d ?? null;
        result.marketCap = md.market_cap?.usd ?? null;
        result.fdv = md.fully_diluted_valuation?.usd ?? null;
        result.volume24h = md.total_volume?.usd ?? null;
        result.dex = dexStatsFromTickers(data.tickers || []);
        result.marketFetchedAt = fetchedAt; result.marketEndpoint = endpoint;
        result.sources.market = 'CoinGecko coin detail (contract endpoint fallback)';
        cite('Price / market cap / FDV / 24h volume', `$${result.price ?? 'n/a'} · MC $${Math.round(result.marketCap || 0).toLocaleString()}`, 'CoinGecko coin detail (fallback)', endpoint, fetchedAt, `https://www.coingecko.com/en/coins/${data.id}`);
        done(sMarket, `Contract lookup failed (${err.message}); recovered identity via search → ${result.name} (${result.symbol}) · ${result.dex.pairs} DEX pairs`, true);
      } catch (err2) {
        try {
          const { data } = await cg.tokenPrice([mint]);
          const p = data[mint.toLowerCase()] || data[mint] || {};
          result.price = p.usd ?? null;
          result.marketCap = p.usd_market_cap ?? null;
          result.volume24h = p.usd_24h_vol ?? null;
          result.change24h = p.usd_24h_change ?? null;
          result.name = coinId || 'Unknown token';
          result.symbol = '';
          result.dex = { volume: 0, pairs: 0, bestTrust: 0, topDexName: null, dexCount: 0 };
          result.sources.market = 'CoinGecko token_price';
          if (result.price == null) result.marketUnavailable = true;
          done(sMarket, `Contract + search lookups failed; using token price endpoint${result.price == null ? ' (no price returned — market factors excluded)' : ''}`, true);
        } catch (err3) {
          result.dex = { volume: 0, pairs: 0, bestTrust: 0, topDexName: null, dexCount: 0 };
          result.marketUnavailable = true;
          result.name = result.name || 'Unknown token';
          result.symbol = result.symbol || '';
          done(sMarket, `Market data unavailable: ${err3.message} — market factors excluded from score`, true);
        }
      }
    }
  }

  async function mintStep() {
    try {
      const info = await solana.mintInfo(mint);
      const parsed = info?.value?.data?.parsed?.info;
      if (parsed) {
        result.authorityFetchedAt = Date.now();
        result.mintAuthority = parsed.mintAuthority ?? null;
        result.freezeAuthority = parsed.freezeAuthority ?? null;
        result.decimals = parsed.decimals;
        result.sources.mint = 'Solana RPC getAccountInfo';
        cite('Mint / freeze authority', result.mintAuthority ? 'mint authority ACTIVE' : 'mint authority revoked', 'Solana RPC getAccountInfo', 'getAccountInfo', result.authorityFetchedAt, `https://solscan.io/token/${mint}`);
        const flags = [];
        if (result.mintAuthority) flags.push('mint authority ACTIVE (supply can inflate)');
        if (result.freezeAuthority) flags.push('freeze authority ACTIVE (accounts can be frozen)');
        done(sMint, flags.length ? flags.join(' · ') : 'Mint & freeze authority both revoked', flags.length > 0);
      } else {
        result.authorityUnavailable = true;
        done(sMint, 'Mint account not parseable (non-standard token program?) — authority factor excluded from score', true);
      }
    } catch (err) {
      result.authorityUnavailable = true;
      done(sMint, `Mint inspection failed: ${err.message} — authority factor excluded from score`, true);
    }
  }

  async function liquidityStep() {
    result.liquidityUsd = null;
    // Actual pool reserves in BOTH modes: Analyst key -> CoinGecko on-chain
    // API; no key -> GeckoTerminal keyless public API (same reserve_in_usd
    // field, verified live 14 Dec 2026). The DEX-volume estimate below is
    // only a labelled fallback when the reserve read fails or is rate-paced.
    const applyPools = ({ data, fetchedAt, endpoint, stale }, sourceLabel, kind) => {
      result.poolsFetchedAt = fetchedAt; result.poolsEndpoint = endpoint;
      const pools = data?.data || [];
      result.pools = pools.map(p => ({
        name: p.attributes?.name,
        dex: p.relationships?.dex?.data?.id,
        reserveUsd: Number(p.attributes?.reserve_in_usd || 0),
        volume24h: Number(p.attributes?.volume_usd?.h24 || 0),
        txns24h: (p.attributes?.transactions?.h24?.buys || 0) + (p.attributes?.transactions?.h24?.sells || 0),
      }));
      result.liquidityUsd = result.pools.reduce((sum, p) => sum + p.reserveUsd, 0);
      result.liquidityEstimated = false;
      result.liquidityKind = kind;
      result.sources.liquidity = sourceLabel + (stale ? ' (cached)' : '');
      cite('Liquidity (actual pool reserves)', `$${Math.round(result.liquidityUsd).toLocaleString()} summed reserve_in_usd across ${result.pools.length} pools returned`, result.sources.liquidity, endpoint, fetchedAt, `https://www.geckoterminal.com/solana/tokens/${mint}`);
      done(sLiq, `${result.pools.length} pools · actual reserves $${Math.round(result.liquidityUsd).toLocaleString()} (${kind === 'keyless' ? 'GeckoTerminal keyless, no key' : 'Analyst on-chain'})`);
    };
    try {
      if (config.isPro) applyPools(await cg.tokenPools(mint), 'CoinGecko on-chain pools', 'analyst');
      else applyPools(await gt.tokenPools(mint), 'GeckoTerminal keyless API (CoinGecko on-chain DEX data, no key)', 'keyless');
      return;
    } catch (err) {
      done(sLiq, `Actual-reserve read unavailable (${err.message}); falling back to labelled DEX-volume estimate`, true);
    }
    result.liquidityUsd = result.dex?.volume || 0;
    result.liquidityEstimated = true;
    result.liquidityKind = 'estimated';
    result.sources.liquidity = 'Estimated from CoinGecko DEX ticker volume (reserve read unavailable this run)';
    cite('Liquidity (estimated fallback)', `DEX 24h volume $${Math.round(result.liquidityUsd).toLocaleString()}`, 'CoinGecko tickers (estimate — reserve endpoint unavailable/rate-paced this run)', result.marketEndpoint || '/coins/solana/contract/{mint}', result.marketFetchedAt);
    done(sLiq, `DEX 24h volume $${Math.round(result.liquidityUsd).toLocaleString()} across ${result.dex?.pairs || 0} pairs (labelled estimate; actual reserves normally read keyless via GeckoTerminal)`);
  }

  async function holdersStep() {
    result.holders = null;
    if (config.isPro) {
      try {
        const { data, fetchedAt, endpoint } = await cg.tokenInfo(mint);
        result.holdersFetchedAt = fetchedAt; result.holdersEndpoint = endpoint;
        const attr = data?.data?.attributes || {};
        const dist = attr.holders?.distribution_percentage || {};
        result.holders = {
          count: attr.holders?.count ?? null,
          top10: dist.top_10 != null ? Number(dist.top_10) : null,
          gtScore: attr.gt_score ?? null,
          source: 'CoinGecko on-chain token info',
        };
        result.sources.holders = result.holders.source;
        cite('Observed holder concentration', `top-10 accounts ${result.holders.top10?.toFixed(1) ?? '?'}% · ${result.holders.count?.toLocaleString() ?? '?'} holders`, 'CoinGecko on-chain token info', endpoint, fetchedAt);
        done(sHolders, `${result.holders.count?.toLocaleString() ?? '?'} holders · observed top-10 account concentration ${result.holders.top10?.toFixed(1) ?? '?'}% · GT score ${result.holders.gtScore ?? 'n/a'}`);
        return;
      } catch (err) {
        done(sHolders, `Holder info failed (${err.message}); trying Solana RPC…`, true);
      }
    }
    try {
      const largest = await solana.largestAccounts(mint);
      const accounts = largest?.value || [];
      const supply = await solana.tokenSupply(mint);
      const total = Number(supply?.value?.uiAmount || 0);
      if (accounts.length && total > 0) {
        const top10 = accounts.slice(0, 10).reduce((sum, a) => sum + Number(a.uiAmount || 0), 0);
        const top1 = Number(accounts[0]?.uiAmount || 0);
        result.holders = {
          count: null,
          top10: (top10 / total) * 100,
          top1: (top1 / total) * 100,
          source: 'Solana RPC getTokenLargestAccounts',
        };
        result.sources.holders = result.holders.source;
        result.holdersFetchedAt = Date.now();
        result.holdersEndpoint = 'getTokenLargestAccounts';
        cite('Observed holder concentration', `observed top-10 account concentration ${result.holders.top10.toFixed(1)}%`, 'Solana RPC getTokenLargestAccounts', 'getTokenLargestAccounts', result.holdersFetchedAt, `https://solscan.io/token/${mint}#holders`);
        done(sHolders, `Observed top-10 token-account concentration ${result.holders.top10.toFixed(1)}% of supply (largest single account: ${result.holders.top1.toFixed(1)}%; accounts include pools/programs, not only wallets)`);
      } else {
        done(sHolders, 'Holder data unavailable right now (RPC throttled) — excluded from score', true);
      }
    } catch (err) {
      done(sHolders, `Holder analysis unavailable: ${err.message} — excluded from score`, true);
    }
  }

  async function activityStep() {
    try {
      const sigs = await solana.signatures(mint, 20);
      const now = Math.floor(Date.now() / 1000);
      const recent = (sigs || []).filter(x => x.blockTime && now - x.blockTime < 3600).length;
      const last = sigs?.[0]?.blockTime ? new Date(sigs[0].blockTime * 1000) : null;
      result.activity = { lastHourTx: recent, sampled: (sigs || []).length, lastTxAt: last?.toISOString() || null };
      result.activityFetchedAt = Date.now();
      result.sources.activity = 'Solana RPC getSignaturesForAddress';
      cite('On-chain activity', `${recent} txs in last hour`, 'Solana RPC getSignaturesForAddress', 'getSignaturesForAddress', result.activityFetchedAt, `https://solscan.io/token/${mint}`);
      done(sActivity, `${recent} txs in the last hour (sample of ${result.activity.sampled}) · last activity ${last ? last.toLocaleTimeString() : 'unknown'}`);
    } catch (err) {
      result.activity = null;
      done(sActivity, `Activity check failed: ${err.message}`, true);
    }
  }

  async function chartStep() {
    if (!result.coinId) { done(sChart, 'No CoinGecko coin id — chart skipped', true); result.chart = []; return; }
    try {
      const { data } = await cg.marketChart(result.coinId, 7);
      result.chart = (data.prices || []).map(([t, p]) => ({ t, p }));
      const vols = (data.total_volumes || []).map(([, v]) => v);
      result.volumeTrend = vols.length > 4 ? vols[vols.length - 1] / (vols.reduce((a, b) => a + b, 0) / vols.length) : null;
      done(sChart, `${result.chart.length} price points · volume vs 7d average: ${result.volumeTrend ? result.volumeTrend.toFixed(2) + '×' : 'n/a'}`);
    } catch (err) {
      result.chart = [];
      done(sChart, `Price history failed: ${err.message}`, true);
    }
  }

  const GENERIC_CATS = new Set(['Solana Ecosystem', 'Made in USA', 'GMCI Index', 'GMCI DeFi Index', 'Unichain Ecosystem']);
  async function peersStep() {
    result.peers = null;
    try {
      const cats = (result.categories || []).filter(c => !GENERIC_CATS.has(c));
      if (!result.coinId || !cats.length) { done(sPeers, 'No specific CoinGecko category for this token — peer benchmark skipped', true); return; }
      let list;
      try { ({ data: list } = await cg.categoriesList()); }
      catch { await new Promise(r => setTimeout(r, 2000)); ({ data: list } = await cg.categoriesList()); }
      const byName = Object.fromEntries((list || []).map(c => [c.name, c.category_id]));
      const catName = cats.find(c => byName[c]) || cats[0];
      const catId = byName[catName];
      if (!catId) { done(sPeers, `Category "${catName}" has no markets id — benchmark skipped`, true); return; }
      let catRes;
      try { catRes = await cg.categoryMarkets(catId, 25); }
      catch { await new Promise(r => setTimeout(r, 3000)); catRes = await cg.categoryMarkets(catId, 25); }
      const { data, fetchedAt, endpoint } = catRes;
      // Prefer Solana-ecosystem peers when the category offers them; the
      // category endpoint is cross-chain, so label the set honestly.
      // Reuse the scout feed's cached markets call (perPage 100) instead of
      // spending a second public-tier request.
      let solIds = new Set();
      try { const { data: sm } = await cg.solanaMarkets(100); solIds = new Set((sm || []).map(c => c.id)); } catch { /* cross-chain peers still usable */ }
      const allRows = (data || []).filter(c => c.id !== result.coinId);
      const solRows = allRows.filter(c => solIds.has(c.id));
      const peerSet = solRows.length >= 3 ? solRows : allRows;
      const rows = peerSet.slice(0, 5).map(c => ({
        id: c.id, name: c.name, symbol: (c.symbol || '').toUpperCase(),
        marketCap: c.market_cap ?? null, volume24h: c.total_volume ?? null,
        change24h: c.price_change_percentage_24h_in_currency ?? c.price_change_percentage_24h ?? null,
      }));
      if (!rows.length) { done(sPeers, 'No peers returned for this category', true); return; }
      const all = [...rows.map(p => p.marketCap || 0), result.marketCap || 0].sort((a, b) => b - a);
      const rank = all.indexOf(result.marketCap || 0) + 1;
      const wSum = rows.reduce((s, p) => s + (p.marketCap || 0), 0);
      const catMove = wSum > 0 ? rows.reduce((s, p) => s + (p.change24h || 0) * (p.marketCap || 0), 0) / wSum : null;
      result.peers = { category: catName + (solRows.length >= 3 ? ' · Solana peers' : ' · cross-chain category peers'), categoryId: catId, rows, selfRank: rank, of: rows.length + 1, categoryMove24h: catMove, fetchedAt, endpoint };
      cite('Peer benchmark', `#${rank} of ${rows.length + 1} by market cap in ${catName}`, 'CoinGecko category markets', endpoint, fetchedAt, `https://www.coingecko.com/en/categories/${catId}`);
      done(sPeers, `${result.symbol} ranks #${rank} of ${rows.length + 1} by market cap among ${catName} peers · category 24h move ${catMove != null ? catMove.toFixed(1) + '%' : 'n/a'} (market-cap weighted)`);
    } catch (err) {
      done(sPeers, `Peer benchmark unavailable: ${err.message} — investigation continues without it`, true);
    }
  }

  async function movementStep() {
    result.movement = null;
    const chg = result.change24h;
    if (chg == null || Math.abs(chg) < 15) { done(sMove, `24h move ${chg != null ? chg.toFixed(1) + '%' : 'n/a'} is below the ±15% explanation threshold`); return; }
    const claims = [];
    try {
      if (result.peers?.categoryMove24h != null) {
        const cm = result.peers.categoryMove24h;
        claims.push({
          text: `The move coincided with a ${cm >= 0 ? '+' : ''}${cm.toFixed(1)}% market-cap-weighted 24h move across ${result.peers.category} peers — ${Math.sign(cm) === Math.sign(chg) ? 'the token moved with its category' : 'the token moved against its category'}.`,
          source: 'CoinGecko category markets', endpoint: result.peers.endpoint, fetchedAt: result.peers.fetchedAt,
        });
      }
      if (result.volumeTrend) {
        claims.push({
          text: `Trading volume is ${result.volumeTrend.toFixed(2)}× its 7-day average, ${result.volumeTrend > 1.5 ? 'consistent with elevated attention during the move' : 'without an unusual volume surge'}.`,
          source: 'CoinGecko market_chart (7d)', endpoint: result.coinId ? `/coins/${result.coinId}/market_chart` : 'market_chart', fetchedAt: Date.now(),
        });
      }
      if (result.pools?.length) {
        const tx = result.pools.reduce((s, p) => s + (p.txns24h || 0), 0);
        claims.push({
          text: `Its top pools recorded ${tx.toLocaleString()} trades in 24h across ${result.pools.length} pools.`,
          source: 'CoinGecko on-chain pools', endpoint: result.poolsEndpoint || '/onchain/networks/solana/tokens/{mint}/pools', fetchedAt: result.poolsFetchedAt || Date.now(),
        });
      }
      if (config.isPro && result.coinId) {
        try {
          const { data, fetchedAt, endpoint } = await cg.insights(result.coinId);
          const items = Array.isArray(data) ? data : [];
          const fresh = items.filter(i => Date.now() - new Date(i.posted_at).getTime() < 72 * 3600 * 1000).slice(0, 2);
          for (const i of fresh) {
            claims.push({
              text: `CoinGecko AI Coin Insight (${new Date(i.posted_at).toLocaleString()}): “${i.title}” — ${String(i.description || '').slice(0, 220)}`,
              source: 'CoinGecko Coin Insights (AI-generated, Analyst)', endpoint, fetchedAt,
            });
          }
          if (!fresh.length) claims.push({ text: 'No fresh CoinGecko Coin Insight (last 72h) covers this token.', source: 'CoinGecko Coin Insights', endpoint, fetchedAt });
        } catch (err) {
          claims.push({ text: `Coin Insights unavailable this run (${err.message}); context above is from market/pool data only.`, source: 'CoinGecko Coin Insights', endpoint: '/insights', fetchedAt: Date.now() });
        }
      } else if (!config.isPro) {
        claims.push({ text: 'Add a CoinGecko Analyst key in Settings to include AI Coin Insights in this explanation.', source: 'TailScout', endpoint: '/insights (Analyst)', fetchedAt: Date.now() });
      }
      result.movement = { change24h: chg, claims };
      done(sMove, `${claims.length} cited context point(s) for the ${chg >= 0 ? '+' : ''}${chg.toFixed(1)}% 24h move (correlation, not proven cause)`);
    } catch (err) {
      done(sMove, `Movement context unavailable: ${err.message}`, true);
    }
  }

  await Promise.all([marketStep(), mintStep()]);
  await Promise.all([liquidityStep(), holdersStep(), activityStep()]);
  await chartStep();
  await peersStep();
  await movementStep();

  result.investigatedAt = new Date().toISOString();
  return result;
}

// ---- Scoring engine (Decide) ----
// Transparent weighted factors. Each factor returns 0–100 plus a plain-English
// note and the data source. Missing factors are excluded and weights rebalanced,
// and the brief says so — the agent never hides a data gap.

function clamp(v, lo = 0, hi = 100) { return Math.max(lo, Math.min(hi, v)); }
function logScore(value, good, great) {
  if (!value || value <= 0) return 0;
  const s = (Math.log10(value) - Math.log10(good)) / (Math.log10(great) - Math.log10(good));
  return clamp(s * 100);
}

export function scoreInvestigation(r) {
  const factors = [];

  const marketMissing = r.marketUnavailable || (r.price == null && !(r.dex?.pairs) && !r.pools?.length);
  // Liquidity depth (25) — excluded when there is no market evidence at all,
  // so a data outage never masquerades as a $0-liquidity verdict.
  if (!marketMissing) {
    const liq = r.liquidityUsd || 0;
    let score = logScore(liq, 5_000, 2_000_000);
    if (r.liquidityEstimated) score = Math.min(score, 70); // volume proxy is weaker evidence
    const pairs = Math.max(r.dex?.pairs || 0, r.pools?.length || 0);
    if (pairs >= 5) score = clamp(score + 8);
    if (pairs === 0) score = Math.min(score, 10);
    factors.push({
      id: 'liquidity', label: 'Liquidity depth', weight: 25, score: Math.round(score),
      note: r.liquidityEstimated
        ? `Estimated from DEX 24h volume ($${Math.round(liq).toLocaleString()}) across ${pairs} pairs — labelled fallback; actual reserves are normally read keyless via GeckoTerminal.`
        : `Actual pool reserves $${Math.round(liq).toLocaleString()} (summed reserve_in_usd, ${r.liquidityKind === 'keyless' ? 'GeckoTerminal keyless API, no key' : 'CoinGecko on-chain API'}) across ${r.pools?.length || pairs} pools returned.`,
      source: r.sources.liquidity || 'CoinGecko',
    });
  }

  // Market health (20): size, FDV discipline, turnover
  if (!marketMissing) {
    const mc = r.marketCap || 0;
    const sizeScore = logScore(mc, 50_000, 100_000_000);
    let fdvScore = 60;
    if (r.fdv && mc) {
      const ratio = r.fdv / mc;
      fdvScore = ratio <= 1.2 ? 95 : ratio <= 2 ? 75 : ratio <= 5 ? 50 : ratio <= 10 ? 30 : 12;
    }
    const turnover = mc > 0 ? (r.volume24h || 0) / mc : 0;
    const turnScore = turnover >= 0.05 && turnover <= 1.5 ? 85 : turnover > 0.01 ? 55 : turnover > 0 ? 30 : 5;
    const score = Math.round(sizeScore * 0.45 + fdvScore * 0.3 + turnScore * 0.25);
    factors.push({
      id: 'market', label: 'Market health', weight: 20, score,
      note: `Market cap $${Math.round(mc).toLocaleString()} · FDV/MC ${r.fdv && mc ? (r.fdv / mc).toFixed(2) + '×' : 'n/a'} · 24h turnover ${(turnover * 100).toFixed(1)}% of market cap.`,
      source: 'CoinGecko market data',
    });
  }

  // Holder concentration (20) — only when data exists
  if (r.holders && r.holders.top10 != null) {
    const t = r.holders.top10;
    const score = t <= 15 ? 95 : t <= 25 ? 80 : t <= 40 ? 60 : t <= 55 ? 40 : t <= 70 ? 22 : 8;
    factors.push({
      id: 'holders', label: 'Observed holder concentration', weight: 20, score,
      note: `Observed top-10 token-account concentration ${t.toFixed(1)}% of supply (accounts include pools/programs, not only wallets)${r.holders.count ? ` · ${r.holders.count.toLocaleString()} holders total` : ''}${r.holders.gtScore ? ` · GT score ${r.holders.gtScore}` : ''}.`,
      source: r.holders.source,
    });
  }

  // Authority risk (15) — excluded entirely when the mint account could not
  // be read. Unavailable evidence is never scored as a neutral 50: the
  // remaining factors are re-weighted and coverage drops below 6/6.
  if (!(r.mintAuthority === undefined && r.freezeAuthority === undefined)) {
    let score = 100; const notes = [];
    if (r.mintAuthority) { score -= 45; notes.push('mint authority active — supply can be inflated'); }
    if (r.freezeAuthority) { score -= 30; notes.push('freeze authority active — token accounts can be frozen'); }
    factors.push({
      id: 'authority', label: 'Mint authority', weight: 15, score: clamp(score),
      note: notes.length ? notes.join('; ') + '.' : 'Mint and freeze authority both revoked — supply is fixed and accounts cannot be frozen.',
      source: 'Solana RPC getAccountInfo',
    });
  }

  // Momentum sanity (10): reward steady interest, penalize vertical pumps & death spirals
  if (!marketMissing) {
    const c24 = r.change24h ?? 0; const c7 = r.change7d ?? 0;
    let score = 55;
    if (c24 > 300) score = 15; else if (c24 > 150) score = 30; else if (c24 > 60) score = 45;
    else if (c24 >= 5 && c24 <= 60) score = 80; else if (c24 >= -10 && c24 < 5) score = 65;
    else if (c24 >= -30) score = 45; else if (c24 >= -60) score = 25; else score = 10;
    if (c7 < -70) score = Math.min(score, 20);
    if (r.volumeTrend && r.volumeTrend > 2.5 && c24 > 100) score = Math.min(score, 35);
    factors.push({
      id: 'momentum', label: 'Momentum sanity', weight: 10, score,
      note: `24h ${c24 >= 0 ? '+' : ''}${c24.toFixed(1)}% · 7d ${c7 >= 0 ? '+' : ''}${c7.toFixed(1)}%${r.volumeTrend ? ` · volume ${r.volumeTrend.toFixed(2)}× 7d average` : ''}. Extreme vertical moves are penalized as manipulation-prone.`,
      source: 'CoinGecko market data',
    });
  }

  // On-chain activity (10)
  if (r.activity) {
    const h = r.activity.lastHourTx;
    const score = h >= 15 ? 90 : h >= 8 ? 75 : h >= 4 ? 60 : h >= 2 ? 45 : h >= 1 ? 30 : 12;
    factors.push({
      id: 'activity', label: 'On-chain activity', weight: 10, score,
      note: `${h} transactions touching this mint in the last hour (sampled). Dormant mints score low.`,
      source: 'Solana RPC getSignaturesForAddress',
    });
  }

  const totalWeight = factors.reduce((s, f) => s + f.weight, 0);
  const rawScore = totalWeight > 0 ? Math.round(factors.reduce((s, f) => s + f.score * f.weight, 0) / totalWeight) : 0; // no evidence at all: 0 with Low coverage, never NaN
  // Hard-block gate: live mint + freeze authority on a thin market is a
  // rug/freeze setup, not a mid-score token. Cap regardless of other
  // factors; weights above are unchanged.
  let score = rawScore;
  let hardBlock = null;
  const hbLiq = r.liquidityUsd || 0;
  const hbPairs = Math.max(r.dex?.pairs || 0, r.pools?.length || 0);
  // Actual pool reserves (Analyst on-chain, or GeckoTerminal keyless in
  // public mode) and the fallback DEX-volume
  // estimate are different kinds of evidence and are never treated as
  // equivalent here:
  //  - actual reserves: <$25k caps at Caution (49), <$5k at Avoid (34);
  //  - estimated volume only: a separate, conservative rule — estimated
  //    DEX 24h volume under $5k caps at Caution (49) and is labelled as an
  //    estimate, never as measured reserves; estimates never trigger the
  //    Avoid cap;
  //  - no DEX pairs observed at all: caps at Caution (49) on that fact alone.
  if (r.mintAuthority && r.freezeAuthority) {
    if (hbPairs === 0) {
      hardBlock = { cap: 49, rawScore, basis: 'no-pairs', liquidityEstimated: Boolean(r.liquidityEstimated),
        reason: 'Hard block: mint and freeze authority are both live and no DEX pairs were observed — score capped at 49 (Caution) regardless of other factors. Supply can be inflated and accounts frozen with no observed market to exit into.' };
    } else if (!r.liquidityEstimated && r.liquidityUsd != null && hbLiq < 25_000) {
      const cap = hbLiq < 5_000 ? 34 : 49;
      hardBlock = { cap, rawScore, basis: 'actual-reserves', liquidityEstimated: false,
        reason: `Hard block: mint and freeze authority are both live with only $${Math.round(hbLiq).toLocaleString()} in actual pool reserves (${r.liquidityKind === 'keyless' ? 'GeckoTerminal keyless data' : 'CoinGecko on-chain data'}) — score capped at ${cap} (${cap === 34 ? 'Avoid' : 'Caution'}) regardless of other factors. Supply can be inflated and accounts frozen on a market too thin to exit.` };
    } else if (r.liquidityEstimated && hbLiq < 5_000) {
      hardBlock = { cap: 49, rawScore, basis: 'estimated-volume', liquidityEstimated: true,
        reason: `Hard block (estimated-evidence rule): mint and freeze authority are both live and estimated DEX 24h volume is only $${Math.round(hbLiq).toLocaleString()} — score capped at 49 (Caution) regardless of other factors. This volume figure is an estimate, not measured pool reserves; actual reserves are normally read keyless via GeckoTerminal and were unavailable this run. Supply can be inflated and accounts frozen, and exit liquidity is unproven.` };
    }
    if (hardBlock) score = Math.min(score, hardBlock.cap);
  }
  // Zero evidence is not an Avoid verdict — it is no verdict at all.
  const verdict = factors.length === 0 ? 'No evidence' : score >= 75 ? 'Strong' : score >= 55 ? 'Watch' : score >= 35 ? 'Caution' : 'Avoid';
  // Evidence coverage: a high score on thin evidence must never look as
  // trustworthy as the same score on full evidence.
  const coverage = {
    available: factors.length, total: 6, weightCovered: totalWeight,
    label: factors.length >= 6 ? 'High' : factors.length >= 4 ? 'Medium' : 'Low',
    missing: ['liquidity', 'market', 'holders', 'authority', 'momentum', 'activity'].filter(id => !factors.some(f => f.id === id)),
  };
  // Per-factor provenance (endpoint + fetched-at + link where one exists).
  const cgLink = r.coinId ? `https://www.coingecko.com/en/coins/${r.coinId}` : '';
  const solscan = `https://solscan.io/token/${r.mint}`;
  const cites = {
    liquidity: { endpoint: r.poolsEndpoint || r.marketEndpoint || '/coins/solana/contract/{mint}', fetchedAt: r.poolsFetchedAt || r.marketFetchedAt, link: r.pools ? `https://www.geckoterminal.com/solana/tokens/${r.mint}` : cgLink },
    market: { endpoint: r.marketEndpoint || '/coins/solana/contract/{mint}', fetchedAt: r.marketFetchedAt, link: cgLink },
    holders: { endpoint: r.holdersEndpoint || 'getTokenLargestAccounts', fetchedAt: r.holdersFetchedAt, link: `${solscan}#holders` },
    authority: { endpoint: 'getAccountInfo', fetchedAt: r.authorityFetchedAt || null, link: solscan },
    momentum: { endpoint: r.marketEndpoint || '/coins/solana/contract/{mint}', fetchedAt: r.marketFetchedAt, link: cgLink },
    activity: { endpoint: 'getSignaturesForAddress', fetchedAt: r.activityFetchedAt || null, link: solscan },
  };
  for (const f of factors) f.cite = cites[f.id] || null;

  const reasons = [];
  if (hardBlock) reasons.push(`⛔ ${hardBlock.reason}`);
  const sorted = [...factors].sort((a, b) => b.score - a.score);
  for (const f of sorted.slice(0, 2)) if (f.score >= 65) reasons.push(`✅ ${f.label}: ${f.note}`);
  for (const f of [...factors].sort((a, b) => a.score - b.score).slice(0, 3)) if (f.score < 45) reasons.push(`⚠️ ${f.label}: ${f.note}`);
  if (!r.holders) reasons.push('ℹ️ Observed holder concentration was unavailable this run and was excluded from the score. Add a CoinGecko Analyst key in Settings for holder analytics.');
  if (r.mintAuthority === undefined && r.freezeAuthority === undefined) reasons.push('ℹ️ Mint/freeze authority could not be read this run, so the authority factor was excluded and the remaining factors re-weighted — never scored as neutral. Verify the mint account on Solscan.');
  if (r.liquidityEstimated) reasons.push('ℹ️ Liquidity is a labelled DEX-volume estimate this run because the actual-reserve read (GeckoTerminal keyless API) was unavailable or rate-paced; it is never presented as measured reserves.');

  const action = verdict === 'No evidence'
    ? 'Agent action: none. No evidence could be fetched this run, so no grade is published. Retry when the data sources recover.'
    : verdict === 'Strong'
    ? 'Agent action: add to watchlist with tight alert thresholds; fundamentals support continued monitoring.'
    : verdict === 'Watch'
      ? 'Agent action: watchlist candidate. Monitor liquidity and holder shifts before any decision.'
      : verdict === 'Caution'
        ? 'Agent action: no position. Keep on radar only if the weak factors improve.'
        : 'Agent action: avoid. Risk factors dominate; revisit only on material change.';

  return { score, rawScore, hardBlock, verdict, factors, reasons, action, coverage };
}

// The agent's decision record: why it acted, what evidence it weighed, and
// where its confidence stops. Derived only from this run's trace + factors.
export function buildDecisionRecord(r, scored) {
  const steps = [];
  steps.push({ title: 'Candidate', text: `${r.name || 'Token'} (${r.symbol || ''}) selected for investigation; market data via ${r.sources.market || 'CoinGecko'}.` });
  const auth = scored.factors.find(f => f.id === 'authority');
  steps.push({ title: 'Screening', text: (auth ? `Authority check: ${auth.note}` : 'Authority check unavailable this run.') + (scored.hardBlock ? ` ${scored.hardBlock.reason}` : '') });
  const weak = scored.factors.filter(f => f.score < 45).map(f => f.label);
  const strong = scored.factors.filter(f => f.score >= 65).map(f => f.label);
  steps.push({ title: 'Evidence evaluation', text: `Strongest evidence: ${strong.join(', ') || 'none above threshold'}. Weakest: ${weak.join(', ') || 'none below threshold'}. Evidence coverage ${scored.coverage.available}/6 factors (${scored.coverage.label})${scored.coverage.missing.length ? `; missing: ${scored.coverage.missing.join(', ')} — excluded and re-weighted, never guessed` : ''}.` });
  if (r.peers) steps.push({ title: 'Benchmark', text: `Ranks #${r.peers.selfRank} of ${r.peers.of} by market cap among ${r.peers.category} peers (CoinGecko category markets). Peer sets are small (≤6) — context, not a statistical benchmark.` });
  if (r.movement) steps.push({ title: 'Movement context', text: `24h move ${r.movement.change24h >= 0 ? '+' : ''}${r.movement.change24h.toFixed(1)}% explained with ${r.movement.claims.length} cited context point(s); correlation is reported as correlation, not proven cause.` });
  steps.push({ title: 'Disposition', text: `${scored.verdict} — ${scored.score}/100${scored.hardBlock && scored.rawScore > scored.score ? ` (hard-block capped from ${scored.rawScore}/100)` : ''}. ${scored.action}` });
  return steps;
}

// Machine-readable brief for other agents/tools. Contains no API keys —
// only this run's investigation facts, score, and provenance.
export function buildBriefJson(r, scored) {
  return {
    token: r.name || null,
    symbol: r.symbol || null,
    mint: r.mint,
    score: scored.score,
    rawScore: scored.rawScore ?? scored.score,
    verdict: scored.verdict,
    hardBlock: scored.hardBlock || null,
    action: scored.action,
    reasons: scored.reasons,
    factors: scored.factors.map(f => ({
      id: f.id, label: f.label, weight: f.weight, score: f.score, note: f.note,
      source: f.source, endpoint: f.cite?.endpoint || null,
      fetchedAt: f.cite?.fetchedAt ? new Date(f.cite.fetchedAt).toISOString() : null,
      link: f.cite?.link || null,
    })),
    coverage: scored.coverage,
    unavailableFactors: scored.coverage.missing,
    liquidityBasis: r.liquidityEstimated ? 'estimated from DEX 24h volume (not measured pool reserves; reserve read unavailable this run)' : (r.liquidityUsd != null ? `actual pool reserves (${r.liquidityKind === 'keyless' ? 'GeckoTerminal keyless API, no key' : 'CoinGecko on-chain API'})` : 'unavailable'),
    citations: (r.citations || []).map(c => ({
      label: c.label, value: c.value, source: c.source, endpoint: c.endpoint,
      fetchedAt: c.fetchedAt ? new Date(c.fetchedAt).toISOString() : null, link: c.link || null,
    })),
    decisionRecord: buildDecisionRecord(r, scored),
    investigatedAt: r.investigatedAt ? new Date(r.investigatedAt).toISOString() : null,
    generator: 'TailScout · Data by CoinGecko API · Solana RPC · Not financial advice',
  };
}

export function buildBriefMarkdown(r, scored, narrative = '') {
  const fmt$ = v => v == null ? 'n/a' : '$' + Math.round(v).toLocaleString();
  const lines = [
    `# TailScout Brief — ${r.name || 'Token'} (${r.symbol || ''})`,
    ``,
    `**Mint:** \`${r.mint}\`  `,
    `**Score:** ${scored.score}/100 · **Verdict:** ${scored.verdict} · **Evidence coverage:** ${scored.coverage.available}/6 factors (${scored.coverage.label})  `,
    ...(scored.hardBlock ? [`> ⛔ ${scored.hardBlock.reason}`, ``] : []),
    `**Investigated:** ${new Date(r.investigatedAt).toUTCString()}`,
    ``,
    `## Market snapshot (Data by CoinGecko API)`,
    `- Price: ${r.price != null ? '$' + r.price : 'n/a'} (24h ${r.change24h?.toFixed(1) ?? 'n/a'}%, 7d ${r.change7d?.toFixed(1) ?? 'n/a'}%)`,
    `- Market cap: ${fmt$(r.marketCap)} · FDV: ${fmt$(r.fdv)} · 24h volume: ${fmt$(r.volume24h)}`,
    `- Liquidity: ${fmt$(r.liquidityUsd)}${r.liquidityEstimated ? ' (estimated from DEX volume)' : ' (pool reserves)'}`,
    ``,
    `## Score breakdown`,
    ...scored.factors.map(f => `- **${f.label}** — ${f.score}/100 (weight ${f.weight}): ${f.note} _[${f.source}${f.cite?.endpoint ? ` · ${f.cite.endpoint}` : ''}${f.cite?.fetchedAt ? ` · fetched ${new Date(f.cite.fetchedAt).toUTCString()}` : ''}]_${f.cite?.link ? ` ([source](${f.cite.link}))` : ''}`),
    ...(scored.coverage.missing.length ? [``, `> Missing factors (excluded + re-weighted, never guessed): ${scored.coverage.missing.join(', ')}.`] : []),
    ...(r.peers ? [``, `## Same-category peers (${r.peers.category})`, `This token ranks **#${r.peers.selfRank} of ${r.peers.of}** by market cap. Category 24h move: ${r.peers.categoryMove24h != null ? r.peers.categoryMove24h.toFixed(1) + '%' : 'n/a'} (market-cap weighted). Peer sets are small (≤6) — context, not a statistical benchmark.`, ``, `| Peer | Market cap | 24h volume | 24h |`, `|---|---|---|---|`, ...r.peers.rows.map(p => `| ${p.name} (${p.symbol}) | ${fmt$(p.marketCap)} | ${fmt$(p.volume24h)} | ${p.change24h != null ? p.change24h.toFixed(1) + '%' : 'n/a'} |`)] : []),
    ...(r.movement ? [``, `## Why did it move? (movement context)`, `24h change: ${r.movement.change24h >= 0 ? '+' : ''}${r.movement.change24h.toFixed(1)}%. Context below is correlation with sources attached — not proven cause.`, ...r.movement.claims.map(c => `- ${c.text} _[${c.source} · ${c.endpoint} · fetched ${new Date(c.fetchedAt).toUTCString()}]_`)] : []),
    ``,
    `## Agent decision record`,
    ...buildDecisionRecord(r, scored).map((s, i) => `${i + 1}. **${s.title}:** ${s.text}`),
    ``,
    `## Sources (figure-level provenance)`,
    ...(r.citations || []).map(c => `- **${c.label}:** ${c.value} — ${c.source} · \`${c.endpoint}\` · fetched ${new Date(c.fetchedAt).toUTCString()}${c.link ? ` · [verify](${c.link})` : ''}`),
    ``,
    `## Reasons`,
    ...scored.reasons.map(x => `- ${x}`),
    ``,
    `## Agent action`,
    scored.action,
    ...(narrative ? [``, `## Agent narrative`, narrative] : []),
    ``,
    `---`,
    `Generated by TailScout · Data by CoinGecko API · Solana RPC for on-chain context · Not financial advice.`,
  ];
  return lines.join('\n');
}

export { investigate };
