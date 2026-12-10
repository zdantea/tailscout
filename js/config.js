// TailScout configuration & settings.
// The CoinGecko API key and the optional Gemini API key are supplied by the
// user at runtime and stored ONLY in localStorage. No key is ever committed
// to the repository.

const LS = {
  key: 'tailscout.cgKey',
  keyType: 'tailscout.cgKeyType',
  geminiKey: 'tailscout.geminiKey',
  geminiModel: 'tailscout.geminiModel',
  patrolSec: 'tailscout.patrolSec',
  watchlist: 'tailscout.watchlist',
  alerts: 'tailscout.alerts',
  log: 'tailscout.log',
  stats: 'tailscout.stats',
  cache: 'tailscout.cache',
};

export const config = {
  get apiKey() { return localStorage.getItem(LS.key) || ''; },
  get keyType() { return localStorage.getItem(LS.keyType) || 'pro'; },
  get geminiKey() { return localStorage.getItem(LS.geminiKey) || ''; },
  get geminiModel() { return localStorage.getItem(LS.geminiModel) || 'gemini-2.5-flash'; },
  get patrolSec() { return Number(localStorage.getItem(LS.patrolSec) || 60); },
  get hasKey() { return Boolean(this.apiKey); },
  get isPro() { return this.hasKey && this.keyType === 'pro'; },
  get hasGemini() { return Boolean(this.geminiKey); },
  save({ apiKey, keyType, patrolSec, geminiKey, geminiModel }) {
    if (apiKey !== undefined) apiKey ? localStorage.setItem(LS.key, apiKey.trim()) : localStorage.removeItem(LS.key);
    if (keyType) localStorage.setItem(LS.keyType, keyType);
    if (patrolSec) localStorage.setItem(LS.patrolSec, String(patrolSec));
    if (geminiKey !== undefined) geminiKey ? localStorage.setItem(LS.geminiKey, geminiKey.trim()) : localStorage.removeItem(LS.geminiKey);
    if (geminiModel) localStorage.setItem(LS.geminiModel, geminiModel);
  },
};

export const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(LS[key]); return v ? JSON.parse(v) : fallback; }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(LS[key], JSON.stringify(value)); } catch { /* storage full — ignore */ }
  },
  clearCache() { localStorage.removeItem(LS.cache); },
};

export const SOLANA_RPC_ENDPOINTS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com',
  'https://solana.drpc.org',
  'https://solana.api.onfinality.io/public',
  'https://rpc.ankr.com/solana',
  'https://solana.public-rpc.com',
];

export const WSOL = 'So11111111111111111111111111111111111111112';

// Stablecoins / wrapped majors excluded from the "long tail" scout feed.
export const EXCLUDE_SYMBOLS = new Set([
  'sol',
  'usdt', 'usdc', 'usds', 'usdg', 'usd1', 'usde', 'dai', 'pyusd', 'fdusd', 'tusd',
  'wsol', 'wbtc', 'cbbtc', 'weth', 'steth', 'msol', 'jitosol', 'bsol', 'jupsol',
  'eurc', 'usdy', 'susd', 'frxusd', 'lusd', 'gusd', 'busd',
]);
