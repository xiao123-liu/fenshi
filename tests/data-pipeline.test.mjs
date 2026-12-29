import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  buildLibrary,
  parseDailyBars,
  parseDailyEpisode,
  parseIntradayEpisodes,
  parseTencentDailyEpisode,
  parseTencentIntradayEpisode
} from '../scripts/fetch-market-data.mjs';
import { validateDataset } from '../src/domain.js';

const stock = { symbol: '600000', market: 'sh', name: '浦发银行', secid: '1.600000' };
const fetchedAt = '2025-01-03T00:00:00.000Z';
const klineLine = '2025-01-02,10.00,10.20,10.30,9.90,1000,10000.00,4.0,2.0,0.20,1.20';

test('东方财富日 K 字段被准确解析', () => {
  const bars = parseDailyBars({ data: { klines: [klineLine] } });
  assert.deepEqual(bars[0], {
    date: '2025-01-02',
    open: 10,
    close: 10.2,
    high: 10.3,
    low: 9.9,
    volume: 1000,
    amount: 10000,
    changePct: 2,
    turnover: 1.2
  });
});

test('日 K 与分时训练集保留真实来源并过滤未完成交易日', () => {
  const bars = Array.from({ length: 100 }, (_, index) => ({
    date: new Date(Date.UTC(2024, 8, 1 + index)).toISOString().slice(0, 10),
    open: 10,
    close: 10 + index / 100,
    high: 10.5 + index / 100,
    low: 9.5,
    volume: 1000,
    amount: 10_000,
    changePct: 0.2,
    turnover: 1.1
  }));
  const dailyJson = {
    data: {
      name: stock.name,
      klines: bars.map((bar) => [
        bar.date, bar.open, bar.close, bar.high, bar.low, bar.volume,
        bar.amount, 0, bar.changePct, 0, bar.turnover
      ].join(','))
    }
  };
  const daily = parseDailyEpisode(stock, dailyJson, 'https://example.test/daily', fetchedAt);
  assert.equal(daily.bars.length, 100);
  assert.equal(daily.source.isRealHistory, true);
  assert.deepEqual(validateDataset(daily), []);

  const base = Date.UTC(2024, 8, 1);
  const point = (dayOffset, minute, price) => {
    const date = new Date(base + dayOffset * 86_400_000).toISOString().slice(0, 10);
    const hour = minute < 120 ? 9 : 13;
    const clock = minute < 120
      ? `${String(9 + Math.floor((30 + minute) / 60)).padStart(2, '0')}:${String((30 + minute) % 60).padStart(2, '0')}`
      : `${String(13 + Math.floor((minute - 120) / 60)).padStart(2, '0')}:${String((minute - 120) % 60).padStart(2, '0')}`;
    return `${date} ${clock},0,${price},${price + 0.1},${price - 0.1},10,1000,${price}`;
  };
  const completePoints = [];
  for (let minute = 0; minute <= 120; minute += 1) completePoints.push(point(1, minute, 10));
  for (let minute = 121; minute <= 240; minute += 1) completePoints.push(point(1, minute, 10));
  completePoints[completePoints.length - 1] = `${bars[1].date} 15:00,0,10,10.1,9.9,10,1000,10`;
  const incomplete = completePoints.slice(0, 100).map((line) =>
    line.replace(bars[1].date, bars[2].date)
  );
  const episodes = parseIntradayEpisodes(
    stock,
    { data: { name: stock.name, trends: [...completePoints, ...incomplete] } },
    'https://example.test/trends',
    fetchedAt,
    bars.slice(0, 2)
  );
  assert.equal(episodes.length, 1);
  assert.equal(episodes[0].points.length, 241);
  assert.equal(episodes[0].previousClose, bars[0].close);
  assert.deepEqual(validateDataset(episodes[0]), []);
  assert.equal(buildLibrary([[daily, ...episodes]], fetchedAt).episodeCount, 2);
});

test('仓库内置行情库包含多只真实 A 股、日 K 与分时', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const library = JSON.parse(readFileSync(path.join(root, 'data', 'library.json'), 'utf8'));
  assert.ok(library.episodes.length >= 10);
  assert.ok(new Set(library.episodes.map((item) => item.symbol)).size >= 4);
  assert.ok(library.episodes.some((item) => item.kind === 'daily'));
  assert.ok(library.episodes.some((item) => item.kind === 'intraday'));
  for (const episode of library.episodes) {
    assert.deepEqual(validateDataset(episode), [], episode.id);
    assert.match(episode.source.endpoint, /^https:\/\/(?:proxy\.finance\.qq\.com|web\.ifzq\.gtimg\.cn)\//);
    if (episode.kind === 'intraday') {
      assert.equal(episode.marketContext?.symbol, '999999', episode.id);
      assert.equal(episode.marketContext.tradingDate, episode.tradingDate, episode.id);
      assert.equal(episode.marketContext.points.length, episode.points.length, episode.id);
      assert.equal(episode.marketContext.points[0].time, episode.points[0].time, episode.id);
      assert.equal(episode.marketContext.points.at(-1).time, episode.points.at(-1).time, episode.id);
      assert.ok(episode.marketContext.previousClose > 0, episode.id);
      assert.ok(episode.marketContext.points.every((point) => point.price > 0), episode.id);
      assert.equal(episode.marketContext.source.isRealHistory, true, episode.id);
    }
  }
});

test('腾讯真实日 K 与分时字段解析为统一模型', () => {
  const key = 'sh600000';
  const rows = Array.from({ length: 90 }, (_, index) => [
    new Date(Date.UTC(2024, 0, index + 1)).toISOString().slice(0, 10),
    '10.00', String(10 + index * 0.01), String(10.6 + index * 0.01), '9.80', '1000.00', {}, '1.25', '1000.00', ''
  ]);
  const daily = parseTencentDailyEpisode(
    stock,
    { data: { [key]: { qfqday: rows, qt: { [key]: [null, stock.name] } } } },
    'https://proxy.finance.qq.com/example',
    fetchedAt
  );
  assert.equal(daily.bars.length, 90);
  assert.equal(daily.bars.at(-1).amount, 10_000_000);
  assert.equal(daily.bars.at(-1).turnover, 1.25);
  assert.deepEqual(validateDataset(daily), []);

  const minuteRows = [];
  let volume = 0;
  let amount = 0;
  const addMinute = (clock) => {
    volume += 10;
    amount += 10_000;
    minuteRows.push(`${clock} 10.00 ${volume} ${amount.toFixed(2)}`);
  };
  for (let minute = 570; minute <= 690; minute += 1) {
    addMinute(`${String(Math.floor(minute / 60)).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}`);
  }
  for (let minute = 780; minute <= 900; minute += 1) {
    addMinute(`${String(Math.floor(minute / 60)).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}`);
  }
  minuteRows.push('1600 10.00 99999 9999999.00');
  const intraday = parseTencentIntradayEpisode(
    stock,
    {
      data: {
        [key]: {
          data: { date: '20250102', data: minuteRows },
          qt: { [key]: [null, stock.name, null, '10.00', '9.80'] }
        }
      }
    },
    'https://web.ifzq.gtimg.cn/example',
    fetchedAt
  );
  assert.equal(intraday.points.length, 242);
  assert.equal(intraday.points[0].time, '09:30');
  assert.equal(intraday.points.at(-1).time, '15:00');
  assert.equal(intraday.points[0].volume, 10);
  assert.equal(intraday.previousClose, 9.8);
  assert.deepEqual(validateDataset(intraday), []);
});
