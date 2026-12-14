// Watchlist patrol: the agent's Monitor → Decide → Act loop.
// Every cycle it re-reads prices for watched tokens, compares against the
// previous snapshot, and fires alerts on material changes.

import { cg } from './api.js?v=20261214b';
import { store, config } from './config.js?v=20261214b';

export const bus = new EventTarget();
export function emit(type, detail) { bus.dispatchEvent(new CustomEvent(type, { detail })); }

export function getWatchlist() { return store.get('watchlist', []); }
export function setWatchlist(list) { store.set('watchlist', list); emit('watchlist', list); }

export function addToWatch(entry) {
  const list = getWatchlist();
  if (list.some(w => w.mint === entry.mint)) return false;
  list.push({
    mint: entry.mint, name: entry.name, symbol: entry.symbol, image: entry.image || '',
    score: entry.score ?? null, verdict: entry.verdict ?? null,
    snapshot: { price: entry.price ?? null, liquidityUsd: entry.liquidityUsd ?? null, score: entry.score ?? null, at: Date.now() },
    addedAt: Date.now(),
  });
  setWatchlist(list);
  return true;
}

export function removeFromWatch(mint) {
  setWatchlist(getWatchlist().filter(w => w.mint !== mint));
}

export function updateWatchScore(mint, score, verdict, identity = {}) {
  const list = getWatchlist();
  const w = list.find(x => x.mint === mint);
  if (!w) return null;
  const old = w.score;
  w.score = score; w.verdict = verdict;
  if (identity.name) w.name = identity.name;
  if (identity.symbol) w.symbol = identity.symbol;
  if (identity.image) w.image = identity.image;
  if (w.snapshot) w.snapshot.score = score;
  setWatchlist(list);
  return old;
}

export function getAlerts() { return store.get('alerts', []); }
function pushAlert(alert) {
  const alerts = [alert, ...getAlerts()].slice(0, 30);
  store.set('alerts', alerts);
  emit('alerts', alerts);
  bumpStat('alerts');
  log('alert', alert.text);
}

export function getLog() { return store.get('log', []); }
export function log(tag, text) {
  const entry = { tag, text, at: Date.now() };
  const entries = [entry, ...getLog()].slice(0, 60);
  store.set('log', entries);
  emit('log', entries);
}

export function getStats() { return store.get('stats', { scanned: 0, investigated: 0, alerts: 0, patrols: 0 }); }
export function bumpStat(key, by = 1) {
  const s = getStats(); s[key] = (s[key] || 0) + by; store.set('stats', s); emit('stats', s);
}

let patrolTimer = null;
let patrolling = false;

// A token sitting below -40% for hours must not re-alert (and re-investigate)
// on every patrol cycle. The drop alert fires on transition into the
// condition, then stays suppressed while the condition holds; it re-arms
// only after recovery above -35% (hysteresis), with a 6-hour floor between
// drop alerts for the same mint even across recoveries.
export const DROP_ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;
export function shouldFireDropAlert(w, chg24, now = Date.now()) {
  if (chg24 == null) return false;
  if (chg24 > -35) { w.dropAlertActive = false; return false; }
  if (chg24 > -40) return false;
  if (w.dropAlertActive) return false;
  if (w.lastDropAlertAt && now - w.lastDropAlertAt < DROP_ALERT_COOLDOWN_MS) return false;
  return true;
}

export async function patrolOnce() {
  const list = getWatchlist();
  if (!list.length || patrolling) return { checked: 0 };
  patrolling = true;
  emit('patrol', { state: 'running' });
  try {
    const mints = list.map(w => w.mint);
    const { data } = await cg.tokenPrice(mints);
    let fired = 0;
    for (const w of list) {
      const p = data[w.mint.toLowerCase()] || data[w.mint];
      if (!p) continue;
      const prev = w.snapshot || {};
      const price = p.usd ?? null;
      const chg24 = p.usd_24h_change ?? null;
      if (price != null && prev.price) {
        const move = ((price - prev.price) / prev.price) * 100;
        if (Math.abs(move) >= 15) {
          pushAlert({ mint: w.mint, kind: move > 0 ? 'good' : 'bad', at: Date.now(),
            prevPrice: prev.price, price, prevAt: prev.at || null,
            text: `${w.symbol || w.name} moved ${move > 0 ? '+' : ''}${move.toFixed(1)}% since last patrol ($${prev.price} → $${price}, patrol-to-patrol; source: CoinGecko token_price). Patrol detected the price move and queued a full re-investigation.` });
          emit('alert-investigate', { mint: w.mint, name: w.name, symbol: w.symbol, reason: `patrol move ${move.toFixed(1)}%` });
          fired++;
        }
      }
      if (shouldFireDropAlert(w, chg24)) {
        w.dropAlertActive = true;
        w.lastDropAlertAt = Date.now();
        pushAlert({ mint: w.mint, kind: 'bad', at: Date.now(),
          prevPrice: prev.price ?? null, price, prevAt: prev.at || null,
          text: `${w.symbol || w.name} is down ${chg24.toFixed(1)}% in 24h (24h change, source: CoinGecko token_price) — patrol detected the price move and queued a full re-investigation. Further drop alerts for this token are suppressed until it recovers above -35% (6-hour cooldown).` });
        emit('alert-investigate', { mint: w.mint, name: w.name, symbol: w.symbol, reason: `24h drop ${chg24.toFixed(1)}%` });
        fired++;
      }
      w.snapshot = { ...prev, price, change24h: chg24, at: Date.now() };
      w.lastPrice = price; w.lastChange24h = chg24;
    }
    setWatchlist(list);
    bumpStat('patrols');
    log('scan', `Patrol cycle complete: ${list.length} watched token(s) checked, ${fired} alert(s) fired.`);
    emit('patrol', { state: 'idle', at: Date.now() });
    return { checked: list.length, fired };
  } catch (err) {
    log('sys', `Patrol failed: ${err.message}. Will retry next cycle.`);
    emit('patrol', { state: 'idle', at: Date.now() });
    return { checked: 0, error: err.message };
  } finally {
    patrolling = false;
  }
}

export function startPatrol() {
  stopPatrol();
  patrolTimer = setInterval(() => { patrolOnce(); }, config.patrolSec * 1000);
}
export function stopPatrol() {
  if (patrolTimer) clearInterval(patrolTimer);
  patrolTimer = null;
}
