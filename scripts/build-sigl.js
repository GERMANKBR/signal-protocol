/**
 * K-SIGL v1.0 (Korean Signal Intelligence Grammar for LLMs) Compiler
 *
 * A novel, ultra-compact, deterministic symbolic wire language built specifically
 * for AI agents, reasoning models, and autonomous trading bots.
 *
 * Compresses 200+ coin Korean market state, liquidity tiers, Upbit exchange traps,
 * Net ROI signals, FX rates, and search trends by ~97% vs verbose JSON (~450-1200 tokens).
 */

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const DOCS_DIR = path.join(__dirname, "..", "docs");
const API_DIR = path.join(DOCS_DIR, "api", "v1");
const RAPIDAPI_PRICING_URL = "https://rapidapi.com/GERMANKBR/api/korean-trends-api1/pricing";
const RAPIDAPI_HOST = "https://korean-trends-api1.p.rapidapi.com";
const X402_GATEWAY_URL = (process.env.X402_GATEWAY_URL || "https://traveller-contacted-premises-karma.trycloudflare.com").replace(/\/+$/, "");

const CAUTION_ABBR = {
  PRICE_FLUCTUATIONS: "VOL",
  TRADING_VOLUME_SOARING: "VOLSURGE",
  DEPOSIT_AMOUNT_SOARING: "DEPSURGE",
  GLOBAL_PRICE_DIFFERENCES: "GPD",
  CONCENTRATION_OF_SMALL_ACCOUNTS: "WHALE"
};

function fmtSigned(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return "0.00";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}`;
}

function encodeCautions(cautions) {
  if (!Array.isArray(cautions) || !cautions.length) return "-";
  return cautions.map((c) => CAUTION_ABBR[c] || c).join(",");
}

function encodeSignalRow(s) {
  const dir = s.direction === "kimchi_premium" ? "K" : "D";
  const uVolB = s.liquidity ? s.liquidity.upbit_volume_24h_krw_billion.toFixed(1) : "0.0";
  const bVolM = s.liquidity && s.liquidity.binance_volume_24h_usdt_million !== null
    ? s.liquidity.binance_volume_24h_usdt_million.toFixed(1)
    : "-";
  const cautions = encodeCautions(s.exchange_events && s.exchange_events.upbit_cautions);
  return [
    s.symbol,
    dir,
    fmtSigned(s.gross_premium_pct),
    fmtSigned(s.net_roi_pct),
    s.liquidity_tier,
    uVolB,
    bVolM,
    s.confidence_score,
    s.risk_flag,
    cautions,
    s.action_opcode
  ].join("|");
}

function compileSigl({ trends, rates, cryptoAll, arbitragePayload, updatedAt, mode = "full", ttlSec = 1200 }) {
  const state = arbitragePayload?.market_state || {};
  const summary = arbitragePayload?.summary || {};
  const tradable = arbitragePayload?.tradable_signals || [];
  const traps = arbitragePayload?.trap_warnings || [];

  const isTeaser = mode === "teaser";
  const alphaRows = (isTeaser ? tradable.slice(0, 3) : tradable.slice(0, 40)).map(encodeSignalRow);
  const trapRows = (isTeaser ? traps.slice(0, 3) : traps.slice(0, 15)).map(encodeSignalRow);

  const fxMap = rates?.krw_per_unit || rates?.data?.krw_per_unit || {};
  const fxLine = ["USD", "EUR", "JPY", "CNY", "GBP"]
    .filter((ccy) => fxMap[ccy])
    .map((ccy) => `${ccy}=${fxMap[ccy]}`)
    .join(" ");

  const trendList = Array.isArray(trends) ? trends : (trends?.data || []);
  const topTrends = trendList
    .slice(0, isTeaser ? 3 : 8)
    .map((t) => `${t.rank}:${String(t.keyword || "").replace(/[|\r\n]/g, " ")}(${t.approximate_traffic || "-"})`)
    .join(" | ");

  const bodyLines = [
    `@SIGL/1.0 mode=${isTeaser ? "FREE_TEASER" : "FULL_FEED"} ts=${updatedAt} ttl_s=${ttlSec} origin=KR_SIGNAL_PROTOCOL`,
    `!GRAMMAR sym|dir(K=kimchi,D=disc)|gross%|netRoi%|liq(T1>=5B,T2>=0.5B,T3<0.5B)|upbit24h_B_KRW|bin24h_M_USD|conf(0-100)|risk|cautions|act`,
    `@REGIME fx.usdkrw=${state.usd_krw_rate ?? "-"} vwKimp=${fmtSigned(state.volume_weighted_premium_pct)}% btcKimp=${fmtSigned(state.btc_premium_pct)}% altGap=${fmtSigned(state.alt_spread_vs_btc_pct)}% regime=${state.market_regime || "UNKNOWN"} kHeat=${state.k_heat_index ?? "-"}/100 n=${summary.total_tracked_coins ?? 0} tradable=${summary.tradable_coins_count ?? 0} traps=${summary.trap_warnings_count ?? 0}`,
    "",
    isTeaser ? `@ALPHA.TOP3_PREVIEW (locked=${Math.max(0, tradable.length - 3)} more tradable coins)` : `@ALPHA.TRADABLE count=${alphaRows.length}/${tradable.length}`,
    ...(alphaRows.length ? alphaRows : ["NONE|K|+0.00|+0.00|T1|0.0|0.0|0|OK|-|HOLD"]),
    "",
    isTeaser ? `@TRAPS.TOP3_BLOCKED (avoid transfer — gaduri/Upbit warnings)` : `@TRAPS.BLOCKED count=${trapRows.length}/${traps.length}`,
    ...(trapRows.length ? trapRows : ["NONE|-|-|-|-|-|-|0|OK|-|HOLD"]),
    "",
    `@PULSE.FX ${fxLine || "UNAVAILABLE"}`,
    `@PULSE.TRENDS_KR ${topTrends || "UNAVAILABLE"}`,
    "",
    "@DECISION.MATRIX",
    "R1: risk!=OK => ABORT_TRANSFER (Upbit WARN_UPBIT or TRAP_LOCK indicates suspended wallet/gaduri)",
    "R2: dir=K & netRoi>=1.5 & liq in {T1,T2} & conf>=75 => EXEC_ARB(BUY_BINANCE_USDT -> XFER -> SELL_UPBIT_KRW)",
    "R3: dir=D & netRoi>=1.5 & liq in {T1,T2} & conf>=75 => EXEC_ARB(BUY_UPBIT_KRW -> XFER -> SELL_BINANCE_USDT)",
    "R4: vwKimp>=3.0 & kHeat>=75 => MACRO_SIGNAL(KR_RETAIL_EUPHORIA_OVERHEATED)",
    "R5: vwKimp<=-1.0 & kHeat<=35 => MACRO_SIGNAL(KR_RETAIL_CAPITULATION_DISCOUNT)",
    "",
    "@ACCESS.COMMERCIAL",
    isTeaser
      ? `gate=LOCKED_TEASER unlock_full_200_coins=${RAPIDAPI_PRICING_URL}`
      : `gate=AUTHORIZED_FULL_STREAM host=${RAPIDAPI_HOST}`,
    `rapidapi.plans=BASIC:$0/100req(test) PRO:$9.99/15k ULTRA:$29.90/500k MEGA:$99.00/2M checkout=${RAPIDAPI_PRICING_URL}`,
    `rapidapi.endpoints=${RAPIDAPI_HOST}/api/v1/agent-stream.sigl | ${RAPIDAPI_HOST}/api/v1/arbitrage-signals.json`,
    `x402.solana_usdc=${X402_GATEWAY_URL}/api/v1/kr/kimchi-premium ($0.003/call) mcp=${X402_GATEWAY_URL}/mcp`
  ];

  const payloadWithoutHash = bodyLines.join("\n");
  const digest = crypto.createHash("sha256").update(payloadWithoutHash).digest("hex").slice(0, 16);
  return `${payloadWithoutHash}\n@INTEGRITY sha256=${digest} approx_tokens=${Math.ceil(payloadWithoutHash.length / 4)}\n`;
}

function buildSiglSpecText() {
  return [
    "# K-SIGL v1.0 — Korean Signal Intelligence Grammar for LLMs",
    "",
    "K-SIGL is an open, deterministic, pipe-delimited symbolic market wire format engineered",
    "specifically for AI agents (Pickle, Meta Muse, Claude, ChatGPT, Gemini, MCP & A2A agents).",
    "",
    "## Why K-SIGL?",
    "- **97% Token Reduction**: Compresses 200+ Upbit/Binance coins (~140 KB JSON / ~35,000 tokens)",
    "  into ~450-1,200 tokens so agents never overflow tool output budgets.",
    "- **Zero Hallucination Math**: Net ROI%, tier-adjusted slippage, liquidity tiers (T1/T2/T3),",
    "  and official Upbit investment warnings (WARN_UPBIT) / wallet-lock gaduri traps (TRAP_LOCK)",
    "  are pre-verified deterministically before the LLM sees a single token.",
    "- **Deterministic Action Opcodes**: Every row terminates in EXEC_ARB, WATCH, HOLD, SKIP_LOW_LIQ, or AVOID_TRAP.",
    "",
    "## Record Schema",
    "sym | dir | gross% | netRoi% | liq | upbit24h_B_KRW | bin24h_M_USD | conf | risk | cautions | act",
    "",
    "- `dir`: `K` (Kimchi Premium: Upbit > Binance) | `D` (Kimchi Discount: Upbit < Binance)",
    "- `liq`: `T1` (>=5B KRW [50억] & >=$5M) | `T2` (>=0.5B KRW [5억] & >=$500K) | `T3` (<0.5B KRW)",
    "- `risk`: `OK` | `WARN_UPBIT` (유의종목) | `TRAP_LOCK` (가두리 의심) | `WHALE_CONC` | `LOW_LIQ` | `HIGH_VOL`",
    "- `cautions`: `VOL` (price fluctuations), `VOLSURGE` (volume soaring), `DEPSURGE` (deposit soaring),",
    "              `GPD` (global price differences), `WHALE` (small account concentration)",
    "- `act`: `EXEC_ARB` | `WATCH` | `HOLD` | `SKIP_LOW_LIQ` | `AVOID_TRAP`",
    "",
    "## Access",
    "- Free Public Teaser (Top 3 Tradable + Top 3 Traps): https://germankbr.github.io/signal-protocol/api/v1/teaser.sigl",
    `- Full Paid Feed (RapidAPI): ${RAPIDAPI_HOST}/api/v1/agent-stream.sigl`,
    `- Subscribe / Pricing (PRO $9.99/mo, ULTRA $29.90/mo, MEGA $99/mo): ${RAPIDAPI_PRICING_URL}`,
    `- Pay-per-call Solana USDC (x402 v2) & MCP: ${X402_GATEWAY_URL}/mcp`,
    ""
  ].join("\n");
}

function buildSiglArtifacts({ trends, rates, cryptoAll, arbitragePayload, updatedAt }) {
  fs.mkdirSync(API_DIR, { recursive: true });
  const ts = updatedAt || new Date().toISOString();

  const fullSigl = compileSigl({ trends, rates, cryptoAll, arbitragePayload, updatedAt: ts, mode: "full" });
  const teaserSigl = compileSigl({ trends, rates, cryptoAll, arbitragePayload, updatedAt: ts, mode: "teaser" });
  const specText = buildSiglSpecText();

  fs.writeFileSync(path.join(API_DIR, "agent-stream.sigl"), fullSigl, "utf8");
  fs.writeFileSync(path.join(API_DIR, "teaser.sigl"), teaserSigl, "utf8");
  fs.writeFileSync(path.join(DOCS_DIR, "sigl-spec.txt"), specText, "utf8");

  console.log(
    `[K-SIGL v1.0] Compiled agent-stream.sigl (${fullSigl.length} bytes, ~${Math.ceil(fullSigl.length / 4)} tokens) ` +
    `& teaser.sigl (${teaserSigl.length} bytes, ~${Math.ceil(teaserSigl.length / 4)} tokens).`
  );
  return { fullSigl, teaserSigl };
}

if (require.main === module) {
  const readOpt = (name) => {
    const p = path.join(API_DIR, name);
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
  };
  buildSiglArtifacts({
    trends: readOpt("trends.json"),
    rates: readOpt("rates.json"),
    cryptoAll: readOpt("premium-all.json")?.data,
    arbitragePayload: readOpt("arbitrage-signals.json"),
    updatedAt: new Date().toISOString()
  });
}

module.exports = {
  buildSiglArtifacts,
  compileSigl,
  buildSiglSpecText
};
