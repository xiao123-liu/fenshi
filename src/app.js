import {
  advanceWithinDataset,
  createSession,
  datasetLastIndex,
  datasetRange,
  finishSession,
  pointLabel,
  quoteAt,
  recordReturn,
  sessionMetrics,
  skipSession,
  summarizeRecords,
  trade,
  validateDataset
} from './domain.js';
import {
  archiveActive,
  exportState,
  findRecord,
  loadState,
  mergeStates,
  parseBackup,
  saveState,
  setActive,
  updateActive
} from './storage.js';
import { drawChart } from './charts.js';

const app = document.querySelector('#app');
const toastRoot = document.querySelector('#toast-root');
const backupInput = document.querySelector('#backup-file');
const ui = {
  state: loadState(),
  library: null,
  timer: null,
  reviewTimer: null,
  filter: 'all',
  reviewIndex: null,
  currentRoute: ''
};

const icons = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3.5 10.6 12 3.5l8.5 7.1v9.1h-6.2v-5.3H9.7v5.3H3.5z"/></svg>',
  records: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 4.5h14v15H5zM8 8h8M8 12h8M8 16h5"/></svg>',
  intraday: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 17.5 7.5 13l3.2 2.5L16.5 9 21 5.5M4 20h17"/><circle cx="7.5" cy="13" r="1.2" fill="currentColor" stroke="none"/><circle cx="16.5" cy="9" r="1.2" fill="currentColor" stroke="none"/></svg>',
  daily: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M7 4v3M7 17v3M4.7 7h4.6v10H4.7zM17 3v4M17 15v6M14.7 7h4.6v8h-4.6z"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 5-7 7 7 7"/></svg>'
};

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function fmtPct(value, signed = true) {
  const number = Number(value) || 0;
  const sign = signed && number > 0 ? '+' : '';
  return `${sign}${number.toFixed(2)}%`;
}

function fmtMoney(value) {
  return `¥${Math.round(Number(value) || 0).toLocaleString('zh-CN')}`;
}

function fmtAmount(value) {
  const number = Number(value) || 0;
  if (number >= 100_000_000) return `${(number / 100_000_000).toFixed(2)}亿`;
  if (number >= 10_000) return `${(number / 10_000).toFixed(1)}万`;
  return number.toFixed(0);
}

function tone(value) {
  return Number(value) > 0 ? 'positive' : Number(value) < 0 ? 'negative' : 'neutral';
}

function dateTimeLabel(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date);
}

function toast(message, type = '') {
  const element = document.createElement('div');
  element.className = `toast ${type}`.trim();
  element.textContent = message;
  toastRoot.replaceChildren(element);
  setTimeout(() => {
    if (element.isConnected) element.remove();
  }, 2200);
}

function persist() {
  try {
    ui.state = saveState(ui.state);
    return true;
  } catch (error) {
    toast(`本地保存失败：${error.message}`, 'error');
    return false;
  }
}

function stopTimer() {
  if (ui.timer) clearTimeout(ui.timer);
  ui.timer = null;
}

function stopReviewTimer() {
  if (ui.reviewTimer) clearTimeout(ui.reviewTimer);
  ui.reviewTimer = null;
}

function stopAllTimers() {
  stopTimer();
  stopReviewTimer();
}

function navigate(route) {
  stopAllTimers();
  const target = `#/${route.replace(/^#?\/?/, '')}`;
  if (location.hash === target) renderRoute();
  else location.hash = target;
}

function bottomNav(active) {
  return `
    <nav class="bottom-nav" aria-label="主导航">
      <button class="nav-item ${active === 'home' ? 'active' : ''}" data-action="navigate" data-route="home">
        ${icons.home}<span>训练</span>
      </button>
      <button class="nav-item ${active === 'records' ? 'active' : ''}" data-action="navigate" data-route="records">
        ${icons.records}<span>记录 / 复盘</span>
      </button>
    </nav>`;
}

function renderHome() {
  const stats = summarizeRecords(ui.state.records);
  const active = ui.state.active;
  const resumeText = active
    ? `${active.dataset.kind === 'intraday' ? '分时训练' : 'K 线训练'} · 已到第 ${active.session.index + 1} 步`
    : '';
  app.innerHTML = `
    <div class="app-shell home-view view">
      <header class="topbar">
        <div class="brand-row">
          <div class="brand-mark">K</div>
          <div class="brand-copy">
            <strong>分时 K 线训练器</strong>
            <span>Real Market Replay</span>
          </div>
        </div>
        <button class="icon-button" data-action="navigate" data-route="records" aria-label="查看记录">
          ${icons.records}
        </button>
      </header>

      <section class="hero-card">
        <div class="hero-kicker">真实历史 · 盲价训练</div>
        <h1>只看走势，<br>做一次不带后视镜的交易。</h1>
        <p>行情完全来自真实 A 股历史。标的、代码与日期在结束前保持隐藏。</p>
        <div class="hero-pulse"><i></i>离线行情库 ${ui.library.stockCount} 只股票 · ${ui.library.episodeCount} 组训练</div>
      </section>

      ${active ? `
        <button class="resume-card" data-action="resume-training">
          <span class="resume-icon">▶</span>
          <span><strong>继续上次训练</strong><span>${resumeText}</span></span>
          <span class="resume-arrow">›</span>
        </button>` : ''}

      <div class="section-heading">
        <h2>选择训练方式</h2>
        <span>每局随机匹配</span>
      </div>
      <div class="train-grid">
        <button class="train-card" data-action="start-training" data-kind="intraday">
          <span class="train-icon">${icons.intraday}</span>
          <span class="train-copy">
            <strong>分时训练</strong>
            <span>逐分钟推进 · 支持买卖、清仓与跳过</span>
          </span>
          <span class="start-arrow">›</span>
        </button>
        <button class="train-card daily" data-action="start-training" data-kind="daily">
          <span class="train-icon">${icons.daily}</span>
          <span class="train-copy">
            <strong>K 线训练</strong>
            <span>逐根日 K · MA5 / MA20 · MACD(12,26,9)</span>
          </span>
          <span class="start-arrow">›</span>
        </button>
      </div>

      <div class="section-heading">
        <h2>训练快照</h2>
        <span>${stats.total ? '仅统计已完成训练' : '等待你的第一局'}</span>
      </div>
      <div class="quick-stats">
        <div class="quick-stat"><span>完成次数</span><strong>${stats.total}</strong></div>
        <div class="quick-stat"><span>胜率</span><strong>${stats.total ? `${stats.winRate.toFixed(0)}%` : '—'}</strong></div>
        <div class="quick-stat"><span>最佳收益</span><strong class="${stats.total ? tone(stats.bestReturn) : ''}">${stats.total ? fmtPct(stats.bestReturn) : '—'}</strong></div>
      </div>
      ${bottomNav('home')}
    </div>`;
}

function statCards(stats) {
  return `
    <div class="stats-grid">
      <div class="stat-card">
        <span class="stat-label">训练总次数</span>
        <strong class="stat-value">${stats.total}</strong>
        <span class="stat-note">分时 ${stats.intradayCount} · K 线 ${stats.dailyCount}</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">整体胜率</span>
        <strong class="stat-value">${stats.total ? `${stats.winRate.toFixed(1)}%` : '—'}</strong>
        <span class="stat-note">${stats.wins} 胜 / ${stats.losses} 负</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">分时平均收益</span>
        <strong class="stat-value ${stats.intradayCount ? tone(stats.intradayAvgReturn) : ''}">${stats.intradayCount ? fmtPct(stats.intradayAvgReturn) : '—'}</strong>
        <span class="stat-note">${stats.intradayCount} 次训练</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">K 线平均收益</span>
        <strong class="stat-value ${stats.dailyCount ? tone(stats.dailyAvgReturn) : ''}">${stats.dailyCount ? fmtPct(stats.dailyAvgReturn) : '—'}</strong>
        <span class="stat-note">${stats.dailyCount} 次训练</span>
      </div>
      <div class="stat-card wide">
        <span class="stat-label">已实现盈亏</span>
        <strong class="stat-value ${stats.total ? tone(stats.totalRealizedPnl) : ''}">${stats.total ? fmtMoney(stats.totalRealizedPnl) : '—'}</strong>
        <span class="stat-note">不含手续费与税费</span>
      </div>
      <div class="stat-card wide">
        <span class="stat-label">最佳 / 最差单局</span>
        <strong class="stat-value">${stats.total ? `${fmtPct(stats.bestReturn)} / ${fmtPct(stats.worstReturn)}` : '—'}</strong>
        <span class="stat-note">按最终收益率统计</span>
      </div>
    </div>`;
}

function renderRecords() {
  const stats = summarizeRecords(ui.state.records);
  const records = ui.state.records.filter((record) =>
    ui.filter === 'all' ? true : record.dataset.kind === ui.filter
  );
  const list = records.length ? records.map((record) => {
    const session = record.session;
    const dataset = record.dataset;
    const value = recordReturn(record);
    return `
      <button class="record-card" data-action="view-record" data-id="${escapeHtml(session.id)}">
        <span class="record-type ${dataset.kind === 'daily' ? 'daily' : ''}">${dataset.kind === 'intraday' ? '分时' : '日 K'}</span>
        <span class="record-copy">
          <strong>${escapeHtml(dataset.name)} · ${escapeHtml(dataset.symbol)}</strong>
          <span>${dateTimeLabel(session.completedAt)} · ${session.trades.length} 笔操作${session.skipped ? ` · 跳过 ${session.skipped}` : ''}</span>
        </span>
        <span class="record-return">
          <strong class="${tone(value)}">${fmtPct(value)}</strong>
          <span>${value >= 0 ? '盈利' : '亏损'}</span>
        </span>
      </button>`;
  }).join('') : `
    <div class="empty-state">
      <strong>${ui.state.records.length ? '这个分类还没有记录' : '还没有完成训练'}</strong>
      <span>${ui.state.records.length ? '切换其他分类查看' : '从训练页完成一局后，完整复盘会保存在这里。'}</span>
    </div>`;

  app.innerHTML = `
    <div class="app-shell records-view view">
      <header class="page-heading">
        <p class="eyebrow">Records & Review</p>
        <h1>记录与复盘</h1>
        <p>每一次判断、买卖点与最终结果，都保存在本机。</p>
      </header>
      ${statCards(stats)}
      <div class="filter-row" aria-label="记录筛选">
        ${[
          ['all', '全部'],
          ['intraday', '分时训练'],
          ['daily', 'K 线训练']
        ].map(([value, label]) =>
          `<button class="filter-pill ${ui.filter === value ? 'active' : ''}" data-action="filter" data-filter="${value}">${label}</button>`
        ).join('')}
      </div>
      <div class="record-list">${list}</div>
      <section class="backup-panel">
        <h3>本地备份</h3>
        <p>导出包含统计、买卖点、复盘行情与当前训练的完整 JSON；导入时按记录 ID 合并。</p>
        <div class="button-row">
          <button class="secondary-button" data-action="export-backup">导出备份</button>
          <button class="secondary-button" data-action="import-backup">导入备份</button>
        </div>
      </section>
      ${bottomNav('records')}
    </div>`;
}

function pickEpisode(kind) {
  const previousId = ui.state.settings.lastDatasetId;
  let candidates = ui.library.episodes.filter((item) => item.kind === kind);
  if (candidates.length > 1 && previousId) {
    const withoutPrevious = candidates.filter((item) => item.id !== previousId);
    if (withoutPrevious.length) candidates = withoutPrevious;
  }
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function startTraining(kind) {
  if (ui.state.active) {
    const replace = window.confirm('当前有未完成训练。重新开始会放弃当前进度，确定继续吗？');
    if (!replace) {
      navigate('train');
      return;
    }
  }
  const dataset = pickEpisode(kind);
  if (!dataset) {
    toast('该类型暂无真实历史行情', 'error');
    return;
  }
  const session = createSession(dataset, {
    id: `session-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    speed: ui.state.settings.speed,
    positionRatio: ui.state.settings.positionRatio
  });
  ui.state.settings.lastDatasetId = dataset.id;
  ui.state = setActive(ui.state, session, dataset);
  persist();
  navigate('train');
}

function quoteCells(dataset, index) {
  if (dataset.kind === 'intraday') {
    const point = dataset.points[index];
    const pct = ((point.price / dataset.previousClose) - 1) * 100;
    return [
      ['昨收', dataset.previousClose.toFixed(2)],
      ['现价', point.price.toFixed(2)],
      ['涨跌', fmtPct(pct)],
      ['均价', point.average.toFixed(2)],
      ['分钟量', `${(point.volume / 10000).toFixed(2)}万手`],
      ['分钟额', fmtAmount(point.amount)],
      ['最高', Math.max(...dataset.points.slice(0, index + 1).map((item) => item.price)).toFixed(2)],
      ['最低', Math.min(...dataset.points.slice(0, index + 1).map((item) => item.price)).toFixed(2)]
    ];
  }
  const bar = dataset.bars[index];
  const previousClose = index ? dataset.bars[index - 1].close : bar.open;
  return [
    ['今开', bar.open.toFixed(2)],
    ['最高', bar.high.toFixed(2)],
    ['最低', bar.low.toFixed(2)],
    ['昨收', previousClose.toFixed(2)],
    ['换手率', `${bar.turnover.toFixed(2)}%`],
    ['成交额', fmtAmount(bar.amount)],
    ['成交量', `${(bar.volume / 10000).toFixed(2)}万手`],
    ['涨跌幅', fmtPct(bar.changePct)]
  ];
}

function quoteCellsHtml(dataset, index) {
  return quoteCells(dataset, index).map(([label, value]) =>
    `<div class="quote-cell"><span>${label}</span><strong>${value}</strong></div>`
  ).join('');
}

function returnSideHtml(dataset, session) {
  const price = quoteAt(dataset, session.index);
  return `
    <strong>${price.toFixed(2)}</strong>
    <span>持仓 ${(session.shares / 100).toFixed(0)} 手 · 成本 ${session.shares ? session.averageCost.toFixed(2) : '—'}</span>`;
}

function timelineMeta(dataset, session) {
  const last = datasetLastIndex(dataset);
  const label = dataset.kind === 'intraday'
    ? dataset.points[session.index].time
    : `第 ${session.index + 1} / ${last + 1} 根`;
  return `<span>${label}</span><span>${dataset.kind === 'intraday' ? `${session.index + 1} / ${last + 1} 分钟` : `共 ${last + 1} 根`}</span>`;
}

function renderTraining() {
  if (!ui.state.active) {
    navigate('home');
    return;
  }
  const { dataset, session } = ui.state.active;
  const last = datasetLastIndex(dataset);
  const metrics = sessionMetrics(session, quoteAt(dataset, session.index));
  const label = dataset.kind === 'intraday' ? '分时盲训' : '日 K 盲训';
  app.innerHTML = `
    <div class="app-shell training-view view">
      <header class="train-top">
        <button class="icon-button" data-action="leave-training" aria-label="返回">
          ${icons.back}
        </button>
        <div class="train-title">
          <strong>${label}</strong>
          <span>${dataset.kind === 'intraday' ? '逐分钟历史回放' : '逐根历史日 K 回放'}</span>
        </div>
        <span class="blind-badge">标的 · 日期已隐藏</span>
      </header>

      <section class="return-panel">
        <div class="return-head">
          <div>
            <span class="return-label">当前收益率</span>
            <strong id="train-return" class="return-value ${tone(metrics.returnPct)}">${fmtPct(metrics.returnPct)}</strong>
          </div>
          <div id="train-side" class="return-side">${returnSideHtml(dataset, session)}</div>
        </div>
        <div id="quote-grid" class="quote-grid">${quoteCellsHtml(dataset, session.index)}</div>
      </section>

      <section class="chart-card">
        <canvas id="main-chart" class="chart-canvas ${dataset.kind === 'daily' ? 'daily' : ''}" aria-label="${label}历史走势图"></canvas>
        <div class="chart-caption">
          <span>${dataset.kind === 'intraday' ? '黑：价格　金：均价　副图：上证 / T+0 / 建仓 / 吸货' : '红涨绿跌 · 金 MA5 · 紫 MA20 · 下方 MACD'}</span>
          <span>B 买入 · S 卖出</span>
        </div>
      </section>

      <div class="timeline-track"><div id="timeline-fill" class="timeline-fill" style="width:${((session.index - dataset.startIndex) / Math.max(1, last - dataset.startIndex)) * 100}%"></div></div>
      <div id="timeline-meta" class="timeline-meta">${timelineMeta(dataset, session)}</div>

      <div class="playback-row">
        <button class="play-button" data-action="step" aria-label="单步推进">+1</button>
        <button id="play-button" class="play-button main" data-action="toggle-play" aria-label="播放">${ui.timer ? 'Ⅱ' : '▶'}</button>
        <button class="play-button" data-action="finish-training" aria-label="结束训练">✓</button>
        <div class="speed-group" aria-label="回放速度">
          ${[0.5, 1, 2, 4].map((speed) =>
            `<button class="speed-button ${session.speed === speed ? 'active' : ''}" data-action="speed" data-speed="${speed}">${speed}x</button>`
          ).join('')}
        </div>
      </div>

      <section class="trade-dock">
        <div class="position-row">
          <span>每次买入仓位</span>
          ${[[0.25, '25%'], [0.5, '50%'], [1, '满仓']].map(([ratio, text]) =>
            `<button class="ratio-button ${session.positionRatio === ratio ? 'active' : ''}" data-action="ratio" data-ratio="${ratio}">${text}</button>`
          ).join('')}
        </div>
        <div class="trade-actions">
          <button class="trade-button buy" data-action="trade" data-side="buy">买入</button>
          <button id="sell-button" class="trade-button sell" data-action="trade" data-side="sell" ${session.shares ? '' : 'disabled'}>卖半仓</button>
          <button id="clear-button" class="trade-button clear" data-action="trade" data-side="clear" ${session.shares ? '' : 'disabled'}>清仓</button>
          <button class="trade-button skip" data-action="skip">跳过</button>
        </div>
      </section>
    </div>`;
  requestAnimationFrame(refreshTraining);
}

function refreshTraining() {
  if (!ui.state.active || !document.querySelector('#main-chart')) return;
  const { dataset, session } = ui.state.active;
  const last = datasetLastIndex(dataset);
  const price = quoteAt(dataset, session.index);
  const metrics = sessionMetrics(session, price);
  const returnElement = document.querySelector('#train-return');
  returnElement.textContent = fmtPct(metrics.returnPct);
  returnElement.className = `return-value ${tone(metrics.returnPct)}`;
  document.querySelector('#train-side').innerHTML = returnSideHtml(dataset, session);
  document.querySelector('#quote-grid').innerHTML = quoteCellsHtml(dataset, session.index);
  document.querySelector('#timeline-fill').style.width =
    `${Math.max(0, Math.min(100, ((session.index - dataset.startIndex) / Math.max(1, last - dataset.startIndex)) * 100))}%`;
  document.querySelector('#timeline-meta').innerHTML = timelineMeta(dataset, session);
  const playButton = document.querySelector('#play-button');
  playButton.textContent = ui.timer ? 'Ⅱ' : '▶';
  playButton.setAttribute('aria-label', ui.timer ? '暂停' : '播放');
  document.querySelector('#sell-button').disabled = !session.shares;
  document.querySelector('#clear-button').disabled = !session.shares;
  drawChart(document.querySelector('#main-chart'), dataset, session.index, session.trades, {
    revealAll: false,
    showDates: false
  });
}

function commitSession(session) {
  ui.state = updateActive(ui.state, session);
  persist();
}

function scheduleNext() {
  stopTimer();
  if (!ui.state.active) return;
  const { dataset, session } = ui.state.active;
  const baseDelay = dataset.kind === 'intraday' ? 320 : 1000;
  const delay = Math.max(45, baseDelay / session.speed);
  ui.timer = setTimeout(() => {
    ui.timer = null;
    if (!ui.state.active) return;
    const current = ui.state.active;
    const last = datasetLastIndex(current.dataset);
    if (current.session.index >= last) {
      finishActive();
      return;
    }
    const next = advanceWithinDataset(current.session, current.dataset, 1);
    commitSession(next);
    refreshTraining();
    scheduleNext();
  }, delay);
  refreshTraining();
}

function togglePlay() {
  if (ui.timer) {
    stopTimer();
    refreshTraining();
    return;
  }
  const { dataset, session } = ui.state.active;
  if (session.index >= datasetLastIndex(dataset)) {
    finishActive();
    return;
  }
  scheduleNext();
}

function stepTraining() {
  if (!ui.state.active) return;
  stopTimer();
  const { dataset, session } = ui.state.active;
  if (session.index >= datasetLastIndex(dataset)) {
    finishActive();
    return;
  }
  commitSession(advanceWithinDataset(session, dataset, 1));
  refreshTraining();
}

function skipTraining() {
  if (!ui.state.active) return;
  const wasPlaying = Boolean(ui.timer);
  stopTimer();
  const { dataset, session } = ui.state.active;
  if (session.index >= datasetLastIndex(dataset)) {
    finishActive();
    return;
  }
  commitSession(skipSession(session, dataset));
  refreshTraining();
  if (wasPlaying) scheduleNext();
}

function tradeAction(side) {
  if (!ui.state.active) return;
  const { dataset, session } = ui.state.active;
  const result = trade(session, dataset, side);
  if (result.error) {
    toast(result.error, 'error');
    return;
  }
  commitSession(result.session);
  refreshTraining();
  const actionLabel = side === 'buy' ? '买入' : side === 'sell' ? '卖出半仓' : '清仓';
  toast(`${actionLabel} ${result.trade.shares / 100} 手 @ ${result.trade.price.toFixed(2)}`);
}

function changeSpeed(speed) {
  if (!ui.state.active) return;
  const wasPlaying = Boolean(ui.timer);
  stopTimer();
  const { dataset, session } = ui.state.active;
  ui.state.settings.speed = speed;
  commitSession({ ...session, speed });
  document.querySelectorAll('[data-action="speed"]').forEach((button) => {
    button.classList.toggle('active', Number(button.dataset.speed) === speed);
  });
  if (wasPlaying) scheduleNext();
  else refreshTraining();
}

function changeRatio(ratio) {
  if (!ui.state.active) return;
  const { session } = ui.state.active;
  ui.state.settings.positionRatio = ratio;
  commitSession({ ...session, positionRatio: ratio });
  document.querySelectorAll('[data-action="ratio"]').forEach((button) => {
    button.classList.toggle('active', Number(button.dataset.ratio) === ratio);
  });
  refreshTraining();
}

function finishActive() {
  if (!ui.state.active) return;
  stopTimer();
  const { dataset, session } = ui.state.active;
  const completed = finishSession(session, dataset);
  ui.state = archiveActive(ui.state, completed);
  persist();
  navigate(`result/${completed.id}`);
}

function metricsGrid(dataset, session, mode = 'result') {
  const price = quoteAt(dataset, datasetLastIndex(dataset));
  const metrics = sessionMetrics(session, price);
  return `
    <div class="result-grid">
      <div class="result-stat"><span>最终权益</span><strong>${fmtMoney(metrics.equity)}</strong></div>
      <div class="result-stat"><span>已实现盈亏</span><strong class="${tone(metrics.realizedPnl)}">${fmtMoney(metrics.realizedPnl)}</strong></div>
      <div class="result-stat"><span>${mode === 'result' ? '操作笔数' : '共'}</span><strong>${session.trades.length} 笔</strong></div>
    </div>`;
}

function renderResult(id) {
  const record = findRecord(ui.state, id);
  if (!record) {
    navigate('records');
    return;
  }
  const { dataset, session } = record;
  const value = recordReturn(record);
  app.innerHTML = `
    <div class="app-shell result-view view">
      <button class="icon-button" data-action="navigate" data-route="home" aria-label="返回首页">${icons.back}</button>
      <section class="result-hero">
        <span class="reveal-chip">● 训练完成 · 身份揭晓</span>
        <h1>${escapeHtml(dataset.name)}</h1>
        <div class="result-stock">${escapeHtml(dataset.symbol)} · ${escapedRange(dataset)}</div>
        <strong class="result-return ${tone(value)}">${fmtPct(value)}</strong>
        <span class="result-return-label">最终收益率 · 不计手续费与税费</span>
        ${metricsGrid(dataset, session, 'result')}
      </section>
      <section class="chart-card result-chart">
        <canvas id="result-chart" class="chart-canvas ${dataset.kind === 'daily' ? 'daily' : ''}" aria-label="完整训练走势复盘"></canvas>
        <div class="chart-caption"><span>完整走势与本局全部买卖点</span><span>B 买入 · S 卖出</span></div>
      </section>
      <div class="result-actions">
        <button class="primary-button" data-action="view-record" data-id="${escapeHtml(session.id)}">进入逐点复盘</button>
        <button class="secondary-button" data-action="start-training" data-kind="${dataset.kind}">再练一局</button>
      </div>
      <button class="secondary-button" style="width:100%;margin-top:9px" data-action="navigate" data-route="home">返回首页</button>
      <p class="source-note">数据来源：${escapeHtml(dataset.source.provider)}公开历史行情 · 抓取于 ${dateTimeLabel(dataset.source.fetchedAt)}。仅用于历史训练，不构成投资建议。</p>
    </div>`;
  requestAnimationFrame(() => {
    const canvas = document.querySelector('#result-chart');
    drawChart(canvas, dataset, datasetLastIndex(dataset), session.trades, {
      revealAll: true,
      showDates: true
    });
  });
}

function escapedRange(dataset) {
  return escapeHtml(datasetRange(dataset));
}

function renderReview(id) {
  const record = findRecord(ui.state, id);
  if (!record) {
    navigate('records');
    return;
  }
  const { dataset, session } = record;
  const last = datasetLastIndex(dataset);
  if (!Number.isInteger(ui.reviewIndex)) ui.reviewIndex = last;
  ui.reviewIndex = Math.max(0, Math.min(ui.reviewIndex, last));
  const value = recordReturn(record);
  const rows = session.trades.length ? session.trades.map((item, index) => `
    <tr>
      <td>${index + 1}. ${item.side === 'B' ? '买入' : '卖出'} @ ${item.label}</td>
      <td>${(item.shares / 100).toFixed(0)} 手</td>
      <td>${Number.isFinite(item.positionPct) ? `${item.positionPct.toFixed(1)}%` : '—'}</td>
      <td>${item.price.toFixed(2)}</td>
      <td class="${item.side === 'S' ? tone(item.realizedPnl) : ''}">${item.side === 'S' ? fmtMoney(item.realizedPnl) : '—'}</td>
    </tr>`).join('') : '<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:18px">本局未产生买卖操作</td></tr>';
  app.innerHTML = `
    <div class="app-shell review-view view">
      <header class="train-top">
        <button class="icon-button" data-action="back-records" aria-label="返回记录">${icons.back}</button>
        <div class="train-title">
          <strong>${escapeHtml(dataset.name)} · ${escapeHtml(dataset.symbol)}</strong>
          <span>${dataset.kind === 'intraday' ? '分时训练复盘' : '日 K 训练复盘'}</span>
        </div>
      </header>
      <div class="review-meta">
        <span class="meta-chip">${escapedRange(dataset)}</span>
        <span class="meta-chip">共 ${session.trades.length} 笔操作</span>
        <span class="meta-chip">最终 ${fmtPct(value)}</span>
      </div>

      <section class="return-panel">
        <div class="return-head">
          <div>
            <span class="return-label">本局最终收益率</span>
            <strong class="return-value ${tone(value)}">${fmtPct(value)}</strong>
          </div>
          <div id="review-side" class="return-side"></div>
        </div>
        <div id="review-quotes" class="quote-grid"></div>
      </section>

      <section class="chart-card">
        <canvas id="review-chart" class="chart-canvas ${dataset.kind === 'daily' ? 'daily' : ''}" aria-label="历史行情逐点复盘图"></canvas>
        <div class="chart-caption"><span>浅色遮罩之后为下一根 K / 下一分钟</span><span>点击买卖点可定位</span></div>
      </section>

      <div class="playback-row">
        <button class="play-button" data-action="review-prev" aria-label="上一步">−1</button>
        <button id="review-play" class="play-button main" data-action="review-toggle" aria-label="自动回看">▶</button>
        <button class="play-button" data-action="review-next" aria-label="下一步">+1</button>
        <span id="review-position" style="margin-left:auto;color:var(--muted);font-size:10px"></span>
      </div>
      <input id="review-range" type="range" min="0" max="${last}" value="${ui.reviewIndex}" step="1" aria-label="回看位置" style="width:100%;margin:11px 0 2px;accent-color:var(--gold)">

      <section class="trade-section">
        <h2>买卖点定位</h2>
        ${session.trades.length ? `<div class="trade-chips">${session.trades.map((item, index) =>
          `<button class="trade-chip ${item.side === 'S' ? 'sell' : ''}" data-action="review-trade" data-step="${item.step}">${index + 1}. ${item.side} · ${escapeHtml(item.label)} · ${item.price.toFixed(2)}</button>`
        ).join('')}</div>` : ''}
        <table class="operations-table">
          <thead><tr><th>操作 / 时间</th><th>数量</th><th>仓位</th><th>成交价</th><th>实现盈亏</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </section>
      <p class="source-note">数据来源：${escapeHtml(dataset.source.provider)}公开历史行情 · ${escapeHtml(dataset.source.adjustment)} · 已归档完整行情快照。盲训阶段的 MA5、MA20、MACD(12,26,9) 只使用截至当时的可见数据；复盘展示完整结果，并以遮罩标出后续走势。</p>
    </div>`;
  const range = document.querySelector('#review-range');
  range.addEventListener('input', () => setReviewIndex(Number(range.value), false));
  requestAnimationFrame(refreshReview);
}

function refreshReview() {
  if (!document.querySelector('#review-chart') || !ui.state.records.length) return;
  const route = location.hash.split('/');
  const record = findRecord(ui.state, route[2]);
  if (!record) return;
  const { dataset, session } = record;
  const index = ui.reviewIndex;
  const price = quoteAt(dataset, index);
  document.querySelector('#review-side').innerHTML = `
    <strong>${price.toFixed(2)}</strong>
    <span>${dataset.kind === 'intraday' ? dataset.points[index].time : dataset.bars[index].date}</span>`;
  document.querySelector('#review-quotes').innerHTML = quoteCellsHtml(dataset, index);
  document.querySelector('#review-position').textContent =
    `位置 ${index + 1} / ${datasetLastIndex(dataset) + 1}`;
  document.querySelector('#review-range').value = String(index);
  document.querySelector('#review-play').textContent = ui.reviewTimer ? 'Ⅱ' : '▶';
  document.querySelector('[data-action="review-prev"]').disabled = index <= 0;
  document.querySelector('[data-action="review-next"]').disabled = index >= datasetLastIndex(dataset);
  drawChart(document.querySelector('#review-chart'), dataset, index, session.trades, {
    revealAll: true,
    showDates: true
  });
}

function setReviewIndex(index, stopPlayback = true) {
  if (stopPlayback) stopReviewTimer();
  const route = location.hash.split('/');
  const record = findRecord(ui.state, route[2]);
  if (!record) return;
  ui.reviewIndex = Math.max(0, Math.min(index, datasetLastIndex(record.dataset)));
  refreshReview();
}

function toggleReviewPlayback() {
  if (ui.reviewTimer) {
    stopReviewTimer();
    refreshReview();
    return;
  }
  const route = location.hash.split('/');
  const record = findRecord(ui.state, route[2]);
  if (!record) return;
  if (ui.reviewIndex >= datasetLastIndex(record.dataset)) ui.reviewIndex = record.dataset.startIndex;
  const baseDelay = record.dataset.kind === 'intraday' ? 180 : 520;
  const tick = () => {
    ui.reviewTimer = null;
    const last = datasetLastIndex(record.dataset);
    if (ui.reviewIndex < last) {
      ui.reviewIndex += 1;
      refreshReview();
      ui.reviewTimer = setTimeout(tick, baseDelay);
    } else {
      refreshReview();
    }
  };
  refreshReview();
  ui.reviewTimer = setTimeout(tick, baseDelay);
  document.querySelector('#review-play').textContent = 'Ⅱ';
}

function exportBackup() {
  const blob = new Blob([exportState(ui.state)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `股票训练器备份-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast('备份已导出');
}

async function importBackup(file) {
  try {
    const restored = parseBackup(await file.text());
    ui.state = mergeStates(ui.state, restored);
    persist();
    toast(`已合并 ${restored.records.length} 条记录`);
    renderRoute();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    backupInput.value = '';
  }
}

function renderRoute() {
  stopAllTimers();
  const route = location.hash.replace(/^#\/?/, '') || 'home';
  ui.currentRoute = route;
  const [name, id] = route.split('/');
  try {
    if (name === 'home') renderHome();
    else if (name === 'records') renderRecords();
    else if (name === 'train') renderTraining();
    else if (name === 'result' && id) renderResult(id);
    else if (name === 'review' && id) {
      ui.reviewIndex = null;
      renderReview(id);
    } else {
      navigate('home');
      return;
    }
  } catch (error) {
    console.error(error);
    app.innerHTML = `<div class="boot-screen"><div class="brand-mark">!</div><p>页面载入失败：${escapeHtml(error.message)}</p><button class="secondary-button" data-action="navigate" data-route="home">返回首页</button></div>`;
  }
  document.title = name === 'train' ? '盲训中 · 股票训练器' : '分时 K 线股票训练器';
  window.scrollTo({ top: 0, behavior: 'instant' });
}

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  if (action === 'navigate') navigate(target.dataset.route);
  else if (action === 'filter') {
    ui.filter = target.dataset.filter;
    renderRecords();
  } else if (action === 'start-training') startTraining(target.dataset.kind);
  else if (action === 'resume-training') navigate('train');
  else if (action === 'leave-training') {
    stopTimer();
    if (ui.state.active) commitSession(ui.state.active.session);
    navigate('home');
  } else if (action === 'toggle-play') togglePlay();
  else if (action === 'step') stepTraining();
  else if (action === 'skip') skipTraining();
  else if (action === 'finish-training') finishActive();
  else if (action === 'trade') tradeAction(target.dataset.side);
  else if (action === 'speed') changeSpeed(Number(target.dataset.speed));
  else if (action === 'ratio') changeRatio(Number(target.dataset.ratio));
  else if (action === 'view-record') {
    ui.reviewIndex = null;
    navigate(`review/${target.dataset.id}`);
  } else if (action === 'back-records') navigate('records');
  else if (action === 'review-prev') setReviewIndex(ui.reviewIndex - 1);
  else if (action === 'review-next') setReviewIndex(ui.reviewIndex + 1);
  else if (action === 'review-toggle') toggleReviewPlayback();
  else if (action === 'review-trade') setReviewIndex(Number(target.dataset.step));
  else if (action === 'export-backup') exportBackup();
  else if (action === 'import-backup') backupInput.click();
});

backupInput.addEventListener('change', () => {
  if (backupInput.files?.[0]) importBackup(backupInput.files[0]);
});

window.addEventListener('hashchange', renderRoute);
window.addEventListener('resize', () => {
  stopReviewTimer();
  if (ui.currentRoute === 'train') requestAnimationFrame(refreshTraining);
  else if (ui.currentRoute.startsWith('review/')) requestAnimationFrame(refreshReview);
  else if (ui.currentRoute.startsWith('result/')) renderRoute();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && ui.timer) {
    stopTimer();
    if (document.querySelector('#play-button')) refreshTraining();
  }
  if (document.hidden) {
    stopReviewTimer();
    if (document.querySelector('#review-play')) refreshReview();
  }
});

async function boot() {
  try {
    const response = await fetch(new URL('../data/library.json', import.meta.url));
    if (!response.ok) throw new Error(`行情库 HTTP ${response.status}`);
    const library = await response.json();
    if (!Array.isArray(library.episodes) || !library.episodes.length) throw new Error('行情库为空');
    const invalid = library.episodes.map((episode) => [episode.id, validateDataset(episode)])
      .find(([, errors]) => errors.length);
    if (invalid) throw new Error(`行情库校验失败：${invalid[0]} ${invalid[1][0]}`);
    ui.library = library;
    if (!location.hash) history.replaceState(null, '', '#/home');
    renderRoute();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch((error) => console.warn('离线缓存注册失败', error));
    }
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  } catch (error) {
    console.error(error);
    app.innerHTML = `<div class="boot-screen"><div class="brand-mark">!</div><p>无法载入真实行情库：${escapeHtml(error.message)}</p><button class="secondary-button" data-action="reload">重试</button></div>`;
    document.addEventListener('click', (event) => {
      if (event.target.closest('[data-action="reload"]')) location.reload();
    });
  }
}

boot();
