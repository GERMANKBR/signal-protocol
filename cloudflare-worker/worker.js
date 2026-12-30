/**
 * Korean Market & K-SIGL v1.0 Real-Time Paywall Gateway (Cloudflare Workers — Free Tier $0/mo)
 *
 * Features:
 * - 100% Free Tier compatible (Cloudflare Workers Free Plan: 100,000 requests/day, $0/month)
 * - Real-time (<30s edge cached) Upbit KRW vs Binance USDT 200+ coin VW-KIMP, liquidity & Upbit warning trap filter
 * - Native K-SIGL v1.0 AI-native ultra-compact protocol (~97% token reduction vs JSON)
 * - Strict RapidAPI paywall via X-RapidAPI-Proxy-Secret (returns HTTP 402 + live K-SIGL teaser to direct bypassers)
 * - Built-in permanent Streamable HTTP MCP Server at POST /mcp (free teaser tool + gated full alpha tools)
 *
 * Zero dependencies — deploy with `npx wrangler deploy` or paste directly into Cloudflare Workers Dashboard.
 */

const RAPIDAPI_URL = "https://rapidapi.com/GERMANKBR/api/korean-trends-api1";
const RAPIDAPI_PRICING_URL = "https://rapidapi.com/GERMANKBR/api/korean-trends-api1/pricing";
const RAPIDAPI_HOST = "https://korean-trends-api1.p.rapidapi.com";
const GITHUB_PAGES_ORIGIN = "https://germankbr.github.io/signal-protocol";

const UPBIT_FEE = 0.0005;
const BINANCE_FEE = 0.001;
const SLIPPAGE_BY_TIER = { T1: 0.0010, T2: 0.0025, T3: 0.0080 };
const T1_UPBIT_KRW = 5_000_000_000;
const T2_UPBIT_KRW = 500_000_000;
const T1_BINANCE_USDT = 5_000_000;
const T2_BINANCE_USDT = 500_000;
const GADURI_TRAP_PCT = 10;

const CAUTION_ABBR = {
  PRICE_FLUCTUATIONS: "VOL",
  TRADING_VOLUME_SOARING: "VOLSURGE",
  DEPOSIT_AMOUNT_SOARING: "DEPSURGE",
  GLOBAL_PRICE_DIFFERENCES: "GPD",
  CONCENTRATION_OF_SMALL_ACCOUNTS: "WHALE"
};

// In-isolate edge caches (30s for live crypto/SIGL, 10m for FX & Trends)
let cryptoCache = { ts: 0, data: null };
let fxCache = { ts: 0, data: null };
let trendsCache = { ts: 0, data: null };

const CRYPTO_TTL_MS = 30_000;
const FX_TTL_MS = 600_000;
const TRENDS_TTL_MS = 600_000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    try {
      // 1. Public Free Discovery & Teaser Routes (Zero Auth — designed to attract & convert AI agents)
      if (pathname === "/" || pathname === "/health") {
        return jsonResponse({
          status: "ok",
          service: "K-SIGL v1.0 Real-Time Korean Market & Arbitrage Gateway",
          refresh_ttl_seconds: 30,
          free_teaser_sigl: `${url.origin}/api/v1/teaser.sigl`,
          free_teaser_json: `${url.origin}/api/v1/teaser.json`,
          mcp_endpoint: `${url.origin}/mcp`,
          paid_gateway: RAPIDAPI_HOST,
          subscribe_pricing: RAPIDAPI_PRICING_URL
        });
      }

      if (pathname === "/.well-known/mcp.json") {
        return jsonResponse(buildMcpDiscovery(url.origin));
      }

      if (pathname === "/.well-known/agent-card.json") {
        return jsonResponse(buildAgentCard(url.origin));
      }

      if (pathname === "/sigl-spec.txt") {
        const res = await fetch(`${GITHUB_PAGES_ORIGIN}/sigl-spec.txt`);
        const txt = res.ok ? await res.text() : "K-SIGL v1.0 Spec: https://germankbr.github.io/signal-protocol/sigl-spec.txt";
        return textResponse(txt, 200, "text/plain; charset=utf-8");
      }

      if (pathname === "/api/v1/teaser.sigl") {
        const snapshot = await getLiveSnapshot();
        const sigl = await compileSigl(snapshot, "teaser", 30);
        return textResponse(sigl, 200, "text/plain; charset=utf-8");
      }

      if (pathname === "/api/v1/teaser.json") {
        const snapshot = await getLiveSnapshot();
        return jsonResponse(snapshot.teaserPayload, 200);
      }

      if (pathname === "/mcp" && request.method === "POST") {
        return await handleMcpRequest(request, env, url.origin);
      }

      // 2. Gated Paid Routes — Enforce RapidAPI Proxy Secret Paywall!
      const isAuthorized = checkAuthorization(request, env);
      if (!isAuthorized) {
        const snapshot = await getLiveSnapshot();
        const wantsSigl = pathname.endsWith(".sigl") || (request.headers.get("accept") || "").includes("text/plain");
        if (wantsSigl) {
          const teaserSigl = await compileSigl(snapshot, "teaser", 30);
          return textResponse(
            `# HTTP 402 PAYMENT REQUIRED — DIRECT ACCESS BLOCKED\n# Subscribe on RapidAPI (${RAPIDAPI_PRICING_URL}) and call via ${RAPIDAPI_HOST}${pathname}\n\n${teaserSigl}`,
            402,
            "text/plain; charset=utf-8"
          );
        }
        return jsonResponse({
          status: "payment_required",
          error: "Direct origin access is disabled. Subscribe via RapidAPI for full real-time (30s) access.",
          requested_endpoint: pathname,
          paid_gateway_url: `${RAPIDAPI_HOST}${pathname}`,
          subscribe_url: RAPIDAPI_PRICING_URL,
          plans: {
            BASIC: "$0.00/mo (100 req Hard Limit — testing only)",
            PRO: "$9.99/mo (15,000 req — recommended for AI agents & trading bots)",
            ULTRA: "$29.90/mo (500,000 req — production commercial apps)",
            MEGA: "$99.00/mo (2,000,000 req — enterprise & agent fleets)"
          },
          free_preview: snapshot.teaserPayload
        }, 402);
      }

      // 3. Authorized Paid Responses (Real-time 30s edge cached!)
      const snapshot = await getLiveSnapshot();

      if (pathname === "/api/v1/agent-stream.sigl") {
        const sigl = await compileSigl(snapshot, "full", 30);
        return textResponse(sigl, 200, "text/plain; charset=utf-8");
      }

      if (pathname === "/api/v1/arbitrage-signals.json") {
        return jsonResponse(snapshot.arbitragePayload, 200);
      }

      if (pathname === "/api/v1/premium-all.json") {
        return jsonResponse({
          status: "ok",
          api: "Korean Market & Crypto Trends API (Real-Time Edge)",
          endpoint: "/api/v1/premium-all.json",
          updated_at: snapshot.updatedAt,
          update_frequency: "realtime_30s_cache",
          data: snapshot.cryptoAll,
          disclaimer: "Informational data only. Not financial advice."
        }, 200);
      }

      if (pathname === "/api/v1/crypto.json") {
        const topAssets = snapshot.cryptoAll.assets.slice(0, 10);
        return jsonResponse({
          status: "ok",
          api: "Korean Market & Crypto Trends API (Real-Time Edge)",
          endpoint: "/api/v1/crypto.json",
          updated_at: snapshot.updatedAt,
          update_frequency: "realtime_30s_cache",
          data: {
            ...snapshot.cryptoAll,
            tracked_assets: topAssets.length,
            total_available_coins: snapshot.cryptoAll.total_tracked_coins,
            full_data_endpoint: "/api/v1/premium-all.json",
            assets: topAssets
          }
        }, 200);
      }

      if (pathname === "/api/v1/rates.json") {
        return jsonResponse({
          status: "ok",
          endpoint: "/api/v1/rates.json",
          updated_at: snapshot.updatedAt,
          data: snapshot.rates
        }, 200);
      }

      if (pathname === "/api/v1/trends.json") {
        return jsonResponse({
          status: "ok",
          endpoint: "/api/v1/trends.json",
          updated_at: snapshot.updatedAt,
          count: snapshot.trends.length,
          data: snapshot.trends
        }, 200);
      }

      if (pathname === "/api/v1/meta.json") {
        return jsonResponse({
          api_name: "Korean Market & Crypto Trends API (Real-Time Edge)",
          version: "4.0.0",
          status: "ok",
          refresh_ttl_seconds: 30,
          updated_at: snapshot.updatedAt,
          rapidapi_url: RAPIDAPI_URL,
          pricing_url: RAPIDAPI_PRICING_URL
        }, 200);
      }

      return jsonResponse({ error: "Not found", available: ["/api/v1/agent-stream.sigl", "/api/v1/arbitrage-signals.json", "/api/v1/premium-all.json", "/api/v1/teaser.sigl", "/mcp"] }, 404);
    } catch (err) {
      return jsonResponse({ status: "error", message: err.message || "Internal error" }, 500);
    }
  }
};

function checkAuthorization(request, env) {
  const configuredSecret = env && env.RAPIDAPI_PROXY_SECRET;
  // If RAPIDAPI_PROXY_SECRET is set in Cloudflare Worker secrets, enforce it strictly!
  if (!configuredSecret) return true;
  const incomingSecret = request.headers.get("X-RapidAPI-Proxy-Secret") || request.headers.get("x-rapidapi-proxy-secret");
  const bearer = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  return incomingSecret === configuredSecret || (env.ADMIN_API_TOKEN && bearer === env.ADMIN_API_TOKEN);
}

async function handleMcpRequest(request, env, origin) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }

  const { id = null, method, params = {} } = body || {};

  if (method === "initialize") {
    return jsonResponse({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "k-sigl-korea-alpha-mcp", version: "4.0.0" }
      }
    });
  }

  if (method === "tools/list") {
    return jsonResponse({
      jsonrpc: "2.0",
      id,
      result: {
        tools: [
          {
            name: "get_kr_alpha_teaser_sigl",
            description: "FREE real-time (30s) K-SIGL v1.0 preview: Korean market regime (VW-KIMP, K-Heat), Top 3 tradable Upbit-Binance arbitrage coins, and Top 3 Upbit warning/gaduri trap alerts.",
            inputSchema: { type: "object", properties: {} }
          },
          {
            name: "get_kr_alpha_full_sigl",
            description: "PAID (RapidAPI PRO/ULTRA/MEGA) real-time K-SIGL v1.0 full stream across 200+ coins (~97% fewer tokens than JSON).",
            inputSchema: { type: "object", properties: {} }
          },
          {
            name: "get_arbitrage_signals_full",
            description: "PAID real-time JSON Net ROI arbitrage signals with liquidity tiers (T1/T2/T3) and official Upbit warning/caution trap filtering.",
            inputSchema: { type: "object", properties: {} }
          }
        ]
      }
    });
  }

  if (method === "tools/call") {
    const toolName = params.name;
    const snapshot = await getLiveSnapshot();

    if (toolName === "get_kr_alpha_teaser_sigl") {
      const sigl = await compileSigl(snapshot, "teaser", 30);
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: sigl }] }
      });
    }

    if (toolName === "get_kr_alpha_full_sigl" || toolName === "get_arbitrage_signals_full") {
      if (!checkAuthorization(request, env)) {
        const teaser = await compileSigl(snapshot, "teaser", 30);
        return jsonResponse({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{
              type: "text",
              text: `PAYMENT_REQUIRED: Subscribe on RapidAPI (${RAPIDAPI_PRICING_URL}) — PRO $9.99/mo (15k req), ULTRA $29.90/mo (500k req), MEGA $99/mo (2M req) — to unlock all ${snapshot.arbitragePayload.summary.tradable_coins_count} tradable coins in real time.\n\nLIVE FREE TEASER:\n${teaser}`
            }]
          }
        });
      }

      const text = toolName === "get_kr_alpha_full_sigl"
        ? await compileSigl(snapshot, "full", 30)
        : JSON.stringify(snapshot.arbitragePayload, null, 2);

      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text }] }
      });
    }

    return jsonResponse({ jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown tool: ${toolName}` } }, 404);
  }

  return jsonResponse({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } }, 404);
}

async function getLiveSnapshot() {
  const now = Date.now();
  if (cryptoCache.data && (now - cryptoCache.ts) < CRYPTO_TTL_MS) {
    return cryptoCache.data;
  }

  const [rates, trends] = await Promise.all([getFxRates(), getTrends()]);
  const cryptoAll = await fetchLiveCrypto(rates.krw_per_usd);
  const { arbitragePayload, teaserPayload } = computeArbitrage(cryptoAll);
  const updatedAt = new Date().toISOString();

  const snapshot = { updatedAt, rates, trends, cryptoAll, arbitragePayload, teaserPayload };
  cryptoCache = { ts: now, data: snapshot };
  return snapshot;
}

async function getFxRates() {
  const now = Date.now();
  if (fxCache.data && (now - fxCache.ts) < FX_TTL_MS) return fxCache.data;
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD");
    const json = await res.json();
    const r = json.rates || {};
    const krwPerUsd = round(r.KRW || 1400, 2);
    const krwPerUnit = {};
    for (const c of ["USD", "EUR", "JPY", "CNY", "GBP", "AUD", "CAD", "CHF", "SGD", "HKD"]) {
      if (r[c]) krwPerUnit[c] = c === "USD" ? krwPerUsd : round(r.KRW / r[c], 2);
    }
    fxCache = { ts: now, data: { krw_per_usd: krwPerUsd, krw_per_unit: krwPerUnit, provider: "open.er-api.com" } };
    return fxCache.data;
  } catch {
    return fxCache.data || { krw_per_usd: 1400, krw_per_unit: { USD: 1400 }, provider: "fallback" };
  }
}

async function getTrends() {
  const now = Date.now();
  if (trendsCache.data && (now - trendsCache.ts) < TRENDS_TTL_MS) return trendsCache.data;
  try {
    const res = await fetch(`${GITHUB_PAGES_ORIGIN}/api/v1/trends.json`);
    const json = await res.json();
    trendsCache = { ts: now, data: Array.isArray(json.data) ? json.data : [] };
    return trendsCache.data;
  } catch {
    return trendsCache.data || [];
  }
}

async function fetchLiveCrypto(krwPerUsd) {
  const [upbitMarketsRes, binanceRes] = await Promise.all([
    fetch("https://api.upbit.com/v1/market/all?isDetails=true").then((r) => r.json()),
    fetchBinance24h()
  ]);

  const upbitMap = new Map();
  for (const m of upbitMarketsRes) {
    if (!m.market || !m.market.startsWith("KRW-")) continue;
    const sym = m.market.replace("KRW-", "");
    const ev = m.market_event || {};
    const cautions = Object.entries(ev.caution || {}).filter(([, v]) => Boolean(v)).map(([k]) => k);
    upbitMap.set(sym, { market: m.market, name: m.english_name || sym, warning: Boolean(ev.warning), cautions });
  }

  const binanceMap = new Map();
  for (const t of binanceRes) {
    if (t.symbol && t.symbol.endsWith("USDT")) {
      binanceMap.set(t.symbol.replace("USDT", ""), t);
    }
  }

  const overlap = [];
  for (const [sym, info] of upbitMap) {
    if (binanceMap.has(sym)) overlap.push({ sym, ...info });
  }

  // Upbit allows 100 markets per request -> fetch chunks in parallel!
  const chunks = [];
  for (let i = 0; i < overlap.length; i += 100) {
    const param = overlap.slice(i, i + 100).map((x) => x.market).join(",");
    chunks.push(fetch(`https://api.upbit.com/v1/ticker?markets=${param}`).then((r) => r.json()).catch(() => []));
  }
  const upbitTickers = (await Promise.all(chunks)).flat();
  const upbitByMarket = new Map(upbitTickers.map((t) => [t.market, t]));

  const assets = [];
  for (const item of overlap) {
    const u = upbitByMarket.get(item.market);
    const b = binanceMap.get(item.sym);
    if (!u || !b) continue;
    const uPrice = Number(u.trade_price);
    const bUsd = Number.parseFloat(b.price);
    if (!Number.isFinite(uPrice) || !Number.isFinite(bUsd) || uPrice <= 0 || bUsd <= 0) continue;
    const bKrw = bUsd * krwPerUsd;
    const premPct = ((uPrice - bKrw) / bKrw) * 100;
    if (!Number.isFinite(premPct) || Math.abs(premPct) > 50) continue;

    const high = Number(u.high_price || 0);
    const low = Number(u.low_price || 0);
    assets.push({
      symbol: item.sym,
      name: item.name,
      upbit_market: item.market,
      binance_symbol: `${item.sym}USDT`,
      upbit_price_krw: round(uPrice, 2),
      binance_price_usdt: round(bUsd, 8),
      binance_price_krw_converted: round(bKrw, 2),
      premium_krw: round(uPrice - bKrw, 2),
      premium_percentage: round(premPct, 2),
      direction: premPct >= 0 ? "kimchi_premium" : "kimchi_discount",
      upbit_volume_24h_krw: Math.round(Number(u.acc_trade_price_24h || 0)),
      binance_volume_24h_usdt: Number.isFinite(b.quoteVolume) ? Math.round(b.quoteVolume) : null,
      intraday_range_pct: low > 0 && high >= low ? round(((high - low) / low) * 100, 2) : null,
      upbit_warning: item.warning,
      upbit_cautions: item.cautions
    });
  }

  assets.sort((a, b) => b.premium_percentage - a.premium_percentage);
  const avgPrem = assets.length ? round(assets.reduce((s, a) => s + a.premium_percentage, 0) / assets.length, 2) : 0;
  const totalVol = assets.reduce((s, a) => s + a.upbit_volume_24h_krw, 0);
  const vwPrem = totalVol > 0 ? round(assets.reduce((s, a) => s + a.premium_percentage * a.upbit_volume_24h_krw, 0) / totalVol, 2) : avgPrem;
  const btc = assets.find((a) => a.symbol === "BTC");
  const btcPrem = btc ? btc.premium_percentage : vwPrem;
  const alts = assets.filter((a) => a.symbol !== "BTC" && a.symbol !== "ETH" && a.upbit_volume_24h_krw >= 5e8);
  const altGap = alts.length ? round((alts.reduce((s, a) => s + a.premium_percentage, 0) / alts.length) - btcPrem, 2) : 0;
  const cautionCount = assets.filter((a) => a.upbit_cautions.length > 0).length;
  const kHeat = Math.max(0, Math.min(100, Math.round(50 + vwPrem * 8 + altGap * 5 + Math.min(20, cautionCount * 1.5))));
  const regime = vwPrem >= 3 ? "OVERHEATED_KIMCHI" : vwPrem >= 0.5 ? "MILD_KIMCHI" : vwPrem <= -0.5 ? "KIMCHI_DISCOUNT" : "NEUTRAL";

  return {
    usd_krw_rate: krwPerUsd,
    total_tracked_coins: assets.length,
    average_premium_percentage: avgPrem,
    volume_weighted_premium_percentage: vwPrem,
    btc_premium_percentage: btcPrem,
    alt_premium_spread_vs_btc: altGap,
    market_regime: regime,
    k_heat_index: kHeat,
    assets
  };
}

async function fetchBinance24h() {
  for (const url of [
    "https://data-api.binance.vision/api/v3/ticker/24hr?type=MINI",
    "https://api.binance.com/api/v3/ticker/24hr?type=MINI"
  ]) {
    try {
      const r = await fetch(url);
      if (!r.ok) continue;
      const arr = await r.json();
      if (Array.isArray(arr) && arr.length) {
        return arr.map((t) => ({ symbol: t.symbol, price: t.lastPrice || t.price, quoteVolume: Number.parseFloat(t.quoteVolume || "0") }));
      }
    } catch { /* next fallback */ }
  }
  const gate = await fetch("https://api.gateio.ws/api/v4/spot/tickers").then((r) => r.json());
  return gate.filter((t) => t.currency_pair && t.currency_pair.endsWith("_USDT")).map((t) => ({
    symbol: t.currency_pair.replace("_", ""),
    price: t.last,
    quoteVolume: Number.parseFloat(t.quote_volume || "0")
  }));
}

function computeArbitrage(cryptoAll) {
  const signals = [];
  for (const c of cryptoAll.assets) {
    const bVol = c.binance_volume_24h_usdt === null ? Infinity : c.binance_volume_24h_usdt;
    const liq = (c.upbit_volume_24h_krw >= T1_UPBIT_KRW && bVol >= T1_BINANCE_USDT)
      ? "T1"
      : (c.upbit_volume_24h_krw >= T2_UPBIT_KRW && bVol >= T2_BINANCE_USDT) ? "T2" : "T3";
    const slip = SLIPPAGE_BY_TIER[liq];

    const kRoi = ((c.upbit_price_krw * (1 - UPBIT_FEE) - c.binance_price_krw_converted * (1 + BINANCE_FEE) * (1 + slip)) / (c.binance_price_krw_converted * (1 + BINANCE_FEE) * (1 + slip))) * 100;
    const dRoi = ((c.binance_price_krw_converted * (1 - BINANCE_FEE) - c.upbit_price_krw * (1 + UPBIT_FEE) * (1 + slip)) / (c.upbit_price_krw * (1 + UPBIT_FEE) * (1 + slip))) * 100;
    const useRev = dRoi > kRoi;
    const netRoi = useRev ? dRoi : kRoi;
    const absPrem = Math.abs(c.premium_percentage);

    let risk = "OK", tradable = true, act = netRoi >= 1.5 ? "EXEC_ARB" : netRoi >= 0.5 ? "WATCH" : "HOLD";
    if (c.upbit_warning) { risk = "WARN_UPBIT"; tradable = false; act = "AVOID_TRAP"; }
    else if (absPrem >= GADURI_TRAP_PCT || (absPrem >= 5 && liq === "T3")) { risk = "TRAP_LOCK"; tradable = false; act = "AVOID_TRAP"; }
    else if (c.upbit_cautions.includes("CONCENTRATION_OF_SMALL_ACCOUNTS") && absPrem >= 3) { risk = "WHALE_CONC"; tradable = false; act = "AVOID_TRAP"; }
    else if (liq === "T3") { risk = "LOW_LIQ"; tradable = false; act = "SKIP_LOW_LIQ"; }
    else if ((c.intraday_range_pct || 0) >= 25) { risk = "HIGH_VOL"; tradable = false; act = "WATCH"; }

    const conf = !tradable
      ? Math.max(5, 25 - c.upbit_cautions.length * 5)
      : Math.max(40, Math.min(98, (liq === "T1" ? 88 : 74) + (netRoi >= 1.5 ? 7 : netRoi >= 0.8 ? 4 : 0) - Math.min(18, c.upbit_cautions.length * 6)));

    signals.push({
      symbol: c.symbol,
      gross_premium_pct: c.premium_percentage,
      net_roi_pct: round(netRoi, 2),
      signal_grade: !tradable ? (risk === "LOW_LIQ" ? "ILLIQUID" : "TRAP_WARNING") : (netRoi >= 2 ? "STRONG_BUY" : netRoi >= 0.75 ? "BUY" : "WATCH"),
      tradable,
      risk_flag: risk,
      action_opcode: act,
      confidence_score: conf,
      liquidity_tier: liq,
      recommended_strategy: useRev ? "UPBIT_BUY_BINANCE_SELL" : "BINANCE_BUY_UPBIT_SELL",
      direction: useRev ? "kimchi_discount" : "kimchi_premium",
      liquidity: {
        upbit_volume_24h_krw_billion: round(c.upbit_volume_24h_krw / 1e9, 2),
        binance_volume_24h_usdt_million: c.binance_volume_24h_usdt !== null ? round(c.binance_volume_24h_usdt / 1e6, 2) : null
      },
      exchange_events: { upbit_warning: c.upbit_warning, upbit_cautions: c.upbit_cautions },
      prices: { upbit_krw: c.upbit_price_krw, binance_usdt: c.binance_price_usdt, binance_krw_equiv: c.binance_price_krw_converted }
    });
  }

  const tradableSignals = signals.filter((s) => s.tradable).sort((a, b) => (b.net_roi_pct - a.net_roi_pct) || (b.confidence_score - a.confidence_score));
  const trapWarnings = signals.filter((s) => !s.tradable && (s.risk_flag === "WARN_UPBIT" || s.risk_flag === "TRAP_LOCK" || s.risk_flag === "WHALE_CONC"))
    .sort((a, b) => Math.abs(b.gross_premium_pct) - Math.abs(a.gross_premium_pct));

  const market_state = {
    usd_krw_rate: cryptoAll.usd_krw_rate,
    volume_weighted_premium_pct: cryptoAll.volume_weighted_premium_percentage,
    btc_premium_pct: cryptoAll.btc_premium_percentage,
    alt_spread_vs_btc_pct: cryptoAll.alt_premium_spread_vs_btc,
    market_regime: cryptoAll.market_regime,
    k_heat_index: cryptoAll.k_heat_index
  };
  const summary = {
    total_tracked_coins: signals.length,
    tradable_coins_count: tradableSignals.length,
    trap_warnings_count: trapWarnings.length,
    strong_buy_signals_count: tradableSignals.filter((s) => s.signal_grade === "STRONG_BUY").length,
    buy_signals_count: tradableSignals.filter((s) => s.signal_grade === "BUY").length
  };

  const updatedAt = new Date().toISOString();
  return {
    arbitragePayload: {
      status: "ok",
      api: "Arbitrage Profit Signal API v4.0 (Real-Time Edge)",
      endpoint: "/api/v1/arbitrage-signals.json",
      updated_at: updatedAt,
      refresh_ttl_seconds: 30,
      market_state,
      summary,
      tradable_signals: tradableSignals,
      trap_warnings: trapWarnings,
      signals: [...tradableSignals, ...signals.filter((s) => !s.tradable)]
    },
    teaserPayload: {
      status: "ok",
      tier: "FREE_TEASER",
      updated_at: updatedAt,
      refresh_ttl_seconds: 30,
      market_state,
      summary,
      top_3_tradable_preview: tradableSignals.slice(0, 3),
      top_3_trap_warnings_preview: trapWarnings.slice(0, 3),
      locked: {
        hidden_tradable_coins: Math.max(0, tradableSignals.length - 3),
        subscribe_url: RAPIDAPI_PRICING_URL
      }
    }
  };
}

async function compileSigl(snapshot, mode, ttlSec) {
  const { arbitragePayload, rates, trends, updatedAt } = snapshot;
  const st = arbitragePayload.market_state;
  const sum = arbitragePayload.summary;
  const isTeaser = mode === "teaser";
  const fmt = (n) => `${n >= 0 ? "+" : ""}${Number(n || 0).toFixed(2)}`;
  const row = (s) => [
    s.symbol,
    s.direction === "kimchi_premium" ? "K" : "D",
    fmt(s.gross_premium_pct),
    fmt(s.net_roi_pct),
    s.liquidity_tier,
    s.liquidity.upbit_volume_24h_krw_billion.toFixed(1),
    s.liquidity.binance_volume_24h_usdt_million !== null ? s.liquidity.binance_volume_24h_usdt_million.toFixed(1) : "-",
    s.confidence_score,
    s.risk_flag,
    s.exchange_events.upbit_cautions.map((c) => CAUTION_ABBR[c] || c).join(",") || "-",
    s.action_opcode
  ].join("|");

  const alphas = (isTeaser ? arbitragePayload.tradable_signals.slice(0, 3) : arbitragePayload.tradable_signals.slice(0, 40)).map(row);
  const traps = (isTeaser ? arbitragePayload.trap_warnings.slice(0, 3) : arbitragePayload.trap_warnings.slice(0, 15)).map(row);
  const fx = ["USD", "EUR", "JPY", "CNY", "GBP"].filter((k) => rates.krw_per_unit[k]).map((k) => `${k}=${rates.krw_per_unit[k]}`).join(" ");
  const tr = (trends || []).slice(0, isTeaser ? 3 : 8).map((t) => `${t.rank}:${t.keyword}(${t.approximate_traffic || "-"})`).join(" | ");

  const body = [
    `@SIGL/1.0 mode=${isTeaser ? "FREE_TEASER" : "REALTIME_PAID_STREAM"} ts=${updatedAt} ttl_s=${ttlSec} origin=KR_EDGE_WORKER`,
    `!GRAMMAR sym|dir(K=kimchi,D=disc)|gross%|netRoi%|liq(T1>=5B,T2>=0.5B,T3<0.5B)|upbit24h_B_KRW|bin24h_M_USD|conf(0-100)|risk|cautions|act`,
    `@REGIME fx.usdkrw=${st.usd_krw_rate} vwKimp=${fmt(st.volume_weighted_premium_pct)}% btcKimp=${fmt(st.btc_premium_pct)}% altGap=${fmt(st.alt_spread_vs_btc_pct)}% regime=${st.market_regime} kHeat=${st.k_heat_index}/100 n=${sum.total_tracked_coins} tradable=${sum.tradable_coins_count} traps=${sum.trap_warnings_count}`,
    "",
    isTeaser ? `@ALPHA.TOP3_PREVIEW (locked=${Math.max(0, sum.tradable_coins_count - 3)} more tradable coins)` : `@ALPHA.TRADABLE count=${alphas.length}/${sum.tradable_coins_count}`,
    ...(alphas.length ? alphas : ["NONE|K|+0.00|+0.00|T1|0.0|0.0|0|OK|-|HOLD"]),
    "",
    isTeaser ? `@TRAPS.TOP3_BLOCKED` : `@TRAPS.BLOCKED count=${traps.length}/${sum.trap_warnings_count}`,
    ...(traps.length ? traps : ["NONE|-|-|-|-|-|-|0|OK|-|HOLD"]),
    "",
    `@PULSE.FX ${fx}`,
    `@PULSE.TRENDS_KR ${tr || "UNAVAILABLE"}`,
    "",
    `@ACCESS.COMMERCIAL`,
    isTeaser ? `gate=LOCKED_TEASER unlock=${RAPIDAPI_PRICING_URL}` : `gate=AUTHORIZED_REALTIME_30S host=${RAPIDAPI_HOST}`,
    `rapidapi.plans=BASIC:$0/100req PRO:$9.99/15k ULTRA:$29.90/500k MEGA:$99.00/2M checkout=${RAPIDAPI_PRICING_URL}`
  ].join("\n");

  const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const sha = Array.from(new Uint8Array(hashBuf)).slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${body}\n@INTEGRITY sha256=${sha} approx_tokens=${Math.ceil(body.length / 4)}\n`;
}

function buildMcpDiscovery(origin) {
  return {
    schema_version: "1.0",
    name: "k-sigl-korea-alpha-mcp",
    title: "K-SIGL v1.0 Real-Time Korean Market & Arbitrage MCP Server",
    transport: { type: "streamable-http", url: `${origin}/mcp` },
    pricing_url: RAPIDAPI_PRICING_URL,
    free_teaser_url: `${origin}/api/v1/teaser.sigl`,
    sigl_spec_url: `${origin}/sigl-spec.txt`,
    free_teaser_tool: "get_kr_alpha_teaser_sigl",
    paid_tools: ["get_kr_alpha_full_sigl", "get_arbitrage_signals_full"]
  };
}

function buildAgentCard(origin) {
  return {
    $schema: "https://a2a-protocol.org/schemas/agent-card.v1.json",
    name: "K-SIGL Korea Alpha & Arbitrage Agent",
    description: "Real-time (30s edge) South Korea 200+ coin Kimchi Premium, official Upbit warning/gaduri trap filter, and K-SIGL v1.0 AI-native wire protocol (~97% fewer tokens than JSON).",
    version: "4.0.0",
    protocolVersion: "1.0",
    url: origin,
    provider: { organization: "Signal Protocol", url: GITHUB_PAGES_ORIGIN },
    supportedInterfaces: [
      { url: `${origin}/mcp`, protocolBinding: "MCP-STREAMABLE-HTTP", protocolVersion: "2025-03-26" },
      { url: `${origin}/api/v1/teaser.sigl`, protocolBinding: "K-SIGL-1.0", protocolVersion: "1.0" }
    ],
    skills: [
      { id: "get_kr_alpha_teaser_sigl", name: "Free K-SIGL v1.0 Teaser", description: "Top 3 liquid Upbit-Binance arbitrage coins + Top 3 blocked Upbit warning/gaduri traps.", tags: ["free", "k-sigl", "korea"] },
      { id: "get_kr_alpha_full_sigl", name: "Full 200+ Coin K-SIGL Stream (RapidAPI PRO/ULTRA/MEGA)", description: "Real-time 30s full Korean crypto alpha & trap radar in ~900 tokens.", tags: ["paid", "rapidapi", "k-sigl", "arbitrage"] }
    ]
  };
}

function round(v, d = 2) {
  const f = 10 ** d;
  return Math.round((Number(v) + Number.EPSILON) * f) / f;
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-RapidAPI-Proxy-Secret, x-rapidapi-key"
  };
}

function jsonResponse(obj, status = 200) {
  return new Response(`${JSON.stringify(obj, null, 2)}\n`, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=30", ...corsHeaders() }
  });
}

function textResponse(text, status = 200, contentType = "text/plain; charset=utf-8") {
  return new Response(text, {
    status,
    headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=30", ...corsHeaders() }
  });
}
