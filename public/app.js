"use strict";

const state = {
  scan: null,
  selectedSymbol: null,
  filter: "all",
  mode: "overall"
};

const $ = (selector) => document.querySelector(selector);
const els = {
  refreshButton: $("#refreshButton"),
  signalFilter: $("#signalFilter"),
  modeFilter: $("#modeFilter"),
  rankingBody: $("#rankingBody"),
  statusBadge: $("#statusBadge"),
  bestName: $("#bestName"),
  bestMeta: $("#bestMeta"),
  bestLongName: $("#bestLongName"),
  bestLongMeta: $("#bestLongMeta"),
  marketTone: $("#marketTone"),
  marketMeta: $("#marketMeta"),
  detailName: $("#detailName"),
  detailSignal: $("#detailSignal"),
  detailPrice: $("#detailPrice"),
  detailEntry: $("#detailEntry"),
  detailStop: $("#detailStop"),
  detailTarget: $("#detailTarget"),
  shortTermScore: $("#shortTermScore"),
  shortTermDrivers: $("#shortTermDrivers"),
  longTermScore: $("#longTermScore"),
  longTermDrivers: $("#longTermDrivers"),
  fundamentalScore: $("#fundamentalScore"),
  fundamentalDrivers: $("#fundamentalDrivers"),
  dailyScore: $("#dailyScore"),
  weeklyScore: $("#weeklyScore"),
  monthlyScore: $("#monthlyScore"),
  dailyReason: $("#dailyReason"),
  weeklyReason: $("#weeklyReason"),
  monthlyReason: $("#monthlyReason"),
  detailThesis: $("#detailThesis"),
  detailPlan: $("#detailPlan"),
  detailIndicators: $("#detailIndicators"),
  priceChart: $("#priceChart")
};

function euro(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "-";
  return new Intl.NumberFormat("es-ES", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: value < 10 ? 3 : 2
  }).format(value);
}

function number(value, decimals = 0) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "-";
  return new Intl.NumberFormat("es-ES", {
    maximumFractionDigits: decimals,
    minimumFractionDigits: decimals
  }).format(value);
}

function signedPct(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "-";
  return `${value > 0 ? "+" : ""}${number(value, 2)}%`;
}

function toneClass(item) {
  if (!item || !item.signal) return "neutral";
  if (item.signal.tone === "positive") return "positive";
  if (item.signal.tone === "watch") return "watch";
  if (item.signal.tone === "negative") return "negative";
  return "neutral";
}

function scoreForMode(item) {
  if (!item) return 0;
  if (state.mode === "shortTerm") return item.horizons?.shortTerm?.score || 0;
  if (state.mode === "longTerm") return item.horizons?.longTerm?.score || 0;
  return item.score || 0;
}

function setStatus(label, className = "") {
  els.statusBadge.textContent = label;
  els.statusBadge.className = `status-badge ${className}`.trim();
}

async function loadScan(force = false) {
  setStatus("Analizando", "loading");
  els.refreshButton.disabled = true;
  els.refreshButton.textContent = "Procesando";

  try {
    const response = await fetch(`/api/scan${force ? "?refresh=1" : ""}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.scan = await response.json();
    state.selectedSymbol = preferredSelection()?.symbol || null;
    render();
    setStatus("Actualizado");
  } catch (error) {
    setStatus("Error", "error");
    els.rankingBody.innerHTML = `<tr><td colspan="15" class="empty-state">No se pudo cargar el analisis: ${escapeHtml(error.message)}</td></tr>`;
  } finally {
    els.refreshButton.disabled = false;
    els.refreshButton.textContent = "Analizar";
  }
}

function preferredSelection() {
  if (!state.scan) return null;
  if (state.mode === "shortTerm") return state.scan.summary.bestShortTerm || state.scan.summary.best;
  if (state.mode === "longTerm") return state.scan.summary.bestLongTerm || state.scan.summary.best;
  return state.scan.summary.best || state.scan.results[0];
}

function filteredResults() {
  if (!state.scan) return [];
  const rows = state.filter === "all"
    ? state.scan.results
    : state.scan.results.filter((item) => item.signal.rank === state.filter);

  return [...rows].sort((a, b) => {
    const modeDiff = scoreForMode(b) - scoreForMode(a);
    if (modeDiff !== 0) return modeDiff;
    return (b.score || 0) - (a.score || 0);
  });
}

function render() {
  if (!state.scan) return;
  renderSummary();
  renderTable();
  const selected = state.scan.results.find((item) => item.symbol === state.selectedSymbol) || preferredSelection();
  renderDetail(selected);
}

function renderSummary() {
  const summary = state.scan.summary;
  const bestShort = summary.bestShortTerm || summary.best;
  const bestLong = summary.bestLongTerm || summary.best;
  els.bestName.textContent = bestShort ? bestShort.name : "-";
  els.bestMeta.textContent = bestShort ? `${bestShort.horizons?.shortTerm?.score || bestShort.score}/100 - ${bestShort.horizons?.shortTerm?.label || bestShort.signal.label}` : "Sin candidato";
  els.bestLongName.textContent = bestLong ? bestLong.name : "-";
  els.bestLongMeta.textContent = bestLong ? `${bestLong.horizons?.longTerm?.score || bestLong.score}/100 - ${bestLong.horizons?.longTerm?.label || bestLong.signal.label}` : "Sin candidato";
  els.marketTone.textContent = summary.marketTone;
  els.marketMeta.textContent = `${summary.total} valores - ${summary.candidates} entradas corto - ${summary.longTerm || 0} largo plazo`;
}

function renderTable() {
  const rows = filteredResults();
  if (!rows.length) {
    els.rankingBody.innerHTML = `<tr><td colspan="15" class="empty-state">Sin valores para el filtro seleccionado</td></tr>`;
    return;
  }

  els.rankingBody.innerHTML = rows.map((item) => {
    const tf = item.timeframes || {};
    const active = item.symbol === state.selectedSymbol ? "active" : "";
    const tone = toneClass(item);
    const indicators = item.indicators || {};
    return `
      <tr class="${active}" data-symbol="${escapeHtml(item.symbol)}">
        <td>
          <div class="score-cell"><span class="score-dot ${tone}"></span><strong>${scoreForMode(item)}</strong></div>
        </td>
        <td class="name-cell"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.symbol)} - ${escapeHtml(item.sector)}</span></td>
        <td class="strategy-cell"><span class="pill ${tone}">${escapeHtml(item.finalDecision?.verdict || item.signal.label)}</span><small>${escapeHtml(item.finalDecision?.summary || item.strategy?.summary || "-")}</small></td>
        <td>${item.horizons?.shortTerm?.score ?? "-"}</td>
        <td>${item.horizons?.longTerm?.score ?? "-"}</td>
        <td>${item.fundamentalScore ?? "-"}</td>
        <td>${euro(item.lastClose)}</td>
        <td>${number(indicators.rsi14, 1)}</td>
        <td>${number(indicators.atr14Pct, 2)}</td>
        <td>${signedPct(indicators.relativeReturns?.d60)}</td>
        <td>${tf.daily ? tf.daily.score : "-"}</td>
        <td>${tf.weekly ? tf.weekly.score : "-"}</td>
        <td>${tf.monthly ? tf.monthly.score : "-"}</td>
        <td>${item.plan ? euro(item.plan.entry) : "-"}</td>
        <td>${item.plan ? euro(item.plan.stop) : "-"}</td>
      </tr>
    `;
  }).join("");
}

function renderDetail(item) {
  if (!item) {
    clearChart();
    return;
  }

  const tone = toneClass(item);
  const indicators = item.indicators || {};
  const fundamentals = item.fundamentals || {};
  const fData = fundamentals.data || {};
  els.detailName.textContent = item.name;
  els.detailSignal.textContent = `${item.score}/100 - ${item.finalDecision?.verdict || item.signal.label}`;
  els.detailSignal.className = `pill ${tone}`;
  els.detailPrice.textContent = euro(item.lastClose);
  els.detailEntry.textContent = item.plan ? euro(item.plan.entry) : "-";
  els.detailStop.textContent = item.plan ? euro(item.plan.stop) : "-";
  els.detailTarget.textContent = item.plan ? euro(item.plan.target) : "-";
  els.detailThesis.textContent = item.thesis || "-";
  els.detailPlan.textContent = item.finalDecision ? `${item.finalDecision.summary} Filtro entrada: ${number(item.qualityFilter?.score)} /100. Riesgo tecnico: ${number(item.plan?.riskPct, 2)}%.` : "-";
  els.detailIndicators.textContent = `RSI14 ${number(indicators.rsi14, 1)} - MACD hist ${number(indicators.macd?.histogram, 3)} - ATR14 ${number(indicators.atr14Pct, 2)}% - Rel. 60d ${signedPct(indicators.relativeReturns?.d60)}.`;

  els.shortTermScore.textContent = item.horizons?.shortTerm ? `${item.horizons.shortTerm.score}/100 - ${item.horizons.shortTerm.label}` : "-";
  els.shortTermDrivers.textContent = joinDrivers(item.horizons?.shortTerm?.drivers);
  els.longTermScore.textContent = item.horizons?.longTerm ? `${item.horizons.longTerm.score}/100 - ${item.horizons.longTerm.label}` : "-";
  els.longTermDrivers.textContent = joinDrivers(item.horizons?.longTerm?.drivers);
  els.fundamentalScore.textContent = fundamentals.score !== undefined ? `${fundamentals.score}/100 - ${fundamentals.label}` : "-";
  els.fundamentalDrivers.textContent = fundamentalText(fundamentals, fData);
  if (item.backtest) {
    els.shortTermDrivers.textContent = `${els.shortTermDrivers.textContent} - Backtest ${item.backtest.label}: ${item.backtest.trades} ops, acierto ${number(item.backtest.winRate, 1)}%, esperanza ${number(item.backtest.expectancyR, 2)}R`;
  }

  const daily = item.timeframes.daily || {};
  const weekly = item.timeframes.weekly || {};
  const monthly = item.timeframes.monthly || {};
  els.dailyScore.textContent = daily.score !== undefined ? `${daily.score}/100` : "-";
  els.weeklyScore.textContent = weekly.score !== undefined ? `${weekly.score}/100` : "-";
  els.monthlyScore.textContent = monthly.score !== undefined ? `${monthly.score}/100` : "-";
  els.dailyReason.textContent = daily.reason || "-";
  els.weeklyReason.textContent = weekly.reason || "-";
  els.monthlyReason.textContent = monthly.reason || "-";

  drawChart(item.chart || []);
}

function joinDrivers(drivers) {
  return drivers && drivers.length ? drivers.join(" - ") : "-";
}

function fundamentalText(fundamentals, data) {
  const positives = fundamentals?.positives?.length ? fundamentals.positives.join(", ") : "sin positivos destacados";
  const negatives = fundamentals?.negatives?.length ? fundamentals.negatives.join(", ") : "sin alertas destacadas";
  const valuation = data?.forwardPE ? `PER fwd ${number(data.forwardPE, 1)}` : data?.trailingPE ? `PER ${number(data.trailingPE, 1)}` : "PER n/d";
  const upside = data?.targetUpsidePct !== null && data?.targetUpsidePct !== undefined ? `potencial consenso ${signedPct(data.targetUpsidePct)}` : "potencial consenso n/d";
  return `${valuation} - ${upside}. + ${positives}. - ${negatives}.`;
}

function drawChart(points) {
  const canvas = els.priceChart;
  const ctx = canvas.getContext("2d");
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.floor(rect.width * ratio));
  canvas.height = Math.max(1, Math.floor(rect.height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

  const width = rect.width;
  const height = rect.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#fffaf1";
  ctx.fillRect(0, 0, width, height);

  if (points.length < 2) {
    ctx.fillStyle = "#69716d";
    ctx.fillText("Sin historico", 24, 34);
    return;
  }

  const padding = { top: 20, right: 16, bottom: 34, left: 46 };
  const values = points.flatMap((point) => [point.close, point.ma20, point.ma50, point.ma200].filter(Boolean));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const x = (index) => padding.left + (index / (points.length - 1)) * (width - padding.left - padding.right);
  const y = (value) => padding.top + (1 - (value - min) / range) * (height - padding.top - padding.bottom);

  ctx.strokeStyle = "#e4d9c8";
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i += 1) {
    const gy = padding.top + (i / 3) * (height - padding.top - padding.bottom);
    ctx.beginPath();
    ctx.moveTo(padding.left, gy);
    ctx.lineTo(width - padding.right, gy);
    ctx.stroke();
  }

  drawLine(ctx, points, "ma200", x, y, "#7b817d", 1.2);
  drawLine(ctx, points, "ma50", x, y, "#246b7a", 1.5);
  drawLine(ctx, points, "ma20", x, y, "#9a6b15", 1.4);
  drawLine(ctx, points, "close", x, y, "#1e7a54", 2.2);

  const last = points[points.length - 1];
  ctx.fillStyle = "#262927";
  ctx.font = "12px Inter, sans-serif";
  ctx.fillText(`${last.date} - ${euro(last.close)}`, padding.left, height - 12);
  ctx.fillStyle = "#69716d";
  ctx.fillText(`SMA20 ${euro(last.ma20)} - SMA50 ${euro(last.ma50)} - SMA200 ${euro(last.ma200)}`, Math.min(width - 330, padding.left + 210), height - 12);
}

function drawLine(ctx, points, key, x, y, strokeStyle, lineWidth) {
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  let started = false;
  points.forEach((point, index) => {
    const value = point[key];
    if (value === null || value === undefined) return;
    if (!started) {
      ctx.moveTo(x(index), y(value));
      started = true;
    } else {
      ctx.lineTo(x(index), y(value));
    }
  });
  if (started) ctx.stroke();
}

function clearChart() {
  const canvas = els.priceChart;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

els.refreshButton.addEventListener("click", () => loadScan(true));
els.signalFilter.addEventListener("change", (event) => {
  state.filter = event.target.value;
  renderTable();
});
els.modeFilter.addEventListener("change", (event) => {
  state.mode = event.target.value;
  const preferred = preferredSelection();
  state.selectedSymbol = preferred ? preferred.symbol : state.selectedSymbol;
  render();
});
els.rankingBody.addEventListener("click", (event) => {
  const row = event.target.closest("tr[data-symbol]");
  if (!row || !state.scan) return;
  state.selectedSymbol = row.dataset.symbol;
  render();
});
window.addEventListener("resize", () => {
  if (!state.scan) return;
  const selected = state.scan.results.find((item) => item.symbol === state.selectedSymbol) || preferredSelection();
  renderDetail(selected);
});

loadScan(false);
