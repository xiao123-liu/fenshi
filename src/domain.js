export const START_CASH = 1_000_000;
export const LOT_SIZE = 100;

export function datasetLength(dataset) {
  return dataset.kind === 'intraday' ? dataset.points.length : dataset.bars.length;
}

export function datasetLastIndex(dataset) {
  return datasetLength(dataset) - 1;
}

export function quoteAt(dataset, index) {
  const safeIndex = Math.max(0, Math.min(index, datasetLastIndex(dataset)));
  return dataset.kind === 'intraday'
    ? dataset.points[safeIndex].price
    : dataset.bars[safeIndex].close;
}

export function pointLabel(dataset, index) {
  if (dataset.kind === 'intraday') return dataset.points[index].time;
  return dataset.bars[index].date;
}

export function createSession(dataset, { id, now = new Date(), speed = 1, positionRatio = 0.5 } = {}) {
  validateDataset(dataset);
  const stamp = now.toISOString();
  return {
    id: id || `session-${now.getTime()}`,
    datasetId: dataset.id,
    kind: dataset.kind,
    status: 'active',
    index: dataset.startIndex ?? 0,
    speed,
    positionRatio,
    running: false,
    cash: START_CASH,
    shares: 0,
    averageCost: 0,
    realizedPnl: 0,
    skipped: 0,
    trades: [],
    startedAt: stamp,
    updatedAt: stamp,
    completedAt: null
  };
}

export function equityAt(session, price) {
  return session.cash + session.shares * price;
}

export function returnPctAt(session, price) {
  return ((equityAt(session, price) - START_CASH) / START_CASH) * 100;
}

export function positionPctAt(session, price) {
  const equity = equityAt(session, price);
  return equity > 0 ? ((session.shares * price) / equity) * 100 : 0;
}

export function sessionMetrics(session, price) {
  const equity = equityAt(session, price);
  return {
    equity,
    returnPct: ((equity - START_CASH) / START_CASH) * 100,
    realizedPnl: session.realizedPnl,
    floatingPnl: session.shares ? (price - session.averageCost) * session.shares : 0,
    positionPct: equity > 0 ? ((session.shares * price) / equity) * 100 : 0
  };
}

export function advanceSession(session, steps = 1) {
  return {
    ...session,
    index: Math.min(session.index + Math.max(0, steps), session.lastIndex ?? session.index + Math.max(0, steps)),
    updatedAt: new Date().toISOString()
  };
}

export function advanceWithinDataset(session, dataset, steps = 1) {
  return {
    ...session,
    index: Math.min(session.index + Math.max(0, steps), datasetLastIndex(dataset)),
    updatedAt: new Date().toISOString()
  };
}

export function skipSession(session, dataset) {
  const next = advanceWithinDataset(session, dataset, 1);
  return { ...next, skipped: session.skipped + (next.index !== session.index ? 1 : 0) };
}

export function trade(session, dataset, side, { now = new Date(), steps } = {}) {
  if (session.status !== 'active') return { error: '训练已经结束' };
  const index = steps === undefined ? session.index : Math.max(0, Math.min(steps, datasetLastIndex(dataset)));
  const price = quoteAt(dataset, index);
  if (!Number.isFinite(price) || price <= 0) return { error: '当前价格无效' };

  if (side === 'buy') {
    const equity = equityAt(session, price);
    const budget = equity * session.positionRatio;
    const wanted = Math.floor(budget / (price * LOT_SIZE)) * LOT_SIZE;
    const affordable = Math.floor(session.cash / (price * LOT_SIZE)) * LOT_SIZE;
    const quantity = Math.min(wanted, affordable);
    if (quantity < LOT_SIZE) return { error: '可用资金不足一手' };
    const value = quantity * price;
    const oldCost = session.averageCost * session.shares;
    const shares = session.shares + quantity;
    const entry = makeTrade('B', index, price, quantity, 0, dataset, now, (shares * price / equity) * 100);
    return {
      session: {
        ...session,
        index,
        cash: session.cash - value,
        shares,
        averageCost: (oldCost + value) / shares,
        trades: [...session.trades, entry],
        updatedAt: now.toISOString()
      },
      trade: entry
    };
  }

  if (session.shares < LOT_SIZE) return { error: '当前没有可卖持仓' };
  const quantity = side === 'clear'
    ? session.shares
    : Math.min(
        session.shares,
        Math.max(LOT_SIZE, Math.round(session.shares / (2 * LOT_SIZE)) * LOT_SIZE)
      );
  if (!['sell', 'clear'].includes(side)) return { error: '未知交易方向' };
  const value = quantity * price;
  const realized = (price - session.averageCost) * quantity;
  const shares = session.shares - quantity;
  const equity = equityAt(session, price);
  const entry = makeTrade(
    'S',
    index,
    price,
    quantity,
    realized,
    dataset,
    now,
    (shares * price / equity) * 100
  );
  return {
    session: {
      ...session,
      index,
      cash: session.cash + value,
      shares,
      averageCost: shares ? session.averageCost : 0,
      realizedPnl: session.realizedPnl + realized,
      trades: [...session.trades, entry],
      updatedAt: now.toISOString()
    },
    trade: entry
  };
}

function makeTrade(side, index, price, shares, realizedPnl, dataset, now, positionPct) {
  return {
    side,
    step: index,
    label: pointLabel(dataset, index),
    price,
    shares,
    value: shares * price,
    realizedPnl,
    positionPct,
    at: now.toISOString()
  };
}

export function finishSession(session, dataset, now = new Date()) {
  const last = datasetLastIndex(dataset);
  const price = quoteAt(dataset, last);
  return {
    ...session,
    status: 'completed',
    running: false,
    index: last,
    updatedAt: now.toISOString(),
    completedAt: now.toISOString(),
    finalPrice: price,
    finalEquity: equityAt(session, price),
    finalReturnPct: returnPctAt(session, price)
  };
}

export function recordReturn(record) {
  const session = record.session;
  const price = Number.isFinite(session.finalPrice)
    ? session.finalPrice
    : quoteAt(record.dataset, session.index);
  return Number.isFinite(session.finalReturnPct)
    ? session.finalReturnPct
    : returnPctAt(session, price);
}

export function summarizeRecords(records) {
  const completed = records.filter((record) => record.session?.status === 'completed');
  const returns = completed.map(recordReturn);
  const intraday = completed.filter((record) => record.dataset.kind === 'intraday');
  const daily = completed.filter((record) => record.dataset.kind === 'daily');
  const average = (values) => values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
  const wins = returns.filter((value) => value > 0).length;
  return {
    total: completed.length,
    intradayCount: intraday.length,
    dailyCount: daily.length,
    intradayAvgReturn: average(intraday.map(recordReturn)),
    dailyAvgReturn: average(daily.map(recordReturn)),
    winRate: completed.length ? (wins / completed.length) * 100 : 0,
    wins,
    losses: completed.length - wins,
    totalRealizedPnl: completed.reduce((sum, record) => sum + (record.session.realizedPnl || 0), 0),
    bestReturn: returns.length ? Math.max(...returns) : 0,
    worstReturn: returns.length ? Math.min(...returns) : 0
  };
}

export function movingAverage(values, period) {
  const output = new Array(values.length).fill(null);
  let sum = 0;
  for (let index = 0; index < values.length; index += 1) {
    sum += values[index];
    if (index >= period) sum -= values[index - period];
    if (index >= period - 1) output[index] = sum / period;
  }
  return output;
}

export function exponentialMovingAverage(values, period) {
  if (!values.length) return [];
  const multiplier = 2 / (period + 1);
  const output = [values[0]];
  for (let index = 1; index < values.length; index += 1) {
    output[index] = values[index] * multiplier + output[index - 1] * (1 - multiplier);
  }
  return output;
}

export function calculateMACD(closes, fast = 12, slow = 26, signalPeriod = 9) {
  const fastLine = exponentialMovingAverage(closes, fast);
  const slowLine = exponentialMovingAverage(closes, slow);
  const dif = closes.map((_, index) => fastLine[index] - slowLine[index]);
  const dea = exponentialMovingAverage(dif, signalPeriod);
  const histogram = dif.map((value, index) => (value - dea[index]) * 2);
  return { dif, dea, histogram };
}

export function dailyIndicators(bars) {
  const closes = bars.map((bar) => bar.close);
  return {
    ma5: movingAverage(closes, 5),
    ma20: movingAverage(closes, 20),
    ...calculateMACD(closes)
  };
}

export function seriesSMA(values, period, weight = 1) {
  const output = [];
  let previous = null;
  for (const value of values) {
    if (!Number.isFinite(value)) {
      output.push(null);
      continue;
    }
    previous = previous === null
      ? value
      : (weight * value + (period - weight) * previous) / period;
    output.push(previous);
  }
  return output;
}

export function rollingExtreme(values, period, mode = 'max') {
  const output = new Array(values.length);
  for (let index = 0; index < values.length; index += 1) {
    const start = Math.max(0, index - period + 1);
    const slice = values.slice(start, index + 1).filter(Number.isFinite);
    if (!slice.length) {
      output[index] = null;
      continue;
    }
    output[index] = mode === 'min' ? Math.min(...slice) : Math.max(...slice);
  }
  return output;
}

function stochastic(closes, lows, highs, period) {
  const lowValues = rollingExtreme(lows, period, 'min');
  const highValues = rollingExtreme(highs, period, 'max');
  return closes.map((close, index) => {
    const span = highValues[index] - lowValues[index];
    return span > 1e-12 ? ((close - lowValues[index]) / span) * 100 : 50;
  });
}

function safeStrengthRatio(numerator, denominator) {
  if (Math.abs(denominator) < 1e-12) return Math.abs(numerator) < 1e-12 ? 0 : 1000;
  return Math.min(1000, (numerator / denominator) * 100);
}

export function intradayIndicators(dataset, currentIndex = datasetLastIndex(dataset)) {
  if (dataset.kind !== 'intraday') {
    return {
      shanghai: [],
      t0: { bull: [], bear: [], rsi: [], thresholds: [6.78, 44, 90] },
      build: { values: [] },
      absorb: { main: [], raw: [], risk: [], rise: [] }
    };
  }
  const end = Math.max(0, Math.min(currentIndex, datasetLastIndex(dataset)));
  const points = dataset.points.slice(0, end + 1);
  const closes = points.map((point) => point.price);
  const highs = points.map((point) => point.high);
  const lows = points.map((point) => point.low);

  const marketPoints = new Map(
    dataset.marketContext?.tradingDate === dataset.tradingDate
      ? dataset.marketContext.points.map((point) => [point.time, point.price])
      : []
  );
  const shanghaiPreviousClose = dataset.marketContext?.previousClose;
  const shanghai = points.map((point) => {
    if (!(shanghaiPreviousClose > 0) || !marketPoints.has(point.time)) return null;
    return ((marketPoints.get(point.time) - shanghaiPreviousClose) / shanghaiPreviousClose) * 100 * 15;
  });

  const high55 = rollingExtreme(highs, 55, 'max');
  const low55 = rollingExtreme(lows, 55, 'min');
  const bear = closes.map((close, index) => {
    const span = high55[index] - low55[index];
    return span > 1e-12 ? Math.min(100, Math.max(0, 100 * (high55[index] - close) / span)) : 50;
  });
  const rsv27 = stochastic(closes, lows, highs, 27);
  const rsv55 = stochastic(closes, lows, highs, 55);
  const sma27a = seriesSMA(rsv27, 5, 1);
  const sma27b = seriesSMA(sma27a, 3, 1);
  const bull = sma27a.map((value, index) => 3 * value - 2 * sma27b[index]);
  const sma55a = seriesSMA(rsv55, 5, 1);
  const sma55b = seriesSMA(sma55a, 3, 1);
  const strength55 = sma55a.map((value, index) => 3 * value - 2 * sma55b[index]);

  const closeMove = closes.map((close, index) => index ? close - closes[index - 1] : 0);
  const rsiUp = seriesSMA(closeMove.map((value) => Math.max(value, 0)), 3, 1);
  const rsiAll = seriesSMA(closeMove.map(Math.abs), 3, 1);
  const rsi = rsiUp.map((value, index) =>
    Math.abs(rsiAll[index]) < 1e-12 ? 50 : (value / rsiAll[index]) * 100
  );

  const lowMove = lows.map((low, index) => index ? low - lows[index - 1] : 0);
  const lowMoveAbs = seriesSMA(lowMove.map(Math.abs), 3, 1);
  const lowMoveUp = seriesSMA(lowMove.map((value) => Math.max(value, 0)), 3, 1);
  const lowRatio = lowMoveAbs.map((value, index) => safeStrengthRatio(lowMoveUp[index], value));
  const var3 = exponentialMovingAverage(lowRatio.map((value) => value * 10), 3);

  const low38 = rollingExtreme(lows, 38, 'min');
  const highVar3 = rollingExtreme(var3, 38, 'max');
  const buildTrigger = lows.map((low, index) =>
    low <= low38[index] ? (var3[index] + highVar3[index] * 2) / 2 : 0
  );
  const build = exponentialMovingAverage(buildTrigger, 3)
    .map((value) => Math.min(100, Math.max(0, value / 618)));

  const low30 = rollingExtreme(lows, 30, 'min');
  const highVar3For30 = rollingExtreme(var3, 30, 'max');
  const absorbTrigger = lows.map((low, index) =>
    low <= low30[index] ? (var3[index] + highVar3For30[index] * 2) / 2 : 0
  );
  const ma58 = movingAverage(closes, 58);
  const rawAbsorb = exponentialMovingAverage(absorbTrigger, 3)
    .map((value, index) => ma58[index] ? value / 618 : 0);
  const absorbClamp = rawAbsorb.map((value) => Math.min(100, Math.max(0, value)));

  const rsv21 = stochastic(closes, lows, highs, 21);
  const absorbTrend = seriesSMA(rsv21, 13, 8);
  const risk = seriesSMA(absorbTrend, 13, 8).map(Math.ceil);
  const rise = movingAverage(bull, 5);

  return {
    shanghai,
    t0: { bull, bear, rsi, strength55, thresholds: [6.78, 44, 90] },
    build: { values: build },
    absorb: { main: absorbClamp, raw: rawAbsorb, risk, rise }
  };
}

export function validateDataset(dataset) {
  const errors = [];
  if (!dataset || !['intraday', 'daily'].includes(dataset.kind)) errors.push('训练类型无效');
  if (!dataset?.name || !dataset?.symbol) errors.push('缺少真实标的名称或代码');
  if (!dataset?.source?.provider || !dataset?.source?.endpoint || dataset?.source?.isRealHistory !== true) {
    errors.push('缺少可核验的真实历史行情来源');
  }

  if (dataset?.kind === 'intraday') {
    const points = dataset.points || [];
    if (points.length < 2) errors.push('分时点不足');
    if (!(dataset.previousClose > 0)) errors.push('昨收价无效');
    if (!dataset.tradingDate) errors.push('缺少交易日期');
    points.forEach((point, index) => {
      if (!/^\d{2}:\d{2}$/.test(point.time || '')) errors.push(`分时时间无效: ${index}`);
      if (index && points[index - 1].time >= point.time) errors.push(`分时时间未递增: ${index}`);
      for (const field of ['price', 'high', 'low', 'volume', 'amount', 'average']) {
        if (!Number.isFinite(point[field]) || point[field] < 0) errors.push(`分时字段无效: ${index}.${field}`);
      }
      if (point.price <= 0 || point.high < point.price || point.low > point.price) {
        errors.push(`分时价格关系无效: ${index}`);
      }
    });
  }

  if (dataset?.kind === 'daily') {
    const bars = dataset.bars || [];
    if (bars.length < 30) errors.push('日 K 数量不足');
    bars.forEach((bar, index) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(bar.date || '')) errors.push(`日 K 日期无效: ${index}`);
      if (index && bars[index - 1].date >= bar.date) errors.push(`日 K 日期未递增: ${index}`);
      for (const field of ['open', 'close', 'high', 'low', 'volume', 'amount', 'changePct', 'turnover']) {
        if (!Number.isFinite(bar[field])) errors.push(`日 K 字段无效: ${index}.${field}`);
      }
      if (bar.low <= 0 || bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close)) {
        errors.push(`日 K 价格关系无效: ${index}`);
      }
    });
  }

  const length = dataset && ['intraday', 'daily'].includes(dataset.kind) ? datasetLength(dataset) : 0;
  const start = dataset?.startIndex ?? 0;
  if (!Number.isInteger(start) || start < 0 || start >= length) errors.push('回放起点无效');
  return errors;
}

export function datasetRange(dataset) {
  if (dataset.kind === 'intraday') {
    return `${dataset.tradingDate} ${dataset.points[0].time}–${dataset.points.at(-1).time}`;
  }
  return `${dataset.bars[0].date} 至 ${dataset.bars.at(-1).date}`;
}
