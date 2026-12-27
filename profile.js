'use strict';
/**
 * Boombot — личные настройки панели и история активности трансляции.
 * Чистые функции без сети и без файлов: их удобно проверять в тестах.
 */

// Тёмная панель: светлый текст по умолчанию. Старый тёмно-синий дефолт
// (#14213a) остался со светлой темы и на тёмном фоне не читается.
const THEME_DEFAULT_COLOR = '#f2f5f8';
const LEGACY_THEME_COLOR = '#14213a';
const THEME_DEFAULT_FONT = '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif';

/** Варианты шрифта в выпадающем списке. Свой шрифт можно вписать вручную. */
const THEME_FONTS = [
  { id: 'inter', label: 'Inter — по умолчанию', css: THEME_DEFAULT_FONT },
  { id: 'segoe', label: 'Segoe UI', css: '"Segoe UI", system-ui, sans-serif' },
  { id: 'georgia', label: 'Georgia', css: 'Georgia, "Times New Roman", serif' },
  { id: 'mono', label: 'Моноширинный', css: '"JetBrains Mono", "Cascadia Code", Consolas, monospace' },
  { id: 'arial', label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
  { id: 'comic', label: 'Comic Sans MS', css: '"Comic Sans MS", "Trebuchet MS", sans-serif' }
];

/**
 * Цвет и шрифт хранятся в аккаунте пользователя и никуда больше не попадают.
 * Цвет — только #RRGGBB, шрифт — строка из безопасных для CSS символов.
 */
/** Тёмные оттенки (включая старый синий #14213a) не читаются на тёмной панели. */
function isReadableOnDark(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b >= 105;
}

function normalizeTheme(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const color = String(r.textColor || '').trim().toLowerCase();
  const textColor = /^#[0-9a-f]{6}$/.test(color) && color !== LEGACY_THEME_COLOR && isReadableOnDark(color)
    ? color : THEME_DEFAULT_COLOR;
  let fontFamily = String(r.fontFamily || '').trim().replace(/\s+/g, ' ');
  if (!fontFamily || fontFamily.length > 120 || !/^[A-Za-z0-9 ,'"_\-]+$/.test(fontFamily)) {
    fontFamily = THEME_DEFAULT_FONT;
  }
  const preset = THEME_FONTS.find(f => f.css === fontFamily);
  return { textColor, fontFamily, fontId: preset ? preset.id : 'custom' };
}

/** Пять уровней освоения панели: 1 ч / 5 ч / 15 ч / 40 ч. */
const STATUS_LEVELS = [
  { level: 1, name: 'новичок', at: 0, color: '#35c46a' },
  { level: 2, name: 'развитый', at: 3600, color: '#26975a' },
  { level: 3, name: 'опытный', at: 18000, color: '#f2c94c' },
  { level: 4, name: 'постоянный пользователь', at: 54000, color: '#ff8a3d' },
  { level: 5, name: 'уважаемый посетитель', at: 144000, color: '#ff5252' }
];
const STATUS_MAX_SECONDS = STATUS_LEVELS[STATUS_LEVELS.length - 1].at;
const PRESENCE_MAX_STEP = 300; // не больше 5 минут на один пульс

function statusInfo(seconds) {
  const total = Math.max(0, Math.min(STATUS_MAX_SECONDS, Math.floor(Number(seconds) || 0)));
  let idx = 0;
  for (let i = 1; i < STATUS_LEVELS.length; i++) {
    if (total >= STATUS_LEVELS[i].at) idx = i;
  }
  const cur = STATUS_LEVELS[idx];
  const next = STATUS_LEVELS[idx + 1] || null;
  return {
    seconds: total,
    level: cur.level,
    levels: STATUS_LEVELS.length,
    name: cur.name,
    color: cur.color,
    percent: Math.round(total / STATUS_MAX_SECONDS * 100),
    levelPercent: next ? Math.round((total - cur.at) / (next.at - cur.at) * 100) : 100,
    nextName: next ? next.name : '',
    nextAt: next ? next.at : 0,
    nextSeconds: next ? next.at - total : 0
  };
}

function normalizePresence(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    seconds: Math.max(0, Math.min(STATUS_MAX_SECONDS, Math.floor(Number(r.seconds) || 0))),
    lastAt: Math.max(0, Number(r.lastAt) || 0),
    updatedAt: Math.max(0, Number(r.updatedAt) || 0)
  };
}

/** Добавляет время, проведённое в панели. Сервер не верит клиенту слепо:
 *  прибавляем не больше, чем прошло реально, и не больше 5 минут за пульс. */
function addPresence(raw, payload, nowMs) {
  const cur = normalizePresence(raw);
  const now = Math.max(0, Number(nowMs) || Date.now());
  const at = Math.max(cur.lastAt, Math.min(now, Number(payload && payload.at) || now));
  const elapsed = cur.lastAt ? Math.floor((at - cur.lastAt) / 1000) : PRESENCE_MAX_STEP;
  const sent = Math.max(0, Math.min(PRESENCE_MAX_STEP, Math.floor(Number(payload && payload.seconds) || 0)));
  cur.seconds = Math.min(STATUS_MAX_SECONDS, cur.seconds + Math.min(sent, elapsed));
  cur.lastAt = at || now;
  cur.updatedAt = now;
  return cur;
}

/* ------------------------- график трансляции --------------------------- */

const STREAM_BUCKET_MS = 15 * 60 * 1000;
const STREAM_MAX_POINTS = 3200; // ~33 дня по 15 минут
const STREAM_TTL_MS = 31 * 24 * 60 * 60 * 1000;

/** Кнопки периода: сначала ищем точный интервал, потом крупнее шаг графика. */
const STREAM_PERIODS = {
  '24h': { ms: 24 * 60 * 60 * 1000, step: STREAM_BUCKET_MS },
  '7d': { ms: 7 * 24 * 60 * 60 * 1000, step: 2 * 60 * 60 * 1000 },
  '30d': { ms: 30 * 24 * 60 * 60 * 1000, step: 8 * 60 * 60 * 1000 }
};

function normalizeStreamStats(raw, nowMs) {
  const now = Number(nowMs) || Date.now();
  const r = raw && typeof raw === 'object' ? raw : {};
  const cutoff = now - STREAM_TTL_MS;
  const map = new Map();
  if (Array.isArray(r.points)) {
    for (const p of r.points) {
      if (!p || typeof p !== 'object') continue;
      const t = Number(p.at);
      if (!Number.isFinite(t)) continue;
      const at = Math.floor(t / STREAM_BUCKET_MS) * STREAM_BUCKET_MS;
      if (at < cutoff || at > now + STREAM_BUCKET_MS) continue;
      const cur = map.get(at) || { at, joined: 0, left: 0, viewers: 0 };
      cur.joined += Math.max(0, Math.floor(Number(p.joined) || 0));
      cur.left += Math.max(0, Math.floor(Number(p.left) || 0));
      cur.viewers = Math.max(cur.viewers, Math.max(0, Math.floor(Number(p.viewers) || 0)));
      map.set(at, cur);
    }
  }
  return { points: [...map.values()].sort((a, b) => a.at - b.at).slice(-STREAM_MAX_POINTS) };
}

/** Одна точка: {kind:'join'|'leave', count} и/или {viewers} — максимум онлайна. */
function recordStreamPoint(stats, patch, nowMs) {
  const now = Number(nowMs) || Date.now();
  const out = normalizeStreamStats(stats, now);
  const at = Math.floor(now / STREAM_BUCKET_MS) * STREAM_BUCKET_MS;
  let p = out.points.find(x => x.at === at);
  if (!p) {
    p = { at, joined: 0, left: 0, viewers: 0 };
    out.points.push(p);
    out.points.sort((a, b) => a.at - b.at);
  }
  const data = patch && typeof patch === 'object' ? patch : {};
  if (data.kind === 'join') p.joined += Math.max(1, Math.floor(Number(data.count) || 1));
  if (data.kind === 'leave') p.left += Math.max(1, Math.floor(Number(data.count) || 1));
  if (data.viewers !== undefined) p.viewers = Math.max(p.viewers, Math.max(0, Math.floor(Number(data.viewers) || 0)));
  out.points = out.points.slice(-STREAM_MAX_POINTS);
  return out;
}

/** Готовые точки для графика: 24ч — по 15 мин, 7д — по 2 ч, 30д — по 8 ч. */
function streamSeries(raw, period, nowMs) {
  const key = Object.prototype.hasOwnProperty.call(STREAM_PERIODS, period) ? period : '24h';
  const conf = STREAM_PERIODS[key];
  const now = Number(nowMs) || Date.now();
  const end = Math.floor(now / conf.step) * conf.step;
  const count = Math.round(conf.ms / conf.step);
  const start = end - (count - 1) * conf.step;
  const buckets = new Map();
  for (let at = start; at <= end; at += conf.step) buckets.set(at, { at, joined: 0, left: 0, viewers: 0 });

  for (const p of normalizeStreamStats(raw, now).points) {
    const at = Math.floor(p.at / conf.step) * conf.step;
    const b = buckets.get(at);
    if (!b) continue;
    b.joined += p.joined;
    b.left += p.left;
    b.viewers = Math.max(b.viewers, p.viewers);
  }
  const points = [...buckets.values()];
  const totals = points.reduce((a, p) => {
    a.joined += p.joined;
    a.left += p.left;
    a.peak = Math.max(a.peak, p.viewers);
    return a;
  }, { joined: 0, left: 0, peak: 0 });
  return { ok: true, period: key, step: conf.step, points, totals, at: now };
}

/** Мягкое объединение настроек: частчный POST не стирает соседние ключи. */
function mergePlain(base, patch) {
  const out = base && typeof base === 'object' && !Array.isArray(base) ? base : {};
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return out;
  for (const [key, value] of Object.entries(patch)) {
    const prev = out[key];
    if (value && typeof value === 'object' && !Array.isArray(value) &&
        prev && typeof prev === 'object' && !Array.isArray(prev)) {
      mergePlain(prev, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

module.exports = {
  THEME_DEFAULT_COLOR, THEME_DEFAULT_FONT, THEME_FONTS, normalizeTheme,
  STATUS_LEVELS, STATUS_MAX_SECONDS, statusInfo, normalizePresence, addPresence,
  STREAM_PERIODS, normalizeStreamStats, recordStreamPoint, streamSeries,
  mergePlain
};
