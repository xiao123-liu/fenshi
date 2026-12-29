import { dailyIndicators, intradayIndicators } from './domain.js';

const COLORS = {
  grid: 'rgba(36, 56, 88, 0.10)',
  text: '#738097',
  textStrong: '#172033',
  up: '#e5484d',
  down: '#11a477',
  price: '#172033',
  average: '#d48600',
  ma5: '#c47b00',
  ma20: '#6f58d9',
  dif: '#2563eb',
  dea: '#dd6548',
  zero: 'rgba(55, 72, 102, 0.38)'
};

function prepare(canvas) {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(280, Math.round(rect.width || canvas.clientWidth || 320));
  const height = Math.max(190, Math.round(rect.height || canvas.clientHeight || 240));
  const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  context.lineJoin = 'round';
  context.lineCap = 'round';
  return { context, width, height };
}

function price(value, digits = 2) {
  return Number(value).toFixed(digits);
}

function line(context, points, color, width = 1.5) {
  context.beginPath();
  let started = false;
  for (const point of points) {
    if (!point) continue;
    if (!started) {
      context.moveTo(point.x, point.y);
      started = true;
    } else {
      context.lineTo(point.x, point.y);
    }
  }
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}

function drawGrid(context, bounds, labels, currentY = null) {
  context.font = '11px system-ui, -apple-system, sans-serif';
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  for (let index = 0; index < 4; index += 1) {
    const ratio = index / 3;
    const y = bounds.top + (bounds.bottom - bounds.top) * ratio;
    context.beginPath();
    context.moveTo(bounds.left, y);
    context.lineTo(bounds.right, y);
    context.strokeStyle = index === currentY ? 'rgba(194,125,0,.44)' : COLORS.grid;
    context.setLineDash(index === currentY ? [4, 3] : []);
    context.lineWidth = 1;
    context.stroke();
    context.setLineDash([]);
    const value = labels.max - (labels.max - labels.min) * ratio;
    context.fillStyle = index === currentY ? COLORS.average : COLORS.text;
    context.fillText(price(value), 4, y);
  }
}

function drawTrades(context, trades, xAt, yAt, mode) {
  for (const item of trades) {
    if (!item || item.side === undefined) continue;
    const x = xAt(item.step);
    if (!Number.isFinite(x)) continue;
    const y = yAt(item.step);
    if (!Number.isFinite(y)) continue;
    const isBuy = item.side === 'B';
    const markerY = mode === 'intraday'
      ? y + (isBuy ? 20 : -20)
      : y + (isBuy ? 19 : -19);
    context.beginPath();
    context.moveTo(x, markerY + (isBuy ? -8 : 8));
    context.lineTo(x - 6, markerY + (isBuy ? 2 : -2));
    context.lineTo(x + 6, markerY + (isBuy ? 2 : -2));
    context.closePath();
    context.fillStyle = isBuy ? COLORS.up : COLORS.down;
    context.fill();
    context.beginPath();
    context.arc(x, markerY, 8.5, 0, Math.PI * 2);
    context.fillStyle = '#ffffff';
    context.fill();
    context.strokeStyle = isBuy ? COLORS.up : COLORS.down;
    context.lineWidth = 1.5;
    context.stroke();
    context.fillStyle = COLORS.textStrong;
    context.font = '700 10px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(item.side, x, markerY + 0.5);
  }
}

function drawTimeLabel(context, x, y, text, align = 'center') {
  context.fillStyle = COLORS.text;
  context.font = '10px system-ui, -apple-system, sans-serif';
  context.textAlign = align;
  context.textBaseline = 'alphabetic';
  context.fillText(text, x, y);
}

function drawPanel(context, bounds, title, range, value = null, color = COLORS.text) {
  context.fillStyle = 'rgba(247, 249, 253, 0.94)';
  context.fillRect(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
  context.strokeStyle = 'rgba(36, 56, 88, 0.12)';
  context.lineWidth = 1;
  context.strokeRect(bounds.left + 0.5, bounds.top + 0.5, bounds.right - bounds.left - 1, bounds.bottom - bounds.top - 1);
  context.font = '600 9px system-ui, -apple-system, sans-serif';
  context.textAlign = 'left';
  context.textBaseline = 'top';
  context.fillStyle = color;
  context.fillText(title, bounds.left + 7, bounds.top + 5);
  if (value !== null && Number.isFinite(value)) {
    context.textAlign = 'right';
    context.fillStyle = COLORS.textStrong;
    context.fillText(value.toFixed(2), bounds.right - 6, bounds.top + 5);
  }
  const plot = {
    left: bounds.left,
    right: bounds.right,
    top: bounds.top + 20,
    bottom: bounds.bottom - 5
  };
  context.font = '9px system-ui, -apple-system, sans-serif';
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  for (const ratio of [0, 0.5, 1]) {
    const y = plot.top + (plot.bottom - plot.top) * ratio;
    context.beginPath();
    context.moveTo(plot.left + 46, y);
    context.lineTo(plot.right - 3, y);
    context.strokeStyle = COLORS.grid;
    context.setLineDash(ratio === 0.5 ? [3, 3] : []);
    context.lineWidth = 1;
    context.stroke();
    context.setLineDash([]);
    const label = range.max - (range.max - range.min) * ratio;
    context.fillStyle = COLORS.text;
    context.fillText(Math.abs(label) >= 100 ? label.toFixed(0) : label.toFixed(1), bounds.left + 5, y);
  }
  return plot;
}

function drawSeries(context, values, xAt, yAt, end, color, width = 1.35) {
  const points = values.slice(0, end + 1).map((value, index) =>
    Number.isFinite(value) ? { x: xAt(index), y: yAt(value) } : null
  );
  line(context, points, color, width);
}

function drawVerticalCursor(context, x, boundsList) {
  for (const bounds of boundsList) {
    context.beginPath();
    context.moveTo(x, bounds.top);
    context.lineTo(x, bounds.bottom);
    context.strokeStyle = 'rgba(23,32,51,.34)';
    context.lineWidth = 1;
    context.stroke();
  }
}

export function drawIntradayChart(canvas, dataset, currentIndex, trades = [], options = {}) {
  const { context, width, height } = prepare(canvas);
  const points = dataset.points;
  const revealAll = Boolean(options.revealAll);
  const drawEnd = revealAll ? points.length - 1 : Math.max(0, Math.min(currentIndex, points.length - 1));
  const cursor = Math.max(0, Math.min(currentIndex, points.length - 1));
  const indicators = intradayIndicators(dataset, drawEnd);
  const left = 48;
  const right = width - 10;
  const top = 18;
  const mainHeight = Math.max(150, Math.round(height * 0.27));
  const bounds = { left, right, top, bottom: top + mainHeight };
  const panelStart = bounds.bottom + 19;
  const panelBottom = height - 25;
  const panelGap = 7;
  const panelHeight = Math.max(62, (panelBottom - panelStart - panelGap * 3) / 4);
  const panelBounds = Array.from({ length: 4 }, (_, index) => {
    const panelTop = panelStart + index * (panelHeight + panelGap);
    return { left, right, top: panelTop, bottom: panelTop + panelHeight };
  });
  const visible = points.slice(0, drawEnd + 1);
  const values = visible.flatMap((point) => [point.price, point.average]);
  values.push(dataset.previousClose);
  let min = Math.min(...values);
  let max = Math.max(...values);
  const padding = Math.max((max - min) * 0.12, max * 0.002);
  min -= padding;
  max += padding;
  const xAt = (index) => left + (index / Math.max(1, points.length - 1)) * (right - left);
  const yAt = (value) => bounds.top + ((max - value) / (max - min)) * (bounds.bottom - bounds.top);
  drawGrid(context, bounds, { min, max });

  const baseline = yAt(dataset.previousClose);
  context.beginPath();
  context.moveTo(bounds.left, baseline);
  context.lineTo(bounds.right, baseline);
  context.setLineDash([4, 4]);
  context.strokeStyle = 'rgba(55,72,102,.32)';
  context.lineWidth = 1;
  context.stroke();
  context.setLineDash([]);

  const pricePoints = visible.map((point, index) => ({ x: xAt(index), y: yAt(point.price) }));
  if (pricePoints.length > 1) {
    const gradient = context.createLinearGradient(0, bounds.top, 0, bounds.bottom);
    gradient.addColorStop(0, 'rgba(37,99,235,.18)');
    gradient.addColorStop(1, 'rgba(37,99,235,0)');
    context.beginPath();
    context.moveTo(pricePoints[0].x, bounds.bottom);
    for (const point of pricePoints) context.lineTo(point.x, point.y);
    context.lineTo(pricePoints.at(-1).x, bounds.bottom);
    context.closePath();
    context.fillStyle = gradient;
    context.fill();
  }
  line(context, pricePoints, options.revealAll ? '#245dcc' : COLORS.price, 2);
  const averagePoints = visible.map((point, index) => ({ x: xAt(index), y: yAt(point.average) }));
  line(context, averagePoints, COLORS.average, 1.5);

  if (cursor <= drawEnd) {
    const cursorX = xAt(cursor);
    context.beginPath();
    context.moveTo(cursorX, bounds.top);
    context.lineTo(cursorX, bounds.bottom);
    context.strokeStyle = 'rgba(23,32,51,.38)';
    context.lineWidth = 1;
    context.stroke();
    const cursorY = yAt(points[cursor].price);
    context.beginPath();
    context.arc(cursorX, cursorY, 3.5, 0, Math.PI * 2);
    context.fillStyle = COLORS.price;
    context.fill();
  }

  const visibleTrades = trades.filter((item) => item.step <= drawEnd);
  drawTrades(
    context,
    visibleTrades,
    (step) => xAt(step),
    (step) => yAt(points[Math.max(0, Math.min(step, points.length - 1))].price),
    'intraday'
  );
  const labelIndexes = [0, Math.floor(drawEnd / 2), drawEnd];
  labelIndexes.forEach((index, position) => {
    const align = position === 0 ? 'left' : position === labelIndexes.length - 1 ? 'right' : 'center';
    drawTimeLabel(context, xAt(index), height - 7, points[index].time, align);
  });
  context.fillStyle = COLORS.textStrong;
  context.font = '600 11px system-ui, sans-serif';
  context.textAlign = 'right';
  context.fillText(
    `${price(points[drawEnd].price)}  ${points[drawEnd].price >= dataset.previousClose ? '+' : ''}${price(((points[drawEnd].price / dataset.previousClose) - 1) * 100)}%`,
    bounds.right,
    12
  );

  const shanghaiValues = indicators.shanghai.filter(Number.isFinite);
  const shanghaiAbs = Math.max(0.25, ...shanghaiValues.map(Math.abs));
  const shanghaiRange = { min: -shanghaiAbs, max: shanghaiAbs };
  const shanghaiPlot = drawPanel(
    context,
    panelBounds[0],
    '上证指数 · (现价-昨收)/昨收×100×15',
    shanghaiRange,
    indicators.shanghai[drawEnd],
    '#172033'
  );
  const shanghaiY = (value) =>
    shanghaiPlot.top + ((shanghaiRange.max - value) / (shanghaiRange.max - shanghaiRange.min)) *
    (shanghaiPlot.bottom - shanghaiPlot.top);
  const shanghaiZero = shanghaiY(0);
  context.beginPath();
  context.moveTo(left + 46, shanghaiZero);
  context.lineTo(right - 3, shanghaiZero);
  context.setLineDash([3, 3]);
  context.strokeStyle = '#8a94a6';
  context.lineWidth = 1;
  context.stroke();
  context.setLineDash([]);
  drawSeries(context, indicators.shanghai, xAt, shanghaiY, drawEnd, '#172033', 1.7);

  const t0Range = { min: -10, max: 110 };
  const t0Plot = drawPanel(
    context,
    panelBounds[1],
    '分时 T+0 · 多方(紫) 空方(绿) · 6.78/44/90',
    t0Range,
    indicators.t0.bull[drawEnd],
    '#b423b8'
  );
  const t0Y = (value) =>
    t0Plot.top + ((t0Range.max - value) / (t0Range.max - t0Range.min)) * (t0Plot.bottom - t0Plot.top);
  const subWidth = Math.max(1.2, Math.min(5.5, (right - left - 46) / points.length * 0.72));
  for (let index = 0; index <= drawEnd; index += 1) {
    const value = indicators.absorb.main[index] * 0.33;
    const y = t0Y(value);
    context.fillStyle = 'rgba(235,177,28,.26)';
    context.fillRect(xAt(index) - subWidth / 2, y, subWidth, Math.max(1, t0Y(0) - y));
  }
  for (const threshold of indicators.t0.thresholds) {
    context.beginPath();
    context.moveTo(left + 46, t0Y(threshold));
    context.lineTo(right - 3, t0Y(threshold));
    context.setLineDash([3, 4]);
    context.strokeStyle = threshold === 6.78 ? 'rgba(229,72,77,.35)' : 'rgba(101,116,139,.28)';
    context.lineWidth = 1;
    context.stroke();
  }
  context.setLineDash([]);
  drawSeries(context, indicators.t0.bear, xAt, t0Y, drawEnd, '#11a477', 1.2);
  drawSeries(context, indicators.t0.bull, xAt, t0Y, drawEnd, '#b423b8', 1.7);
  indicators.t0.rsi.forEach((value, index) => {
    if (index === 0 || index > drawEnd) return;
    if (indicators.t0.rsi[index - 1] >= 88.8 && value < 88.8) {
      context.beginPath();
      context.arc(xAt(index), t0Y(90), 2.6, 0, Math.PI * 2);
      context.fillStyle = '#e58b24';
      context.fill();
    }
  });

  const buildValues = indicators.build.values;
  const buildMax = Math.max(0.5, ...buildValues.filter(Number.isFinite)) * 1.12;
  const buildRange = { min: 0, max: buildMax };
  const buildPlot = drawPanel(
    context,
    panelBounds[2],
    '主力建仓 · 上升红柱 / 回落绿柱',
    buildRange,
    buildValues[drawEnd],
    '#d13d42'
  );
  const buildY = (value) =>
    buildPlot.top + ((buildRange.max - Math.max(0, value)) / buildRange.max) * (buildPlot.bottom - buildPlot.top);
  for (let index = 0; index <= drawEnd; index += 1) {
    const value = buildValues[index];
    const previous = index ? buildValues[index - 1] : value;
    const y = buildY(value);
    context.fillStyle = value >= previous ? 'rgba(229,72,77,.78)' : 'rgba(17,164,119,.78)';
    context.fillRect(xAt(index) - subWidth / 2, y, subWidth, Math.max(1, buildPlot.bottom - y));
  }

  const absorb = indicators.absorb;
  const absorbMax = Math.max(0.25, ...absorb.raw.filter(Number.isFinite)) * 1.14;
  const absorbRange = { min: 0, max: absorbMax };
  const absorbPlot = drawPanel(
    context,
    panelBounds[3],
    '主力吸货/吸筹(紫柱) · 风险(绿) · 涨跌(红)',
    absorbRange,
    absorb.raw[drawEnd],
    '#8b2bd8'
  );
  const absorbY = (value) =>
    absorbPlot.top + ((absorbRange.max - Math.max(0, value)) / absorbRange.max) * (absorbPlot.bottom - absorbPlot.top);
  for (let index = 0; index <= drawEnd; index += 1) {
    const y = absorbY(absorb.raw[index]);
    context.fillStyle = 'rgba(139,43,216,.62)';
    context.fillRect(xAt(index) - subWidth / 2, y, subWidth, Math.max(1, absorbPlot.bottom - y));
  }
  const riskScaled = absorb.risk.map((value) => value / 100 * absorbRange.max);
  const riseScaled = absorb.rise.map((value) => Math.max(0, value) / 100 * absorbRange.max);
  drawSeries(context, riskScaled, xAt, absorbY, drawEnd, '#11a477', 1.35);
  drawSeries(context, riseScaled, xAt, absorbY, drawEnd, '#e5484d', 1.35);

  if (cursor <= drawEnd) {
    drawVerticalCursor(context, xAt(cursor), [
      { top: bounds.top, bottom: bounds.bottom },
      ...panelBounds.map((panel) => ({ top: panel.top + 20, bottom: panel.bottom - 5 }))
    ]);
  }
}

export function drawDailyChart(canvas, dataset, currentIndex, trades = [], options = {}) {
  const { context, width, height } = prepare(canvas);
  const bars = dataset.bars;
  const revealAll = Boolean(options.revealAll);
  const drawEnd = revealAll ? bars.length - 1 : Math.max(0, Math.min(currentIndex, bars.length - 1));
  const cursor = Math.max(0, Math.min(currentIndex, bars.length - 1));
  const visibleBars = bars.slice(0, drawEnd + 1);
  const indicators = dailyIndicators(visibleBars);
  const left = 48;
  const right = width - 10;
  const plotWidth = right - left;
  const main = { left, right, top: 18, bottom: Math.round(height * 0.66) };
  const macd = { left, right, top: main.bottom + 18, bottom: height - 22 };
  const xAt = (index) => left + ((index + 0.5) / bars.length) * plotWidth;

  const priceValues = [];
  visibleBars.forEach((bar, index) => {
    priceValues.push(bar.high, bar.low);
    if (indicators.ma5[index] !== null) priceValues.push(indicators.ma5[index]);
    if (indicators.ma20[index] !== null) priceValues.push(indicators.ma20[index]);
  });
  let min = Math.min(...priceValues);
  let max = Math.max(...priceValues);
  const padding = Math.max((max - min) * 0.08, max * 0.002);
  min -= padding;
  max += padding;
  const yAt = (value) => main.top + ((max - value) / (max - min)) * (main.bottom - main.top);
  drawGrid(context, main, { min, max });

  const slot = plotWidth / bars.length;
  const candleWidth = Math.max(1.4, Math.min(8, slot * 0.58));
  visibleBars.forEach((bar, index) => {
    const x = xAt(index);
    const rising = bar.close >= bar.open;
    const color = rising ? COLORS.up : COLORS.down;
    context.strokeStyle = color;
    context.lineWidth = Math.max(1, candleWidth * 0.22);
    context.beginPath();
    context.moveTo(x, yAt(bar.high));
    context.lineTo(x, yAt(bar.low));
    context.stroke();
    const openY = yAt(bar.open);
    const closeY = yAt(bar.close);
    const top = Math.min(openY, closeY);
    const bodyHeight = Math.max(1, Math.abs(closeY - openY));
    context.fillStyle = color;
    context.fillRect(x - candleWidth / 2, top, candleWidth, bodyHeight);
  });

  const ma5Points = indicators.ma5.map((value, index) =>
    value === null || index > drawEnd ? null : ({ x: xAt(index), y: yAt(value) })
  );
  const ma20Points = indicators.ma20.map((value, index) =>
    value === null || index > drawEnd ? null : ({ x: xAt(index), y: yAt(value) })
  );
  line(context, ma5Points, COLORS.ma5, 1.3);
  line(context, ma20Points, COLORS.ma20, 1.3);

  const macdValues = [
    ...indicators.histogram.map(Math.abs),
    ...indicators.dif.map(Math.abs),
    ...indicators.dea.map(Math.abs)
  ];
  const macdMax = Math.max(...macdValues, 0.001) * 1.15;
  const macdMid = (macd.top + macd.bottom) / 2;
  const macdY = (value) => macdMid - (value / macdMax) * ((macd.bottom - macd.top) / 2);
  context.beginPath();
  context.moveTo(left, macdMid);
  context.lineTo(right, macdMid);
  context.strokeStyle = COLORS.zero;
  context.lineWidth = 1;
  context.stroke();
  indicators.histogram.forEach((value, index) => {
    if (index > drawEnd) return;
    const x = xAt(index);
    const y = macdY(value);
    context.fillStyle = value >= 0 ? 'rgba(242,85,90,.72)' : 'rgba(31,201,142,.72)';
    context.fillRect(x - candleWidth / 2, Math.min(y, macdMid), candleWidth, Math.max(1, Math.abs(y - macdMid)));
  });
  const difLine = indicators.dif.map((value, index) =>
    index > drawEnd ? null : ({ x: xAt(index), y: macdY(value) })
  );
  const deaLine = indicators.dea.map((value, index) =>
    index > drawEnd ? null : ({ x: xAt(index), y: macdY(value) })
  );
  line(context, difLine, COLORS.dif, 1.2);
  line(context, deaLine, COLORS.dea, 1.2);

  if (revealAll && cursor < drawEnd) {
    const shadeX = xAt(cursor) + Math.max(1, slot / 2);
    context.fillStyle = 'rgba(255,255,255,.62)';
    context.fillRect(shadeX, main.top, right - shadeX, main.bottom - main.top);
    context.fillRect(shadeX, macd.top, right - shadeX, macd.bottom - macd.top);
  }
  const cursorX = xAt(cursor);
  context.beginPath();
  context.moveTo(cursorX, main.top);
  context.lineTo(cursorX, macd.bottom);
  context.setLineDash([3, 3]);
  context.strokeStyle = 'rgba(23,32,51,.46)';
  context.lineWidth = 1;
  context.stroke();
  context.setLineDash([]);

  const drawableTrades = trades.filter((item) => item.step <= drawEnd);
  drawTrades(
    context,
    drawableTrades,
    (step) => xAt(step),
    (step) => {
      const bar = bars[Math.max(0, Math.min(step, bars.length - 1))];
      return yAt(bar.close);
    },
    'daily'
  );

  context.font = '600 10px system-ui, sans-serif';
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.fillStyle = COLORS.ma5;
  context.fillText('MA5', left, 10);
  context.fillStyle = COLORS.ma20;
  context.fillText('MA20', left + 31, 10);
  context.fillStyle = COLORS.dif;
  context.fillText('DIF', left, macd.top - 7);
  context.fillStyle = COLORS.dea;
  context.fillText('DEA', left + 27, macd.top - 7);
  context.fillStyle = COLORS.text;
  context.fillText('MACD (12,26,9)', left + 58, macd.top - 7);

  const labelIndexes = [0, Math.floor(drawEnd / 2), drawEnd];
  labelIndexes.forEach((index, position) => {
    const text = options.showDates ? bars[index].date.slice(2) : `#${index + 1}`;
    const align = position === 0 ? 'left' : position === labelIndexes.length - 1 ? 'right' : 'center';
    drawTimeLabel(context, xAt(index), height - 6, text, align);
  });
}

export function drawChart(canvas, dataset, currentIndex, trades, options) {
  if (dataset.kind === 'intraday') {
    drawIntradayChart(canvas, dataset, currentIndex, trades, options);
  } else {
    drawDailyChart(canvas, dataset, currentIndex, trades, options);
  }
}
