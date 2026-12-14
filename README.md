# TailScout — The Auditable Research Agent for Solana's Long Tail

**TailScout** is an auditable research agent that scans, investigates, scores and monitors long-tail Solana tokens — every figure traceable to its endpoint and fetch time, missing data disclosed, never guessed using live **CoinGecko API** data plus Solana on-chain context. It was built for the CoinGecko × Superteam **“Long Tail”** hackathon (AI Agents track).

> **Live demo:** https://zdantea.github.io/tailscout/ · **Demo video:** https://youtu.be/DqnhzM2GETg (backup MP4: https://github.com/zdantea/tailscout/releases/download/v1.0/tailscout-demo.mp4)
> **Data by CoinGecko API** · Solana data via public RPC · Research tool only — not financial advice.

TailScout is not a dashboard; it is an **autonomous observer**. It continuously patrols Solana's long tail, triggers its own investigations when liquidity, holder or price data deviates, and tells you — with every figure traceable to its source — when something deserves attention. Open the demo and it is already working: the first scout scan and investigation run with zero clicks.

## Screenshots

| Scout feed + agent status | Investigation: trace, score, evidence |
|---|---|
| ![TailScout home — scout feed and agent status](assets/shot-1-home.png) | ![TailScout investigation — agent trace and score breakdown](assets/shot-2-investigation.png) |

![TailScout investigation detail — peers, movement context and sources](assets/shot-3-detail.png)

## What the agent does

TailScout runs a continuous **Research → Decide → Monitor → Act** loop:

1. **Research** — Scans Solana's long tail (CoinGecko Solana-ecosystem markets, trending, and — with an Analyst key — on-chain trending pools plus **megafilter screening of brand-new pools** with explicit keep/flag/reject reasons). For any token it runs a full investigation: live market data, DEX liquidity, mint/freeze authority inspection, holder concentration, recent on-chain activity, 7-day price history, **same-category peer benchmarking**, and a **"Why did it move?" movement-context panel** (Coin Insights + category move + pool activity, every claim cited, correlation reported as correlation). Every tool call is shown in an ordered **agent trace**, and every figure links to the endpoint and fetch time behind it.
2. **Decide** — A transparent weighted scoring engine grades each token 0–100 across six factors (liquidity depth, market health, holder distribution, mint authority, momentum sanity, on-chain activity). Missing data is excluded and re-weighted — and the brief says so, next to an **evidence-coverage indicator** (e.g. 6/6 factors) so thin evidence never hides behind a high score. Each investigation ends with an **agent decision record** (candidate → screening → evidence evaluation → disposition). The verdict (Strong / Watch / Caution / Avoid) always ships with plain-English reasons.
3. **Monitor** — Watched tokens are patrolled on a configurable interval. The agent compares snapshots; on material change (≥15% move between patrols, ≥40% 24h drops) it **re-investigates the token automatically**, updates its score, and alerts with before/after evidence (previous value, current value, timestamps, source).
4. **Act** — Exports a Markdown research brief, deep-links to Jupiter for a non-custodial swap, and analyzes any Solana wallet read-only (concentration, illiquidity and volatility flags) to personalize decisions.

**Zero-friction by design:** the demo needs no login and no wallet. On page load the agent immediately runs a live scout scan and auto-investigates its top pick, so you see it working within seconds — then click any token to run your own investigation.

## How the agent thinks

TailScout's "brain" is deliberately transparent — there is no black box:

- **The score is deterministic.** The 0–100 grade is computed by a weighted rule engine over live data (weights in the scoring table below). Same inputs → same score. Missing data is excluded and re-weighted, and the brief discloses the gap instead of guessing.
- **Every step is auditable.** The investigation panel shows the agent trace (each tool call, in order, with its source), the per-factor score breakdown, and the activity log records every scan, decision, alert and action.
- **The patrol is snapshot-diffing.** Watchlist tokens are re-priced on an interval; alerts fire only on material change (≥15% between patrols, ≥40% 24h drop), not on noise.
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
| **With Analyst/Pro key:** true pool reserves | `GET /onchain/networks/solana/tokens/{mint}/pools` |
| **With Analyst/Pro key:** holder distribution + GT score | `GET /onchain/networks/solana/tokens/{mint}/info` |
| **With Analyst/Pro key:** new-pool screening (megafilter) | `GET /onchain/pools/megafilter?networks=solana&sort=pool_created_at_desc&pool_created_hour_max=48&reserve_in_usd_min=1000` |
| **With Analyst/Pro key:** AI Coin Insights (movement context) | `GET /insights?coin_id={id}` |
| Same-category peer benchmark | `GET /coins/categories/list` + `GET /coins/markets?category={id}` |

Every figure in the investigation and the exported brief carries its provenance: source, endpoint, fetched-at time, and a verify link (CoinGecko / GeckoTerminal / Solscan) where one exists.

## How Solana is used

Solana provides the on-chain ground truth the market data can't:

- **Mint/freeze authority + supply** via `getAccountInfo` / `getTokenSupply` — a live mint authority means supply can inflate; the agent flags it as supply-control risk (it is a risk signal, not an automatic fraud verdict) and links the mint account on Solscan for verification.
- **Holder concentration** via `getTokenLargestAccounts` (fallback when no Analyst key): reported honestly as *observed top-10 token-account concentration* — accounts include pools and programs, not only wallets.
- **Recent activity** via `getSignaturesForAddress` (transactions touching the mint in the last hour).
- **Read-only wallet analysis** via `getTokenAccountsByOwner` (Phantom/Solflare connect or any pasted address) with concentration, illiquidity and volatility flags.
- **Actions stay non-custodial:** the agent deep-links to Jupiter for swaps and to Solscan for verification. TailScout analyzes and recommends; Jupiter handles the swap and the user approves the transaction. Research never asks for keys or signatures.

### API modes & key safety

- **Public mode (default):** works with no key. A serial request queue, TTL cache and 429 backoff keep the public tier usable; a recorded snapshot is shown (clearly labeled) only if the API is unreachable.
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
2. Paste this mint into the search box and press **Investigate**: `JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN` (Jupiter, a stable long-tail reference token).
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
| Liquidity depth | 25 | Pool reserves (pro) or DEX volume estimate (public), pair count |
| Market health | 20 | Market-cap size, FDV/market-cap discipline, 24h turnover |
| Holder distribution | 20 | Top-10 holder share (on-chain info or largest accounts) |
| Mint authority | 15 | Mint/freeze authority revoked = safe; active = heavy penalty |
| Momentum sanity | 10 | Rewards steady interest; penalizes vertical pumps & death spirals |
| On-chain activity | 10 | Transactions touching the mint in the last hour |

Verdicts: **Strong** ≥75 · **Watch** 55–74 · **Caution** 35–54 · **Avoid** <35.

The score is fully deterministic: identical inputs always produce the identical grade. The optional Gemini narrative (BYOK) only rephrases the explanation of a finished score — it cannot raise, lower, or override it.

## Hackathon

- Event: [Long Tail: a CoinGecko API Hackathon on Solana](https://superteam.fun/earn/hackathon/long-tail) (Superteam Earn)
- Track: AI Agents
- Builder: [@zdantea](https://github.com/zdantea) (solo)
- **Built during the 1–15 Dec 2026 build window** (initial build 2 Dec; strengthening pass 10–12 Dec: megafilter new-pool scout, per-figure provenance, peer benchmarking, Coin Insights movement context, evidence coverage, agent decision record, patrol-triggered auto re-investigation).

## License

MIT — see [LICENSE](LICENSE).

*Data by CoinGecko API. This project is a research tool and does not provide financial advice. Always verify on-chain before acting.*
