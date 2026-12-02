# TailScout — Autonomous Long-Tail Token Research Agent for Solana

**TailScout** is an autonomous AI agent that researches, monitors, scores and acts on long-tail Solana tokens using live **CoinGecko API** data plus Solana on-chain context. It was built for the CoinGecko × Superteam **“Long Tail”** hackathon (AI Agents track).

> **Live demo:** https://zdantea.github.io/tailscout/ · **Demo video (2:05):** https://github.com/zdantea/tailscout/releases/download/v1.0/tailscout-demo.mp4
> **Data by CoinGecko API** · Solana data via public RPC · Research tool only — not financial advice.

## What the agent does

TailScout runs a continuous **Research → Decide → Monitor → Act** loop:

1. **Research** — Scans Solana's long tail (CoinGecko Solana-ecosystem markets, trending, and — with an Analyst key — on-chain trending pools). For any token it runs a full investigation: live market data, DEX liquidity, mint/freeze authority inspection, holder concentration, recent on-chain activity, and 7-day price history. Every tool call is shown in an ordered **agent trace**.
2. **Decide** — A transparent weighted scoring engine grades each token 0–100 across six factors (liquidity depth, market health, holder distribution, mint authority, momentum sanity, on-chain activity). Missing data is excluded and re-weighted — and the brief says so. The verdict (Strong / Watch / Caution / Avoid) always ships with plain-English reasons.
3. **Monitor** — Watched tokens are patrolled on a configurable interval. The agent compares snapshots and fires alerts on material changes (≥15% move between patrols, ≥40% 24h drops).
4. **Act** — Exports a Markdown research brief, deep-links to Jupiter for a non-custodial swap, and analyzes any Solana wallet read-only (concentration, illiquidity and volatility flags) to personalize decisions.

## How Coingecko API is used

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

Solana usage (required by the track): mint/freeze authority and supply via `getAccountInfo`/`getTokenSupply`, holder concentration fallback via `getTokenLargestAccounts`, activity via `getSignaturesForAddress`, read-only wallet connect (Phantom/Solflare) and portfolio reads via `getTokenAccountsByOwner`, plus Jupiter swap deep-links.

### API modes & key safety

- **Public mode (default):** works with no key. A serial request queue, TTL cache and 429 backoff keep the public tier usable; a recorded snapshot is shown (clearly labeled) only if the API is unreachable.
- **Bring your own key:** paste a CoinGecko Demo or Analyst/Pro key in Settings. It is stored only in your browser's local storage and sent only to CoinGecko. **No API key is committed to this repository** (see `.env.example`).

## Run it locally

TailScout is a static web app — no build step, no backend.

```bash
git clone https://github.com/zdantea/tailscout.git
cd tailscout
python3 -m http.server 8080   # or: npx serve .
# open http://localhost:8080
```

Optional configuration lives in `.env.example` (documented for parity; the static app reads the same values from the in-app Settings panel / localStorage).

## Architecture

```
index.html          UI shell (scout feed · investigation · watchlist · portfolio · agent log)
css/styles.css      Dark Solana-themed design system
js/config.js        Settings + localStorage store (API key never leaves the browser)
js/api.js           CoinGecko + Solana RPC clients (queue, cache, backoff)
js/agent.js         Investigation pipeline + transparent scoring engine + brief export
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

## Hackathon

- Event: [Long Tail: a CoinGecko API Hackathon on Solana](https://superteam.fun/earn/hackathon/long-tail) (Superteam Earn)
- Track: AI Agents
- Builder: [@zdantea](https://github.com/zdantea) (solo)
- Work created during the 1–15 Dec 2026 build window.

## License

MIT — see [LICENSE](LICENSE).

*Data by CoinGecko API. This project is a research tool and does not provide financial advice. Always verify on-chain before acting.*
