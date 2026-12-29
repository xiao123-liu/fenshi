import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STORAGE_KEY,
  archiveActive,
  exportState,
  loadState,
  mergeStates,
  parseBackup,
  saveState,
  setActive,
  updateActive
} from '../src/storage.js';
import { createSession, finishSession, trade } from '../src/domain.js';

class MemoryStorage {
  constructor() {
    this.values = new Map();
  }
  getItem(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }
  setItem(key, value) {
    this.values.set(key, String(value));
  }
  removeItem(key) {
    this.values.delete(key);
  }
}

const dataset = {
  id: '600000-2025-01-02',
  kind: 'intraday',
  name: '浦发银行',
  symbol: '600000',
  tradingDate: '2025-01-02',
  previousClose: 10,
  startIndex: 0,
  source: {
    provider: '东方财富',
    endpoint: 'https://example.test/history',
    isRealHistory: true
  },
  points: [
    { time: '09:30', price: 10, high: 10, low: 10, volume: 100, amount: 1000, average: 10 },
    { time: '09:31', price: 10.5, high: 10.6, low: 10, volume: 120, amount: 1260, average: 10.2 }
  ]
};

test('训练进度保存后模拟关闭重开仍可恢复', () => {
  const storage = new MemoryStorage();
  let state = loadState(storage);
  const session = createSession(dataset, { id: 'active-1', now: new Date('2025-01-03T01:00:00Z') });
  state = setActive(state, session, dataset);
  saveState(state, storage);

  const reopened = loadState(storage);
  assert.equal(reopened.active.session.id, 'active-1');
  assert.equal(reopened.active.session.index, 0);
  assert.equal(reopened.active.session.running, false);
  assert.deepEqual(reopened.active.dataset.points, dataset.points);
});

test('完成后活动训练原子归档，含买卖点、复盘行情与结果', () => {
  let state = loadState(new MemoryStorage());
  let session = createSession(dataset, { id: 'done-1' });
  session = trade(session, dataset, 'buy').session;
  session = finishSession(session, dataset, new Date('2025-01-03T02:00:00Z'));
  state = archiveActive(setActive(state, session, dataset), session);
  assert.equal(state.active, null);
  assert.equal(state.records.length, 1);
  assert.equal(state.records[0].dataset.symbol, '600000');
  assert.equal(state.records[0].session.trades[0].side, 'B');
  assert.equal(state.records[0].session.finalReturnPct, 2.5);
});

test('保存不允许把运行中状态意外自动恢复为播放中', () => {
  let state = setActive(loadState(new MemoryStorage()), createSession(dataset, { id: 'pause-1' }), dataset);
  state = updateActive(state, { ...state.active.session, running: true, index: 1 });
  assert.equal(state.active.session.running, false);
  assert.equal(state.active.session.index, 1);
});

test('导出备份可重新解析并合并，坏备份被拒绝', () => {
  let state = loadState(new MemoryStorage());
  let session = createSession(dataset, { id: 'backup-1' });
  session = finishSession(session, dataset);
  state = archiveActive(setActive(state, session, dataset), session);
  const text = exportState(state);
  const restored = parseBackup(text);
  assert.equal(restored.records.length, 1);
  const merged = mergeStates(loadState(new MemoryStorage()), restored);
  assert.equal(merged.records[0].session.id, 'backup-1');
  assert.throws(() => parseBackup('{oops'), /JSON/);
  assert.throws(() => parseBackup('{"app":"other","records":[]}'), /不受支持/);
});

test('损坏的本地存储回退为空状态', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, '{broken');
  assert.deepEqual(loadState(storage).records, []);
  assert.equal(loadState(storage).active, null);
});
