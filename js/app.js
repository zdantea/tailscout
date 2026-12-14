// TailScout app bootstrap: scout scan, investigation flow, watchlist,
// wallet analysis, settings, and the guided tour.

import { cg, solana } from './api.js?v=20261214b';
import { config, EXCLUDE_SYMBOLS } from './config.js?v=20261214b';
import { investigate, scoreInvestigation, buildBriefMarkdown, buildBriefJson, buildDecisionRecord, BASE58_RE } from './agent.js?v=20261214b';
import {
  bus, getWatchlist, addToWatch, removeFromWatch, updateWatchScore, getAlerts, getLog, log,
  getStats, bumpStat, patrolOnce, startPatrol, stopPatrol,
} from './monitor.js?v=20261214b';
import { analyzeWallet, connectWallet } from './wallet.js?v=20261214b';
import { templateNarrative, geminiNarrative } from './narrative.js?v=20261214b';
import { $, fmtUsd, fmtPrice, fmtPct, pctClass, shortAddr, timeAgo, verdictClass, toast, tokenRow, renderTrace, renderFactors, renderPeers, renderMovement, renderDecision, renderCitations, drawChart, escapeHtml } from './ui.js?v=20261214b';
import { SNAPSHOT } from './snapshot.js?v=20261214b';

const state = {
  scoutMode: 'scout',
  scoutTokens: [],
  current: null,       // { result, scored }
  investigating: false,
  walletAddress: null,
  narrativeText: '',
};

const DEMO_VIDEO_URL = 'https://github.com/zdantea/tailscout/releases/download/v1.0/tailscout-demo.mp4';

function setAgentStatus(text, mode = 'live') {
  $('#agentStatusText').textContent = text;
  const pulse = $('#agentPulse');
  pulse.className = 'pulse ' + (mode === 'busy' ? 'busy' : mode === 'live' ? 'live' : '');
}

let keyValid = null; // null = unchecked, true/false after /ping validation
function renderApiBadge() {
  const badge = $('#apiModeBadge');
  if (config.isPro && keyValid === false) { badge.textContent = 'Analyst key rejected — check Settings'; badge.classList.remove('pro'); }
  else if (config.isPro) { badge.textContent = 'Analyst API · on-chain unlocked'; badge.classList.add('pro'); }
  else if (config.hasKey) { badge.textContent = 'Demo API key'; badge.classList.remove('pro'); }
  else { badge.textContent = 'Public API'; badge.classList.remove('pro'); }
}

async function validateKey() {
  if (!config.hasKey) { keyValid = null; renderApiBadge(); return; }
  try {
    await cg.ping();
    keyValid = true;
    log('sys', 'CoinGecko key validated against /ping — key accepted.');
  } catch (err) {
    keyValid = false;
    log('sys', `CoinGecko key validation failed: ${err.message}. The key may be invalid or the key type (Analyst vs Demo) may not match. Analyst features will degrade gracefully until fixed.`);
    toast('CoinGecko rejected that key — check the key and key type in Settings.', 'bad');
  }
  renderApiBadge();
}

function renderStats() {
  const s = getStats();
  $('#statScanned').textContent = s.scanned || 0;
  $('#statInvestigated').textContent = s.investigated || 0;
  $('#statAlerts').textContent = s.alerts || 0;
  $('#statPatrols').textContent = s.patrols || 0;
}

function watchingStatus() {
  const n = getWatchlist().length;
  setAgentStatus(n ? `Agent active · monitoring ${n} token${n === 1 ? '' : 's'}` : 'Agent watching', 'live');
}

// ---------- Scout scan ----------
function scoutScore(c) {
  // Rank long-tail candidates: real volume, healthy turnover, non-vertical momentum.
  const vol = c.total_volume || 0;
  const mc = c.market_cap || 0;
  const turnover = mc > 0 ? vol / mc : 0;
  const chg = c.price_change_percentage_24h || 0;
  let s = Math.log10(vol + 1) * 10;
  if (turnover > 0.02 && turnover < 2) s += 12;
  if (chg > 5 && chg < 80) s += 10;
  if (chg > 200) s -= 15;
  if (mc > 0 && mc < 5_000_000) s += 6; // long-tail bonus
  return s;
}

async function runNewPoolScout() {
  const brief = $('#newPoolBrief');
  setAgentStatus('Agent screening new pools…', 'busy');
  $('#scoutUpdated').textContent = 'screening new pools (megafilter)…';
  $('#scoutList').innerHTML = '<li class="skeleton"><span class="spinner"></span>Agent is screening new Solana pools…</li>';
  if (!config.isPro) {
    brief.hidden = false;
    brief.innerHTML = `<strong>New-pool scout needs a CoinGecko Analyst key.</strong> This mode screens brand-new Solana pools through CoinGecko's Analyst-exclusive megafilter endpoint, then the agent applies its own rules (liquidity floor, mint/freeze authority, activity) and investigates survivors. Add your Analyst key in Settings to unlock it — hackathon builders claim a free key via the Long Tail access form (deadline 12 Dec 23:59 UTC). No placeholder data is shown without a key. <span class="muted">Data by CoinGecko API</span>`;
    $('#scoutList').innerHTML = '<li class="skeleton">Analyst mode only — the public scout modes above work without a key.</li>';
    $('#scoutSource').textContent = 'Megafilter (Analyst) — key required';
    log('sys', 'New-pool scout requested without an Analyst key — explained the gate, showed no placeholder data.');
    watchingStatus();
    return;
  }
  try {
    const { data, fetchedAt } = await cg.megafilterPools();
    const included = Object.fromEntries((data.included || []).map(i => [i.id, i]));
    const pools = (data.data || []).map(p => {
      const baseId = p.relationships?.base_token?.data?.id || '';
      const base = included[baseId];
      const mint = baseId.replace('solana_', '');
      const a = p.attributes || {};
      return {
        mint, name: base?.attributes?.name || a.name, symbol: (base?.attributes?.symbol || '').toUpperCase(),
        image: base?.attributes?.image_url || '', price: Number(a.base_token_price_usd || 0),
        change24h: Number(a.price_change_percentage?.h24 || 0),
        reserve: Number(a.reserve_in_usd || 0), volume24h: Number(a.volume_usd?.h24 || 0),
        txns24h: (a.transactions?.h24?.buys || 0) + (a.transactions?.h24?.sells || 0),
        dex: p.relationships?.dex?.data?.id || 'DEX', createdAt: a.pool_created_at,
      };
    }).filter(t => BASE58_RE.test(t.mint)).sort((a, b) => b.reserve - a.reserve).slice(0, 12);
    // Agent screening: tiered, with explicit reasons. A live mint authority
    // alone is a risk flag, not an automatic fraud verdict.
    const screened = [];
    for (const t of pools) {
      let mintAuth = undefined, freezeAuth = undefined;
      try {
        const info = await solana.mintInfo(t.mint);
        const parsed = info?.value?.data?.parsed?.info;
        if (parsed) { mintAuth = parsed.mintAuthority ?? null; freezeAuth = parsed.freezeAuthority ?? null; }
      } catch { /* authority unverified */ }
      let tier, reason;
      if (mintAuth && freezeAuth && t.txns24h < 10) { tier = 'REJECT'; reason = 'mint + freeze authority both live and near-zero trading activity'; }
      else if (t.reserve < 1000) { tier = 'REJECT'; reason = `reserve ${fmtUsd(t.reserve)} below the $1,000 floor`; }
      else if (mintAuth) { tier = 'FLAG'; reason = 'mint authority live — supply-control risk; investigated with elevated caution'; }
      else if (mintAuth === undefined) { tier = 'FLAG'; reason = 'authority state could not be verified on-chain'; }
      else { tier = 'PASS'; reason = `mint authority revoked · reserve ${fmtUsd(t.reserve)} · ${t.txns24h} trades/24h`; }
      screened.push({ ...t, tier, reason });
    }
    const survivors = screened.filter(t => t.tier !== 'REJECT');
    const rejected = screened.filter(t => t.tier === 'REJECT');
    brief.hidden = false;
    brief.innerHTML = `<strong>New-pool brief</strong> <span class="muted">· megafilter fetched ${new Date(fetchedAt).toLocaleTimeString()} · Data by CoinGecko API</span><br>
      Agent screened <strong>${screened.length}</strong> new Solana pools (48h, reserve ≥ $1,000): <strong>${survivors.filter(t => t.tier === 'PASS').length} passed</strong>, <strong>${survivors.filter(t => t.tier === 'FLAG').length} flagged</strong>, <strong>${rejected.length} rejected</strong>.
      ${rejected.length ? `<br><span class="muted">Rejected:</span> ${rejected.slice(0, 4).map(t => `${escapeHtml(t.symbol || t.name)} (${escapeHtml(t.reason)})`).join(' · ')}` : ''}
      ${survivors.length ? `<br>Top survivor <strong>${escapeHtml(survivors[0].symbol || survivors[0].name)}</strong> is being investigated automatically below.` : '<br>No pool survived screening this cycle — the agent will keep watching.'}`;
    state.scoutTokens = survivors.map(t => ({
      mint: t.mint, name: t.name, symbol: t.symbol, image: t.image, price: t.price, change24h: t.change24h,
      sub: `${t.tier} · ${t.dex} · reserve ${fmtUsd(t.reserve)} · ${t.reason}`,
    }));
    bumpStat('scanned', screened.length);
    renderScoutList();
    $('#scoutUpdated').textContent = 'updated ' + new Date().toLocaleTimeString();
    $('#scoutSource').textContent = 'CoinGecko megafilter (Analyst) + Solana RPC authority checks';
    log('scan', `New-pool scout: screened ${screened.length} pools via megafilter — ${survivors.length} survivor(s), ${rejected.length} rejected with reasons.`);
    watchingStatus();
    if (survivors.length && !state.investigating) {
      log('decide', `Agent selected top new-pool survivor ${survivors[0].symbol} (${survivors[0].tier}: ${survivors[0].reason}) for automatic investigation.`);
      investigateToken(state.scoutTokens[0]);
    }
  } catch (err) {
    brief.hidden = false;
    brief.innerHTML = `<strong>New-pool scout failed:</strong> ${escapeHtml(err.message)}. The agent keeps the other scout modes available; no data was fabricated.`;
    $('#scoutList').innerHTML = '<li class="skeleton">Megafilter unavailable right now — try Agent picks.</li>';
    log('sys', `New-pool scout failed: ${err.message}`);
    watchingStatus();
  }
}

async function runScout() {
  if (state.scoutMode === 'newpools') { await runNewPoolScout(); return; }
  $('#newPoolBrief').hidden = true;
  setAgentStatus('Agent scanning…', 'busy');
  if (state.scoutTokens.length) {
    $('#scoutUpdated').textContent = 'Recorded snapshot — live scan in progress';
  } else {
    $('#scoutUpdated').textContent = 'scanning live markets…';
    $('#scoutList').innerHTML = '<li class="skeleton"><span class="spinner"></span>Agent is scanning Solana markets…</li>';
  }
  try {
    let tokens = [];
    let sourceNote = 'Solana ecosystem markets';
    if (config.isPro && state.scoutMode === 'scout') {
      try {
        const { data } = await cg.trendingPools();
        const included = Object.fromEntries((data.included || []).map(i => [i.id, i]));
        tokens = (data.data || []).map(p => {
          const base = included[p.relationships?.base_token?.data?.id];
          const mint = p.relationships?.base_token?.data?.id?.replace('solana_', '') || '';
          return {
            mint, name: base?.attributes?.name || p.attributes?.name, symbol: base?.attributes?.symbol || '',
            image: base?.attributes?.image_url || '', price: Number(p.attributes?.base_token_price_usd || 0),
            change24h: Number(p.attributes?.price_change_percentage?.h24 || 0),
            sub: `${p.relationships?.dex?.data?.id || 'DEX'} · reserve ${fmtUsd(Number(p.attributes?.reserve_in_usd || 0))} · vol ${fmtUsd(Number(p.attributes?.volume_usd?.h24 || 0))}`,
          };
        }).filter(t => BASE58_RE.test(t.mint));
        sourceNote = 'CoinGecko on-chain trending pools';
      } catch { /* fall through to markets */ }
    }
    if (!tokens.length) {
      const { data, stale } = await cg.solanaMarkets(100);
      let coins = data.filter(c => !EXCLUDE_SYMBOLS.has((c.symbol || '').toLowerCase()));
      if (state.scoutMode === 'scout') {
        // Agent picks = the long tail: hard market-cap cap so majors never
        // crowd out the tokens this agent exists to research. Top volume
        // mode remains the place for majors.
        const tail = coins.filter(c => !c.market_cap || c.market_cap <= 500_000_000);
        coins = [...(tail.length >= 4 ? tail : coins)].sort((a, b) => scoutScore(b) - scoutScore(a));
      }
      if (state.scoutMode === 'trending') {
        try {
          const { data: tr } = await cg.trending();
          const order = new Map((tr.coins || []).map((c, i) => [c.item.id, i]));
          coins = [...coins].sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
        } catch { /* keep volume order */ }
      }
      tokens = coins.slice(0, 14).map(c => ({
        coinId: c.id, name: c.name, symbol: c.symbol, image: c.image,
        price: c.current_price, change24h: c.price_change_percentage_24h,
        sub: `MCap ${fmtUsd(c.market_cap)} · Vol ${fmtUsd(c.total_volume)}${stale ? ' · cached' : ''}`,
      }));
      sourceNote = stale ? 'Solana ecosystem markets (cached)' : 'Solana ecosystem markets';
    }
    state.scoutTokens = tokens;
    bumpStat('scanned', tokens.length);
    renderScoutList();
    renderStats();
    $('#scoutUpdated').textContent = 'updated ' + new Date().toLocaleTimeString();
    $('#scoutSource').textContent = sourceNote;
    log('scan', `Scout scan complete: ${tokens.length} long-tail candidates ranked (${sourceNote}).`);
    watchingStatus();
  } catch (err) {
    // Offline fallback: recorded snapshot, clearly labeled.
    const coins = SNAPSHOT.markets.filter(c => !EXCLUDE_SYMBOLS.has((c.symbol || '').toLowerCase()) && (!c.market_cap || c.market_cap <= 500_000_000));
    state.scoutTokens = [...coins].sort((a, b) => scoutScore(b) - scoutScore(a)).slice(0, 14).map(c => ({
      coinId: c.id, name: c.name, symbol: c.symbol, image: c.image, price: c.current_price,
      change24h: c.price_change_percentage_24h, sub: `MCap ${fmtUsd(c.market_cap)} · Vol ${fmtUsd(c.total_volume)} · snapshot`,
    }));
    renderScoutList();
    bumpStat('scanned', state.scoutTokens.length);
    $('#scoutUpdated').textContent = 'live API unreachable — showing recorded snapshot';
    $('#scoutSource').textContent = 'Recorded CoinGecko snapshot (offline fallback)';
    log('sys', `Scout scan fell back to recorded snapshot: ${err.message}`);
    setAgentStatus('Agent degraded (offline data)', 'busy');
  }
}

function renderScoutList() {
  const list = $('#scoutList');
  list.innerHTML = '';
  for (const t of state.scoutTokens) {
    list.appendChild(tokenRow(t, {
      selected: state.current?.result?.mint === t.mint,
      onClick: () => investigateToken(t),
    }));
  }
}

// ---------- Investigation ----------
async function resolveMint(token) {
  if (token.mint && BASE58_RE.test(token.mint)) return token.mint;
  if (token.coinId) {
    const { data } = await cg.coinById(token.coinId);
    const mint = data.platforms?.solana;
    if (mint) return mint;
    throw new Error(`${token.name} has no Solana contract on CoinGecko.`);
  }
  throw new Error('Could not resolve a Solana mint for this token.');
}

async function investigateToken(token) {
  if (state.investigating) { toast('Agent is already investigating — one case at a time.'); return; }
  state.investigating = true;
  setAgentStatus('Agent investigating…', 'busy');
  $('#investigationEmpty').hidden = true;
  $('#investigationBody').hidden = false;
  $('#investigationSub').textContent = 'agent at work…';
  renderTrace([]);
  try {
    const mint = await resolveMint(token);
    const result = await investigate(mint, { coinId: token.coinId || null, onTrace: renderTrace });
    const scored = scoreInvestigation(result);
    state.current = { result, scored };
    bumpStat('investigated');
    // Keep any watchlist card for this mint in sync (identity + score).
    updateWatchScore(result.mint, scored.score, scored.verdict, { name: result.name, symbol: result.symbol, image: result.image });
    renderInvestigation();
    log('decide', `Investigation complete: ${result.name || 'Unknown token'} (${result.symbol || '—'}) scored ${scored.score}/100 — ${scored.verdict} (evidence ${scored.coverage.available}/6). ${scored.action}`);
    $('#investigationSub').textContent = `completed ${new Date().toLocaleTimeString()} · ${result.sources.market || 'CoinGecko'}`;
    watchingStatus();
    renderScoutList();
  } catch (err) {
    toast('Investigation failed: ' + err.message, 'bad');
    log('sys', 'Investigation failed: ' + err.message);
    $('#investigationSub').textContent = 'investigation failed — no score published';
    // Never leave a blank score panel: restore the labeled snapshot card and
    // say plainly why no score was published (missing evidence is disclosed,
    // never replaced with a guessed grade).
    if (!state.current) {
      $('#investigationBody').hidden = true;
      $('#investigationEmpty').hidden = false;
      const box = $('#snapshotExample');
      if (box) box.innerHTML = `<div class="verdict-box caution"><strong>Live investigation unavailable right now:</strong> ${escapeHtml(err.message)}<br><span class="muted">No score was published — TailScout does not guess when evidence cannot be fetched. The scout list shows the recorded snapshot (labelled); click a token or run the scout scan to retry live data.</span></div>`;
    }
    watchingStatus();
  } finally {
    state.investigating = false;
  }
}

function renderInvestigation() {
  const { result: r, scored } = state.current;
  $('#tokImg').src = r.image || '';
  $('#tokImg').style.visibility = r.image ? 'visible' : 'hidden';
  $('#tokName').textContent = r.name || 'Unknown token';
  $('#tokSym').textContent = r.symbol || '';
  $('#tokMint').textContent = r.mint;
  $('#scoreNum').textContent = scored.score;
  const v = $('#scoreVerdict');
  v.textContent = scored.verdict;
  v.className = 'score-verdict ' + (scored.verdict === 'Strong' ? 'up' : scored.verdict === 'Watch' ? '' : scored.verdict === 'Caution' ? 'down' : 'down');
  $('#tokPrice').textContent = fmtPrice(r.price);
  const chg = $('#tok24h'); chg.textContent = fmtPct(r.change24h); chg.className = 'pr-val ' + pctClass(r.change24h);
  $('#tokMcap').textContent = fmtUsd(r.marketCap);
  $('#tokVol').textContent = fmtUsd(r.volume24h);
  $('#tokLiq').textContent = r.marketUnavailable ? 'n/a' : fmtUsd(r.liquidityUsd) + (r.liquidityEstimated ? ' (est.)' : '');
  $('#scoreCoverage').textContent = `evidence ${scored.coverage.available}/6 · ${scored.coverage.label}`;
  $('#priceSource').innerHTML = `Figures above: <span class="muted">[${escapeHtml(r.sources.market || 'CoinGecko')} · ${escapeHtml(r.marketEndpoint || '/coins/solana/contract/{mint}')}${r.marketFetchedAt ? ' · fetched ' + new Date(r.marketFetchedAt).toLocaleTimeString() : ''}]</span>${r.coinId ? ` <a class="cite-link" href="https://www.coingecko.com/en/coins/${escapeHtml(r.coinId)}" target="_blank" rel="noopener">CoinGecko ↗</a>` : ''} <a class="cite-link" href="https://solscan.io/token/${escapeHtml(r.mint)}" target="_blank" rel="noopener">Solscan ↗</a> · <span class="attrib">Data by CoinGecko API</span>`;
  renderMovement(r.movement);
  renderPeers(r.peers, r);
  renderTrace(r.trace);
  renderFactors(scored.factors);
  renderDecision(buildDecisionRecord(r, scored));
  renderCitations(r.citations);
  const box = $('#verdictBox');
  box.className = 'verdict-box' + (scored.verdict === 'Caution' ? ' caution' : scored.verdict === 'Avoid' ? ' avoid' : '');
  box.innerHTML = `<strong>${scored.verdict} — ${scored.score}/100.</strong> ${escapeHtml(scored.action)}<ul>${scored.reasons.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ul>`;
  renderNarrative();
  $('#jupiterLink').href = `https://jup.ag/swap/SOL-${r.mint}`;
  $('#solscanLink').href = `https://solscan.io/token/${r.mint}`;
  drawChart($('#priceChart'), r.chart || []);
  const watching = getWatchlist().some(w => w.mint === r.mint);
  $('#watchBtn').textContent = watching ? '✓ On watchlist' : '＋ Watch this token';
  $('#watchBtn').disabled = watching;
}

// Narration layer: the score above is deterministic. With a user-supplied
// Gemini key the explanation is written by Gemini from the same facts;
// without one (or on any Gemini error) the built-in deterministic summary
// is shown and labeled as such.
async function renderNarrative() {
  if (!state.current) return;
  const { result, scored } = state.current;
  const box = $('#aiNarrative');
  const fallback = templateNarrative(result, scored);
  if (!config.hasGemini) {
    state.narrativeText = fallback;
    box.innerHTML = `<span class="narr-label">Agent summary · built-in (deterministic)</span><p>${escapeHtml(fallback)}</p><p class="narr-note">Add a free Gemini key in Settings for an AI-written explanation. The score itself never depends on it.</p>`;
    return;
  }
  box.innerHTML = `<span class="narr-label">AI narrative · Gemini (${escapeHtml(config.geminiModel)})</span><p><span class="spinner"></span>Writing explanation from the investigation facts…</p>`;
  try {
    const out = await geminiNarrative(result, scored);
    if (state.current?.result !== result) return; // a newer investigation replaced this one
    state.narrativeText = out.text;
    box.innerHTML = `<span class="narr-label">AI narrative · Gemini (${escapeHtml(out.model)}) · explains the score, does not change it</span><p>${escapeHtml(out.text)}</p>`;
    log('decide', `AI narrative generated with Gemini (${out.model}) for ${result.symbol}.`);
  } catch (err) {
    if (state.current?.result !== result) return;
    state.narrativeText = fallback;
    box.innerHTML = `<span class="narr-label">Agent summary · built-in (deterministic)</span><p>${escapeHtml(fallback)}</p><p class="narr-note">Gemini narrative unavailable: ${escapeHtml(err.message)} — showing the built-in summary instead. The score is unaffected.</p>`;
  }
}

// ---------- Watchlist / alerts / log rendering ----------
function renderWatchlist() {
  const list = $('#watchList');
  const items = getWatchlist();
  list.innerHTML = '';
  $('#watchEmpty').style.display = items.length ? 'none' : '';
  for (const w of items) {
    list.appendChild(tokenRow(
      { ...w, price: w.lastPrice ?? w.snapshot?.price, change24h: w.lastChange24h ?? null,
        sub: `score ${w.score ?? '—'} · ${w.verdict || ''} · checked ${w.snapshot?.at ? timeAgo(w.snapshot.at) : 'never'}` },
      {
        score: w.score, removable: true,
        onClick: () => investigateToken(w),
        onRemove: t => { removeFromWatch(t.mint); log('act', `Removed ${t.symbol || t.name} from watchlist.`); renderInvestigationSafe(); },
      }
    ));
  }
}
function renderInvestigationSafe() { if (state.current) renderInvestigation(); }

function showAlertBanner(alert) {
  const banner = $('#alertBanner');
  if (!banner) return;
  banner.hidden = false;
  banner.className = 'alert-banner ' + (alert.kind || '');
  banner.innerHTML = `<strong>🚨 Patrol alert</strong> — ${escapeHtml(alert.text)} <button class="btn btn-ghost btn-sm" id="bannerInvestigate" type="button">View investigation</button> <button class="btn btn-ghost btn-sm" id="bannerDismiss" type="button">Dismiss</button>`;
  banner.querySelector('#bannerDismiss')?.addEventListener('click', () => { banner.hidden = true; });
  banner.querySelector('#bannerInvestigate')?.addEventListener('click', () => {
    document.querySelector('#investigationPanel')?.scrollIntoView({ behavior: 'smooth' });
  });
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification('TailScout patrol alert', { body: alert.text }); } catch { /* notifications are best-effort */ }
  }
}

function renderAlerts() {
  const el = $('#alertList');
  const alerts = getAlerts();
  el.innerHTML = alerts.length ? '' : '<li class="muted">No alerts yet. The patrol fires one when a watched token moves ≥15% between checks or drops ≥40% in 24h.</li>';
  for (const a of alerts) {
    const li = document.createElement('li');
    li.className = a.kind || '';
    li.innerHTML = `<span class="muted small">${timeAgo(a.at)}</span> ${escapeHtml(a.text)}`;
    el.appendChild(li);
  }
}

function renderLog() {
  const el = $('#activityLog');
  const entries = getLog();
  el.innerHTML = entries.length ? '' : '<li>No activity yet — run a scout scan to wake the agent.</li>';
  for (const e of entries.slice(0, 25)) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="l-time">${new Date(e.at).toLocaleTimeString()}</span><span class="l-tag tag-${e.tag}">${e.tag}</span>${escapeHtml(e.text)}`;
    el.appendChild(li);
  }
}

// ---------- Portfolio ----------
async function runWalletAnalysis(address) {
  const body = $('#portfolioBody');
  body.innerHTML = '<p class="skeleton"><span class="spinner"></span>Agent is analyzing the wallet…</p>';
  setAgentStatus('Agent analyzing wallet…', 'busy');
  try {
    const pf = await analyzeWallet(address, msg => { body.innerHTML = `<p class="skeleton"><span class="spinner"></span>${escapeHtml(msg)}</p>`; });
    state.walletAddress = address;
    $('#portfolioSub').textContent = `${shortAddr(address)} · analyzed ${new Date().toLocaleTimeString()} · read-only`;
    const rows = pf.holdings.slice(0, 15).map(h => {
      const flag = !h.priced ? '<span class="flag flag-warn">unpriced</span>'
        : (h.volume24h || 0) < 1000 && (h.valueUsd || 0) > 20 ? '<span class="flag flag-risk">illiquid</span>'
        : Math.abs(h.change24h || 0) >= 30 ? '<span class="flag flag-warn">volatile</span>'
        : '<span class="flag flag-ok">ok</span>';
      return `<tr>
        <td class="mono small">${shortAddr(h.mint)}</td>
        <td class="num">${h.amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
        <td class="num">${fmtPrice(h.price)}</td>
        <td class="num">${fmtUsd(h.valueUsd)}</td>
        <td class="num ${pctClass(h.change24h)}">${fmtPct(h.change24h)}</td>
        <td class="num">${h.share != null ? h.share.toFixed(1) + '%' : '—'}</td>
        <td>${flag}</td>
        <td><button class="btn btn-ghost btn-sm" data-investigate="${h.mint}" type="button">Investigate</button></td>
      </tr>`;
    }).join('');
    body.innerHTML = `
      <div class="pf-summary">
        <div><span class="pr-label">Total value (priced)</span><span class="pr-val">${fmtUsd(pf.totalValueUsd)}</span></div>
        <div><span class="pr-label">SOL balance</span><span class="pr-val">${pf.solBalance.toFixed(4)} SOL (${fmtUsd(pf.solValueUsd)})</span></div>
        <div><span class="pr-label">Token accounts</span><span class="pr-val">${pf.tokenCount}</span></div>
        <div><span class="pr-label">Priced by CoinGecko</span><span class="pr-val">${pf.holdings.filter(h => h.priced).length}/${pf.holdings.length}</span></div>
      </div>
      <div class="verdict-box" style="margin-bottom:12px"><strong>Agent flags:</strong><ul>${pf.flags.map(f => `<li>${escapeHtml(f.text)}</li>`).join('')}</ul></div>
      ${pf.holdings.length ? `<div style="overflow-x:auto"><table class="pf-table"><thead><tr><th>Token</th><th class="num">Amount</th><th class="num">Price</th><th class="num">Value</th><th class="num">24h</th><th class="num">Share</th><th>Flag</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : pf.partial ? '<p class="muted">Token holdings could not be read this run (RPC throttled) — this is missing data, not proof the wallet is empty. Retry for the full analysis.</p>' : '<p class="muted">This wallet holds no SPL tokens.</p>'}`;
    body.querySelectorAll('[data-investigate]').forEach(btn => {
      btn.addEventListener('click', () => { investigateToken({ mint: btn.dataset.investigate }); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    });
    log('act', `Wallet analysis complete for ${shortAddr(address)}: ${pf.tokenCount} token(s), priced value ${fmtUsd(pf.totalValueUsd)}, ${pf.flags.length} flag(s).`);
    watchingStatus();
  } catch (err) {
    body.innerHTML = `<p class="muted">Analysis failed: ${escapeHtml(err.message)}</p><button class="btn btn-ghost btn-sm" id="pfRetry" type="button">Retry analysis</button>`;
    body.querySelector('#pfRetry')?.addEventListener('click', () => runWalletAnalysis(address));
    watchingStatus();
  }
}

// ---------- Guided tour (also drives the demo video) ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function runTour() {
  log('sys', 'Guided tour started.');
  toast('Tour: the agent scans the long tail…');
  await runScout();
  await sleep(1200);
  const pick = state.scoutTokens[0];
  if (pick) {
    toast(`Tour: investigating ${pick.name} live…`);
    await investigateToken(pick);
    await sleep(1500);
    if (state.current) {
      const { result, scored } = state.current;
      if (addToWatch({ mint: result.mint, name: result.name, symbol: result.symbol, image: result.image, score: scored.score, verdict: scored.verdict, price: result.price, liquidityUsd: result.liquidityUsd })) {
        log('act', `Tour: added ${result.symbol} to the watchlist (score ${scored.score}).`);
        renderInvestigation();
      }
      toast('Tour: patrol checks the watchlist…');
      await patrolOnce();
    }
  }
  toast('Tour: analyzing a demo wallet…');
  await runWalletAnalysis('vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg');
  toast('Tour complete — patrol keeps watching while this tab stays open.', 'good');
  log('sys', 'Guided tour complete.');
}

// ---------- Wiring ----------
function wire() {
  $('#runScoutBtn').addEventListener('click', runScout);
  $('#tourBtn').addEventListener('click', runTour);

  // Demo video modal — one click, video plays in-page.
  const videoModal = $('#videoModal');
  const demoVideo = $('#demoVideo');
  const closeVideo = () => { demoVideo.pause(); videoModal.hidden = true; };
  $('#videoBtn').addEventListener('click', () => {
    if (!demoVideo.src) demoVideo.src = DEMO_VIDEO_URL;
    videoModal.hidden = false;
    demoVideo.play().catch(() => { /* user can press play */ });
    log('sys', 'Demo video opened.');
  });
  $('#videoClose').addEventListener('click', closeVideo);
  videoModal.addEventListener('click', e => { if (e.target === videoModal) closeVideo(); });
  document.querySelectorAll('#scoutChips .chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#scoutChips .chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      state.scoutMode = chip.dataset.mode;
      runScout();
    });
  });

  const doSearch = async () => {
    const q = $('#searchInput').value.trim();
    if (!q) return;
    if (BASE58_RE.test(q)) { investigateToken({ mint: q }); return; }
    try {
      const { data } = await cg.search(q);
      const hit = (data.coins || []).find(c => c.platforms?.solana) || (data.coins || [])[0];
      if (!hit) { toast('No token found for that search.', 'bad'); return; }
      investigateToken({ coinId: hit.id, name: hit.name, symbol: hit.symbol });
    } catch (err) { toast('Search failed: ' + err.message, 'bad'); }
  };
  $('#searchBtn').addEventListener('click', doSearch);
  $('#searchInput').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });

  $('#watchBtn').addEventListener('click', () => {
    if (!state.current) return;
    const { result, scored } = state.current;
    if (addToWatch({ mint: result.mint, name: result.name, symbol: result.symbol, image: result.image, score: scored.score, verdict: scored.verdict, price: result.price, liquidityUsd: result.liquidityUsd })) {
      toast(`${result.symbol} added to watchlist — patrol is on it.`, 'good');
      log('act', `Added ${result.symbol} to watchlist at score ${scored.score} (${scored.verdict}).`);
      renderInvestigation();
    }
  });

  $('#exportBtn').addEventListener('click', () => {
    if (!state.current) return;
    const md = buildBriefMarkdown(state.current.result, state.current.scored, state.narrativeText);
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tailscout-brief-${(state.current.result.symbol || 'token').toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
    log('act', `Exported research brief for ${state.current.result.symbol || state.current.result.name || 'token'}.`);
  });

  $('#exportJsonBtn').addEventListener('click', () => {
    if (!state.current) return;
    const blob = new Blob([JSON.stringify(buildBriefJson(state.current.result, state.current.scored), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tailscout-brief-${(state.current.result.symbol || 'token').toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    log('act', `Exported JSON brief for ${state.current.result.symbol || state.current.result.name || 'token'} (machine-readable, no keys).`);
  });

  $('#patrolNowBtn').addEventListener('click', async () => {
    if ('Notification' in window && Notification.permission === 'default') {
      try { await Notification.requestPermission(); } catch { /* banner still shows */ }
    }
    await patrolOnce(); toast('Patrol cycle done.');
  });
  $('#patrolToggle').addEventListener('change', e => {
    if (e.target.checked) { startPatrol(); $('#patrolSub').textContent = `auto-patrol every ${config.patrolSec}s`; }
    else { stopPatrol(); $('#patrolSub').textContent = 'patrol paused'; }
  });

  $('#walletBtn').addEventListener('click', async () => {
    try {
      const addr = await connectWallet();
      $('#walletBtn').textContent = shortAddr(addr);
      $('#walletInput').value = addr;
      runWalletAnalysis(addr);
    } catch (err) { toast(err.message, 'bad'); }
  });
  $('#analyzeWalletBtn').addEventListener('click', () => {
    const addr = $('#walletInput').value.trim();
    if (addr) runWalletAnalysis(addr);
  });
  $('#demoWalletBtn').addEventListener('click', () => {
    $('#walletInput').value = 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg';
    runWalletAnalysis('vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg');
  });

  // Settings
  const modal = $('#settingsModal');
  $('#settingsBtn').addEventListener('click', () => {
    $('#apiKeyInput').value = config.apiKey;
    $('#apiKeyType').value = config.keyType;
    $('#geminiKeyInput').value = config.geminiKey;
    $('#geminiModel').value = config.geminiModel;
    $('#patrolInterval').value = String(config.patrolSec);
    modal.hidden = false;
  });
  $('#settingsCancel').addEventListener('click', () => { modal.hidden = true; });
  modal.addEventListener('click', e => { if (e.target === modal) modal.hidden = true; });
  $('#settingsSave').addEventListener('click', () => {
    config.save({
      apiKey: $('#apiKeyInput').value,
      keyType: $('#apiKeyType').value,
      patrolSec: Number($('#patrolInterval').value),
      geminiKey: $('#geminiKeyInput').value,
      geminiModel: $('#geminiModel').value,
    });
    modal.hidden = true;
    keyValid = null;
    renderApiBadge();
    validateKey();
    if ($('#patrolToggle').checked) startPatrol();
    $('#patrolSub').textContent = `auto-patrol every ${config.patrolSec}s`;
    toast(config.hasKey ? 'API key saved locally — validating with CoinGecko…' : 'Settings saved (public API mode).', 'good');
    log('sys', `Settings updated: API mode = ${config.isPro ? 'Analyst/Pro' : config.hasKey ? 'Demo key' : 'Public'}, AI narrative = ${config.hasGemini ? `Gemini (${config.geminiModel})` : 'built-in'}, patrol every ${config.patrolSec}s.`);
    if (state.current) renderNarrative();
    runScout();
  });
  $('#clearCacheBtn').addEventListener('click', () => {
    import('./config.js?v=20261214b').then(m => m.store.clearCache());
    toast('Cached data cleared.');
  });

  bus.addEventListener('watchlist', renderWatchlist);
  bus.addEventListener('alerts', e => {
    renderAlerts();
    const latest = e.detail?.[0];
    if (latest) showAlertBanner(latest);
  });
  // Autonomous loop: a patrol alert triggers a full re-investigation with
  // no click. The watchlist score updates and the alert gains a verdict.
  const autoQueue = [];
  bus.addEventListener('alert-investigate', async e => {
    const { mint, name, symbol, reason } = e.detail || {};
    if (!mint) return;
    autoQueue.push({ mint, name, symbol, reason });
    log('decide', `Patrol detected ${reason} on ${symbol || name} — agent queued an automatic re-investigation.`);
    while (autoQueue.length) {
      if (state.investigating) { await sleep(1500); continue; }
      const job = autoQueue.shift();
      const before = getWatchlist().find(w => w.mint === job.mint)?.score ?? null;
      await investigateToken({ mint: job.mint, name: job.name, symbol: job.symbol });
      if (state.current?.result?.mint === job.mint) {
        const { scored } = state.current;
        updateWatchScore(job.mint, scored.score, scored.verdict);
        log('decide', `Auto re-investigation complete: ${job.symbol || job.name} now scores ${scored.score}/100 (${scored.verdict})${before != null ? `, was ${before}/100` : ''}. ${scored.action}`);
        toast(`Agent re-investigated ${job.symbol || job.name}: ${scored.score}/100 — ${scored.verdict}`, scored.verdict === 'Avoid' ? 'bad' : 'good');
      }
    }
  });
  bus.addEventListener('log', renderLog);
  bus.addEventListener('stats', renderStats);
  bus.addEventListener('patrol', e => {
    if (e.detail.state === 'running') $('#patrolSub').textContent = 'patrolling…';
    else if ($('#patrolToggle').checked) $('#patrolSub').textContent = `last patrol ${new Date(e.detail.at).toLocaleTimeString()} · every ${config.patrolSec}s`;
  });
  window.addEventListener('resize', () => { if (state.current) drawChart($('#priceChart'), state.current.result.chart || []); });
}


// First-load seed: render the recorded CoinGecko snapshot synchronously so
// the first screen is real (labeled) content, not a loading spinner. The
// live scan replaces it as soon as it lands; nothing here is scored.
function renderSnapshotSeed() {
  const coins = SNAPSHOT.markets.filter(c => !EXCLUDE_SYMBOLS.has((c.symbol || '').toLowerCase()) && (!c.market_cap || c.market_cap <= 500_000_000));
  state.scoutTokens = [...coins].sort((a, b) => scoutScore(b) - scoutScore(a)).slice(0, 14).map(c => ({
    coinId: c.id, name: c.name, symbol: c.symbol, image: c.image, price: c.current_price,
    change24h: c.price_change_percentage_24h,
    sub: `MCap ${fmtUsd(c.market_cap)} · Vol ${fmtUsd(c.total_volume)} · recorded snapshot`,
  }));
  renderScoutList();
  const captured = new Date(SNAPSHOT.capturedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  $('#scoutUpdated').textContent = 'Recorded snapshot — live scan in progress';
  $('#scoutSource').textContent = `Recorded CoinGecko snapshot (${captured}) — replaced by live data on scan`;
  const top = state.scoutTokens[0];
  const box = $('#snapshotExample');
  if (top && box) {
    box.innerHTML = `<div class="verdict-box"><strong>Example candidate from the snapshot:</strong> ${escapeHtml(top.name)} (${escapeHtml((top.symbol || '').toUpperCase())}) · ${fmtPrice(top.price)} · 24h ${fmtPct(top.change24h)}<br><span class="muted">${escapeHtml(top.sub)}. Not scored yet — the live investigation of the top pick replaces this card with a full 0–100 breakdown, hard-block gate included.</span></div>`;
  }
}

async function init() {
  renderApiBadge();
  // Instant first screen: recorded snapshot (labeled) + real counters,
  // replaced by live data when the first scan lands.
  renderSnapshotSeed();
  renderStats();
  renderWatchlist();
  renderAlerts();
  renderLog();
  wire();
  log('sys', 'TailScout agent online. Running first scout scan…');
  await runScout();
  renderStats();
  if (getWatchlist().length) patrolOnce();
  startPatrol();
  $('#patrolSub').textContent = `auto-patrol every ${config.patrolSec}s`;
  // Deep-link: ?mint=<address> auto-investigates (used by the demo tour & sharing)
  const mint = new URLSearchParams(location.search).get('mint');
  if (mint && BASE58_RE.test(mint)) { investigateToken({ mint }); return; }
  // Zero-click demo: auto-investigate the agent's top scout pick so the
  // investigation panel shows the agent working within seconds of load.
  // The pick comes from the live scan above — nothing is pre-baked.
  const pick = state.scoutTokens[0];
  if (pick && !state.current && !state.investigating) {
    log('sys', `Auto-investigation: opening the agent's top scout pick (${pick.name}) so you can watch it work. Click any token to investigate another.`);
    $('#investigationSub').textContent = 'auto-investigating top scout pick…';
    investigateToken(pick);
  }
}

init();
