// Verdict narration layer.
//
// Honesty contract: the 0–100 score and the verdict are ALWAYS computed by
// the deterministic weighted engine in agent.js. This module only turns that
// finished result into plain-English prose:
//   - templateNarrative(): built-in, deterministic, always available.
//   - geminiNarrative(): optional BYOK — if the user pasted their own Gemini
//     API key in Settings, Gemini rewrites the explanation in natural
//     language from the same facts. It explains the score; it never changes
//     it. On any error the caller falls back to the template and says so.

import { config } from './config.js?v=20261214c';

export function templateNarrative(r, scored) {
  const name = `${r.name || 'This token'}${r.symbol ? ` (${r.symbol})` : ''}`;
  const sorted = [...scored.factors].sort((a, b) => b.score - a.score);
  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  const parts = [`${name} scores ${scored.score}/100 — verdict ${scored.verdict}.`];
  if (best && best.score >= 65) {
    parts.push(`Its strongest signal is ${best.label.toLowerCase()} (${best.score}/100): ${best.note}`);
  }
  if (worst && worst !== best) {
    if (worst.score < 45) parts.push(`The main risk is ${worst.label.toLowerCase()} (${worst.score}/100): ${worst.note}`);
    else parts.push(`The weakest area is ${worst.label.toLowerCase()} (${worst.score}/100), which the patrol will keep watching.`);
  }
  if (!r.holders) {
    parts.push('Observed holder concentration could not be read this run, so it was excluded from the score rather than guessed.');
  }
  if (r.liquidityEstimated) {
    parts.push('Liquidity is a labelled DEX-volume estimate this run because the actual-reserve read (GeckoTerminal keyless API) was unavailable; normally actual pool reserves are read with no key.');
  }
  parts.push(scored.action.replace(/^Agent action:\s*/i, ''));
  return parts.join(' ');
}

function buildPrompt(r, scored) {
  const fmt$ = v => (v == null ? 'n/a' : '$' + Math.round(v).toLocaleString('en-US'));
  const factorLines = scored.factors
    .map(f => `- ${f.label}: ${f.score}/100 (weight ${f.weight}) — ${f.note} [source: ${f.source}]`)
    .join('\n');
  return [
    'You are the narration voice of TailScout, a Solana long-tail token research agent.',
    'A deterministic scoring engine has ALREADY graded the token below. Your only job is to explain that finished result in plain English for a retail reader.',
    '',
    'Hard rules:',
    '- Use ONLY the facts given below. Never invent numbers, features, or news.',
    '- The score and verdict are fixed. Do not change, dispute, or recompute them.',
    '- Write 3–5 sentences: what the verdict means, the biggest strength, the biggest risk, and what the patrol should watch next.',
    '- No financial advice and no buy/sell recommendation beyond the agent action given below.',
    '- Plain prose only. No headings, no bullet points, no markdown.',
    '',
    `Token: ${r.name || 'Unknown'} (${r.symbol || ''})`,
    `Mint: ${r.mint}`,
    `Score: ${scored.score}/100 · Verdict: ${scored.verdict}`,
    `Price: ${r.price != null ? '$' + r.price : 'n/a'} · 24h change: ${r.change24h?.toFixed(1) ?? 'n/a'}% · 7d change: ${r.change7d?.toFixed(1) ?? 'n/a'}%`,
    `Market cap: ${fmt$(r.marketCap)} · FDV: ${fmt$(r.fdv)} · 24h volume: ${fmt$(r.volume24h)}`,
    `Liquidity: ${fmt$(r.liquidityUsd)}${r.liquidityEstimated ? ' (estimated from DEX volume)' : ' (pool reserves)'}`,
    `Mint authority: ${r.mintAuthority ? 'ACTIVE (supply can inflate)' : 'revoked'} · Freeze authority: ${r.freezeAuthority ? 'ACTIVE (accounts can be frozen)' : 'revoked'}`,
    r.holders ? `Holders: top 10 hold ${r.holders.top10?.toFixed(1) ?? '?'}%${r.holders.count ? ` · ${r.holders.count.toLocaleString('en-US')} holders` : ''}` : 'Holders: data unavailable this run (excluded from score)',
    '',
    'Factor breakdown (deterministic engine):',
    factorLines,
    '',
    `Agent action: ${scored.action}`,
  ].join('\n');
}

export async function geminiNarrative(r, scored) {
  if (!config.hasGemini) return null;
  const models = [...new Set([config.geminiModel, 'gemini-2.0-flash'])];
  let lastErr = null;
  for (const model of models) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.geminiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: buildPrompt(r, scored) }] }],
          generationConfig: { temperature: 0.4, maxOutputTokens: 320 },
        }),
        signal: ctrl.signal,
      });
      if (res.status === 404) { lastErr = new Error(`model ${model} not found`); continue; }
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error?.message || `Gemini HTTP ${res.status}`);
      }
      const j = await res.json();
      const text = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (!text) throw new Error('Gemini returned no text');
      return { text, model };
    } catch (err) {
      lastErr = err;
      // Only fall through to the backup model when the model itself is missing.
      if (!/not found|404/i.test(err.message || '')) break;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('Gemini request failed');
}
