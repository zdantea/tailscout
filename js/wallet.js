// Read-only wallet analysis. Connects to Phantom/Solflare if present,
// or analyzes any pasted address. Never requests signatures or transactions.

import { solana, cg } from './api.js?v=20261211a';
import { BASE58_RE } from './agent.js?v=20261211a';
import { WSOL } from './config.js?v=20261211a';

export function getProvider() {
  if (typeof window === 'undefined') return null;
  if (window.phantom?.solana?.isPhantom) return window.phantom.solana;
  if (window.solflare?.isSolflare) return window.solflare;
  if (window.solana?.isPhantom || window.solana?.isSolflare) return window.solana;
  return null;
}

export async function connectWallet() {
  const provider = getProvider();
  if (!provider) throw new Error('No Phantom/Solflare wallet found in this browser. Paste an address instead — analysis is read-only either way.');
  const res = await provider.connect();
  return res.publicKey.toString();
}

export async function analyzeWallet(address, onStep = () => {}) {
  if (!BASE58_RE.test(address)) throw new Error('That does not look like a valid Solana address.');
  const out = { address, holdings: [], flags: [] };

  onStep('Reading SOL balance and token accounts…');
  const [balRes, spl0, t220] = await Promise.allSettled([
    solana.balance(address),
    solana.tokenAccounts(address),
    solana.tokenAccounts2022(address),
  ]);
  if (balRes.status === 'rejected') throw new Error('Solana RPC could not read this wallet right now (public endpoints throttled). Please retry in a few seconds.');
  const bal = balRes.value;
  out.solBalance = (bal?.value ?? 0) / 1e9;
  let splRes = spl0, t22Res = t220;
  if (splRes.status === 'rejected' && t22Res.status === 'rejected') {
    // One paced retry: public RPC throttling is usually transient.
    onStep('Token accounts throttled — retrying once…');
    await new Promise(r => setTimeout(r, 3000));
    [splRes, t22Res] = await Promise.allSettled([solana.tokenAccounts(address), solana.tokenAccounts2022(address)]);
  }
  if (splRes.status === 'rejected' && t22Res.status === 'rejected') {
    // Graceful partial result: SOL balance is real evidence; token
    // accounts are disclosed as unreadable instead of failing the panel.
    out.tokenCount = 0;
    out.partial = true;
    const solPrice = await cg.solPrice().catch(() => null);
    out.solPrice = solPrice;
    out.solValueUsd = solPrice != null ? out.solBalance * solPrice : null;
    out.totalValueUsd = out.solValueUsd ?? 0;
    out.flags.push({ kind: 'warn', text: 'Token accounts could not be read right now (public Solana RPC endpoints throttled) — showing the verified SOL balance only. Retry in a few seconds for the full holdings analysis.' });
    out.analyzedAt = new Date().toISOString();
    return out;
  }
  const spl = splRes, t22 = t22Res;
  const accounts = [
    ...(spl.status === 'fulfilled' ? spl.value?.value || [] : []),
    ...(t22.status === 'fulfilled' ? t22.value?.value || [] : []),
  ];
  const raw = accounts
    .map(a => {
      const info = a.account?.data?.parsed?.info;
      return { mint: info?.mint, amount: Number(info?.tokenAmount?.uiAmount || 0), decimals: info?.tokenAmount?.decimals };
    })
    .filter(h => h.mint && h.amount > 0);
  out.tokenCount = raw.length;

  onStep(`Pricing ${raw.length} token(s) via CoinGecko…`);
  const mints = raw.map(h => h.mint);
  let prices = {};
  const MAX_PRICED = 200; // cap API calls for whale/NFT-heavy wallets
  if (mints.length) {
    // token_price accepts many addresses at once; chunk to stay safe.
    for (let i = 0; i < Math.min(mints.length, MAX_PRICED); i += 40) {
      const { data } = await cg.tokenPrice(mints.slice(i, i + 40));
      prices = { ...prices, ...data };
    }
    if (mints.length > MAX_PRICED) out.pricingTruncated = mints.length - MAX_PRICED;
  }
  const solPrice = prices[WSOL.toLowerCase()]?.usd ?? (await cg.solPrice().catch(() => null));
  out.solPrice = solPrice;

  out.holdings = raw.map(h => {
    const p = prices[h.mint.toLowerCase()] || prices[h.mint] || {};
    const price = p.usd ?? null;
    return {
      ...h,
      price,
      valueUsd: price != null ? price * h.amount : null,
      change24h: p.usd_24h_change ?? null,
      marketCap: p.usd_market_cap ?? null,
      volume24h: p.usd_24h_vol ?? null,
      priced: price != null,
    };
  }).sort((a, b) => (b.valueUsd || 0) - (a.valueUsd || 0));

  const solValue = solPrice != null ? out.solBalance * solPrice : null;
  const tokenValue = out.holdings.reduce((s, h) => s + (h.valueUsd || 0), 0);
  out.totalValueUsd = solValue != null ? solValue + tokenValue : tokenValue;
  out.solValueUsd = solValue;

  // Agent flags: concentration, illiquid dust, unpriced positions
  const total = out.totalValueUsd || 0;
  if (total > 0) {
    for (const h of out.holdings) {
      h.share = (h.valueUsd || 0) / total * 100;
    }
    const top = out.holdings[0];
    if (top && top.share >= 50) out.flags.push({ kind: 'warn', text: `Concentration risk: one position is ${top.share.toFixed(0)}% of portfolio value.` });
    const illiquid = out.holdings.filter(h => h.priced && (h.volume24h || 0) < 1000 && (h.valueUsd || 0) > 20);
    if (illiquid.length) out.flags.push({ kind: 'warn', text: `${illiquid.length} position(s) sit in tokens with under $1k daily volume — exits may slip badly.` });
    const unpriced = out.holdings.filter(h => !h.priced);
    if (unpriced.length) out.flags.push({ kind: 'info', text: `${unpriced.length} token(s) have no CoinGecko price (likely illiquid or unlisted). Treat as $0 until verified.` });
    const movers = out.holdings.filter(h => Math.abs(h.change24h || 0) >= 30);
    if (movers.length) out.flags.push({ kind: 'info', text: `${movers.length} holding(s) moved ±30%+ in 24h — worth an agent re-check.` });
  }
  if (!out.flags.length) out.flags.push({ kind: 'ok', text: 'No concentration or liquidity red flags detected in priced holdings.' });

  out.analyzedAt = new Date().toISOString();
  return out;
}
