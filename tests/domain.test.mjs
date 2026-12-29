import test from 'node:test';
import assert from 'node:assert/strict';
import {
  START_CASH,
  advanceWithinDataset,
  calculateMACD,
  createSession,
  dailyIndicators,
  datasetLastIndex,
  datasetRange,
  equityAt,
  finishSession,
  intradayIndicators,
  movingAverage,
  quoteAt,
  recordReturn,
  returnPctAt,
  sessionMetrics,
  seriesSMA,
  skipSession,
  summarizeRecords,
  trade,
  validateDataset
} from '../src/domain.js';

const source = {
  provider: '东方财富',
  endpoint: 'https://example.test/history',
  isRealHistory: true
};

function intradayDataset() {
  return {
    id: '600000-2025-01-02',
    kind: 'intraday',
    name: '浦发银行',
    symbol: '600000',
    tradingDate: '2025-01-02',
    previousClose: 10,
    startIndex: 1,
    source,
    points: [
      { time: '09:30', price: 10, high: 10, low: 10, volume: 100, amount: 1000, average: 10 },
      { time: '09:31', price: 10, high: 10.1, low: 9.9, volume: 120, amount: 1200, average: 10 },
      { time: '09:32', price: 10.5, high: 10.6, low: 10, volume: 140, amount: 1470, average: 10.16 },
      { time: '09:33', price: 11, high: 11.2, low: 10.4, volume: 180, amount: 1980, average: 10.42 }
    ]
  };
}

function dailyDataset() {
  const bars = Array.from({ length: 40 }, (_, index) => {
    const close = 10 + index * 0.1;
    return {
      date: `2025-01-${String(index + 1).padStart(2, '0')}`.replace('2025-01-32', '2025-02-01'),
      open: close - 0.05,
      close,
      high: close + 0.1,
      low: close - 0.1,
      volume: 1000 + index,
      amount: 10000 + index,
      changePct: 1,
      turnover: 1.2
    };
  });
  bars.forEach((bar, index) => {
    bar.date = new Date(Date.UTC(2025, 0, index + 1)).toISOString().slice(0, 10);
  });
  return {
    id: '600000-daily-test',
    kind: 'daily',
    name: '浦发银行',
    symbol: '600000',
    startIndex: 25,
    source,
    bars
  };
}

test('真实数据校验接受完整数据并拒绝伪造来源', () => {
  assert.deepEqual(validateDataset(intradayDataset()), []);
  assert.deepEqual(validateDataset(dailyDataset()), []);
  const fake = { ...intradayDataset(), source: { ...source, isRealHistory: false } };
  assert.match(validateDataset(fake).join(','), /真实历史行情来源/);
});

test('分时训练时间轴单步、跳过与终点不会越界', () => {
  const dataset = intradayDataset();
  let session = createSession(dataset, { id: 's1', now: new Date('2025-01-03T01:00:00Z') });
  assert.equal(session.index, 1);
  session = advanceWithinDataset(session, dataset, 10);
  assert.equal(session.index, datasetLastIndex(dataset));
  session = skipSession(session, dataset);
  assert.equal(session.index, datasetLastIndex(dataset));
  assert.equal(session.skipped, 0);
});

test('买入、半仓卖出、清仓完整计算并记录 B/S 标记', () => {
  const dataset = intradayDataset();
  let session = createSession(dataset, { id: 's2', positionRatio: 0.5 });
  let result = trade(session, dataset, 'buy', { steps: 1 });
  session = result.session;
  assert.equal(result.trade.side, 'B');
  assert.equal(session.shares, 50000);
  assert.equal(session.cash, 500000);
  assert.equal(session.averageCost, 10);
  assert.ok(Math.abs(result.trade.positionPct - 50) < 1e-9);

  result = trade(session, dataset, 'sell', { steps: 2 });
  session = result.session;
  assert.equal(result.trade.side, 'S');
  assert.equal(session.shares, 25000);
  assert.equal(session.realizedPnl, 12500);
  assert.ok(Math.abs(result.trade.positionPct - 25.609756) < 0.001);
  assert.ok(Math.abs(equityAt(session, 10.5) - 1_025_000) < 1e-9);

  result = trade(session, dataset, 'clear', { steps: 3 });
  session = result.session;
  assert.equal(session.shares, 0);
  assert.equal(session.averageCost, 0);
  assert.equal(result.trade.positionPct, 0);
  assert.ok(Math.abs(session.realizedPnl - 37500) < 1e-9);
  assert.equal(session.trades.length, 3);
  assert.deepEqual(session.trades.map((item) => item.side), ['B', 'S', 'S']);
});

test('资金不足与空仓卖出返回可展示错误且不改状态', () => {
  const dataset = intradayDataset();
  const session = createSession(dataset, { id: 's3', positionRatio: 0.5 });
  const emptySell = trade(session, dataset, 'sell');
  assert.match(emptySell.error, /没有可卖持仓/);
  const poor = { ...session, cash: 500 };
  assert.match(trade(poor, dataset, 'buy').error, /不足一手/);
});

test('盯市收益、完成收益和统一统计在边界上准确', () => {
  const intraday = intradayDataset();
  let session = createSession(intraday, { id: 'a', positionRatio: 0.5 });
  session = trade(session, intraday, 'buy', { steps: 1 }).session;
  assert.ok(Math.abs(returnPctAt(session, 11) - 5) < 1e-9);
  assert.equal(sessionMetrics(session, 10).floatingPnl, 0);
  session = finishSession(session, intraday, new Date('2025-01-03T02:00:00Z'));
  const recordA = { dataset: intraday, session };
  assert.ok(Math.abs(recordReturn(recordA) - 5) < 1e-9);

  const daily = dailyDataset();
  let dailySession = createSession(daily, { id: 'b', positionRatio: 1 });
  dailySession = trade(dailySession, daily, 'buy').session;
  dailySession = finishSession(dailySession, daily);
  const stats = summarizeRecords([
    recordA,
    { dataset: daily, session: dailySession },
    { dataset: intraday, session: { ...session, status: 'active' } }
  ]);
  assert.equal(stats.total, 2);
  assert.equal(stats.intradayCount, 1);
  assert.equal(stats.dailyCount, 1);
  assert.equal(stats.wins, 2);
  assert.equal(stats.winRate, 100);
  assert.ok(stats.bestReturn >= stats.worstReturn);
});

test('均线、MACD 与未来数据隔离', () => {
  assert.deepEqual(movingAverage([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  const bars = dailyDataset().bars;
  const full = dailyIndicators(bars);
  const prefix = dailyIndicators(bars.slice(0, 31));
  assert.equal(full.ma5[30], prefix.ma5[30]);
  assert.equal(full.ma20[30], prefix.ma20[30]);
  assert.equal(full.dif[30], prefix.dif[30]);
  assert.equal(full.dea[30], prefix.dea[30]);

  const altered = bars.map((bar, index) => index > 30 ? { ...bar, close: bar.close + 100 } : bar);
  const changed = dailyIndicators(altered);
  assert.equal(changed.ma20[30], prefix.ma20[30]);
  assert.equal(changed.histogram[30], prefix.histogram[30]);
  const macd = calculateMACD([10, 11, 10, 12, 13]);
  assert.equal(macd.histogram.length, 5);
  assert.ok(macd.histogram.every(Number.isFinite));
});

test('真实样例库至少覆盖分时和日 K 且日期范围可展示', () => {
  const dataset = dailyDataset();
  assert.equal(quoteAt(dataset, datasetLastIndex(dataset)), 13.9);
  assert.match(datasetRange(dataset), /2025-01-01 至/);
  assert.equal(START_CASH, 1_000_000);
});

test('通达信加权 SMA 使用 (M*X+(N-M)*Y)/N 递推', () => {
  const values = seriesSMA([10, 20, 30], 3, 1);
  assert.ok(Math.abs(values[0] - 10) < 1e-12);
  assert.ok(Math.abs(values[1] - 13.3333333333) < 1e-9);
  assert.ok(Math.abs(values[2] - 18.8888888889) < 1e-9);
});

test('分时四个副图指标仅使用当前可见点且上证线按昨收公式计算', () => {
  const points = Array.from({ length: 70 }, (_, index) => {
    const price = 10 + Math.sin(index / 5) * 0.45 + index * 0.004;
    return {
      time: `${String(9 + Math.floor((30 + index) / 60)).padStart(2, '0')}:${String((30 + index) % 60).padStart(2, '0')}`,
      price,
      high: price + 0.03,
      low: price - 0.03,
      volume: 100,
      amount: 1000,
      average: price - 0.01
    };
  });
  const marketContext = {
    symbol: '999999',
    tradingDate: '2025-01-02',
    previousClose: 100,
    open: 100,
    points: points.map((point, index) => ({ time: point.time, price: 100 + index * 0.1 }))
  };
  const dataset = { ...intradayDataset(), points, startIndex: 10, marketContext };
  const prefix = intradayIndicators(dataset, 44);
  assert.equal(prefix.shanghai.length, 45);
  assert.ok(Math.abs(prefix.shanghai[1] - 1.5) < 1e-12);
  assert.equal(prefix.build.values.length, 45);
  assert.equal(prefix.absorb.rise.length, 45);
  assert.equal(prefix.t0.bull.length, 45);

  const altered = {
    ...dataset,
    points: points.map((point, index) => index > 44 ? { ...point, price: point.price + 100 } : point),
    marketContext: {
      ...marketContext,
      points: marketContext.points.map((point, index) => index > 44 ? { ...point, price: point.price + 100 } : point)
    }
  };
  const changedPrefix = intradayIndicators(altered, 44);
  for (const key of ['shanghai']) {
    assert.equal(changedPrefix[key][44], prefix[key][44]);
  }
  assert.equal(changedPrefix.t0.bull[44], prefix.t0.bull[44]);
  assert.equal(changedPrefix.t0.bear[44], prefix.t0.bear[44]);
  assert.equal(changedPrefix.build.values[44], prefix.build.values[44]);
  assert.equal(changedPrefix.absorb.risk[44], prefix.absorb.risk[44]);
});
