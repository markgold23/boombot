'use strict';
/**
 * Учёт токенов «Умного помощника».
 *
 * Бесплатный дневной лимит — 10 000 токенов, этого хватает ровно на 10 обычных
 * запросов (1 000 токенов за запрос). Запрос длиннее 100 слов стоит 5 000
 * токенов. Токены обновляются раз в сутки в полночь.
 * Владелец или администратор может выдать больше токенов вручную — тогда
 * количество доступных запросов растёт вместе с лимитом.
 *
 * Данные хранятся локально в data/assistant.json, отдельно для каждого аккаунта.
 */

const fs = require('fs');
const path = require('path');

const FREE_LIMIT = 10000;
const MAX_LIMIT = 100000;
// Владелец/админ может выдать больше, чем даёт подписка.
const GRANT_LIMIT = 1000000;
const FREE_REQUESTS = 10;
const LONG_WORDS = 100;
// Стоимость запроса фиксированная: больше лимит — больше запросов.
const REQUEST_COST = FREE_LIMIT / FREE_REQUESTS;
const LONG_COST = REQUEST_COST * 5;

function dayKey(date) {
  const d = date || new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Ближайшая полночь по локальному времени — момент обновления токенов. */
function nextResetAt(date) {
  const d = new Date((date || new Date()).getTime());
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

function wordCount(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function clampLimit(value, min = FREE_LIMIT, max = GRANT_LIMIT) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return FREE_LIMIT;
  return Math.min(max, Math.max(min, n));
}

class AssistantUsage {
  constructor(file) {
    this.file = file;
    this.data = { version: 1, users: {} };
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.file)) return;
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (raw && typeof raw === 'object') {
        this.data.version = 1;
        this.data.users = raw.users && typeof raw.users === 'object' ? raw.users : {};
      }
    } catch (_) {
      // Битый файл не должен ронять панель — начинаем с чистого учёта.
      this.data = { version: 1, users: {} };
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[assistant] не сохранилось:', e.message);
    }
  }

  /** Запись пользователя с автоматическим сбросом на новый день. */
  entry(login) {
    const key = String(login || '').toLowerCase().trim();
    if (!key) return null;
    let e = this.data.users[key];
    if (!e || typeof e !== 'object') {
      e = { used: 0, limit: FREE_LIMIT, day: dayKey() };
      this.data.users[key] = e;
    }
    if (e.day !== dayKey()) {
      e.day = dayKey();
      e.used = 0;
    }
    e.limit = clampLimit(e.limit, 0, GRANT_LIMIT);
    e.used = Math.max(0, Math.round(Number(e.used) || 0));
    return e;
  }

  /** Все аккаунты с расходом токенов — для выдачи владельцем/админом. */
  list() {
    const out = [];
    for (const login of Object.keys(this.data.users)) {
      const u = this.usage(login);
      if (!u) continue;
      out.push({
        login,
        used: u.used,
        limit: u.limit,
        left: u.left,
        requestsLeft: u.requestsLeft,
        day: u.day
      });
    }
    out.sort((a, b) => b.used - a.used || a.login.localeCompare(b.login));
    return out;
  }

  usage(login) {
    const e = this.entry(login);
    if (!e) return null;
    const limit = e.limit;
    const used = Math.min(e.used, limit);
    const left = Math.max(0, limit - used);
    const cost = REQUEST_COST;
    const longCost = LONG_COST;
    return {
      day: e.day,
      used,
      limit,
      left,
      cost,
      longCost,
      longWords: LONG_WORDS,
      requestsLeft: Math.floor(left / cost),
      resetAt: nextResetAt(),
      freeLimit: FREE_LIMIT,
      maxLimit: MAX_LIMIT,
      grantLimit: GRANT_LIMIT
    };
  }

  /**
   * Списывает токены за запрос.
   * @returns {{allowed:boolean, reason:string, usage:object|null, cost:number, long:boolean, words:number}}
   */
  charge(login, text) {
    const e = this.entry(login);
    if (!e) return { allowed: false, reason: 'no-user', usage: null, cost: 0, long: false, words: 0 };
    const words = wordCount(text);
    const before = this.usage(login);
    const long = words > LONG_WORDS;
    const cost = long ? before.longCost : before.cost;
    if (e.used + cost > e.limit) {
      e.used = e.limit;
      this.save();
      return { allowed: false, reason: 'no-tokens', usage: this.usage(login), cost, long, words };
    }
    e.used += cost;
    this.save();
    return { allowed: true, reason: '', usage: this.usage(login), cost, long, words };
  }

  /** Заглушка подписки: меняет дневной лимит, оплата пока не подключена. */
  setLimit(login, limit) {
    const e = this.entry(login);
    if (!e) return null;
    e.limit = clampLimit(limit, FREE_LIMIT, MAX_LIMIT);
    e.used = Math.min(e.used, e.limit);
    this.save();
    return this.usage(login);
  }

  /** Владелец/админ: выставить дневной лимит вручную (0…1 000 000). */
  setLimitAdmin(login, limit) {
    const key = String(login || '').toLowerCase().trim();
    if (!key) return null;
    const e = this.entry(key);
    if (!e) return null;
    e.limit = clampLimit(limit, 0, GRANT_LIMIT);
    e.used = Math.min(e.used, e.limit);
    this.save();
    return this.usage(key);
  }

  /** Владелец/админ: добавить или списать токены относительно текущего лимита. */
  addTokens(login, delta) {
    const key = String(login || '').toLowerCase().trim();
    if (!key) return null;
    const e = this.entry(key);
    if (!e) return null;
    return this.setLimitAdmin(key, (Number(e.limit) || 0) + (Math.round(Number(delta)) || 0));
  }

  /** Владелец/админ: обнулить расход токенов за сегодня. */
  resetUsed(login) {
    const key = String(login || '').toLowerCase().trim();
    if (!key) return null;
    const e = this.entry(key);
    if (!e) return null;
    e.used = 0;
    this.save();
    return this.usage(key);
  }

  /** Полный сброс: все лимиты и расход токенов возвращаются к начальным. */
  resetAll() {
    this.data = { version: 1, users: {} };
    this.save();
  }
}

module.exports = {
  AssistantUsage,
  FREE_LIMIT,
  MAX_LIMIT,
  GRANT_LIMIT,
  FREE_REQUESTS,
  LONG_WORDS,
  wordCount,
  nextResetAt
};
