# Korean Market & Crypto Trends API

Production-ready static data API for South Korea market intelligence, monetized through RapidAPI.

[RapidAPI Listing](https://rapidapi.com/GERMANKBR/api/korean-trends-api1) | [Live Landing Page](https://germankbr.github.io/signal-protocol/) | [OpenAPI Schema](https://germankbr.github.io/signal-protocol/api/openapi.json) | [AI Context](https://germankbr.github.io/signal-protocol/llms.txt)

## What It Provides (v4.0 — AI-Native K-SIGL + Real-Time Paywall Ready)

- **K-SIGL v1.0 (`Korean Signal Intelligence Grammar for LLMs`)**: Ultra-compact symbolic AI wire language (`/api/v1/agent-stream.sigl`, spec at `/sigl-spec.txt`) compressing 200+ coins, liquidity tiers, traps, FX, and trends by **~97% fewer tokens** (~500–1,000 tokens vs ~35,000 tokens of JSON).
- **Liquidity & Gaduri Trap-Filtered Arbitrage Engine**: Real 24h Upbit KRW & Binance USDT volume tiers (`T1`/`T2`/`T3`), dynamic tier slippage, official Upbit `market_event.warning` (투자유의종목) & `caution` flags, and automated wallet-lock (`TRAP_LOCK`) protection.
- **Volume-Weighted Kimchi Premium (VW-KIMP) & K-Heat Index (0–100)**: Macro Korean retail sentiment regime (`OVERHEATED_KIMCHI`, `MILD_KIMCHI`, `NEUTRAL`, `KIMCHI_DISCOUNT`).
- **20-Minute Free GitHub Actions + 30-Second Real-Time Cloudflare Worker Paywall (`cloudflare-worker/`)**: Ready-to-deploy $0/mo Cloudflare Workers Free Plan gateway with strict `X-RapidAPI-Proxy-Secret` paywall (HTTP `402` + live teaser for direct bypassers) and built-in permanent Streamable HTTP MCP server (`POST /mcp`).
- **Korean search trends & KRW FX rates**: South Korea Google Trends topics and 10-currency KRW FX rates.

## RapidAPI Plans

| Plan | Price | Monthly Quota | Recommended For |
| --- | --- | --- | --- |
| **BASIC** | `$0.00 / mo` | 100 requests (Hard Limit) | Quick testing & evaluation |
| **PRO** | `$9.99 / mo` | 15,000 requests (Hard Limit) | Hourly bots & AI agents (Pickle, Meta Muse, Claude, ChatGPT) |
| **ULTRA** | `$29.90 / mo` | 500,000 requests (Hard Limit) | Production dashboards & commercial apps |
| **MEGA** | `$99.00 / mo` | 2,000,000 requests (Hard Limit) | Enterprise & multi-agent fleets |

Subscribe at [RapidAPI Pricing](https://rapidapi.com/GERMANKBR/api/korean-trends-api1/pricing).

## RapidAPI Usage

```bash
curl --request GET \
  --url https://korean-trends-api1.p.rapidapi.com/api/v1/arbitrage-signals.json \
  --header 'x-rapidapi-host: korean-trends-api1.p.rapidapi.com' \
  --header 'x-rapidapi-key: YOUR_RAPIDAPI_KEY'
```

## Endpoints (via RapidAPI Paid Gateway)

| Endpoint | Description | Access |
| --- | --- | --- |
| `/api/v1/agent-stream.sigl` | **K-SIGL v1.0** AI-native symbolic market stream (97% fewer tokens) | RapidAPI Key |
| `/api/v1/teaser.sigl` | Free K-SIGL v1.0 preview (Top 3 Tradable + Top 3 Blocked Traps) | Public Free |
| `/api/v1/arbitrage-signals.json` | Liquidity-tiered, Upbit-warning & gaduri trap-filtered Net ROI signals | RapidAPI Key |
| `/api/v1/premium-all.json` | Full 200+ coin Kimchi Premium + 24h volume + Upbit cautions | RapidAPI Key |
| `/api/v1/crypto.json` | Top Kimchi Premium summary between Upbit and Binance | RapidAPI Key |
| `/api/v1/trends.json` | Korean search trend topics, traffic labels, and related news | RapidAPI Key |
| `/api/v1/rates.json` | KRW exchange rates against major currencies | RapidAPI Key |
| `/api/v1/meta.json` | API metadata and source status | RapidAPI Key |

## Example: Kimchi Premium

```json
{
  "status": "ok",
  "endpoint": "/api/v1/crypto.json",
  "data": {
    "usd_krw_rate": 1497.01,
    "average_premium_percentage": -0.75,
    "assets": [
      {
        "symbol": "BTC",
        "upbit_price_krw": 114209000,
        "binance_price_usdt": 76878.24,
        "binance_price_krw_converted": 115087494,
        "premium_krw": -878494,
        "premium_percentage": -0.76,
        "direction": "kimchi_discount"
      }
    ]
  }
}
```

## Architecture

This repository uses a low-maintenance static API architecture:

- Collection: GitHub Actions runs `scripts/collect-data.js` every hour.
- Discovery: `scripts/publish-discovery.js` regenerates `llms.txt`, feeds, sitemap, and AI manifests from the latest snapshot.
- Notification: `scripts/ping-discovery.js` notifies IndexNow-compatible search engines when committed data changes.
- Storage: generated JSON is committed under `docs/api/v1/`.
- Delivery: GitHub Pages serves the public origin.
- Monetization: RapidAPI handles API keys, billing, rate limits, and plan enforcement.

## Automatic Distribution

The repo now ships no-touch discovery surfaces that are updated by GitHub Actions, so the project can be found without manual posting or RapidAPI dashboard edits:

| Surface | URL | Purpose |
| --- | --- | --- |
| LLM context | [`/llms.txt`](https://germankbr.github.io/signal-protocol/llms.txt) | Compact AI-readable product summary and endpoint links |
| Full LLM context | [`/llms-full.txt`](https://germankbr.github.io/signal-protocol/llms-full.txt) | Expanded snapshot for AI agents and research tools |
| API catalog | [`/api/catalog.json`](https://germankbr.github.io/signal-protocol/api/catalog.json) | Machine-readable product, endpoint, feed, and use-case metadata |
| JSON Feed | [`/feed.json`](https://germankbr.github.io/signal-protocol/feed.json) | Feed-reader and automation friendly updates |
| RSS | [`/feed.xml`](https://germankbr.github.io/signal-protocol/feed.xml) | Standard crawler/feed discovery |
| Atom | [`/atom.xml`](https://germankbr.github.io/signal-protocol/atom.xml) | Standard crawler/feed discovery |
| AI manifest | [`/.well-known/ai-manifest.json`](https://germankbr.github.io/signal-protocol/.well-known/ai-manifest.json) | Well-known metadata for agents and crawlers |

This improves passive discovery. It does not guarantee traffic or sales by itself; conversion still depends on demand, pricing, and whether developers choose the RapidAPI listing for keyed access.

## Data Sources

- Google Trends RSS for South Korea search topics.
- Open ER API for foreign exchange rates.
- Upbit public ticker for KRW crypto prices.
- Binance public ticker for offshore USDT crypto prices.

## Repository Scope

The repository is now scoped to the Korean Market & Crypto Trends API only. The active codebase and Pages surface contain only the RapidAPI product, collector, schema, and generated JSON feeds.

## Disclaimer

The API is provided for informational and developer use. It is not financial advice, trading advice, or a guarantee of exchange execution conditions.
