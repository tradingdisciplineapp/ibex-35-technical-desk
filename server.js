"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";
const CACHE_TTL_MS = 30 * 60 * 1000;
const DATA_RANGE = "25y";
const MA_PERIODS = [10, 20, 50, 100, 200];

const IBEX35 = [
  { symbol: "ACX.MC", name: "Acerinox", sector: "Materiales" },
  { symbol: "ACS.MC", name: "ACS", sector: "Construccion" },
  { symbol: "AENA.MC", name: "Aena", sector: "Infraestructura" },
  { symbol: "AMS.MC", name: "Amadeus IT Group", sector: "Tecnologia" },
  { symbol: "MTS.MC", name: "ArcelorMittal", sector: "Materiales" },
  { symbol: "ANA.MC", name: "Acciona", sector: "Construccion" },
  { symbol: "ANE.MC", name: "Acciona Energia", sector: "Energia" },
  { symbol: "SAB.MC", name: "Banco Sabadell", sector: "Banca" },
  { symbol: "SAN.MC", name: "Banco Santander", sector: "Banca" },
  { symbol: "BKT.MC", name: "Bankinter", sector: "Banca" },
  { symbol: "BBVA.MC", name: "BBVA", sector: "Banca" },
  { symbol: "CABK.MC", name: "CaixaBank", sector: "Banca" },
  { symbol: "CLNX.MC", name: "Cellnex Telecom", sector: "Telecomunicaciones" },
  { symbol: "COL.MC", name: "Colonial", sector: "Inmobiliario" },
  { symbol: "ELE.MC", name: "Endesa", sector: "Utilities" },
  { symbol: "ENG.MC", name: "Enagas", sector: "Energia" },
  { symbol: "FER.MC", name: "Ferrovial", sector: "Infraestructura" },
  { symbol: "FDR.MC", name: "Fluidra", sector: "Industria" },
  { symbol: "GRF.MC", name: "Grifols", sector: "Salud" },
  { symbol: "IAG.MC", name: "IAG", sector: "Consumo" },
  { symbol: "IBE.MC", name: "Iberdrola", sector: "Utilities" },
  { symbol: "ITX.MC", name: "Inditex", sector: "Consumo" },
  { symbol: "IDR.MC", name: "Indra Sistemas", sector: "Tecnologia" },
  { symbol: "LOG.MC", name: "Logista", sector: "Logistica" },
  { symbol: "MAP.MC", name: "Mapfre", sector: "Seguros" },
  { symbol: "MRL.MC", name: "Merlin Properties", sector: "Inmobiliario" },
  { symbol: "NTGY.MC", name: "Naturgy Energy", sector: "Utilities" },
  { symbol: "PUIG.MC", name: "Puig Brands", sector: "Consumo" },
  { symbol: "RED.MC", name: "Redeia", sector: "Utilities" },
  { symbol: "REP.MC", name: "Repsol", sector: "Energia" },
  { symbol: "ROVI.MC", name: "Rovi", sector: "Salud" },
  { symbol: "SCYR.MC", name: "Sacyr", sector: "Construccion" },
  { symbol: "SLR.MC", name: "Solaria", sector: "Energia" },
  { symbol: "TEF.MC", name: "Telefonica", sector: "Telecomunicaciones" },
  { symbol: "UNI.MC", name: "Unicaja Banco", sector: "Banca" }
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

let scanCache = null;
let fundamentalOverridesCache = null;

function jsonResponse(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(body);
}

function textResponse(res, status, body, contentType = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    "content-type": contentType,
    "cache-control": "no-store"
  });
  res.end(body);
}

async function fetchYahooHistory(symbol) {
  const endpoint = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${DATA_RANGE}&interval=1d&events=history&includeAdjustedClose=true`;
  const response = await fetch(endpoint, {
    headers: {
      "accept": "application/json,text/plain,*/*",
      "user-agent": "Mozilla/5.0 IBEX-Technical-Desk/1.0"
    }
  });

  if (!response.ok) {
    throw new Error(`Yahoo Finance respondio ${response.status}`);
  }

  const payload = await response.json();
  const result = payload.chart && payload.chart.result && payload.chart.result[0];
  if (!result || !Array.isArray(result.timestamp)) {
    const message = payload.chart && payload.chart.error && payload.chart.error.description;
    throw new Error(message || "Sin historico disponible");
  }

  const quote = result.indicators && result.indicators.quote && result.indicators.quote[0];
  const adjusted = result.indicators && result.indicators.adjclose && result.indicators.adjclose[0];
  if (!quote) throw new Error("Respuesta historica incompleta");

  return result.timestamp
    .map((ts, index) => ({
      date: toDate(ts),
      timestamp: ts,
      open: numberOrNull(quote.open && quote.open[index]),
      high: numberOrNull(quote.high && quote.high[index]),
      low: numberOrNull(quote.low && quote.low[index]),
      close: numberOrNull(adjusted && adjusted.adjclose ? adjusted.adjclose[index] : quote.close && quote.close[index]),
      rawClose: numberOrNull(quote.close && quote.close[index]),
      volume: Math.max(0, numberOrNull(quote.volume && quote.volume[index]) || 0)
    }))
    .filter((candle) => candle.close !== null && candle.high !== null && candle.low !== null)
    .sort((a, b) => a.timestamp - b.timestamp);
}

async function fetchYahooFundamentals(symbol) {
  const modules = [
    "price",
    "summaryDetail",
    "defaultKeyStatistics",
    "financialData",
    "assetProfile"
  ].join(",");
  const endpoint = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${modules}`;

  try {
    const response = await fetch(endpoint, {
      headers: {
        "accept": "application/json,text/plain,*/*",
        "user-agent": "Mozilla/5.0 IBEX-Technical-Desk/1.0"
      }
    });
    if (!response.ok) throw new Error(`Yahoo Finance fundamentals ${response.status}`);
    const payload = await response.json();
    const result = payload.quoteSummary && payload.quoteSummary.result && payload.quoteSummary.result[0];
    if (!result) throw new Error("Sin datos fundamentales");

    return {
      marketCap: rawValue(result.price && result.price.marketCap),
      trailingPE: rawValue(result.summaryDetail && result.summaryDetail.trailingPE),
      forwardPE: rawValue(result.summaryDetail && result.summaryDetail.forwardPE),
      dividendYield: rawValue(result.summaryDetail && result.summaryDetail.dividendYield),
      payoutRatio: rawValue(result.summaryDetail && result.summaryDetail.payoutRatio),
      beta: rawValue(result.summaryDetail && result.summaryDetail.beta),
      profitMargins: rawValue(result.financialData && result.financialData.profitMargins),
      revenueGrowth: rawValue(result.financialData && result.financialData.revenueGrowth),
      earningsGrowth: rawValue(result.financialData && result.financialData.earningsGrowth),
      debtToEquity: rawValue(result.financialData && result.financialData.debtToEquity),
      returnOnEquity: rawValue(result.financialData && result.financialData.returnOnEquity),
      recommendationMean: rawValue(result.financialData && result.financialData.recommendationMean),
      targetMeanPrice: rawValue(result.financialData && result.financialData.targetMeanPrice),
      sector: result.assetProfile && result.assetProfile.sector ? result.assetProfile.sector : null,
      industry: result.assetProfile && result.assetProfile.industry ? result.assetProfile.industry : null,
      source: "Yahoo Finance quoteSummary"
    };
  } catch (error) {
    return {
      error: error.message,
      source: "Yahoo Finance quoteSummary"
    };
  }
}

async function loadFundamentalOverrides() {
  if (fundamentalOverridesCache !== null) return fundamentalOverridesCache;
  const filePath = path.join(__dirname, "data", "fundamentals.json");
  try {
    const content = await fs.readFile(filePath, "utf-8");
    fundamentalOverridesCache = JSON.parse(content);
  } catch (error) {
    fundamentalOverridesCache = {};
  }
  return fundamentalOverridesCache;
}

function mergeFundamentals(providerData, overrideData) {
  if (!overrideData) return providerData;
  return {
    ...(providerData || {}),
    ...overrideData,
    source: overrideData.source || "data/fundamentals.json"
  };
}

function rawValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value.raw === "number") return Number.isFinite(value.raw) ? value.raw : null;
  return null;
}

function numberOrNull(value) {
  return Number.isFinite(value) ? Number(value) : null;
}

function toDate(unixSeconds) {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
}

function weekKey(unixSeconds) {
  const date = new Date(unixSeconds * 1000);
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day);
  return date.toISOString().slice(0, 10);
}

function monthKey(unixSeconds) {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 7);
}

function aggregateSeries(candles, bucketFn) {
  const groups = new Map();

  for (const candle of candles) {
    const key = bucketFn(candle.timestamp);
    let group = groups.get(key);
    if (!group) {
      group = {
        date: candle.date,
        timestamp: candle.timestamp,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        rawClose: candle.rawClose,
        volume: 0
      };
      groups.set(key, group);
    }
    group.date = candle.date;
    group.timestamp = candle.timestamp;
    group.high = Math.max(group.high, candle.high);
    group.low = Math.min(group.low, candle.low);
    group.close = candle.close;
    group.rawClose = candle.rawClose;
    group.volume += candle.volume || 0;
  }

  return Array.from(groups.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function sma(values, period, offset = 0) {
  const end = values.length - offset;
  const start = end - period;
  if (start < 0 || end <= 0) return null;
  return sum(values.slice(start, end)) / period;
}

function ema(values, period) {
  if (!Array.isArray(values) || values.length < period) return [];
  const multiplier = 2 / (period + 1);
  const result = new Array(values.length).fill(null);
  let previous = sma(values.slice(0, period), period);
  result[period - 1] = previous;
  for (let index = period; index < values.length; index += 1) {
    previous = ((values[index] - previous) * multiplier) + previous;
    result[index] = previous;
  }
  return result;
}

function rsi(values, period = 14) {
  if (!Array.isArray(values) || values.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let index = values.length - period; index < values.length; index += 1) {
    const change = values[index] - values[index - 1];
    if (change >= 0) gains += change;
    else losses += Math.abs(change);
  }
  if (losses === 0) return 100;
  const rs = (gains / period) / (losses / period);
  return 100 - (100 / (1 + rs));
}

function macd(values) {
  const ema12 = ema(values, 12);
  const ema26 = ema(values, 26);
  const line = values.map((_, index) => {
    if (ema12[index] === null || ema26[index] === null) return null;
    return ema12[index] - ema26[index];
  });
  const compactLine = line.filter((value) => value !== null);
  const compactSignal = ema(compactLine, 9);
  const signalValue = compactSignal[compactSignal.length - 1] ?? null;
  const lineValue = line[line.length - 1] ?? null;
  return {
    line: round(lineValue),
    signal: round(signalValue),
    histogram: lineValue !== null && signalValue !== null ? round(lineValue - signalValue) : null
  };
}

function atr(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length <= period) return null;
  const trueRanges = [];
  for (let index = 1; index < candles.length; index += 1) {
    const current = candles[index];
    const previous = candles[index - 1];
    trueRanges.push(Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    ));
  }
  return sma(trueRanges, period);
}

function roc(values, period) {
  if (!Array.isArray(values) || values.length <= period) return null;
  return pct(values[values.length - 1], values[values.length - 1 - period]);
}

function slopePct(values, period, offset = 5) {
  const current = sma(values, period);
  const previous = sma(values, period, offset);
  if (current === null || previous === null || previous === 0) return null;
  return ((current / previous) - 1) * 100;
}

function highest(values) {
  if (!values.length) return null;
  return Math.max(...values);
}

function lowest(values) {
  if (!values.length) return null;
  return Math.min(...values);
}

function pct(current, reference) {
  if (!Number.isFinite(current) || !Number.isFinite(reference) || reference === 0) return null;
  return ((current / reference) - 1) * 100;
}

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}

function analyzeTimeframe(series, label) {
  if (!series || series.length < 30) {
    return {
      label,
      score: 0,
      status: "sin datos",
      reason: "Historico insuficiente",
      ma: {},
      volume: {},
      latest: null,
      slopes: {}
    };
  }

  const closes = series.map((candle) => candle.close);
  const highs = series.map((candle) => candle.high);
  const lows = series.map((candle) => candle.low);
  const volumes = series.map((candle) => candle.volume || 0);
  const latest = series[series.length - 1];
  const previous = series[series.length - 2] || latest;
  const ma = Object.fromEntries(MA_PERIODS.map((period) => [period, sma(closes, period)]));
  const slopes = {
    20: slopePct(closes, 20, Math.min(5, Math.floor(series.length / 5))),
    50: slopePct(closes, 50, Math.min(10, Math.floor(series.length / 6))),
    200: slopePct(closes, 200, Math.min(20, Math.floor(series.length / 8)))
  };
  const volumeSma20 = sma(volumes, 20);
  const volumeRatio = volumeSma20 ? latest.volume / volumeSma20 : null;
  const prev20High = highest(highs.slice(Math.max(0, highs.length - 21), highs.length - 1));
  const recentLow10 = lowest(lows.slice(Math.max(0, lows.length - 10)));

  let score = 45;
  const observations = [];
  const availableMas = MA_PERIODS.filter((period) => ma[period] !== null);
  const close = latest.close;

  for (const period of availableMas) {
    const distance = pct(close, ma[period]);
    if (close > ma[period]) {
      score += period <= 20 ? 4 : period === 50 ? 6 : 8;
    } else {
      score -= period <= 20 ? 3 : period === 50 ? 6 : 9;
    }
    if (period === 20 && distance !== null && distance > 13) score -= 4;
    if (period === 50 && distance !== null && distance > 20) score -= 5;
  }

  if (ma[10] && ma[20] && ma[10] > ma[20]) score += 5;
  if (ma[20] && ma[50] && ma[20] > ma[50]) score += 7;
  if (ma[50] && ma[100] && ma[50] > ma[100]) score += 5;
  if (ma[100] && ma[200] && ma[100] > ma[200]) score += 5;
  if (ma[50] && ma[200] && ma[50] > ma[200] && close > ma[200]) score += 6;
  if (ma[50] && ma[200] && ma[50] < ma[200]) score -= 8;

  if (slopes[20] !== null) score += slopes[20] > 0 ? 6 : -5;
  if (slopes[50] !== null) score += slopes[50] > 0 ? 6 : -5;
  if (slopes[200] !== null) score += slopes[200] > 0 ? 3 : -3;

  if (volumeRatio !== null && label === "Diario") {
    const upCandle = close > previous.close;
    if (volumeRatio >= 1.25 && upCandle) score += 8;
    if (volumeRatio >= 1.35 && !upCandle) score -= 8;
    if (volumeRatio < 0.65) score -= 3;
  }

  if (prev20High !== null && close > prev20High) {
    score += volumeRatio !== null && volumeRatio > 1.05 ? 8 : 4;
    observations.push("ruptura de maximos recientes");
  }

  if (ma[20] && ma[50] && close > ma[20] && ma[20] > ma[50]) {
    const distanceTo20 = pct(close, ma[20]);
    if (distanceTo20 !== null && distanceTo20 >= 0 && distanceTo20 <= 6) {
      score += 5;
      observations.push("entrada no extendida sobre SMA20");
    }
    if (distanceTo20 !== null && distanceTo20 > 10) {
      score -= Math.min(16, (distanceTo20 - 10) * 1.6);
      observations.push("extension elevada frente a SMA20");
    }
  }

  if (ma[50]) {
    const distanceTo50 = pct(close, ma[50]);
    if (distanceTo50 !== null && distanceTo50 > 22) {
      score -= Math.min(14, (distanceTo50 - 22) * 0.9);
    }
  }

  if (ma[200] && close < ma[200]) {
    score -= 12;
    observations.push("precio bajo SMA200");
  }

  const alignment = movingAverageAlignment(ma);
  if (alignment === "alcista") observations.push("medias ordenadas al alza");
  if (alignment === "bajista") observations.push("medias ordenadas a la baja");

  const status = timeframeStatus(score);
  return {
    label,
    score: Math.round(clamp(score)),
    status,
    reason: observations.slice(0, 2).join(", ") || defaultReason(close, ma, volumeRatio),
    ma: roundObject(ma),
    distances: roundObject(Object.fromEntries(availableMas.map((period) => [period, pct(close, ma[period])]))),
    slopes: roundObject(slopes),
    volume: {
      latest: latest.volume,
      sma20: volumeSma20 === null ? null : Math.round(volumeSma20),
      ratio: volumeRatio === null ? null : round(volumeRatio, 2)
    },
    latest: {
      date: latest.date,
      open: round(latest.open),
      high: round(latest.high),
      low: round(latest.low),
      close: round(latest.close),
      rawClose: round(latest.rawClose),
      changePct: round(pct(latest.close, previous.close)),
      closeToHighPct: round(pct(latest.close, latest.high)),
      bodyPct: latest.open ? round(((latest.close - latest.open) / latest.open) * 100) : null
    },
    recentLow10: round(recentLow10),
    prev20High: round(prev20High)
  };
}

function buildTechnicalIndicators(candles, benchmarkCandles) {
  const closes = candles.map((candle) => candle.close);
  const latest = candles[candles.length - 1];
  const atr14 = atr(candles, 14);
  const returns = {
    d20: round(roc(closes, 20)),
    d60: round(roc(closes, 60)),
    d120: round(roc(closes, 120)),
    d252: round(roc(closes, 252))
  };
  const benchmarkCloses = benchmarkCandles ? benchmarkCandles.map((candle) => candle.close) : [];
  const benchmarkReturns = {
    d20: round(roc(benchmarkCloses, 20)),
    d60: round(roc(benchmarkCloses, 60)),
    d120: round(roc(benchmarkCloses, 120)),
    d252: round(roc(benchmarkCloses, 252))
  };

  return {
    rsi14: round(rsi(closes, 14)),
    macd: macd(closes),
    atr14: round(atr14),
    atr14Pct: atr14 && latest ? round((atr14 / latest.close) * 100) : null,
    returns,
    benchmarkReturns,
    relativeReturns: {
      d20: returns.d20 !== null && benchmarkReturns.d20 !== null ? round(returns.d20 - benchmarkReturns.d20) : null,
      d60: returns.d60 !== null && benchmarkReturns.d60 !== null ? round(returns.d60 - benchmarkReturns.d60) : null,
      d120: returns.d120 !== null && benchmarkReturns.d120 !== null ? round(returns.d120 - benchmarkReturns.d120) : null,
      d252: returns.d252 !== null && benchmarkReturns.d252 !== null ? round(returns.d252 - benchmarkReturns.d252) : null
    }
  };
}

function assessRelativeStrength(indicators) {
  if (!indicators || !indicators.relativeReturns) return 50;
  let score = 50;
  const weights = { d20: 0.2, d60: 0.35, d120: 0.25, d252: 0.2 };
  for (const [key, weight] of Object.entries(weights)) {
    const value = indicators.relativeReturns[key];
    if (value === null || value === undefined) continue;
    score += clamp(value * 2.2, -22, 22) * weight;
  }
  return Math.round(clamp(score));
}

function assessFundamentals(fundamentals, latestClose) {
  if (!fundamentals || fundamentals.error) {
    return {
      score: 50,
      label: "No disponible",
      positives: [],
      negatives: ["fundamentales no disponibles; score neutral"],
      data: fundamentals || {}
    };
  }

  let score = 50;
  const positives = [];
  const negatives = [];

  if (fundamentals.revenueGrowth !== null) {
    if (fundamentals.revenueGrowth > 0.06) {
      score += 12;
      positives.push("crecimiento de ingresos");
    } else if (fundamentals.revenueGrowth < -0.03) {
      score -= 10;
      negatives.push("ingresos en contraccion");
    }
  }

  if (fundamentals.earningsGrowth !== null) {
    if (fundamentals.earningsGrowth > 0.08) {
      score += 12;
      positives.push("crecimiento de beneficios");
    } else if (fundamentals.earningsGrowth < -0.05) {
      score -= 12;
      negatives.push("beneficio deteriorado");
    }
  }

  if (fundamentals.profitMargins !== null) {
    if (fundamentals.profitMargins > 0.12) {
      score += 8;
      positives.push("margenes solidos");
    } else if (fundamentals.profitMargins < 0.03) {
      score -= 8;
      negatives.push("margenes ajustados");
    }
  }

  if (fundamentals.returnOnEquity !== null) {
    if (fundamentals.returnOnEquity > 0.12) {
      score += 8;
      positives.push("ROE atractivo");
    } else if (fundamentals.returnOnEquity < 0.04) {
      score -= 8;
      negatives.push("ROE bajo");
    }
  }

  const valuation = fundamentals.forwardPE || fundamentals.trailingPE;
  if (valuation !== null) {
    if (valuation > 0 && valuation <= 14) {
      score += 10;
      positives.push("valoracion razonable");
    } else if (valuation > 28) {
      score -= 10;
      negatives.push("multiplo exigente");
    }
  }

  if (fundamentals.debtToEquity !== null) {
    if (fundamentals.debtToEquity <= 80) {
      score += 6;
      positives.push("deuda contenida");
    } else if (fundamentals.debtToEquity > 180) {
      score -= 10;
      negatives.push("apalancamiento elevado");
    }
  }

  if (fundamentals.dividendYield !== null) {
    if (fundamentals.dividendYield >= 0.025 && fundamentals.dividendYield <= 0.08) {
      score += 5;
      positives.push("dividendo util");
    } else if (fundamentals.dividendYield > 0.1) {
      score -= 5;
      negatives.push("dividendo potencialmente tensionado");
    }
  }

  if (fundamentals.targetMeanPrice !== null && latestClose) {
    const upside = pct(fundamentals.targetMeanPrice, latestClose);
    fundamentals.targetUpsidePct = round(upside);
    if (upside > 12) {
      score += 7;
      positives.push("precio objetivo con margen");
    } else if (upside < -5) {
      score -= 7;
      negatives.push("precio objetivo sin margen");
    }
  }

  if (fundamentals.recommendationMean !== null) {
    if (fundamentals.recommendationMean <= 2.2) {
      score += 4;
      positives.push("consenso favorable");
    } else if (fundamentals.recommendationMean >= 3.3) {
      score -= 4;
      negatives.push("consenso debil");
    }
  }

  const finalScore = Math.round(clamp(score));
  return {
    score: finalScore,
    label: finalScore >= 72 ? "Alta" : finalScore >= 58 ? "Correcta" : finalScore >= 45 ? "Mixta" : "Debil",
    positives: positives.slice(0, 4),
    negatives: negatives.slice(0, 4),
    data: roundFundamentalData(fundamentals)
  };
}

function roundFundamentalData(data) {
  return {
    marketCap: data.marketCap || null,
    trailingPE: round(data.trailingPE),
    forwardPE: round(data.forwardPE),
    dividendYield: data.dividendYield !== null ? round(data.dividendYield * 100) : null,
    beta: round(data.beta),
    profitMargins: data.profitMargins !== null ? round(data.profitMargins * 100) : null,
    revenueGrowth: data.revenueGrowth !== null ? round(data.revenueGrowth * 100) : null,
    earningsGrowth: data.earningsGrowth !== null ? round(data.earningsGrowth * 100) : null,
    debtToEquity: round(data.debtToEquity),
    returnOnEquity: data.returnOnEquity !== null ? round(data.returnOnEquity * 100) : null,
    recommendationMean: round(data.recommendationMean),
    targetMeanPrice: round(data.targetMeanPrice),
    targetUpsidePct: round(data.targetUpsidePct),
    sector: data.sector || null,
    industry: data.industry || null,
    source: data.source
  };
}

function assessShortTermOpportunity(timeframes, indicators, setupScore, relativeStrengthScore) {
  const daily = timeframes.daily;
  const weekly = timeframes.weekly;
  let score = (setupScore * 0.46) + (daily.score * 0.2) + (weekly.score * 0.14) + (relativeStrengthScore * 0.12);
  score += oscillatorAdjustment(indicators, "short");

  if (indicators.atr14Pct !== null) {
    if (indicators.atr14Pct <= 1.2) score -= 5;
    else if (indicators.atr14Pct <= 4.8) score += 5;
    else score -= 8;
  }

  const finalScore = Math.round(clamp(score));
  return {
    score: finalScore,
    label: finalScore >= 78 ? "Entrada cercana" : finalScore >= 64 ? "Vigilancia" : finalScore >= 50 ? "Esperar" : "Sin setup",
    drivers: shortDrivers(timeframes, indicators, setupScore, relativeStrengthScore)
  };
}

function assessLongTermOpportunity(timeframes, indicators, fundamentals, relativeStrengthScore) {
  const fundamentalScore = fundamentals ? fundamentals.score : 50;
  let score = (timeframes.monthly.score * 0.28) + (timeframes.weekly.score * 0.24) + (timeframes.daily.score * 0.1);
  score += (fundamentalScore * 0.26) + (relativeStrengthScore * 0.12);

  if (indicators.rsi14 !== null && indicators.rsi14 > 78) score -= 6;
  if (indicators.returns.d252 !== null && indicators.returns.d252 > 65) score -= 6;
  if (indicators.relativeReturns.d252 !== null && indicators.relativeReturns.d252 > 0) score += 5;
  if (indicators.atr14Pct !== null && indicators.atr14Pct > 6) score -= 6;

  const finalScore = Math.round(clamp(score));
  return {
    score: finalScore,
    label: finalScore >= 78 ? "Acumulacion" : finalScore >= 64 ? "Mantener en radar" : finalScore >= 50 ? "Esperar base" : "No prioritaria",
    drivers: longDrivers(timeframes, indicators, fundamentals, relativeStrengthScore)
  };
}

function oscillatorAdjustment(indicators, mode) {
  let score = 0;
  if (indicators.rsi14 !== null) {
    if (mode === "short") {
      if (indicators.rsi14 >= 45 && indicators.rsi14 <= 68) score += 9;
      else if (indicators.rsi14 > 74) score -= 12;
      else if (indicators.rsi14 < 35) score -= 5;
    }
  }
  if (indicators.macd.histogram !== null) {
    score += indicators.macd.histogram > 0 ? 6 : -4;
  }
  return score;
}

function shortDrivers(timeframes, indicators, setupScore, relativeStrengthScore) {
  const drivers = [];
  const daily = timeframes.daily;
  if (setupScore >= 72) drivers.push("setup de entrada razonable");
  if (daily.distances && daily.distances[20] !== null && daily.distances[20] <= 8) drivers.push("precio cerca de SMA20");
  if (daily.volume && daily.volume.ratio >= 0.85) drivers.push("volumen suficiente");
  if (indicators.rsi14 !== null) drivers.push(`RSI14 ${round(indicators.rsi14)}`);
  if (relativeStrengthScore >= 60) drivers.push("mejor que el IBEX");
  if (!drivers.length) drivers.push("sin catalizador tecnico claro");
  return drivers.slice(0, 4);
}

function longDrivers(timeframes, indicators, fundamentals, relativeStrengthScore) {
  const drivers = [];
  if (timeframes.monthly.score >= 65) drivers.push("mensual constructivo");
  if (timeframes.weekly.score >= 65) drivers.push("semanal acompana");
  if (fundamentals && fundamentals.score >= 60) drivers.push(`fundamental ${fundamentals.label.toLowerCase()}`);
  if (indicators.relativeReturns.d252 !== null && indicators.relativeReturns.d252 > 0) drivers.push("fuerza anual relativa");
  if (relativeStrengthScore < 45) drivers.push("fuerza relativa debil");
  if (!drivers.length) drivers.push("tesis de largo plazo no prioritaria");
  return drivers.slice(0, 4);
}

function movingAverageAlignment(ma) {
  if ([10, 20, 50, 100, 200].every((period) => ma[period] !== null)) {
    if (ma[10] > ma[20] && ma[20] > ma[50] && ma[50] > ma[100] && ma[100] > ma[200]) return "alcista";
    if (ma[10] < ma[20] && ma[20] < ma[50] && ma[50] < ma[100] && ma[100] < ma[200]) return "bajista";
  }
  return "mixto";
}

function timeframeStatus(score) {
  if (score >= 78) return "fuerte";
  if (score >= 64) return "constructivo";
  if (score >= 50) return "neutral";
  return "debil";
}

function defaultReason(close, ma, volumeRatio) {
  const parts = [];
  if (ma[50]) parts.push(close > ma[50] ? "precio sobre SMA50" : "precio bajo SMA50");
  if (ma[200]) parts.push(close > ma[200] ? "sesgo de fondo positivo" : "sesgo de fondo deteriorado");
  if (volumeRatio !== null) parts.push(volumeRatio >= 1 ? "volumen sobre media" : "volumen por debajo de media");
  return parts.join(", ");
}

function round(value, decimals = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function roundObject(source) {
  return Object.fromEntries(Object.entries(source).map(([key, value]) => [key, round(value)]));
}

function scoreSecurity(meta, candles, benchmarkCandles, rawFundamentals) {
  const daily = candles;
  const weekly = aggregateSeries(candles, weekKey);
  const monthly = aggregateSeries(candles, monthKey);
  const timeframes = {
    daily: analyzeTimeframe(daily, "Diario"),
    weekly: analyzeTimeframe(weekly, "Semanal"),
    monthly: analyzeTimeframe(monthly, "Mensual")
  };

  const available = Object.values(timeframes).filter((tf) => tf.latest);
  const weights = { daily: 0.45, weekly: 0.35, monthly: 0.2 };
  const weightedScore = Object.entries(timeframes).reduce((total, [key, tf]) => {
    return total + (tf.latest ? tf.score * weights[key] : 0);
  }, 0);
  const usedWeight = Object.entries(timeframes).reduce((total, [key, tf]) => {
    return total + (tf.latest ? weights[key] : 0);
  }, 0);
  const trendScore = usedWeight ? Math.round(weightedScore / usedWeight) : 0;
  const setupScore = assessEntryQuality(timeframes.daily);
  const latest = daily[daily.length - 1];
  const indicators = buildTechnicalIndicators(candles, benchmarkCandles);
  const relativeStrengthScore = assessRelativeStrength(indicators);
  const fundamentals = assessFundamentals(rawFundamentals, latest ? latest.close : null);
  const shortTerm = assessShortTermOpportunity(timeframes, indicators, setupScore, relativeStrengthScore);
  const longTerm = assessLongTermOpportunity(timeframes, indicators, fundamentals, relativeStrengthScore);
  const score = Math.round(clamp((shortTerm.score * 0.5) + (longTerm.score * 0.32) + (trendScore * 0.18)));
  const signal = classifySignal(score, timeframes, setupScore, shortTerm, longTerm);
  const plan = buildTradePlan(timeframes.daily, latest);
  const strategy = buildStrategy(signal, plan, shortTerm, longTerm);
  const backtest = runShortBacktest(daily);
  const qualityFilter = buildQualityFilter(plan, timeframes.daily, indicators, backtest);
  const finalDecision = buildFinalDecision(signal, strategy, qualityFilter, backtest);

  return {
    ...meta,
    score,
    trendScore,
    setupScore,
    relativeStrengthScore,
    fundamentalScore: fundamentals.score,
    signal,
    thesis: buildThesis(meta, score, trendScore, setupScore, timeframes, indicators, fundamentals, shortTerm, longTerm),
    plan,
    strategy,
    backtest,
    qualityFilter,
    finalDecision,
    indicators,
    fundamentals,
    horizons: {
      shortTerm,
      longTerm
    },
    lastDate: latest ? latest.date : null,
    lastClose: latest ? round(latest.close) : null,
    lastVolume: latest ? latest.volume : null,
    timeframes,
    chart: buildChartPayload(daily)
  };
}

function assessEntryQuality(daily) {
  if (!daily || !daily.latest) return 0;

  let score = 50;
  const close = daily.latest.close;
  const open = daily.latest.open;
  const d20 = daily.distances[20];
  const d50 = daily.distances[50];
  const d100 = daily.distances[100];
  const d200 = daily.distances[200];
  const volumeRatio = daily.volume.ratio;

  if (d20 !== null && d20 !== undefined) {
    if (d20 >= -1.5 && d20 <= 6) score += 18;
    else if (d20 > 6 && d20 <= 10) score += 5;
    else if (d20 > 10) score -= Math.min(25, 8 + ((d20 - 10) * 2.5));
    else if (d20 < -3) score -= 12;
  }

  if (d50 !== null && d50 !== undefined) {
    if (d50 >= 0 && d50 <= 18) score += 12;
    else if (d50 > 18 && d50 <= 26) score -= 6;
    else if (d50 > 26) score -= 16;
    else score -= 8;
  }

  if (d100 !== null && d100 > 0) score += 4;
  if (d200 !== null && d200 > 0) score += 5;
  if (d200 !== null && d200 > 45) score -= 8;

  if (daily.slopes[20] !== null) score += daily.slopes[20] > 0 ? 8 : -8;
  if (daily.slopes[50] !== null) score += daily.slopes[50] > 0 ? 5 : -5;

  if (volumeRatio !== null && volumeRatio !== undefined) {
    if (volumeRatio >= 1.2 && close >= open) score += 16;
    else if (volumeRatio >= 0.85 && volumeRatio < 1.2) score += 7;
    else if (volumeRatio < 0.7) score -= 12;
    if (volumeRatio >= 1.35 && close < open) score -= 18;
  }

  if (daily.prev20High && close > daily.prev20High) score += 12;
  else if (daily.prev20High && pct(close, daily.prev20High) >= -2) score += 5;

  if (open && close >= open) score += 4;
  else score -= 4;

  return Math.round(clamp(score));
}

function classifySignal(score, timeframes, setupScore, shortTerm, longTerm) {
  const daily = timeframes.daily.score;
  const weekly = timeframes.weekly.score;
  const monthly = timeframes.monthly.score;
  const volumeRatio = timeframes.daily.volume.ratio || 0;
  const d20 = timeframes.daily.distances[20];
  const d50 = timeframes.daily.distances[50];
  const notExtended = d20 !== null && d20 !== undefined && d20 >= -2 && d20 <= 8 && (d50 === null || d50 <= 20);
  const noDistribution = !(volumeRatio >= 1.35 && timeframes.daily.latest && timeframes.daily.latest.bodyPct < 0);

  if (shortTerm.score >= 78 && setupScore >= 72 && daily >= 70 && weekly >= 62 && volumeRatio >= 0.75 && notExtended && noDistribution) {
    return {
      rank: "candidata",
      label: "Entrada corto plazo",
      tone: "positive"
    };
  }

  if (longTerm.score >= 78 && monthly >= 62 && weekly >= 60) {
    return {
      rank: "largo",
      label: "Potencial largo plazo",
      tone: "positive"
    };
  }

  if ((shortTerm.score >= 64 && setupScore >= 54 && daily >= 58 && weekly >= 55) || longTerm.score >= 64) {
    return {
      rank: "vigilancia",
      label: "Vigilancia",
      tone: "watch"
    };
  }

  if (score >= 52) {
    return {
      rank: "neutral",
      label: "Esperar",
      tone: "neutral"
    };
  }

  return {
    rank: "descartar",
    label: "Descartar",
    tone: "negative"
  };
}

function buildTradePlan(daily, latest) {
  if (!daily.latest || !latest) {
    return {
      entry: null,
      stop: null,
      target: null,
      projectionPct: null,
      riskPct: null,
      note: "Sin plan tecnico por falta de datos"
    };
  }

  const entry = Math.max(latest.high * 1.002, latest.close * 1.003);
  const ma20 = daily.ma[20];
  const ma50 = daily.ma[50];
  const swingStop = daily.recentLow10 ? daily.recentLow10 * 0.995 : latest.low * 0.99;
  let stop = Math.max(swingStop, ma20 ? ma20 * 0.985 : swingStop);
  if (ma50 && stop > latest.close) stop = ma50 * 0.985;
  if (stop >= entry) stop = latest.low * 0.99;
  const risk = Math.max(entry - stop, entry * 0.01);
  const target = entry + risk * 2;

  return {
    entry: round(entry),
    stop: round(stop),
    target: round(target),
    projectionPct: round(((target / entry) - 1) * 100),
    riskPct: round((risk / entry) * 100),
    note: "Entrada condicionada a confirmacion sobre el maximo reciente"
  };
}

function buildStrategy(signal, plan, shortTerm, longTerm) {
  if (!plan || plan.entry === null) {
    return {
      action: "Sin estrategia",
      summary: "Sin estrategia operativa por falta de datos",
      projectionPct: null
    };
  }

  const projection = plan.projectionPct;
  const projectionText = projection !== null ? `${projection > 0 ? "+" : ""}${round(projection)}%` : "n/d";
  const entry = formatPriceText(plan.entry);
  const target = formatPriceText(plan.target);
  const stop = formatPriceText(plan.stop);

  if (signal.rank === "candidata") {
    return {
      action: "Entrada",
      summary: `Entrar sobre ${entry}; objetivo ${target}; proyeccion ${projectionText}; stop ${stop}.`,
      projectionPct: projection
    };
  }

  if (signal.rank === "largo") {
    return {
      action: "Acumulacion",
      summary: `Acumular solo si confirma sobre ${entry}; objetivo tecnico ${target}; proyeccion ${projectionText}; stop ${stop}.`,
      projectionPct: projection
    };
  }

  if (signal.rank === "vigilancia") {
    const label = shortTerm.score >= longTerm.score ? "entrada de corto plazo" : "tesis de largo plazo";
    return {
      action: "Vigilar",
      summary: `Vigilar ${label}; disparador ${entry}; objetivo ${target}; proyeccion ${projectionText}; stop ${stop}.`,
      projectionPct: projection
    };
  }

  return {
    action: "Esperar",
    summary: `Esperar mejor setup; disparador tecnico ${entry}; proyeccion potencial ${projectionText}.`,
    projectionPct: projection
  };
}

function formatPriceText(value) {
  if (value === null || value === undefined) return "n/d";
  return `${round(value)} EUR`;
}

function smaAt(values, period, endIndex) {
  const start = endIndex - period + 1;
  if (start < 0) return null;
  return sum(values.slice(start, endIndex + 1)) / period;
}

function rsiAt(values, period, endIndex) {
  if (endIndex < period) return null;
  let gains = 0;
  let losses = 0;
  for (let index = endIndex - period + 1; index <= endIndex; index += 1) {
    const change = values[index] - values[index - 1];
    if (change >= 0) gains += change;
    else losses += Math.abs(change);
  }
  if (losses === 0) return 100;
  const rs = (gains / period) / (losses / period);
  return 100 - (100 / (1 + rs));
}

function runShortBacktest(candles) {
  const closes = candles.map((candle) => candle.close);
  const highs = candles.map((candle) => candle.high);
  const lows = candles.map((candle) => candle.low);
  const volumes = candles.map((candle) => candle.volume || 0);
  const trades = [];
  const start = Math.max(220, candles.length - 520);
  const end = candles.length - 22;

  for (let index = start; index <= end; index += 1) {
    const ma20 = smaAt(closes, 20, index);
    const ma50 = smaAt(closes, 50, index);
    const ma200 = smaAt(closes, 200, index);
    const vol20 = smaAt(volumes, 20, index);
    const rsi14 = rsiAt(closes, 14, index);
    if (!ma20 || !ma50 || !ma200 || !vol20 || rsi14 === null) continue;

    const close = closes[index];
    const setup = close > ma20 && ma20 > ma50 && close > ma200 && pct(close, ma20) <= 8 && rsi14 >= 45 && rsi14 <= 74 && (volumes[index] / vol20) >= 0.75;
    if (!setup) continue;

    const entry = Math.max(highs[index] * 1.002, close * 1.003);
    const recentLow = lowest(lows.slice(Math.max(0, index - 9), index + 1));
    let stop = Math.max(recentLow * 0.995, ma20 * 0.985);
    if (stop >= entry) stop = lows[index] * 0.99;
    const risk = entry - stop;
    if (risk <= 0) continue;
    const target = entry + risk * 2;

    let outcome = "timeout";
    let rMultiple = 0;
    for (let forward = index + 1; forward <= Math.min(index + 20, candles.length - 1); forward += 1) {
      if (lows[forward] <= stop) {
        outcome = "loss";
        rMultiple = -1;
        break;
      }
      if (highs[forward] >= target) {
        outcome = "win";
        rMultiple = 2;
        break;
      }
    }
    if (outcome === "timeout") {
      rMultiple = (closes[Math.min(index + 20, candles.length - 1)] - entry) / risk;
    }
    trades.push({ outcome, rMultiple });
  }

  const total = trades.length;
  const wins = trades.filter((trade) => trade.rMultiple > 0).length;
  const losses = trades.filter((trade) => trade.rMultiple < 0).length;
  const expectancyR = total ? trades.reduce((acc, trade) => acc + trade.rMultiple, 0) / total : null;
  const winRate = total ? (wins / total) * 100 : null;
  return {
    trades: total,
    wins,
    losses,
    winRate: round(winRate),
    expectancyR: round(expectancyR, 2),
    label: total < 8 ? "Muestra baja" : expectancyR > 0.25 && winRate >= 42 ? "Favorable" : expectancyR > 0 ? "Aceptable" : "Debil"
  };
}

function buildQualityFilter(plan, daily, indicators, backtest) {
  const blocks = [];
  const warnings = [];
  const volumeRatio = daily.volume && daily.volume.ratio;
  const rsi14 = indicators.rsi14;
  const d20 = daily.distances && daily.distances[20];
  const d50 = daily.distances && daily.distances[50];
  const rel60 = indicators.relativeReturns && indicators.relativeReturns.d60;
  const macdHistogram = indicators.macd && indicators.macd.histogram;
  const resistanceRoom = plan && daily.prev20High ? pct(plan.target, Math.max(plan.entry, daily.prev20High)) : null;
  const riskReward = plan && plan.riskPct ? plan.projectionPct / plan.riskPct : null;

  if (!plan || plan.entry === null) blocks.push("sin plan operativo");
  if (plan && plan.projectionPct !== null && plan.projectionPct < 4) blocks.push("proyeccion menor al 4%");
  if (plan && plan.riskPct !== null && plan.riskPct > 9) blocks.push("stop demasiado alejado");
  if (riskReward !== null && riskReward < 1.65) blocks.push("ratio beneficio/riesgo insuficiente");
  if (indicators.atr14Pct !== null && indicators.atr14Pct > 5.5) blocks.push("volatilidad ATR elevada");
  if (rsi14 !== null && rsi14 > 72) blocks.push("RSI demasiado extendido");
  if (rsi14 !== null && rsi14 < 43) blocks.push("momentum insuficiente");
  if (d20 !== null && d20 > 8) blocks.push("precio alejado de SMA20");
  if (d50 !== null && d50 > 22) blocks.push("precio demasiado alejado de SMA50");
  if (macdHistogram !== null && macdHistogram < 0) blocks.push("MACD sin confirmacion");
  if (rel60 !== null && rel60 < -3) blocks.push("fuerza relativa 60d debil");
  if (resistanceRoom !== null && resistanceRoom < 3.5) blocks.push("poco margen hasta resistencia/objetivo");
  if (volumeRatio !== null && volumeRatio < 0.7) warnings.push("volumen pobre");
  if (volumeRatio !== null && volumeRatio >= 1.35 && daily.latest && daily.latest.bodyPct < 0) blocks.push("volumen alto en vela negativa");
  if (daily.latest && daily.latest.closeToHighPct !== null && daily.latest.closeToHighPct < -1.8) warnings.push("cierre lejos de maximos");
  if (rel60 !== null && rel60 > 5) warnings.push("fuerza relativa favorable");
  if (backtest.trades >= 8 && backtest.expectancyR !== null && backtest.expectancyR <= 0) blocks.push("backtest sin esperanza positiva");
  if (backtest.trades < 8) warnings.push("pocas senales historicas similares");

  return {
    passed: blocks.length === 0,
    blocks,
    warnings,
    score: Math.round(clamp(100 - (blocks.length * 18) - (warnings.filter((warning) => !warning.includes("favorable")).length * 5) + (warnings.some((warning) => warning.includes("favorable")) ? 5 : 0))),
    summary: blocks.length ? `No entrar todavia: ${blocks.join(", ")}.` : `Filtro de entrada OK: riesgo/proyeccion, momentum y fuerza relativa aceptables${warnings.length ? `; notas: ${warnings.join(", ")}` : ""}.`
  };
}

function buildFinalDecision(signal, strategy, qualityFilter, backtest) {
  if (signal.rank === "candidata" && qualityFilter.passed) {
    return {
      verdict: "Entrar si confirma",
      summary: `${strategy.summary} Backtest ${backtest.label}: ${backtest.trades} operaciones, acierto ${backtest.winRate ?? "n/d"}%, esperanza ${backtest.expectancyR ?? "n/d"}R.`
    };
  }
  if (signal.rank === "largo" && qualityFilter.passed) {
    return {
      verdict: "Acumular con confirmacion",
      summary: `${strategy.summary} Filtro de calidad aprobado; no perseguir si abre con hueco excesivo.`
    };
  }
  return {
    verdict: "No entrar ahora",
    summary: `${qualityFilter.summary} ${strategy.summary}`
  };
}

function buildThesis(meta, score, trendScore, setupScore, timeframes, indicators, fundamentals, shortTerm, longTerm) {
  const daily = timeframes.daily;
  const weekly = timeframes.weekly;
  const monthly = timeframes.monthly;
  const pieces = [];

  if (daily.score >= 70) pieces.push("el diario muestra traccion");
  else if (daily.score < 50) pieces.push("el diario todavia penaliza");
  else pieces.push("el diario esta en zona intermedia");

  if (weekly.score >= 65) pieces.push("el semanal acompana");
  else pieces.push("el semanal exige confirmacion");

  if (monthly.score >= 60) pieces.push("el mensual no contradice la tesis");
  else pieces.push("el mensual limita el margen de conviccion");

  const volumeRatio = daily.volume.ratio;
  if (volumeRatio !== null) {
    if (volumeRatio >= 1.25) pieces.push("volumen diario expansivo");
    else if (volumeRatio < 0.75) pieces.push("volumen diario pobre");
    else pieces.push("volumen diario normalizado");
  }

  if (indicators && indicators.relativeReturns.d60 !== null) {
    pieces.push(`fuerza relativa 60d ${indicators.relativeReturns.d60}%`);
  }
  if (fundamentals && fundamentals.label) {
    pieces.push(`fundamental ${fundamentals.label.toLowerCase()}`);
  }

  return `${meta.name}: score ${score}/100; corto ${shortTerm.score}/100, largo ${longTerm.score}/100, tendencia ${trendScore}/100, setup ${setupScore}/100; ${pieces.join(", ")}.`;
}

function buildChartPayload(daily) {
  const sample = daily.slice(-260);
  const closes = daily.map((candle) => candle.close);
  return sample.map((candle, index) => {
    const absoluteIndex = daily.length - sample.length + index + 1;
    const partialCloses = closes.slice(0, absoluteIndex);
    return {
      date: candle.date,
      close: round(candle.close),
      volume: candle.volume,
      ma20: round(sma(partialCloses, 20)),
      ma50: round(sma(partialCloses, 50)),
      ma200: round(sma(partialCloses, 200))
    };
  });
}

async function analyzeSymbol(meta, benchmarkCandles, fundamentalOverrides) {
  try {
    const [candles, fundamentals] = await Promise.all([
      fetchYahooHistory(meta.symbol),
      fetchYahooFundamentals(meta.symbol)
    ]);
    if (candles.length < 60) throw new Error("Historico insuficiente");
    return scoreSecurity(meta, candles, benchmarkCandles, mergeFundamentals(fundamentals, fundamentalOverrides[meta.symbol]));
  } catch (error) {
    return {
      ...meta,
      score: 0,
      trendScore: 0,
      setupScore: 0,
      relativeStrengthScore: 0,
      fundamentalScore: 0,
      signal: { rank: "error", label: "Sin datos", tone: "negative" },
      thesis: `${meta.name}: no se pudo recuperar historico (${error.message}).`,
      error: error.message,
      indicators: {},
      fundamentals: { score: 0, label: "Sin datos", data: {}, positives: [], negatives: [error.message] },
      strategy: { action: "Sin estrategia", summary: "Sin estrategia operativa por falta de datos", projectionPct: null },
      backtest: { trades: 0, wins: 0, losses: 0, winRate: null, expectancyR: null, label: "Sin datos" },
      qualityFilter: { passed: false, blocks: ["sin datos"], warnings: [], summary: "No entrar: sin datos." },
      finalDecision: { verdict: "No entrar ahora", summary: "No entrar: sin datos." },
      horizons: {
        shortTerm: { score: 0, label: "Sin datos", drivers: [] },
        longTerm: { score: 0, label: "Sin datos", drivers: [] }
      },
      lastDate: null,
      lastClose: null,
      lastVolume: null,
      timeframes: {},
      chart: []
    };
  }
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function getScan(force = false) {
  const now = Date.now();
  if (!force && scanCache && now - scanCache.createdAt < CACHE_TTL_MS) return scanCache.payload;

  const startedAt = new Date().toISOString();
  let benchmarkCandles = [];
  try {
    benchmarkCandles = await fetchYahooHistory("^IBEX");
  } catch (error) {
    benchmarkCandles = [];
  }
  const fundamentalOverrides = await loadFundamentalOverrides();
  const results = await mapLimit(IBEX35, 4, (meta) => analyzeSymbol(meta, benchmarkCandles, fundamentalOverrides));
  const signalPriority = { candidata: 5, largo: 4, vigilancia: 3, neutral: 2, descartar: 1, error: 0 };
  const sorted = results.sort((a, b) => {
    const priorityA = signalPriority[a.signal.rank] || 0;
    const priorityB = signalPriority[b.signal.rank] || 0;
    if (priorityB !== priorityA) return priorityB - priorityA;
    if (b.score !== a.score) return b.score - a.score;
    if ((b.setupScore || 0) !== (a.setupScore || 0)) return (b.setupScore || 0) - (a.setupScore || 0);
    return (b.trendScore || 0) - (a.trendScore || 0);
  });
  const candidates = sorted.filter((item) => item.signal.rank === "candidata");
  const longTerm = sorted.filter((item) => item.signal.rank === "largo");
  const watchlist = sorted.filter((item) => item.signal.rank === "vigilancia");
  const byShortTerm = sortByNestedScore(sorted, "shortTerm");
  const byLongTerm = sortByNestedScore(sorted, "longTerm");
  const payload = {
    generatedAt: new Date().toISOString(),
    startedAt,
    source: {
      priceData: "Yahoo Finance chart API, descarga local bajo demanda",
      benchmark: benchmarkCandles.length ? "^IBEX para fuerza relativa" : "Benchmark no disponible",
      fundamentals: "Yahoo Finance quoteSummary, si el emisor publica datos suficientes",
      indexComposition: "BME / MarketScreener, lista IBEX 35 revisada el 2026-06-01",
      note: "Herramienta informativa de analisis tecnico; no constituye asesoramiento financiero personalizado."
    },
    universe: IBEX35,
    summary: {
      total: sorted.length,
      candidates: candidates.length,
      longTerm: longTerm.length,
      watchlist: watchlist.length,
      best: candidates[0] || watchlist[0] || sorted[0] || null,
      bestShortTerm: byShortTerm[0] || null,
      bestLongTerm: byLongTerm[0] || null,
      marketTone: marketTone(sorted)
    },
    results: sorted
  };

  scanCache = { createdAt: now, payload };
  return payload;
}

function sortByNestedScore(items, horizonKey) {
  return [...items]
    .filter((item) => item.horizons && item.horizons[horizonKey])
    .sort((a, b) => {
      const scoreDiff = b.horizons[horizonKey].score - a.horizons[horizonKey].score;
      if (scoreDiff !== 0) return scoreDiff;
      return b.score - a.score;
    });
}

function marketTone(results) {
  const valid = results.filter((item) => !item.error);
  if (!valid.length) return "Sin lectura";
  const avg = valid.reduce((total, item) => total + item.score, 0) / valid.length;
  const above70 = valid.filter((item) => item.score >= 70).length;
  if (avg >= 68 && above70 >= 12) return "Constructivo";
  if (avg >= 58) return "Selectivo";
  return "Defensivo";
}

function csvEscape(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function toCsv(scan) {
  const headers = [
    "symbol",
    "name",
    "sector",
    "score",
    "shortTermScore",
    "shortTermLabel",
    "longTermScore",
    "longTermLabel",
    "trendScore",
    "setupScore",
    "relativeStrengthScore",
    "fundamentalScore",
    "signal",
    "lastDate",
    "lastClose",
    "volumeRatioDaily",
    "rsi14",
    "atr14Pct",
    "relativeReturn60d",
    "dailyScore",
    "weeklyScore",
    "monthlyScore",
    "entry",
    "stop",
    "target",
    "projectionPct",
    "strategy",
    "finalVerdict",
    "finalDecision",
    "qualityFilter",
    "entryFilterScore",
    "backtestTrades",
    "backtestWinRate",
    "backtestExpectancyR",
    "thesis"
  ];
  const rows = scan.results.map((item) => [
    item.symbol,
    item.name,
    item.sector,
    item.score,
    item.horizons && item.horizons.shortTerm ? item.horizons.shortTerm.score : "",
    item.horizons && item.horizons.shortTerm ? item.horizons.shortTerm.label : "",
    item.horizons && item.horizons.longTerm ? item.horizons.longTerm.score : "",
    item.horizons && item.horizons.longTerm ? item.horizons.longTerm.label : "",
    item.trendScore,
    item.setupScore,
    item.relativeStrengthScore,
    item.fundamentalScore,
    item.signal.label,
    item.lastDate,
    item.lastClose,
    item.timeframes.daily && item.timeframes.daily.volume ? item.timeframes.daily.volume.ratio : "",
    item.indicators ? item.indicators.rsi14 : "",
    item.indicators ? item.indicators.atr14Pct : "",
    item.indicators && item.indicators.relativeReturns ? item.indicators.relativeReturns.d60 : "",
    item.timeframes.daily ? item.timeframes.daily.score : "",
    item.timeframes.weekly ? item.timeframes.weekly.score : "",
    item.timeframes.monthly ? item.timeframes.monthly.score : "",
    item.plan && item.plan.entry,
    item.plan && item.plan.stop,
    item.plan && item.plan.target,
    item.plan && item.plan.projectionPct,
    item.strategy && item.strategy.summary,
    item.finalDecision && item.finalDecision.verdict,
    item.finalDecision && item.finalDecision.summary,
    item.qualityFilter && item.qualityFilter.summary,
    item.qualityFilter && item.qualityFilter.score,
    item.backtest && item.backtest.trades,
    item.backtest && item.backtest.winRate,
    item.backtest && item.backtest.expectancyR,
    item.thesis
  ]);
  return [headers, ...rows].map((row) => row.map(csvEscape).join(",")).join("\n");
}

async function serveStatic(req, res, pathname) {
  const publicDir = path.join(__dirname, "public");
  const safePath = pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
  const filePath = path.normalize(path.join(publicDir, safePath));

  if (!filePath.startsWith(publicDir)) {
    textResponse(res, 403, "Forbidden");
    return;
  }

  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) {
      textResponse(res, 404, "Not found");
      return;
    }
    const extension = path.extname(filePath);
    const body = await fs.readFile(filePath);
    res.writeHead(200, {
      "content-type": MIME_TYPES[extension] || "application/octet-stream",
      "cache-control": "no-cache"
    });
    res.end(body);
  } catch (error) {
    textResponse(res, 404, "Not found");
  }
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (url.pathname === "/api/symbols") {
      jsonResponse(res, 200, { universe: IBEX35 });
      return;
    }

    if (url.pathname === "/api/scan") {
      const force = url.searchParams.get("refresh") === "1";
      jsonResponse(res, 200, await getScan(force));
      return;
    }

    if (url.pathname === "/api/scan.csv") {
      const force = url.searchParams.get("refresh") === "1";
      const csv = toCsv(await getScan(force));
      textResponse(res, 200, csv, "text/csv; charset=utf-8");
      return;
    }

    await serveStatic(req, res, url.pathname);
  } catch (error) {
    jsonResponse(res, 500, { error: error.message });
  }
}

if (require.main === module) {
  const server = http.createServer(route);

  server.listen(PORT, HOST, () => {
    console.log(`IBEX Analyst App listening at http://${HOST}:${PORT}`);
  });
}

module.exports = {
  getScan,
  toCsv
};
