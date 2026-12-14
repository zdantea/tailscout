# TailScout — The Auditable Research Agent for Solana's Long Tail

**TailScout** is a transparent Solana token due-diligence agent. It discovers candidates using live **CoinGecko API** market data, investigates on-chain evidence, and produces reproducible screening decisions with source-level provenance. Its scoring engine is deterministic, missing evidence is disclosed and excluded, and optional Gemini narration never changes the underlying score. The 0–100 grade is a screening score, not a probability that a token is safe. It was built for the CoinGecko × Superteam **“Long Tail”** hackathon (AI Agents track).

> **Live demo:** https://zdantea.github.io/tailscout/ · **Demo video:** https://youtu.be/DqnhzM2GETg (backup MP4: https://github.com/zdantea/tailscout/releases/download/v1.0/tailscout-demo.mp4)
> **Data by CoinGecko API** · Solana data via public RPC · Research tool only — not financial advice.

TailScout scans candidates on startup and on demand, automatically investigates its leading candidate (others on demand), and — while the browser tab stays open — patrols your watchlist for material price changes, queueing a full re-investigation by itself when one fires. Patrol stops when the tab closes; there is no 24/7 backend. Open the demo and the first scout scan and investigation run with zero clicks, seeded instantly by a clearly labelled recorded snapshot that live data replaces.

## Screenshots

| Scout feed + agent status | Investigation: trace, score, evidence |
|---|---|
| ![TailScout home — scout feed and agent status](assets/shot-1-home.png) | ![TailScout investigation — agent trace and score breakdown](assets/shot-2-investigation.png) |

![TailScout investigation detail — peers, movement context and sources](assets/shot-3-detail.png)

## What the agent does

TailScout runs a **Research → Decide → Monitor → Act** loop in your browser:

1. **Research** — Scans Solana's long tail (CoinGecko Solana-ecosystem markets, trending, and — with an Analyst key — on-chain trending pools plus **megafilter screening of brand-new pools** with explicit keep/flag/reject reasons). For any token it runs a multi-signal investigation: live market data, DEX liquidity, mint/freeze authority inspection, observed top-10 token-account concentration, recent on-chain activity, 7-day price history, **same-category peer benchmarking**, and a **"Why did it move?" movement-context panel** (Coin Insights + category move + pool activity, every claim cited, correlation reported as correlation). Every tool call is shown in an ordered **agent trace**, and the figures carry endpoint and fetch-time provenance.
2. **Decide** — A transparent weighted scoring engine grades each token 0–100 across six factors (liquidity depth, market health, observed holder concentration, mint authority, momentum sanity, on-chain activity). Missing data is excluded and re-weighted — and the brief says so, next to an **evidence-coverage indicator** (e.g. 5/6 factors) so thin evidence never hides behind a high score. Each investigation ends with an **agent decision record** (candidate → screening → evidence evaluation → disposition). The verdict (Strong / Watch / Caution / Avoid) always ships with plain-English reasons.
3. **Monitor** — While the tab stays open, watched tokens are re-priced on a configurable interval. Patrol itself only detects price changes; on material change (≥15% move between patrols, ≥40% 24h drop) it **queues a full re-investigation automatically**, updates the score, and alerts with before/after evidence (previous value, current value, timestamps, source). The −40% drop alert fires once on transition and stays suppressed until recovery above −35% (6-hour cooldown) — no alert spam. Patrol stops when the tab closes.
4. **Act** — Exports a Markdown research brief, deep-links to Jupiter for a non-custodial swap, and analyzes any Solana wallet read-only (concentration, illiquidity and volatility flags) to personalize decisions.

**Zero-friction by design:** the demo needs no login and no wallet. On page load the agent immediately runs a live scout scan and auto-investigates its top pick, so you see it working within seconds — then click any token to run your own investigation.

## How the agent thinks

TailScout's "brain" is deliberately transparent — there is no black box:

- **The score is deterministic.** The 0–100 grade is computed by a weighted rule engine over live data (weights in the scoring table below). Same inputs → same score. Missing data is excluded and re-weighted, and the brief discloses the gap instead of guessing.
- **Every step is auditable.** The investigation panel shows the agent trace (each tool call, in order, with its source), the per-factor score breakdown, and the activity log records every scan, decision, alert and action.
- **The patrol is snapshot-diffing.** Watchlist tokens are re-priced on an interval while the tab is open; alerts fire only on material price change (≥15% between patrols, ≥40% 24h drop with transition/cooldown suppression), not on noise. Patrol detects the price move; the queued re-investigation refreshes the other evidence and the score.
- **Where language AI comes in (optional, BYOK):** the verdict explanation is written by a built-in deterministic summary. If you add your own free **Gemini API key** in Settings, Gemini rewrites that explanation in natural language from the same investigation facts (model `gemini-2.5-flash`, stored only in your browser, sent only to Google). The Gemini narrative **explains** the score — it never computes or changes it. On any Gemini error the app falls back to the built-in summary and says so. No LLM is required to run TailScout, and no score is ever generated by a language model.

## How CoinGecko API is used

CoinGecko is the agent's primary market-data brain. Every data surface in the UI carries the “Data by CoinGecko API” attribution.

| Feature | CoinGecko endpoint(s) |
|---|---|
| Scout feed (candidate ranking) | `GET /coins/markets?category=solana-ecosystem` |
| Trending mode | `GET /search/trending` |
| Token investigation (price, FDV, volume, tickers) | `GET /coins/solana/contract/{mint}` |
| Price history chart + volume trend | `GET /coins/{id}/market_chart` |
| Watchlist patrol (batch prices) | `GET /simple/token_price/solana` |
| Token search | `GET /search` |
| Wallet pricing | `GET /simple/token_price/solana` |
| **With Analyst/Pro key:** trending pools feed | `GET /onchain/networks/solana/trending_pools` |
| Actual pool reserves, **no key** (public mode) | GeckoTerminal keyless API: `GET https://api.geckoterminal.com/api/v2/networks/solana/tokens/{mint}/pools` (`reserve_in_usd`) |
| **With Analyst/Pro key:** actual pool reserves (higher limits) | `GET /onchain/networks/solana/tokens/{mint}/pools` |
| **With Analyst/Pro key:** holder analytics (observed top-10 concentration, holder count) + GT score | `GET /onchain/networks/solana/tokens/{mint}/info` |
| **With Analyst/Pro key:** new-pool screening (megafilter) | `GET /onchain/pools/megafilter?networks=solana&sort=pool_created_at_desc&pool_created_hour_max=48&reserve_in_usd_min=1000` |
| **With Analyst/Pro key:** AI Coin Insights (movement context) | `GET /insights?coin_id={id}` |
| Same-category peer benchmark | `GET /coins/categories/list` + `GET /coins/markets?category={id}` |

Figures in the investigation and the exported brief carry provenance: source, endpoint, fetched-at time, and a verify link (CoinGecko / GeckoTerminal / Solscan) where one exists. Public-mode liquidity is **actual measured pool reserves** read through CoinGecko's GeckoTerminal keyless public API (no key; docs: shared IP pool ~5 calls/min dynamic, so TailScout serialises with 12s pacing, caches 5 minutes, and only falls back to a clearly labelled DEX-volume estimate if that read fails or is rate-paced — an estimate is never presented as measured reserves, and estimated evidence is capped in scoring).

## How Solana is used

Solana provides the on-chain ground truth the market data can't:

- **Mint/freeze authority + supply** via `getAccountInfo` / `getTokenSupply` — a live mint authority means supply can inflate; the agent flags it as supply-control risk (it is a risk signal, not an automatic fraud verdict) and links the mint account on Solscan for verification.
- **Observed holder concentration** via `getTokenLargestAccounts` (fallback when no Analyst key): reported honestly as *observed top-10 token-account concentration* — accounts include pools and programs, not only wallets. In Analyst mode the same concentration comes from CoinGecko on-chain token info, with holder count and GT score.
- **Recent activity** via `getSignaturesForAddress` (transactions touching the mint in the last hour).
- **Read-only wallet analysis** via `getTokenAccountsByOwner` (Phantom/Solflare connect or any pasted address) with concentration, illiquidity and volatility flags.
- **Actions stay non-custodial:** the agent deep-links to Jupiter for swaps and to Solscan for verification. TailScout analyzes and recommends; Jupiter handles the swap and the user approves the transaction. Research never asks for keys or signatures.

### API modes & key safety

- **Public mode (default):** works with no key, including actual pool reserves via the GeckoTerminal keyless API. Serial request queues, TTL caches and 429 backoff keep the public tiers usable; a recorded snapshot is shown (clearly labeled) only until live data lands or if the API is unreachable.
- **Bring your own key:** paste a CoinGecko Demo or Analyst/Pro key in Settings. It is stored only in your browser's local storage and sent only to CoinGecko. **No API key is committed to this repository** (see `.env.example`).
- **Optional Gemini key (BYOK):** paste a free Gemini API key in Settings to unlock AI-written verdict narratives. Stored only in local storage, sent only to Google (`generativelanguage.googleapis.com`). The score never depends on it.

## Run it locally

TailScout is a static web app — no build step, no backend.

```bash
git clone https://github.com/zdantea/tailscout.git
cd tailscout
python3 -m http.server 8080   # or: npx serve .
# open http://localhost:8080
```

Optional configuration lives in `.env.example` (documented for parity; the static app reads the same values from the in-app Settings panel / localStorage).

## Reproduce a sample investigation (2 minutes)

1. Open the live demo (or your local server). The agent runs a scout scan and auto-investigates its top pick — no clicks needed.
2. Paste this mint into the search box and press **Investigate**: `8f62NyJGo7He5uWeveTA2JJQf4xzf8aqxkmzxRQ3mxfU` (FIGHT — a genuine long-tail token, ~$55M market cap in the recorded snapshot, verified via CoinGecko's coin endpoint). As a secondary control case, `JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN` (Jupiter) shows how a large, established token scores through the same pipeline.
3. Watch the **agent trace**: market data → mint inspection → liquidity → holders → activity → chart → peers → movement context, each step with its source.
4. Read the **score breakdown** (each factor shows its endpoint, fetch time and a verify link), the **evidence-coverage** badge next to the score, the **peers** table, and the **agent decision record**.
5. Click **Export brief (.md)** — the Markdown brief contains the same provenance, peers, movement context and decision record.
6. Click **＋ Watch this token**, then **Patrol now**: the patrol re-prices the watchlist and reports what changed.

Market values will differ from any screenshot — that is expected; the tool calls and evidence trail are the reproducible part. To test failure handling, open Settings and save an invalid CoinGecko key: Analyst-only features degrade with clear explanations instead of breaking, and missing factors are excluded and disclosed.

## Architecture

```
index.html          UI shell (scout feed · investigation · watchlist · portfolio · agent log)
css/styles.css      Dark Solana-themed design system
js/config.js        Settings + localStorage store (API key never leaves the browser)
js/api.js           CoinGecko + Solana RPC clients (queue, cache, backoff)
js/agent.js         Investigation pipeline + transparent scoring engine + brief export
js/narrative.js     Verdict narration: deterministic summary + optional BYOK Gemini narrative
js/monitor.js       Watchlist patrol loop, alerts, activity log, stats
js/wallet.js        Read-only wallet connect + portfolio analysis
js/ui.js            Rendering helpers + canvas price chart
js/app.js           Bootstrap, wiring, guided tour
js/snapshot.js      Recorded real API response used only as a labeled offline fallback
```

## Scoring model (summary)

| Factor | Weight | Signal |
|---|---|---|
| Liquidity depth | 25 | Actual pool reserves (GeckoTerminal keyless in public mode; CoinGecko on-chain with Analyst key); labelled DEX-volume estimate only as fallback, pair count |
| Market health | 20 | Market-cap size, FDV/market-cap discipline, 24h turnover |
| Observed holder concentration | 20 | Observed top-10 token-account share (on-chain info or largest accounts; accounts include pools/programs) |
| Mint authority | 15 | Mint/freeze authority revoked = safe; active = heavy penalty |
| Momentum sanity | 10 | Rewards steady interest; penalizes vertical pumps & death spirals |
| On-chain activity | 10 | Transactions touching the mint in the last hour |

Verdicts: **Strong** ≥75 · **Watch** 55–74 · **Caution** 35–54 · **Avoid** <35.

**Hard-block gate:** live mint + freeze authority on a thin market caps the score regardless of other factors. Actual pool reserves — measured keyless via GeckoTerminal in public mode, or via the Analyst on-chain API with a key — under $25k cap at Caution (49) and under $5k at Avoid (34). Only when the reserve read is unavailable does a separate, clearly labelled estimated-evidence rule apply: estimated DEX 24h volume under $5k caps at Caution (49) — an estimate is never presented as measured reserves, and estimates never trigger the Avoid cap. No observed DEX pairs also caps at Caution.

**Missing data:** any factor whose evidence cannot be read — including mint/freeze authority — is excluded, the remaining weights are re-balanced, and evidence coverage drops below 6/6. Unavailable evidence is never scored as a neutral value.

**No key needed for the heavy factor:** liquidity (weight 25) and the hard-block gate use actual `reserve_in_usd` pool reserves in public mode via the GeckoTerminal keyless API — judges see measured reserves without pasting anything. Analyst-only extras (megafilter, holder analytics, AI Coin Insights) are described as unlockable with your own key rather than shown with fabricated data; no recorded Analyst example is shipped because capturing one requires a real key and keys are never committed.

The score is fully deterministic: identical inputs always produce the identical grade. The optional Gemini narrative (BYOK) only rephrases the explanation of a finished score — it cannot raise, lower, or override it.

## Hackathon

- Event: [Long Tail: a CoinGecko API Hackathon on Solana](https://superteam.fun/earn/hackathon/long-tail) (Superteam Earn)
- Track: AI Agents
- Builder: [@zdantea](https://github.com/zdantea) (solo) · X: [@onegoerli](https://x.com/onegoerli)
- **Built during the 1–15 Dec 2026 build window** (initial build 2 Dec; strengthening pass 10–12 Dec: megafilter new-pool scout, per-figure provenance, peer benchmarking, Coin Insights movement context, evidence coverage, agent decision record, patrol-triggered auto re-investigation; 14 Dec: keyless actual pool reserves via GeckoTerminal, hard-block gate, JSON export).

## License

MIT — see [LICENSE](LICENSE).

*Data by CoinGecko API. This project is a research tool and does not provide financial advice. Always verify on-chain before acting.*
