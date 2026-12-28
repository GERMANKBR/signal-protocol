/**
 * Korean Market & Crypto Trends API data collector.
 *
 * Runs hourly in GitHub Actions and writes static JSON responses to docs/api/v1.
 * RapidAPI is the commercial gateway in front of the GitHub Pages origin.
 *
 * v3.0 — Multi-Coin Dynamic Discovery Engine
 * Automatically discovers all overlapping coins between Upbit KRW and Binance USDT
 * markets and calculates Kimchi Premium for each.
 */

const fs = require("fs");
const path = require("path");
const { calculateArbitrageSignals } = require("./calculate-arbitrage");
const { buildSiglArtifacts } = require("./build-sigl");

const API_DIR = path.join(__dirname, "..", "docs", "api", "v1");
const SITE_URL = "https://germankbr.github.io/signal-protocol";
const RAPIDAPI_URL = "https://rapidapi.com/GERMANKBR/api/korean-trends-api1";
const REQUEST_TIMEOUT_MS = 15000;

// Top 10 coins for backward-compatible crypto.json summary
const TOP_SUMMARY_COUNT = 10;

const TREND_LIMIT = Number.parseInt(process.env.TREND_LIMIT || "20", 10);

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        "User-Agent": "KoreanMarketAPI/2.1 (+https://github.com/GERMANKBR/signal-protocol)",
        "Accept": "application/json, application/xml, text/xml, */*",
        ...(options.headers || {})
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} for ${url}`);
    }

    return response;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchJson(url, options) {
  const response = await fetchWithTimeout(url, options);
  return response.json();
}

async function fetchText(url, options) {
  const response = await fetchWithTimeout(url, options);
  return response.text();
}

async function fetchGoogleTrendsKR() {
  const url = "https://trends.google.com/trending/rss?geo=KR";

  try {
    const xml = await fetchText(url, {
      headers: {
        "Accept": "application/rss+xml, application/xml, text/xml"
      }
    });

    return parseTrendsRss(xml).slice(0, TREND_LIMIT);
  } catch (error) {
    console.error(`Google Trends fetch failed: ${error.message}`);
    return [];
  }
}

function parseTrendsRss(xml) {
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let match;
  let rank = 1;

  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const keyword = extractTag(block, "title");

    if (!keyword) continue;

    const trafficLabel = extractTag(block, "ht:approx_traffic");
    const publishedAt = toIsoDate(extractTag(block, "pubDate"));

    items.push({
      rank: rank++,
      keyword,
      url: extractTag(block, "link") || null,
      published_at: publishedAt,
      approximate_traffic: trafficLabel,
      approximate_traffic_value: parseTraffic(trafficLabel),
      related_news: extractNewsItems(block)
    });
  }

  return items;
}

function extractNewsItems(xml) {
  const items = [];
  const newsRegex = /<ht:news_item>([\s\S]*?)<\/ht:news_item>/g;
  let match;

  while ((match = newsRegex.exec(xml)) !== null && items.length < 3) {
    const block = match[1];
    const title = extractTag(block, "ht:news_item_title");
    const url = extractTag(block, "ht:news_item_url");
    const source = extractTag(block, "ht:news_item_source");

    if (title || url) {
      items.push({
        title: title || null,
        url: url || null,
        source: source || null
      });
    }
  }

  return items;
}

function extractTag(xml, tag) {
  const regex = new RegExp(`<${escapeRegExp(tag)}[^>]*>([\\s\\S]*?)<\\/${escapeRegExp(tag)}>`, "i");
  const match = xml.match(regex);
  return match ? decodeXml(match[1]).trim() : null;
}

function decodeXml(value) {
  if (!value) return "";

  return value
    .replace(/^<!\[CDATA\[/, "")
    .replace(/\]\]>$/, "")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, num) => String.fromCodePoint(Number.parseInt(num, 10)))
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseTraffic(label) {
  if (!label) return null;
  const normalized = label.replace(/,/g, "").trim().toUpperCase();
  const match = normalized.match(/^([0-9.]+)\s*([KMB])?\+?$/);

  if (!match) return null;

  const value = Number.parseFloat(match[1]);
  const multiplier = { K: 1_000, M: 1_000_000, B: 1_000_000_000 }[match[2]] || 1;
  return Math.round(value * multiplier);
}

function toIsoDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function fetchExchangeRates() {
  try {
    const data = await fetchJson("https://open.er-api.com/v6/latest/USD");

    if (data.result !== "success" || !data.rates || !data.rates.KRW) {
      throw new Error("exchange-rate payload missing KRW rate");
    }

    const ratesPerUsd = data.rates;
    const krwPerUsd = round(ratesPerUsd.KRW, 2);
    const targetCurrencies = ["USD", "EUR", "JPY", "CNY", "GBP", "AUD", "CAD", "CHF", "SGD", "HKD"];
    const krwPerUnit = {};

    for (const currency of targetCurrencies) {
      if (!ratesPerUsd[currency]) continue;
      krwPerUnit[currency] = currency === "USD"
        ? krwPerUsd
        : round(ratesPerUsd.KRW / ratesPerUsd[currency], 2);
    }

    return {
      base: "KRW",
      quote_basis: "USD",
      krw_per_usd: krwPerUsd,
      krw_per_unit: krwPerUnit,
      source_updated_at: data.time_last_update_utc || null,
      next_source_update_at: data.time_next_update_utc || null,
      provider: "open.er-api.com"
    };
  } catch (error) {
    console.error(`Exchange rate fetch failed: ${error.message}`);
    return null;
  }
}

/**
 * Dynamic Coin Discovery Engine v3.0
 *
 * Discovers all overlapping coins between Upbit KRW markets and
 * Binance USDT markets at runtime, then calculates Kimchi Premium
 * for each discovered pair.
 */
async function discoverAssets() {
  console.log("Discovering tradable assets across exchanges...");

  // Step 1: Fetch all Upbit KRW markets with official market_event warning/caution flags
  const upbitMarketList = await fetchJson("https://api.upbit.com/v1/market/all?isDetails=true");
  const upbitKrwMarkets = upbitMarketList.filter((m) => m.market.startsWith("KRW-"));
  const upbitMap = new Map();
  for (const m of upbitKrwMarkets) {
    const symbol = m.market.replace("KRW-", "");
    const event = m.market_event || {};
    const caution = event.caution || {};
    const activeCautions = Object.entries(caution)
      .filter(([, flagged]) => Boolean(flagged))
      .map(([code]) => code);
    upbitMap.set(symbol, {
      market: m.market,
      english_name: m.english_name || symbol,
      korean_name: m.korean_name || null,
      upbit_warning: Boolean(event.warning),
      upbit_cautions: activeCautions
    });
  }
  console.log(`Upbit KRW markets found: ${upbitMap.size}`);

  // Step 2: Fetch all Binance 24h USDT tickers (single bulk call with volume & volatility)
  const binanceTickers = await fetchAllBinancePrices();
  const binanceUsdtSymbols = new Set();
  for (const ticker of binanceTickers) {
    if (ticker.symbol.endsWith("USDT")) {
      binanceUsdtSymbols.add(ticker.symbol.replace("USDT", ""));
    }
  }
  console.log(`Binance USDT pairs found: ${binanceUsdtSymbols.size}`);

  // Step 3: Compute intersection
  const discoveredAssets = [];
  for (const [symbol, upbitInfo] of upbitMap) {
    if (binanceUsdtSymbols.has(symbol)) {
      discoveredAssets.push({
        symbol,
        name: upbitInfo.english_name,
        korean_name: upbitInfo.korean_name,
        upbitMarket: upbitInfo.market,
        binanceSymbol: `${symbol}USDT`,
        upbit_warning: upbitInfo.upbit_warning,
        upbit_cautions: upbitInfo.upbit_cautions
      });
    }
  }

  console.log(`Dynamic discovery complete: ${discoveredAssets.length} overlapping assets found.`);
  return { discoveredAssets, binanceTickers };
}

async function fetchAllBinancePrices() {
  // 1. Try Binance official global data-api 24hr endpoint (includes quoteVolume, not US geo-blocked)
  const binance24hUrls = [
    "https://data-api.binance.vision/api/v3/ticker/24hr",
    "https://api.binance.com/api/v3/ticker/24hr"
  ];
  for (const url of binance24hUrls) {
    try {
      const res = await fetchJson(url);
      if (Array.isArray(res) && res.length > 0) {
        const normalized = res.map((t) => ({
          symbol: t.symbol,
          price: t.lastPrice || t.price,
          quoteVolume: Number.parseFloat(t.quoteVolume || "0"),
          priceChangePercent: Number.parseFloat(t.priceChangePercent || "0")
        }));
        console.log(`Binance 24h API (${new URL(url).host}): fetched ${normalized.length} tickers with volume.`);
        return normalized;
      }
    } catch (error) {
      console.warn(`Binance 24h API (${new URL(url).host}) failed: ${error.message}`);
    }
  }

  // 2. Fallback: Binance price-only endpoint
  try {
    const res = await fetchJson("https://api.binance.com/api/v3/ticker/price");
    if (Array.isArray(res) && res.length > 0) {
      console.log(`Binance price-only API: fetched ${res.length} ticker prices.`);
      return res.map((t) => ({ symbol: t.symbol, price: t.price, quoteVolume: null, priceChangePercent: null }));
    }
  } catch (error) {
    console.warn(`Binance price-only API failed: ${error.message}. Trying Gate.io fallback...`);
  }

  // 3. Fallback: Gate.io bulk tickers (includes quote_volume & change_percentage)
  try {
    const res = await fetchJson("https://api.gateio.ws/api/v4/spot/tickers");
    if (Array.isArray(res) && res.length > 0) {
      const normalized = res
        .filter((t) => t.currency_pair && t.currency_pair.endsWith("_USDT"))
        .map((t) => ({
          symbol: t.currency_pair.replace("_", ""),
          price: t.last,
          quoteVolume: Number.parseFloat(t.quote_volume || "0"),
          priceChangePercent: Number.parseFloat(t.change_percentage || "0")
        }));
      console.log(`Gate.io fallback: fetched ${normalized.length} USDT tickers with volume.`);
      return normalized;
    }
  } catch (error) {
    console.warn(`Gate.io fallback failed: ${error.message}.`);
  }

  throw new Error("All bulk price API sources failed.");
}

async function fetchCryptoKimchiPremiumAll(krwPerUsd) {
  if (!krwPerUsd) {
    console.error("Cannot calculate Kimchi Premium without USD/KRW.");
    return null;
  }

  try {
    // Dynamic discovery: reuse Binance tickers from discovery to save latency & API quota
    const { discoveredAssets, binanceTickers } = await discoverAssets();

    // Upbit allows up to 100 markets per call; chunk if needed
    const upbitData = await fetchUpbitTickersChunked(discoveredAssets.map((a) => a.upbitMarket));

    const upbitByMarket = new Map(upbitData.map((item) => [item.market, item]));
    const binanceBySymbol = new Map(binanceTickers.map((item) => [item.symbol, item]));

    const rawAssets = discoveredAssets
      .map((asset) => buildPremiumRow(asset, upbitByMarket, binanceBySymbol, krwPerUsd))
      .filter(Boolean);

    // Filter out extreme symbol-mismatch outliers (>50% absolute divergence)
    const MAX_REASONABLE_PREMIUM = 50;
    const assets = rawAssets.filter((a) => {
      if (!Number.isFinite(a.premium_percentage)) return false;
      if (Math.abs(a.premium_percentage) > MAX_REASONABLE_PREMIUM) {
        console.warn(`Outlier filtered: ${a.symbol} (${a.premium_percentage}%) — likely symbol mismatch.`);
        return false;
      }
      return true;
    });

    const filteredCount = rawAssets.length - assets.length;
    if (filteredCount > 0) {
      console.log(`Filtered ${filteredCount} outlier(s) from ${rawAssets.length} raw pairs.`);
    }

    if (!assets.length) {
      throw new Error("no matching crypto pairs returned by providers");
    }

    // Sort by premium percentage descending
    assets.sort((a, b) => b.premium_percentage - a.premium_percentage);

    // Add ranking
    assets.forEach((asset, index) => {
      asset.premium_rank = index + 1;
    });

    const averagePremium = round(assets.reduce((sum, a) => sum + a.premium_percentage, 0) / assets.length, 2);

    // Volume-Weighted Kimchi Premium (VW-KIMP) using 24h Upbit KRW trade volume
    const totalUpbitVolKrw = assets.reduce((sum, a) => sum + (a.upbit_volume_24h_krw || 0), 0);
    const vwPremium = totalUpbitVolKrw > 0
      ? round(assets.reduce((sum, a) => sum + a.premium_percentage * (a.upbit_volume_24h_krw || 0), 0) / totalUpbitVolKrw, 2)
      : averagePremium;

    const btcAsset = assets.find((a) => a.symbol === "BTC");
    const btcPremium = btcAsset ? btcAsset.premium_percentage : vwPremium;
    const altAssets = assets.filter((a) => a.symbol !== "BTC" && a.symbol !== "ETH" && (a.upbit_volume_24h_krw || 0) >= 5e8);
    const altAvgPremium = altAssets.length
      ? round(altAssets.reduce((sum, a) => sum + a.premium_percentage, 0) / altAssets.length, 2)
      : averagePremium;
    const btcAltSpread = round(altAvgPremium - btcPremium, 2);

    // Official Upbit Caution / Warning telemetry -> Korean Retail Heat Index (0-100)
    const warningCount = assets.filter((a) => a.upbit_warning).length;
    const cautionCount = assets.filter((a) => Array.isArray(a.upbit_cautions) && a.upbit_cautions.length > 0).length;
    const kHeatIndex = Math.max(0, Math.min(100, Math.round(
      50 + (vwPremium * 8) + (btcAltSpread * 5) + Math.min(20, cautionCount * 1.5)
    )));
    const marketRegime = vwPremium >= 3.0
      ? "OVERHEATED_KIMCHI"
      : vwPremium >= 0.5
        ? "MILD_KIMCHI"
        : vwPremium <= -0.5
          ? "KIMCHI_DISCOUNT"
          : "NEUTRAL";

    const highestPremium = assets[0];
    const lowestPremium = assets[assets.length - 1];

    const topPremiumCoins = assets.slice(0, 5).map(summarizePremium);
    const topDiscountCoins = assets.slice(-5).reverse().map(summarizePremium);

    return {
      quote_currency: "KRW",
      offshore_pair_currency: "USDT",
      conversion_basis: "USD/KRW is used as a USDT/KRW proxy.",
      usd_krw_rate: krwPerUsd,
      discovery_mode: "dynamic",
      total_tracked_coins: assets.length,
      average_premium_percentage: averagePremium,
      volume_weighted_premium_percentage: vwPremium,
      btc_premium_percentage: btcPremium,
      alt_premium_spread_vs_btc: btcAltSpread,
      market_regime: marketRegime,
      k_heat_index: kHeatIndex,
      upbit_warning_coins_count: warningCount,
      upbit_caution_coins_count: cautionCount,
      total_upbit_volume_24h_krw: Math.round(totalUpbitVolKrw),
      highest_premium: summarizePremium(highestPremium),
      lowest_premium: summarizePremium(lowestPremium),
      top_premium_coins: topPremiumCoins,
      top_discount_coins: topDiscountCoins,
      assets
    };
  } catch (error) {
    console.error(`Crypto premium fetch failed: ${error.message}`);
    return null;
  }
}

/**
 * Upbit API limits tickers to ~100 markets per call.
 * This function chunks the market list and merges results.
 */
async function fetchUpbitTickersChunked(markets) {
  const CHUNK_SIZE = 100;
  const results = [];

  for (let i = 0; i < markets.length; i += CHUNK_SIZE) {
    const chunk = markets.slice(i, i + CHUNK_SIZE);
    const params = chunk.join(",");
    try {
      const data = await fetchJson(`https://api.upbit.com/v1/ticker?markets=${params}`);
      if (Array.isArray(data)) {
        results.push(...data);
      }
    } catch (error) {
      console.warn(`Upbit ticker chunk ${i}-${i + chunk.length} failed: ${error.message}`);
    }
    // Rate limit: small delay between chunks
    if (i + CHUNK_SIZE < markets.length) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  console.log(`Upbit: fetched ${results.length} ticker prices.`);
  return results;
}

function buildPremiumRow(asset, upbitByMarket, binanceBySymbol, krwPerUsd) {
  const upbit = upbitByMarket.get(asset.upbitMarket);
  const binance = binanceBySymbol.get(asset.binanceSymbol);

  if (!upbit || !binance) return null;

  const upbitPriceKrw = Number(upbit.trade_price);
  const binancePriceUsd = Number.parseFloat(binance.price);
  if (!Number.isFinite(upbitPriceKrw) || !Number.isFinite(binancePriceUsd) || upbitPriceKrw <= 0 || binancePriceUsd <= 0) {
    return null;
  }
  const binancePriceKrw = binancePriceUsd * krwPerUsd;
  const premiumKrw = upbitPriceKrw - binancePriceKrw;
  const premiumPercentage = (premiumKrw / binancePriceKrw) * 100;

  const upbitVol24hKrw = Number(upbit.acc_trade_price_24h || 0);
  const binanceVol24hUsdt = Number.isFinite(binance.quoteVolume) ? Number(binance.quoteVolume) : null;
  const upbitChange24hPct = Number.isFinite(Number(upbit.signed_change_rate))
    ? round(Number(upbit.signed_change_rate) * 100, 2)
    : null;
  const highPrice = Number(upbit.high_price || 0);
  const lowPrice = Number(upbit.low_price || 0);
  const intradayRangePct = lowPrice > 0 && highPrice >= lowPrice
    ? round(((highPrice - lowPrice) / lowPrice) * 100, 2)
    : null;

  return {
    symbol: asset.symbol,
    name: asset.name,
    upbit_market: asset.upbitMarket,
    binance_symbol: asset.binanceSymbol,
    upbit_price_krw: round(upbitPriceKrw, 2),
    binance_price_usdt: round(binancePriceUsd, 8),
    binance_price_krw_converted: round(binancePriceKrw, 2),
    premium_krw: round(premiumKrw, 2),
    premium_percentage: round(premiumPercentage, 2),
    absolute_premium_percentage: round(Math.abs(premiumPercentage), 2),
    direction: premiumPercentage >= 0 ? "kimchi_premium" : "kimchi_discount",
    upbit_volume_24h_krw: Math.round(upbitVol24hKrw),
    binance_volume_24h_usdt: binanceVol24hUsdt !== null ? Math.round(binanceVol24hUsdt) : null,
    upbit_change_24h_pct: upbitChange24hPct,
    intraday_range_pct: intradayRangePct,
    upbit_warning: Boolean(asset.upbit_warning),
    upbit_cautions: Array.isArray(asset.upbit_cautions) ? asset.upbit_cautions : [],
    upbit_trade_timestamp: upbit.trade_timestamp ? new Date(upbit.trade_timestamp).toISOString() : null
  };
}

function summarizePremium(asset) {
  return {
    symbol: asset.symbol,
    premium_percentage: asset.premium_percentage,
    direction: asset.direction
  };
}

function buildTrendSummary(trends) {
  const trafficValues = trends
    .map((trend) => trend.approximate_traffic_value)
    .filter((value) => Number.isFinite(value));

  return {
    total_trending_topics: trends.length,
    total_related_news: trends.reduce((sum, trend) => sum + trend.related_news.length, 0),
    top_keywords: trends.slice(0, 5).map((trend) => trend.keyword),
    traffic: trafficValues.length ? {
      highest: Math.max(...trafficValues),
      average: Math.round(trafficValues.reduce((sum, value) => sum + value, 0) / trafficValues.length)
    } : null
  };
}

async function main() {
  const startedAt = Date.now();
  const updatedAt = new Date().toISOString();

  console.log("Korean Market API data collection starting (v3.0 — Dynamic Discovery).");
  ensureOutputDirectory();

  const rates = await fetchExchangeRates();
  const [trends, cryptoAll] = await Promise.all([
    fetchGoogleTrendsKR(),
    rates ? fetchCryptoKimchiPremiumAll(rates.krw_per_usd) : null
  ]);

  // Build backward-compatible crypto.json (TOP 10 summary)
  let cryptoSummary = null;
  if (cryptoAll) {
    const topAssets = cryptoAll.assets.slice(0, TOP_SUMMARY_COUNT);
    const avgPremium = round(topAssets.reduce((s, a) => s + a.premium_percentage, 0) / topAssets.length, 2);
    cryptoSummary = {
      quote_currency: cryptoAll.quote_currency,
      offshore_pair_currency: cryptoAll.offshore_pair_currency,
      conversion_basis: cryptoAll.conversion_basis,
      usd_krw_rate: cryptoAll.usd_krw_rate,
      tracked_assets: topAssets.length,
      total_available_coins: cryptoAll.total_tracked_coins,
      average_premium_percentage: avgPremium,
      highest_premium: cryptoAll.highest_premium,
      lowest_premium: cryptoAll.lowest_premium,
      arbitrage_opportunity: cryptoAll.arbitrage_opportunity,
      assets: topAssets,
      full_data_endpoint: "/api/v1/premium-all.json"
    };
  }

  writeJson("trends.json", {
    status: trends.length ? "ok" : "partial",
    api: "Korean Market & Crypto Trends API",
    endpoint: "/api/v1/trends.json",
    description: "Hourly South Korea Google Trends topics with related news links.",
    updated_at: updatedAt,
    update_frequency: "hourly",
    source: "Google Trends RSS, geo=KR",
    count: trends.length,
    summary: buildTrendSummary(trends),
    data: trends
  });

  writeJson("rates.json", {
    status: rates ? "ok" : "partial",
    api: "Korean Market & Crypto Trends API",
    endpoint: "/api/v1/rates.json",
    description: "KRW exchange rates against major currencies.",
    updated_at: updatedAt,
    update_frequency: "hourly",
    data: rates
  });

  writeJson("crypto.json", {
    status: cryptoSummary ? "ok" : "partial",
    api: "Korean Market & Crypto Trends API",
    endpoint: "/api/v1/crypto.json",
    description: "Kimchi Premium top coins summary. Full data at /api/v1/premium-all.json.",
    updated_at: updatedAt,
    update_frequency: "hourly",
    data: cryptoSummary,
    disclaimer: "Informational data only. Not financial advice."
  });

  // NEW: Full premium data for all discovered coins
  writeJson("premium-all.json", {
    status: cryptoAll ? "ok" : "partial",
    api: "Korean Market & Crypto Trends API",
    endpoint: "/api/v1/premium-all.json",
    description: "Complete Kimchi Premium data for all dynamically discovered coins across Upbit KRW and Binance USDT markets.",
    updated_at: updatedAt,
    update_frequency: "hourly",
    data: cryptoAll,
    disclaimer: "Informational data only. Not financial advice."
  });

  writeJson("meta.json", buildMetaPayload(updatedAt, { trends, rates, crypto: cryptoAll }));

  // Calculate liquidity-aware, trap-filtered net arbitrage profit signals
  const arbitragePayload = calculateArbitrageSignals();

  // Compile K-SIGL v1.0 AI-native ultra-compact symbolic protocol streams
  buildSiglArtifacts({ trends, rates, cryptoAll, arbitragePayload, updatedAt });

  const elapsed = round((Date.now() - startedAt) / 1000, 1);
  const coinCount = cryptoAll ? cryptoAll.total_tracked_coins : 0;
  console.log(`Collection complete in ${elapsed}s.`);
  console.log(`Trends=${trends.length}, rates=${rates ? "ok" : "partial"}, crypto=${coinCount} coins tracked.`);
}

function buildMetaPayload(updatedAt, sourceState) {
  return {
    api_name: "Korean Market & Crypto Trends API",
    version: "4.0.0",
    status: sourceState.rates && sourceState.crypto && sourceState.trends.length ? "ok" : "partial",
    description: "Real-time / 20-min South Korea market intelligence, 200+ coin VW-KIMP, liquidity & Upbit trap-filtered Net ROI arbitrage signals, and K-SIGL v1.0 AI-native symbolic protocol.",
    base_url: SITE_URL,
    rapidapi_url: RAPIDAPI_URL,
    endpoints: [
      {
        path: "/api/v1/agent-stream.sigl",
        method: "GET",
        description: "K-SIGL v1.0 AI-native ultra-compact symbolic market language (97% fewer tokens than JSON, deterministic risk opcodes & tradable alpha).",
        update_frequency: "20min_static_or_30s_worker",
        primary_fields: ["@REGIME", "@ALPHA.TRADABLE", "@TRAPS.BLOCKED", "@PULSE.KR", "@DECISION.MATRIX"]
      },
      {
        path: "/api/v1/teaser.sigl",
        method: "GET",
        description: "Free K-SIGL v1.0 preview (Top 3 tradable alpha + Top 3 trap alerts). Full 200+ coin feed requires RapidAPI PRO/ULTRA/MEGA.",
        update_frequency: "20min_static_or_30s_worker",
        primary_fields: ["@REGIME", "@ALPHA.TOP3", "@TRAPS.TOP3", "@GATE"]
      },
      {
        path: "/api/v1/arbitrage-signals.json",
        method: "GET",
        description: "Liquidity-aware, Upbit warning/gaduri trap-filtered Net ROI arbitrage signals across 200+ coins.",
        update_frequency: "20min_static_or_30s_worker",
        primary_fields: ["summary", "tradable_signals", "trap_warnings", "signals"]
      },
      {
        path: "/api/v1/premium-all.json",
        method: "GET",
        description: "Full Kimchi Premium + 24h KRW/USDT volume + Upbit official market_event flags for all dynamically discovered coins.",
        update_frequency: "20min_static_or_30s_worker",
        primary_fields: ["total_tracked_coins", "volume_weighted_premium_percentage", "market_regime", "k_heat_index", "assets"]
      },
      {
        path: "/api/v1/trends.json",
        method: "GET",
        description: "South Korea Google Trends topics with traffic labels and related news.",
        update_frequency: "20min",
        primary_fields: ["rank", "keyword", "approximate_traffic", "approximate_traffic_value", "related_news"]
      },
      {
        path: "/api/v1/rates.json",
        method: "GET",
        description: "KRW exchange rates for USD, EUR, JPY, CNY, GBP, AUD, CAD, CHF, SGD, and HKD.",
        update_frequency: "20min",
        primary_fields: ["krw_per_usd", "krw_per_unit", "source_updated_at"]
      },
      {
        path: "/api/v1/crypto.json",
        method: "GET",
        description: "Kimchi Premium top coins summary with link to full dataset.",
        update_frequency: "20min",
        primary_fields: ["usd_krw_rate", "average_premium_percentage", "total_available_coins", "assets", "full_data_endpoint"]
      },
      {
        path: "/api/v1/meta.json",
        method: "GET",
        description: "API metadata, source status, pricing entry point, and endpoint catalog."
      }
    ],
    data_sources: [
      { name: "Google Trends RSS", region: "KR", use: "search trends" },
      { name: "Open ER API", use: "foreign exchange rates" },
      { name: "Upbit public ticker", use: "KRW crypto prices" },
      { name: "Binance public ticker", use: "USDT crypto prices" }
    ],
    pricing: {
      marketplace: "RapidAPI",
      pricing_url: "https://rapidapi.com/GERMANKBR/api/korean-trends-api1/pricing",
      free_tier: "100 requests/month (Hard Limit — testing only)",
      pro_tier: "$9.99/month (15,000 requests/month)",
      ultra_tier: "$29.90/month (500,000 requests/month)",
      mega_tier: "$99.00/month (2,000,000 requests/month)"
    },
    source_status: {
      trends: sourceState.trends.length ? "ok" : "partial",
      rates: sourceState.rates ? "ok" : "partial",
      crypto: sourceState.crypto ? "ok" : "partial"
    },
    last_collection_run: updatedAt,
    repository: "https://github.com/GERMANKBR/signal-protocol",
    disclaimer: "Informational data only. Not financial advice."
  };
}

function ensureOutputDirectory() {
  fs.mkdirSync(API_DIR, { recursive: true });
}

function writeJson(filename, payload) {
  const filepath = path.join(API_DIR, filename);
  fs.writeFileSync(filepath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  console.log(`Wrote ${path.relative(process.cwd(), filepath)}`);
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

main().catch((error) => {
  console.error(`Fatal collection error: ${error.stack || error.message}`);
  process.exit(1);
});
