import { validateDataset } from './domain.js';

export const STORAGE_KEY = 'fenshi-k-trainer:state:v1';
export const STATE_VERSION = 1;

export function defaultState() {
  return {
    version: STATE_VERSION,
    records: [],
    active: null,
    settings: {
      speed: 1,
      positionRatio: 0.5,
      lastDatasetId: null
    }
  };
}

function normalizeSettings(settings = {}) {
  const speed = [0.5, 1, 2, 4].includes(Number(settings.speed)) ? Number(settings.speed) : 1;
  const ratio = [0.25, 0.5, 1].includes(Number(settings.positionRatio))
    ? Number(settings.positionRatio)
    : 0.5;
  return {
    speed,
    positionRatio: ratio,
    lastDatasetId: typeof settings.lastDatasetId === 'string' ? settings.lastDatasetId : null
  };
}

export function normalizeState(candidate) {
  if (!candidate || typeof candidate !== 'object') return defaultState();
  const records = Array.isArray(candidate.records)
    ? candidate.records.filter(isRecordShape)
    : [];
  const active = candidate.active && isRecordShape(candidate.active) && candidate.active.session.status === 'active'
    ? candidate.active
    : null;
  return {
    version: STATE_VERSION,
    records,
    active,
    settings: normalizeSettings(candidate.settings)
  };
}

function isRecordShape(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    value.session &&
    typeof value.session.id === 'string' &&
    value.dataset &&
    typeof value.dataset.id === 'string'
  );
}

export function loadState(storage = globalThis.localStorage) {
  if (!storage) return defaultState();
  try {
    const raw = storage.getItem(STORAGE_KEY);
    return raw ? normalizeState(JSON.parse(raw)) : defaultState();
  } catch {
    return defaultState();
  }
}

export function saveState(state, storage = globalThis.localStorage) {
  if (!storage) throw new Error('本地存储不可用');
  const normalized = normalizeState(state);
  storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

export function setActive(state, session, dataset) {
  return {
    ...state,
    active: {
      dataset,
      session: { ...session, running: false }
    }
  };
}

export function updateActive(state, session) {
  if (!state.active || state.active.session.id !== session.id) return state;
  return {
    ...state,
    active: {
      ...state.active,
      session: { ...session, running: false }
    }
  };
}

export function archiveActive(state, session) {
  if (!state.active || state.active.session.id !== session.id) return state;
  const record = {
    dataset: state.active.dataset,
    session: { ...session, running: false }
  };
  const records = [record, ...state.records.filter((item) => item.session.id !== session.id)]
    .sort((a, b) => String(b.session.completedAt || b.session.updatedAt)
      .localeCompare(String(a.session.completedAt || a.session.updatedAt)));
  return {
    ...state,
    records,
    active: null
  };
}

export function findRecord(state, id) {
  return state.records.find((record) => record.session.id === id) || null;
}

export function exportState(state) {
  return JSON.stringify({
    ...state,
    exportedAt: new Date().toISOString(),
    app: 'fenshi-k-trainer'
  }, null, 2);
}

export function parseBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('备份文件不是有效的 JSON');
  }
  if (!parsed || parsed.app !== 'fenshi-k-trainer' || !Array.isArray(parsed.records)) {
    throw new Error('备份文件格式不受支持');
  }
  const state = normalizeState(parsed);
  if (state.records.length !== parsed.records.length) {
    throw new Error('备份中包含不完整的训练记录');
  }
  for (const record of state.records) {
    const errors = validateDataset(record.dataset);
    if (errors.length) throw new Error(`备份行情数据损坏：${errors[0]}`);
    if (!['B', 'S'].includes(record.session.trades?.[0]?.side) && record.session.trades?.length) {
      throw new Error('备份交易明细损坏');
    }
  }
  return state;
}

export function mergeStates(current, incoming) {
  const recordsById = new Map(current.records.map((record) => [record.session.id, record]));
  for (const record of incoming.records) recordsById.set(record.session.id, record);
  return {
    ...current,
    records: [...recordsById.values()].sort((a, b) =>
      String(b.session.completedAt || '').localeCompare(String(a.session.completedAt || ''))
    ),
    settings: current.settings
  };
}

export function removeRecord(state, id) {
  return {
    ...state,
    records: state.records.filter((record) => record.session.id !== id)
  };
}
