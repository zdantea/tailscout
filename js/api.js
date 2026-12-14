// API clients: CoinGecko (public / demo / pro) and Solana JSON-RPC.
// Includes a serial request queue, TTL cache (memory + localStorage),
// and exponential backoff on HTTP 429 so the public tier stays usable.

import { config, store, SOLANA_RPC_ENDPOINTS } from './config.js?v=20261214c';

const memCache = new Map();

function cacheGet(key) {
  const now = Date.now();
  const hit = memCache.get(key);
  if (hit && hit.exp > now) return hit.data;
  const persisted = store.get('cache', {});
  const p = persisted[key];
  if (p && p.exp > now) { memCache.set(key, p); return p.data; }
  return null;
}

function cacheSet(key, data, ttlMs) {
  const entry = { data, exp: Date.now() + ttlMs, at: Date.now() };
  memCache.set(key, entry);
  const persisted = store.get('cache', {});
  persisted[key] = entry;
  // keep the persisted cache small
  const keys = Object.keys(persisted);
  if (keys.length > 40) {
    keys.sort((a, b) => persisted[a].exp - persisted[b].exp);
    for (const k of keys.slice(0, keys.length - 40)) delete persisted[k];
  }
  store.set('cache', persisted);
}

// ---- serial queue with pacing ----
let queue = Promise.resolve();
let lastCallAt = 0;
function paced(fn) {
  const run = async () => {
    const minGap = config.hasKey ? 350 : 1400;
    const wait = Math.max(0, lastCallAt + minGap - Date.now());
    if (wait) await new Promise(r => setTimeout(r, wait));
    lastCallAt = Date.now();
    return fn();
  };
  queue = queue.then(run, run);
  return queue;
}

async function fetchWithTimeout(url, opts = {}, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctrl.signal }); }
  finally { clearTimeout(t); }
}

async function cgFetch(path, { ttl = 60_000, retries = 2 } = {}) {
  const cacheKey = `cg:${path}:${config.hasKey ? config.keyType : 'public'}`;
  const cached = cacheGet(cacheKey);
  if (cached) {
    const at = store.get('cache', {})[cacheKey]?.at || Date.now();
    return { data: cached, stale: false, fromCache: true, fetchedAt: at, endpoint: path };
  }

  const base = config.isPro ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
  const headers = { accept: 'application/json' };
  if (config.hasKey) {
    if (config.isPro) headers['x-cg-pro-api-key'] = config.apiKey;
    else headers['x-cg-demo-api-key'] = config.apiKey;
  }

  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await paced(() => fetchWithTimeout(`${base}${path}`, { headers }));
      if (res.status === 429) {
        lastErr = new Error('CoinGecko rate limit (429)');
        await new Promise(r => setTimeout(r, 4000 * (attempt + 1)));
        continue;
      }
      if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
      const data = await res.json();
      cacheSet(cacheKey, data, ttl);
      return { data, stale: false, fromCache: false, fetchedAt: Date.now(), endpoint: path };
    } catch (err) {
      lastErr = err;
      await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  // Serve stale cache if we have any, else rethrow.
  const persisted = store.get('cache', {})[cacheKey];
  if (persisted) return { data: persisted.data, stale: true, fromCache: true, fetchedAt: persisted.at || Date.now(), endpoint: path };
  throw lastErr || new Error('CoinGecko request failed');
}

export const cg = {
  ping: () => cgFetch('/ping', { ttl: 30_000 }),
  trending: () => cgFetch('/search/trending', { ttl: 120_000 }),
  solanaMarkets: (perPage = 50) =>
    cgFetch(`/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=${perPage}&page=1&price_change_percentage=24h,7d`, { ttl: 60_000 }),
  contract: (mint) => cgFetch(`/coins/solana/contract/${mint}`, { ttl: 300_000 }),
  coinById: (id) => cgFetch(`/coins/${id}?localization=false&tickers=true&market_data=true&community_data=false&developer_data=false`, { ttl: 300_000 }),
  marketChart: (id, days = 7) => cgFetch(`/coins/${id}/market_chart?vs_currency=usd&days=${days}`, { ttl: 300_000 }),
  tokenPrice: async (mints) => {
    // The public tier allows only ONE contract address per token_price call
    // (error 10012); demo/pro keys allow batches. Handle both transparently.
    const params = 'vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true';
    if (config.hasKey) {
      const { data } = await cgFetch(`/simple/token_price/solana?contract_addresses=${mints.join(',')}&${params}`, { ttl: 45_000 });
      return { data };
    }
    const merged = {};
    for (const mint of mints.slice(0, 30)) {
      try {
        const { data } = await cgFetch(`/simple/token_price/solana?contract_addresses=${mint}&${params}`, { ttl: 45_000 });
        Object.assign(merged, data);
      } catch { /* unpriced mint — leave absent */ }
    }
    return { data: merged };
  },
  search: (q) => cgFetch(`/search?query=${encodeURIComponent(q)}`, { ttl: 120_000 }),
  solPrice: async () => {
    const { data } = await cgFetch('/simple/price?ids=solana&vs_currencies=usd', { ttl: 60_000 });
    return data?.solana?.usd ?? null;
  },
  // Pro (Analyst) on-chain endpoints — only used when a pro key is configured.
  trendingPools: () => cgFetch('/onchain/networks/solana/trending_pools?include=base_token,quote_token&page=1', { ttl: 120_000 }),
  newPools: () => cgFetch('/onchain/networks/solana/new_pools?include=base_token,quote_token&page=1', { ttl: 120_000 }),
  tokenInfo: (mint) => cgFetch(`/onchain/networks/solana/tokens/${mint}/info`, { ttl: 300_000 }),
  tokenPools: (mint) => cgFetch(`/onchain/networks/solana/tokens/${mint}/pools?page=1`, { ttl: 180_000 }),
  // Analyst-exclusive: megafilter screens new Solana pools server-side
  // (reserve floor + 48h age window); the agent then applies its own rules.
  megafilterPools: () => cgFetch('/onchain/pools/megafilter?page=1&networks=solana&include=base_token,quote_token,dex&sort=pool_created_at_desc&pool_created_hour_max=48&reserve_in_usd_min=1000', { ttl: 120_000 }),
  // Analyst+: AI Coin Insights for the "why did it move" panel.
  insights: (coinId) => cgFetch(`/insights?coin_id=${encodeURIComponent(coinId)}&per_page=5`, { ttl: 600_000 }),
  // Same-category peers for benchmarking (category id from /coins/categories/list).
  categoryMarkets: (categoryId, perPage = 12) =>
    cgFetch(`/coins/markets?vs_currency=usd&category=${encodeURIComponent(categoryId)}&order=market_cap_desc&per_page=${perPage}&page=1&price_change_percentage=24h`, { ttl: 180_000 }),
  categoriesList: () => cgFetch('/coins/categories/list', { ttl: 3_600_000 }),
};

// ---- GeckoTerminal keyless public API (CoinGecko on-chain DEX data) ----
// Verified 14 Dec 2026 against CoinGecko docs (Keyless Public API) and the
// live endpoint: no key, CORS `access-control-allow-origin: *`, pool objects
// carry reserve_in_usd. Docs quote a shared IP pool of ~5 calls/min
// (dynamic), so calls are serialised with 12s pacing, cached 5 minutes,
// and a caller that would wait >9s in the queue gets a fast failure so the
// agent can fall back to its labelled volume estimate instead of hanging.
let gtQueue = Promise.resolve();
let gtLastCallAt = 0;
function gtPaced(fn) {
  const wait = Math.max(0, gtLastCallAt + 12_000 - Date.now());
  if (wait > 9_000) return Promise.reject(new Error('GeckoTerminal keyless queue busy (rate-limit pacing)'));
  const run = async () => {
    const w = Math.max(0, gtLastCallAt + 12_000 - Date.now());
    if (w) await new Promise(r => setTimeout(r, w));
    gtLastCallAt = Date.now();
    return fn();
  };
  gtQueue = gtQueue.then(run, run);
  return gtQueue;
}

async function gtFetch(path, { ttl = 300_000 } = {}) {
  const cacheKey = `gt:${path}`;
  const cached = cacheGet(cacheKey);
  if (cached) {
    const at = store.get('cache', {})[cacheKey]?.at || Date.now();
    return { data: cached, stale: false, fromCache: true, fetchedAt: at, endpoint: `https://api.geckoterminal.com/api/v2${path}` };
  }
  let lastErr = null;
  for (let attempt = 0; attempt <= 1; attempt++) {
    try {
      const res = await gtPaced(() => fetchWithTimeout(`https://api.geckoterminal.com/api/v2${path}`, { headers: { accept: 'application/json' } }));
      if (res.status === 429) { lastErr = new Error('GeckoTerminal keyless rate limit (429)'); await new Promise(r => setTimeout(r, 5000)); continue; }
      if (!res.ok) throw new Error(`GeckoTerminal HTTP ${res.status}`);
      const data = await res.json();
      cacheSet(cacheKey, data, ttl);
      return { data, stale: false, fromCache: false, fetchedAt: Date.now(), endpoint: `https://api.geckoterminal.com/api/v2${path}` };
    } catch (err) { lastErr = err; break; }
  }
  const persisted = store.get('cache', {})[cacheKey];
  if (persisted) return { data: persisted.data, stale: true, fromCache: true, fetchedAt: persisted.at || Date.now(), endpoint: `https://api.geckoterminal.com/api/v2${path}` };
  throw lastErr || new Error('GeckoTerminal request failed');
}

export const gt = {
  // Actual pool reserves (reserve_in_usd) with no API key.
  tokenPools: (mint) => gtFetch(`/networks/solana/tokens/${mint}/pools?page=1`, { ttl: 300_000 }),
};

// ---- Solana JSON-RPC ----
let rpcId = 0;
export async function rpc(method, params = [], { retries = 2, timeoutMs = 7000, rotate = 0 } = {}) {
  let lastErr = null;
  const endpoints = rotate ? [...SOLANA_RPC_ENDPOINTS.slice(rotate), ...SOLANA_RPC_ENDPOINTS.slice(0, rotate)] : SOLANA_RPC_ENDPOINTS;
  for (let attempt = 0; attempt <= retries; attempt++) {
    for (const endpoint of endpoints) {
      try {
        const res = await fetchWithTimeout(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
        }, timeoutMs);
        if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
        const json = await res.json();
        if (json.error) {
          const code = json.error.code;
          // 429 / blocked-method errors: try next endpoint, then back off.
          lastErr = new Error(json.error.message || `RPC error ${code}`);
          continue;
        }
        return json.result;
      } catch (err) { lastErr = err; }
    }
    await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
  }
  throw lastErr || new Error('Solana RPC failed');
}

export const solana = {
  mintInfo: (mint) => rpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }]),
  tokenSupply: (mint) => rpc('getTokenSupply', [mint]),
  largestAccounts: (mint) => rpc('getTokenLargestAccounts', [mint], { retries: 2 }),
  signatures: (address, limit = 20) => rpc('getSignaturesForAddress', [address, { limit }]),
  balance: (owner) => rpc('getBalance', [owner]),
  // Heavy call: longer timeout, start from the less-throttled endpoints.
  tokenAccounts: (owner) => rpc('getTokenAccountsByOwner', [owner, { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }, { encoding: 'jsonParsed' }], { retries: 2, timeoutMs: 20000, rotate: 1 }),
  tokenAccounts2022: (owner) => rpc('getTokenAccountsByOwner', [owner, { programId: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' }, { encoding: 'jsonParsed' }], { retries: 2, timeoutMs: 20000, rotate: 2 }),
};
