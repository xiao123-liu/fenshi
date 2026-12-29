import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const PROVIDER = '腾讯证券';
export const STOCKS = [
  { symbol: '600519', market: 'sh', name: '贵州茅台', secid: '1.600519' },
  { symbol: '000858', market: 'sz', name: '五粮液', secid: '0.000858' },
  { symbol: '300750', market: 'sz', name: '宁德时代', secid: '0.300750' },
  { symbol: '002594', market: 'sz', name: '比亚迪', secid: '0.002594' },
  { symbol: '601318', market: 'sh', name: '中国平安', secid: '1.601318' },
  { symbol: '600036', market: 'sh', name: '招商银行', secid: '1.600036' }
];
const MARKET_INDEX_STOCK = { symbol: '000001', market: 'sh', name: '上证指数' };

const KLINE_FIELDS_1 = 'f1,f2,f3,f4,f5,f6';
const KLINE_FIELDS_2 = 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61';
const TREND_FIELDS_1 = 'f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13';
const TREND_FIELDS_2 = 'f51,f52,f53,f54,f55,f56,f57,f58';
const EASTMONEY_PROVIDER = '东方财富';

export function klineUrl(stock) {
  return `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${stock.secid}&klt=101&fqt=1&lmt=160&end=20500101&fields1=${KLINE_FIELDS_1}&fields2=${KLINE_FIELDS_2}`;
}

export function trendUrl(stock) {
  return `https://push2his.eastmoney.com/api/qt/stock/trends2/get?secid=${stock.secid}&ndays=5&iscr=0&fields1=${TREND_FIELDS_1}&fields2=${TREND_FIELDS_2}`;
}

export function tencentKlineUrl(stock) {
  return `https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=${stock.market}${stock.symbol},day,2020-01-01,2030-12-31,160,qfq`;
}

export function tencentMinuteUrl(stock) {
  return `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${stock.market}${stock.symbol}`;
}

export function parseDailyBars(json) {
  const lines = json?.data?.klines;
  if (!Array.isArray(lines) || !lines.length) throw new Error('日 K 接口未返回有效数据');
  return lines.map((line) => {
    const values = line.split(',');
    return {
      date: values[0],
      open: Number(values[1]),
      close: Number(values[2]),
      high: Number(values[3]),
      low: Number(values[4]),
      volume: Number(values[5]),
      amount: Number(values[6]),
      changePct: Number(values[8]),
      turnover: Number(values[10])
    };
  });
}

export function parseDailyEpisode(stock, json, endpoint, fetchedAt) {
  const bars = parseDailyBars(json).slice(-120);
  if (bars.length < 80) throw new Error(`${stock.name} 日 K 数量不足`);
  return {
    id: `${stock.symbol}-daily-${bars[0].date}-${bars.at(-1).date}`,
    kind: 'daily',
    symbol: stock.symbol,
    market: stock.market,
    name: json?.data?.name || stock.name,
    startIndex: 30,
    bars,
    source: {
      provider: EASTMONEY_PROVIDER,
      endpoint,
      fetchedAt,
      isRealHistory: true,
      adjustment: '前复权',
      fields: '日期、开、收、高、低、成交量、成交额、涨跌幅、换手率'
    }
  };
}

export function parseIntradayEpisodes(stock, json, endpoint, fetchedAt, dailyBars) {
  const lines = json?.data?.trends;
  if (!Array.isArray(lines) || !lines.length) throw new Error('分时接口未返回有效数据');
  const groups = new Map();
  for (const line of lines) {
    const values = line.split(',');
    const tradingDate = values[0].slice(0, 10);
    if (!groups.has(tradingDate)) groups.set(tradingDate, []);
    groups.get(tradingDate).push({
      time: values[0].slice(11, 16),
      price: Number(values[2]),
      high: Number(values[3]),
      low: Number(values[4]),
      volume: Number(values[5]),
      amount: Number(values[6]),
      average: Number(values[7])
    });
  }

  const dates = dailyBars.map((bar) => bar.date).sort();
  const closeByDate = new Map(dailyBars.map((bar) => [bar.date, bar.close]));
  const episodes = [];
  for (const [tradingDate, points] of groups) {
    const complete = points.length >= 230 &&
      points[0].time === '09:30' &&
      points.at(-1).time >= '14:57';
    if (!complete) continue;
    const dateIndex = dates.indexOf(tradingDate);
    const previousDate = dateIndex > 0 ? dates[dateIndex - 1] : null;
    const previousClose = previousDate ? closeByDate.get(previousDate) : NaN;
    if (!(previousClose > 0)) throw new Error(`${stock.name} ${tradingDate} 缺少昨收价`);
    episodes.push({
      id: `${stock.symbol}-intraday-${tradingDate}`,
      kind: 'intraday',
      symbol: stock.symbol,
      market: stock.market,
      name: json?.data?.name || stock.name,
      tradingDate,
      previousClose,
      startIndex: 10,
      points,
      source: {
        provider: EASTMONEY_PROVIDER,
        endpoint,
        fetchedAt,
        isRealHistory: true,
        adjustment: '不复权',
        fields: '时间、现价、最高、最低、成交量、成交额、均价'
      }
    });
  }
  return episodes;
}

export function parseTencentDailyEpisode(stock, json, endpoint, fetchedAt) {
  const key = `${stock.market}${stock.symbol}`;
  const node = json?.data?.[key];
  const rows = node?.qfqday || node?.day;
  if (!Array.isArray(rows) || rows.length < 80) throw new Error(`${stock.name} 腾讯日 K 数据不足`);
  const allBars = rows.map((row, index) => {
    const previousClose = index ? Number(rows[index - 1][2]) : Number(row[1]);
    const close = Number(row[2]);
    return {
      date: row[0],
      open: Number(row[1]),
      close,
      high: Number(row[3]),
      low: Number(row[4]),
      volume: Number(row[5]),
      amount: Number(row[8]) * 10_000,
      changePct: ((close - previousClose) / previousClose) * 100,
      turnover: Number(row[7])
    };
  });
  const bars = allBars.slice(-120);
  return {
    id: `${stock.symbol}-daily-${bars[0].date}-${bars.at(-1).date}`,
    kind: 'daily',
    symbol: stock.symbol,
    market: stock.market,
    name: node?.qt?.[key]?.[1] || stock.name,
    startIndex: 30,
    bars,
    source: {
      provider: PROVIDER,
      endpoint,
      fetchedAt,
      isRealHistory: true,
      adjustment: '前复权',
      fields: '日期、开、收、高、低、成交量、成交额、换手率，涨跌幅由相邻真实收盘价计算'
    }
  };
}

export function parseTencentIntradayEpisode(stock, json, endpoint, fetchedAt) {
  const key = `${stock.market}${stock.symbol}`;
  const node = json?.data?.[key];
  const rows = node?.data?.data;
  if (!Array.isArray(rows) || !rows.length) throw new Error(`${stock.name} 腾讯分时数据为空`);
  const rawDate = String(node.data.date || '');
  if (!/^\d{8}$/.test(rawDate)) throw new Error(`${stock.name} 分时交易日期无效`);
  const tradingDate = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
  const selected = rows
    .map((row) => {
      const values = row.split(/\s+/);
      return {
        time: `${values[0].slice(0, 2)}:${values[0].slice(2, 4)}`,
        price: Number(values[1]),
        cumulativeVolume: Number(values[2]),
        cumulativeAmount: Number(values[3])
      };
    })
    .filter((point) => point.time >= '09:30' && point.time <= '15:00');
  if (selected.length < 230 || selected[0].time !== '09:30' || selected.at(-1).time !== '15:00') {
    return null;
  }
  const quote = node.qt?.[key];
  const previousClose = Number(quote?.[4]);
  if (!(previousClose > 0)) throw new Error(`${stock.name} 分时昨收无效`);
  let previous = { cumulativeVolume: 0, cumulativeAmount: 0 };
  const points = selected.map((point) => {
    const volume = Math.max(0, point.cumulativeVolume - previous.cumulativeVolume);
    const amount = Math.max(0, point.cumulativeAmount - previous.cumulativeAmount);
    previous = point;
    return {
      time: point.time,
      price: point.price,
      high: point.price,
      low: point.price,
      volume,
      amount,
      average: point.cumulativeVolume > 0
        ? point.cumulativeAmount / (point.cumulativeVolume * 100)
        : point.price
    };
  });
  return {
    id: `${stock.symbol}-intraday-${tradingDate}`,
    kind: 'intraday',
    symbol: stock.symbol,
    market: stock.market,
    name: quote?.[1] || stock.name,
    tradingDate,
    previousClose,
    startIndex: 10,
    points,
    source: {
      provider: PROVIDER,
      endpoint,
      fetchedAt,
      isRealHistory: true,
      adjustment: '不复权',
      fields: '时间、现价、逐分钟成交量/成交额（由真实累计值差分）、均价（成交额/成交量）'
    }
  };
}

export function parseTencentMarketContext(json, endpoint, fetchedAt) {
  const episode = parseTencentIntradayEpisode(MARKET_INDEX_STOCK, json, endpoint, fetchedAt);
  if (!episode) throw new Error('上证指数分时尚未收盘，无法附加真实大盘副图');
  return {
    symbol: '999999',
    providerSymbol: 'sh000001',
    name: episode.name,
    tradingDate: episode.tradingDate,
    previousClose: episode.previousClose,
    open: episode.points[0].price,
    points: episode.points.map((point) => ({ time: point.time, price: point.price })),
    source: {
      provider: PROVIDER,
      endpoint,
      fetchedAt,
      isRealHistory: true,
      fields: '上证指数真实逐分钟现价与昨收'
    }
  };
}

async function fetchJson(url) {
  // ponytail: Windows 内置 fetch 未稳定继承系统代理，统一调用系统 curl；部署到 Linux 时同名命令同样可用。
  const body = execFileSync(process.platform === 'win32' ? 'curl.exe' : 'curl', [
    '-L', '--fail', '--silent', '--show-error', '--compressed',
    '--retry', '4', '--retry-all-errors', '--retry-delay', '1',
    '--max-time', '25', url
  ], { encoding: 'utf8', maxBuffer: 20_000_000, windowsHide: true });
  const json = JSON.parse(body);
  const status = json.rc ?? json.code;
  if (status !== 0 || !json.data) throw new Error(json.msg || '行情接口返回异常');
  return json;
}

async function collectStock(stock, fetchedAt) {
  const dailyEndpoint = tencentKlineUrl(stock);
  const intradayEndpoint = tencentMinuteUrl(stock);
  const dailyJson = await fetchJson(dailyEndpoint);
  const intradayJson = await fetchJson(intradayEndpoint);
  const episodes = [parseTencentDailyEpisode(stock, dailyJson, dailyEndpoint, fetchedAt)];
  const intraday = parseTencentIntradayEpisode(stock, intradayJson, intradayEndpoint, fetchedAt);
  if (intraday) episodes.push(intraday);
  return episodes;
}

async function mapLimited(items, concurrency, worker) {
  const output = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      output[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, run));
  return output;
}

export function buildLibrary(groups, fetchedAt, marketContext = null) {
  const episodes = groups.flat().filter(Boolean).map((episode) =>
    episode.kind === 'intraday' && marketContext?.tradingDate === episode.tradingDate
      ? { ...episode, marketContext }
      : episode
  ).sort((a, b) => a.id.localeCompare(b.id));
  return {
    schemaVersion: 2,
    generatedAt: fetchedAt,
    provider: PROVIDER,
    notice: '以下数据来自腾讯证券公开历史行情接口，仅用于历史回放训练，不构成投资建议。',
    stockCount: new Set(episodes.map((episode) => episode.symbol)).size,
    episodeCount: episodes.length,
    episodes
  };
}

async function main() {
  const fetchedAt = new Date().toISOString();
  console.log(`正在从${PROVIDER}拉取 ${STOCKS.length} 只 A 股的真实历史行情...`);
  const marketIndexEndpoint = tencentMinuteUrl(MARKET_INDEX_STOCK);
  const marketIndexJson = await fetchJson(marketIndexEndpoint);
  const marketContext = parseTencentMarketContext(marketIndexJson, marketIndexEndpoint, fetchedAt);
  const groups = await mapLimited(STOCKS, 2, (stock) => collectStock(stock, fetchedAt));
  const library = buildLibrary(groups, fetchedAt, marketContext);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  mkdirSync(path.join(root, 'data'), { recursive: true });
  const target = path.join(root, 'data', 'library.json');
  writeFileSync(target, JSON.stringify(library));
  const intradayCount = library.episodes.filter((item) => item.kind === 'intraday').length;
  const dailyCount = library.episodes.filter((item) => item.kind === 'daily').length;
  console.log(`完成：${library.stockCount} 只股票，${dailyCount} 个日 K 训练集，${intradayCount} 个分时训练集。`);
  console.log(`写入 ${target}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`拉取失败：${error.message}`);
    process.exit(1);
  });
}
