// Rendering helpers: formatting, token rows, trace, factors, chart, toasts.

export const $ = sel => document.querySelector(sel);

export function fmtUsd(v) {
  if (v == null || isNaN(v)) return '—';
  if (v !== 0 && Math.abs(v) < 0.01) return '$' + v.toPrecision(2);
  if (Math.abs(v) >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (Math.abs(v) >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
  if (Math.abs(v) >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return '$' + v.toFixed(2);
}
export function fmtPrice(v) {
  if (v == null || isNaN(v)) return '—';
  if (v >= 1000) return '$' + v.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (v >= 1) return '$' + v.toFixed(2);
  if (v >= 0.01) return '$' + v.toFixed(4);
  return '$' + v.toPrecision(3);
}
export function fmtPct(v) {
  if (v == null || isNaN(v)) return '—';
  return (v > 0 ? '+' : '') + v.toFixed(1) + '%';
}
export function pctClass(v) { return v == null ? 'flat' : v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat'; }
export function shortAddr(a) { return a ? a.slice(0, 4) + '…' + a.slice(-4) : ''; }
export function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}
export function verdictClass(v) {
  return v === 'Strong' ? 's-strong' : v === 'Watch' ? 's-watch' : v === 'Caution' ? 's-caution' : 's-avoid';
}

export function toast(text, kind = '') {
  const wrap = $('#toastWrap');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = text;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 5200);
}

export function tokenRow(t, { onClick, selected = false, score = null, removable = false, onRemove = null } = {}) {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'token-item' + (selected ? ' selected' : '');
  const img = t.image ? `<img src="${t.image}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<img alt="" style="visibility:hidden">';
  btn.innerHTML = `
    ${img}
    <span class="ti-main">
      <span class="ti-name">${escapeHtml(t.name || 'Unknown')} <span class="muted">${escapeHtml((t.symbol || '').toUpperCase())}</span></span>
      <span class="ti-sub">${escapeHtml(t.sub || '')}</span>
    </span>
    <span class="ti-right">
      <span class="ti-price">${fmtPrice(t.price)}</span><br>
      <span class="ti-chg ${pctClass(t.change24h)}">${fmtPct(t.change24h)}</span>
    </span>
    ${score != null ? `<span class="mini-score ${verdictClass(t.verdict)}" title="Agent score">${score}</span>` : ''}`;
  btn.addEventListener('click', () => onClick && onClick(t));
  li.appendChild(btn);
  if (removable) {
    const rm = document.createElement('button');
    rm.className = 'ti-remove'; rm.type = 'button'; rm.title = 'Remove from watchlist'; rm.textContent = '✕';
    rm.addEventListener('click', e => { e.stopPropagation(); onRemove && onRemove(t); });
    btn.appendChild(rm);
  }
  return li;
}

export function renderTrace(trace) {
  const el = $('#agentTrace');
  el.innerHTML = '';
  for (const s of trace) {
    const li = document.createElement('li');
    li.className = s.state;
    const ico = s.state === 'done' ? '✓' : s.state === 'warn' ? '!' : '…';
    li.innerHTML = `<span class="t-ico">${ico}</span><span class="t-body"><strong>${escapeHtml(s.label)}</strong>${s.detail ? `<br><span class="t-detail">${escapeHtml(s.detail)}</span>` : ''}</span>`;
    el.appendChild(li);
  }
}

export function renderFactors(factors) {
  const el = $('#factorList');
  el.innerHTML = '';
  for (const f of factors) {
    const div = document.createElement('div');
    div.className = 'factor';
    div.innerHTML = `
      <div class="factor-head"><span>${escapeHtml(f.label)} <span class="muted">(weight ${f.weight})</span></span><span class="f-score">${f.score}/100</span></div>
      <div class="factor-bar"><div class="factor-fill ${f.score < 40 ? 'low' : ''}" style="width:${f.score}%"></div></div>
      <div class="factor-note">${escapeHtml(f.note)} <span class="muted">[${escapeHtml(f.source)}${f.cite?.endpoint ? ' · ' + escapeHtml(f.cite.endpoint) : ''}${f.cite?.fetchedAt ? ' · fetched ' + new Date(f.cite.fetchedAt).toLocaleTimeString() : ''}]</span>${f.cite?.link ? ` <a class="cite-link" href="${escapeHtml(f.cite.link)}" target="_blank" rel="noopener">verify ↗</a>` : ''}</div>`;
    el.appendChild(div);
  }
}

export function drawChart(canvas, points) {
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight || 120;
  canvas.width = w * dpr; canvas.height = h * dpr;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  if (!points || points.length < 2) {
    ctx.fillStyle = '#64769a'; ctx.font = '12px sans-serif';
    ctx.fillText('Price history unavailable', 12, h / 2);
    return;
  }
  const prices = points.map(p => p.p);
  const min = Math.min(...prices), max = Math.max(...prices);
  const pad = (max - min) * 0.08 || max * 0.01 || 1;
  const x = i => (i / (points.length - 1)) * (w - 16) + 8;
  const y = v => h - 10 - ((v - min + pad) / (max - min + pad * 2)) * (h - 24);
  const up = prices[prices.length - 1] >= prices[0];
  const color = up ? '#14f195' : '#ff5c7a';
  // area
  ctx.beginPath();
  points.forEach((p, i) => i === 0 ? ctx.moveTo(x(i), y(p.p)) : ctx.lineTo(x(i), y(p.p)));
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
  ctx.lineTo(x(points.length - 1), h - 4); ctx.lineTo(x(0), h - 4); ctx.closePath();
  ctx.fillStyle = up ? 'rgba(20,241,149,.10)' : 'rgba(255,92,122,.10)';
  ctx.fill();
  ctx.fillStyle = '#93a4c0'; ctx.font = '11px sans-serif';
  ctx.fillText('7d · ' + fmtPrice(prices[0]) + ' → ' + fmtPrice(prices[prices.length - 1]), 10, 16);
}

export function renderPeers(peers, self) {
  const el = $('#peersBox');
  if (!el) return;
  if (!peers) { el.innerHTML = ''; el.hidden = true; return; }
  el.hidden = false;
  const rows = peers.rows.map(p => `<tr><td>${escapeHtml(p.name)} <span class="muted">${escapeHtml(p.symbol)}</span></td><td class="num">${fmtUsd(p.marketCap)}</td><td class="num">${fmtUsd(p.volume24h)}</td><td class="num ${pctClass(p.change24h)}">${fmtPct(p.change24h)}</td></tr>`).join('');
  el.innerHTML = `<h5 class="trace-title">Same-category peers <span class="panel-sub">— ${escapeHtml(peers.category)} · Data by CoinGecko API</span></h5>
    <p class="peer-rank">${escapeHtml(self?.symbol || 'This token')} ranks <strong>#${peers.selfRank} of ${peers.of}</strong> by market cap in this set · category 24h move ${peers.categoryMove24h != null ? fmtPct(peers.categoryMove24h) : '—'} (market-cap weighted). Peer sets are small (≤6): context, not a statistical benchmark. <span class="muted">[${escapeHtml(peers.endpoint)} · fetched ${new Date(peers.fetchedAt).toLocaleTimeString()}]</span></p>
    <div style="overflow-x:auto"><table class="pf-table"><thead><tr><th>Peer</th><th class="num">Market cap</th><th class="num">24h volume</th><th class="num">24h</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function renderMovement(movement) {
  const el = $('#movementBox');
  if (!el) return;
  if (!movement) { el.innerHTML = ''; el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<h5 class="trace-title">Why did it move? <span class="panel-sub">— movement context, every claim cited</span></h5>
    <p class="peer-rank">24h change <strong class="${pctClass(movement.change24h)}">${fmtPct(movement.change24h)}</strong>. Context below is correlation with sources attached — not proven cause.</p>
    <ul class="movement-list">${movement.claims.map(c => `<li>${escapeHtml(c.text)} <span class="muted">[${escapeHtml(c.source)} · ${escapeHtml(c.endpoint)} · fetched ${new Date(c.fetchedAt).toLocaleTimeString()}]</span></li>`).join('')}</ul>`;
}

export function renderDecision(steps) {
  const el = $('#decisionBox');
  if (!el) return;
  el.innerHTML = `<h5 class="trace-title">Agent decision record <span class="panel-sub">— why the agent acted, and where its confidence stops</span></h5>
    <ol class="decision-list">${steps.map(s => `<li><strong>${escapeHtml(s.title)}:</strong> ${escapeHtml(s.text)}</li>`).join('')}</ol>`;
}

export function renderCitations(citations) {
  const el = $('#citationsBox');
  if (!el) return;
  if (!citations?.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<h5 class="trace-title">Sources <span class="panel-sub">— every figure traceable to the data behind it</span></h5>
    <ul class="citation-list">${citations.map(c => `<li><strong>${escapeHtml(c.label)}:</strong> ${escapeHtml(c.value)} <span class="muted">[${escapeHtml(c.source)} · ${escapeHtml(c.endpoint)} · fetched ${new Date(c.fetchedAt).toLocaleTimeString()}]</span>${c.link ? ` <a class="cite-link" href="${escapeHtml(c.link)}" target="_blank" rel="noopener">verify ↗</a>` : ''}</li>`).join('')}</ul>`;
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
