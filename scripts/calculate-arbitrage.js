const fs = require("fs");
const path = require("path");

// Trading Fee Constants
const UPBIT_FEE_RATE = 0.0005;  // 0.05%
const BINANCE_FEE_RATE = 0.001; // 0.10%

// Dynamic Slippage by Liquidity Tier
const SLIPPAGE_BY_TIER = {
  T1: 0.0010, // 0.10% (>= 50억 KRW Upbit 24h vol & >= $5M Binance vol)
  T2: 0.0025, // 0.25% (>= 5억 KRW Upbit 24h vol)
  T3: 0.0080  // 0.80% (< 5억 KRW low liquidity)
};

// Thresholds for Gaduri (wallet suspension) & Liquidity Classification
const T1_UPBIT_KRW = 5_000_000_000;   // 50억 KRW
const T2_UPBIT_KRW = 500_000_000;     // 5억 KRW
const T1_BINANCE_USDT = 5_000_000;    // $5M USDT
const T2_BINANCE_USDT = 500_000;      // $500K USDT
const GADURI_TRAP_THRESHOLD_PCT = 10; // >=10% spread strongly signals suspended deposit/withdrawal (가두리)

function classifyLiquidityTier(upbitVolKrw, binanceVolUsdt) {
  const bVol = binanceVolUsdt === null || binanceVolUsdt === undefined ? Infinity : binanceVolUsdt;
  if (upbitVolKrw >= T1_UPBIT_KRW && bVol >= T1_BINANCE_USDT) return "T1";
  if (upbitVolKrw >= T2_UPBIT_KRW && bVol >= T2_BINANCE_USDT) return "T2";
  return "T3";
}

function classifyRiskAndAction(coin, maxNetRoi, liquidityTier) {
  const absPrem = Math.abs(coin.premium_percentage || 0);
  const cautions = Array.isArray(coin.upbit_cautions) ? coin.upbit_cautions : [];
  const intradayRange = Number(coin.intraday_range_pct || 0);

  if (coin.upbit_warning) {
    return {
      risk_flag: "WARN_UPBIT",
      risk_reason: "Official Upbit investment warning (투자유의종목) — high delisting/wallet-lock risk.",
      tradable: false,
      action_opcode: "AVOID_TRAP"
    };
  }

  if (absPrem >= GADURI_TRAP_THRESHOLD_PCT || (absPrem >= 5.0 && liquidityTier === "T3")) {
    return {
      risk_flag: "TRAP_LOCK",
      risk_reason: `Extreme ${coin.premium_percentage}% divergence — likely deposit/withdrawal suspension (가두리).`,
      tradable: false,
      action_opcode: "AVOID_TRAP"
    };
  }

  if (cautions.includes("CONCENTRATION_OF_SMALL_ACCOUNTS") && absPrem >= 3.0) {
    return {
      risk_flag: "WHALE_CONC",
      risk_reason: "Upbit official small-account concentration alert with elevated spread.",
      tradable: false,
      action_opcode: "AVOID_TRAP"
    };
  }

  if (liquidityTier === "T3") {
    return {
      risk_flag: "LOW_LIQ",
      risk_reason: "Upbit 24h volume < 500M KRW — high orderbook slippage risk.",
      tradable: false,
      action_opcode: "SKIP_LOW_LIQ"
    };
  }

  if (intradayRange >= 25.0) {
    return {
      risk_flag: "HIGH_VOL",
      risk_reason: `24h intraday range ${intradayRange}% — high transfer-window price risk.`,
      tradable: false,
      action_opcode: "WATCH"
    };
  }

  // Genuine liquid tradable pair
  let action = "HOLD";
  if (maxNetRoi >= 1.5) action = "EXEC_ARB";
  else if (maxNetRoi >= 0.5) action = "WATCH";

  return {
    risk_flag: "OK",
    risk_reason: "Liquid cross-exchange pair with no Upbit warning or wallet-lock anomaly.",
    tradable: true,
    action_opcode: action
  };
}

function computeConfidenceScore({ liquidityTier, tradable, maxNetRoi, cautionsCount, intradayRange }) {
  if (!tradable) {
    return Math.max(5, Math.min(35, Math.round(25 - cautionsCount * 5)));
  }
  let score = liquidityTier === "T1" ? 88 : 74;
  if (maxNetRoi >= 1.5) score += 7;
  else if (maxNetRoi >= 0.8) score += 4;
  score -= Math.min(18, cautionsCount * 6);
  if (intradayRange > 12) score -= 8;
  return Math.max(40, Math.min(98, Math.round(score)));
}

function evaluateArbitrageFromPremiumData(premiumData) {
  const coins = premiumData?.assets || [];
  const signals = [];

  for (const coin of coins) {
    const symbol = coin.symbol;
    const premiumPct = Number(coin.premium_percentage);
    const upbitPrice = Number(coin.upbit_price_krw);
    const binancePriceKrw = Number(coin.binance_price_krw_converted);
    const binancePriceUsdt = Number(coin.binance_price_usdt);

    if (!upbitPrice || !binancePriceKrw || upbitPrice <= 0 || binancePriceKrw <= 0) continue;

    const upbitVolKrw = Number(coin.upbit_volume_24h_krw || 0);
    const binanceVolUsdt = coin.binance_volume_24h_usdt !== undefined && coin.binance_volume_24h_usdt !== null
      ? Number(coin.binance_volume_24h_usdt)
      : null;

    const liquidityTier = classifyLiquidityTier(upbitVolKrw, binanceVolUsdt);
    const estSlippage = SLIPPAGE_BY_TIER[liquidityTier];

    // 1. Kimchi Premium Direction (Buy Binance -> Transfer -> Sell Upbit)
    const binanceBuyTotalCost = binancePriceKrw * (1 + BINANCE_FEE_RATE) * (1 + estSlippage);
    const upbitSellNetRevenue = upbitPrice * (1 - UPBIT_FEE_RATE);
    const netRoiKimchiPct = ((upbitSellNetRevenue - binanceBuyTotalCost) / binanceBuyTotalCost) * 100;

    // 2. Kimchi Discount / Reverse Premium (Buy Upbit -> Transfer -> Sell Binance)
    const upbitBuyTotalCost = upbitPrice * (1 + UPBIT_FEE_RATE) * (1 + estSlippage);
    const binanceSellNetRevenue = binancePriceKrw * (1 - BINANCE_FEE_RATE);
    const netRoiReversePct = ((binanceSellNetRevenue - upbitBuyTotalCost) / upbitBuyTotalCost) * 100;

    let maxNetRoi = netRoiKimchiPct;
    let strategy = "BINANCE_BUY_UPBIT_SELL";
    let direction = "kimchi_premium";

    if (netRoiReversePct > netRoiKimchiPct) {
      maxNetRoi = netRoiReversePct;
      strategy = "UPBIT_BUY_BINANCE_SELL";
      direction = "kimchi_discount";
    }

    const { risk_flag, risk_reason, tradable, action_opcode } = classifyRiskAndAction(coin, maxNetRoi, liquidityTier);
    const cautions = Array.isArray(coin.upbit_cautions) ? coin.upbit_cautions : [];
    const confidenceScore = computeConfidenceScore({
      liquidityTier,
      tradable,
      maxNetRoi,
      cautionsCount: cautions.length,
      intradayRange: Number(coin.intraday_range_pct || 0)
    });

    let signalGrade = "NEUTRAL";
    if (!tradable) {
      signalGrade = risk_flag === "LOW_LIQ" ? "ILLIQUID" : "TRAP_WARNING";
    } else if (maxNetRoi >= 2.0) {
      signalGrade = "STRONG_BUY";
    } else if (maxNetRoi >= 0.75) {
      signalGrade = "BUY";
    } else if (maxNetRoi >= 0.25) {
      signalGrade = "WATCH";
    }

    signals.push({
      symbol,
      gross_premium_pct: Number(premiumPct.toFixed(2)),
      net_roi_pct: Number(maxNetRoi.toFixed(2)),
      signal_grade: signalGrade,
      tradable,
      risk_flag,
      risk_reason,
      action_opcode,
      confidence_score: confidenceScore,
      liquidity_tier: liquidityTier,
      recommended_strategy: strategy,
      direction,
      liquidity: {
        upbit_volume_24h_krw: Math.round(upbitVolKrw),
        upbit_volume_24h_krw_billion: Number((upbitVolKrw / 1e9).toFixed(2)),
        binance_volume_24h_usdt: binanceVolUsdt !== null ? Math.round(binanceVolUsdt) : null,
        binance_volume_24h_usdt_million: binanceVolUsdt !== null ? Number((binanceVolUsdt / 1e6).toFixed(2)) : null
      },
      exchange_events: {
        upbit_warning: Boolean(coin.upbit_warning),
        upbit_cautions: cautions
      },
      prices: {
        upbit_krw: upbitPrice,
        binance_usdt: binancePriceUsdt,
        binance_krw_equiv: Number(binancePriceKrw.toFixed(2))
      },
      estimated_fees: {
        upbit_fee_pct: 0.05,
        binance_fee_pct: 0.10,
        tier_slippage_pct: Number((estSlippage * 100).toFixed(2))
      }
    });
  }

  // Tradable signals sorted by net ROI descending (then confidence)
  const tradableSignals = signals
    .filter((s) => s.tradable)
    .sort((a, b) => (b.net_roi_pct - a.net_roi_pct) || (b.confidence_score - a.confidence_score));

  // Trap warnings sorted by absolute gross premium descending
  const trapWarnings = signals
    .filter((s) => !s.tradable && (s.risk_flag === "WARN_UPBIT" || s.risk_flag === "TRAP_LOCK" || s.risk_flag === "WHALE_CONC"))
    .sort((a, b) => Math.abs(b.gross_premium_pct) - Math.abs(a.gross_premium_pct));

  // Main signals list puts tradable alpha first, then remaining coins by net ROI
  const orderedSignals = [
    ...tradableSignals,
    ...signals.filter((s) => !s.tradable).sort((a, b) => b.net_roi_pct - a.net_roi_pct)
  ];

  const strongBuySignals = tradableSignals.filter((s) => s.signal_grade === "STRONG_BUY");
  const buySignals = tradableSignals.filter((s) => s.signal_grade === "BUY");

  const updatedAt = new Date().toISOString();

  const fullPayload = {
    status: "ok",
    api: "Arbitrage Profit Signal API v4.0",
    endpoint: "/api/v1/arbitrage-signals.json",
    description: "Liquidity-aware, Upbit warning & gaduri trap-filtered bi-directional Net ROI arbitrage signals across 200+ coins.",
    updated_at: updatedAt,
    market_state: {
      usd_krw_rate: premiumData?.usd_krw_rate || null,
      volume_weighted_premium_pct: premiumData?.volume_weighted_premium_percentage ?? premiumData?.average_premium_percentage ?? null,
      btc_premium_pct: premiumData?.btc_premium_percentage ?? null,
      alt_spread_vs_btc_pct: premiumData?.alt_premium_spread_vs_btc ?? null,
      market_regime: premiumData?.market_regime || "UNKNOWN",
      k_heat_index: premiumData?.k_heat_index ?? null
    },
    summary: {
      total_tracked_coins: signals.length,
      tradable_coins_count: tradableSignals.length,
      trap_warnings_count: trapWarnings.length,
      strong_buy_signals_count: strongBuySignals.length,
      buy_signals_count: buySignals.length,
      max_tradable_net_roi_coin: tradableSignals[0]
        ? {
            symbol: tradableSignals[0].symbol,
            net_roi_pct: tradableSignals[0].net_roi_pct,
            liquidity_tier: tradableSignals[0].liquidity_tier,
            confidence_score: tradableSignals[0].confidence_score
          }
        : null,
      max_net_roi_coin: tradableSignals[0]
        ? { symbol: tradableSignals[0].symbol, net_roi_pct: tradableSignals[0].net_roi_pct }
        : (orderedSignals[0] ? { symbol: orderedSignals[0].symbol, net_roi_pct: orderedSignals[0].net_roi_pct } : null)
    },
    tradable_signals: tradableSignals,
    trap_warnings: trapWarnings,
    signals: orderedSignals
  };

  const teaserPayload = {
    status: "ok",
    tier: "FREE_TEASER",
    api: "Arbitrage Profit Signal API v4.0 (Free Preview)",
    endpoint: "/api/v1/teaser.json",
    updated_at: updatedAt,
    market_state: fullPayload.market_state,
    summary: fullPayload.summary,
    top_3_tradable_preview: tradableSignals.slice(0, 3),
    top_3_trap_warnings_preview: trapWarnings.slice(0, 3).map((t) => ({
      symbol: t.symbol,
      gross_premium_pct: t.gross_premium_pct,
      risk_flag: t.risk_flag,
      risk_reason: t.risk_reason,
      action_opcode: t.action_opcode
    })),
    locked: {
      hidden_tradable_coins: Math.max(0, tradableSignals.length - 3),
      hidden_total_coins: Math.max(0, signals.length - 3),
      full_endpoints_via_rapidapi: [
        "https://korean-trends-api1.p.rapidapi.com/api/v1/arbitrage-signals.json",
        "https://korean-trends-api1.p.rapidapi.com/api/v1/agent-stream.sigl",
        "https://korean-trends-api1.p.rapidapi.com/api/v1/premium-all.json"
      ],
      subscribe_url: "https://rapidapi.com/GERMANKBR/api/korean-trends-api1/pricing",
      plans: "BASIC ($0, 100 req/mo) | PRO ($9.99/mo, 15,000 req/mo) | ULTRA ($29.90/mo, 500,000 req/mo) | MEGA ($99.00/mo, 2,000,000 req/mo)"
    }
  };

  return { fullPayload, teaserPayload };
}

function calculateArbitrageSignals() {
  const premiumFilePath = path.join(__dirname, "..", "docs", "api", "v1", "premium-all.json");
  const outputFilePath = path.join(__dirname, "..", "docs", "api", "v1", "arbitrage-signals.json");
  const teaserFilePath = path.join(__dirname, "..", "docs", "api", "v1", "teaser.json");

  if (!fs.existsSync(premiumFilePath)) {
    console.error("premium-all.json file not found.");
    return null;
  }

  const rawData = JSON.parse(fs.readFileSync(premiumFilePath, "utf8"));
  const { fullPayload, teaserPayload } = evaluateArbitrageFromPremiumData(rawData.data);

  fs.writeFileSync(outputFilePath, `${JSON.stringify(fullPayload, null, 2)}\n`, "utf8");
  fs.writeFileSync(teaserFilePath, `${JSON.stringify(teaserPayload, null, 2)}\n`, "utf8");
  console.log(
    `[Arbitrage Engine v4.0] ${fullPayload.summary.total_tracked_coins} coins | ` +
    `Tradable: ${fullPayload.summary.tradable_coins_count} (STRONG_BUY: ${fullPayload.summary.strong_buy_signals_count}, BUY: ${fullPayload.summary.buy_signals_count}) | ` +
    `Traps blocked: ${fullPayload.summary.trap_warnings_count}`
  );
  return fullPayload;
}

if (require.main === module) {
  calculateArbitrageSignals();
}

module.exports = {
  calculateArbitrageSignals,
  evaluateArbitrageFromPremiumData
};
