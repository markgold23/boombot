'use strict';
/**
 * Boombot — хранилище данных.
 * Один JSON-файл рядом с ботом, атомарная запись, без внешних зависимостей.
 *
 * Схема v3: у каждого канала свой набор данных.
 *   { version: 3, active: 'канал', channels: { 'канал': { settings, commands, ... } } }
 * Старые базы (v1/v2) автоматически переезжают в канал из настроек.
 */
const fs = require('fs');
const path = require('path');
const { normalizeSettings } = require('./responder');
const { normalizeStreamStats, recordStreamPoint, streamSeries } = require('./profile');

const DEFAULT_TIMERS = [
  { id: 't1', text: 'Не забывай пить воду и разминаться 💙', intervalMin: 20, minLines: 10, enabled: true, lines: 0, lastAt: 0 },
  { id: 't2', text: 'Команды бота: !commands · баллы: !points · опросы: !poll · розыгрыши: !giveaway', intervalMin: 20, minLines: 10, enabled: true, lines: 0, lastAt: 0 }
];

const LEGACY_PROMO_IDS = new Set(['c1', 'c2', 'c3', 'c4', 'c5']);

function normChannel(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/^https?:\/\/(www\.)?twitch\.tv\//, '')
    .replace(/[^a-z0-9_]/g, '');
}

/** Задержка сообщения об аудитории: от 1 до 20 секунд. */
function clampAudienceDelay(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 5;
  return Math.min(20, Math.max(1, n));
}

/** Длительность звука/затухания эффекта: от 1 до 10 секунд. */
function clampEffectSeconds(v, fallback) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(10, Math.max(1, n));
}

/** Путь к загруженному файлу: только локальные /media/<ключ>/<файл>. */
function normalizeMediaPath(v) {
  const s = String(v || '').trim();
  return /^\/media\/[a-f0-9]{64}\/[a-z0-9_-]+\.(?:png|jpe?g|webp|gif|mp3)$/i.test(s) ? s : '';
}

function normalizeMediaCaptionColor(v) {
  const s = String(v || '').trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s) ? s.toLowerCase() : '#ffffff';
}

function normalizeAudienceMediaLibrary(list, kind) {
  const src = Array.isArray(list) ? list : [];
  const out = [];
  const seen = new Set();
  const wantPhoto = kind === 'photo';
  for (const raw of src) {
    if (!raw || typeof raw !== 'object') continue;
    const url = normalizeMediaPath(raw.url);
    if (!url || seen.has(url)) continue;
    const isPhoto = /\.(?:png|jpe?g|webp|gif)$/i.test(url);
    const isAudio = /\.mp3$/i.test(url);
    if ((wantPhoto && !isPhoto) || (!wantPhoto && !isAudio)) continue;
    seen.add(url);
    out.push({
      url,
      name: String(raw.name || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 180),
      at: Math.max(0, Number(raw.at) || 0)
    });
    if (out.length >= 100) break;
  }
  return out;
}

/**
 * Отслеживание аудитории: сообщения о новых фолловерах и уходах.
 * {user} в тексте заменяется на ник, иначе ник добавится в скобках.
 */
function normalizeAudience(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const join = r.join && typeof r.join === 'object' ? r.join : {};
  const leave = r.leave && typeof r.leave === 'object' ? r.leave : {};
  const fx = r.effect && typeof r.effect === 'object' ? r.effect : {};
  const text = (v, fallback) => {
    const s = String(v == null ? fallback : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 300);
    return s || fallback;
  };
  const photoUrl = normalizeMediaPath(fx.photoUrl);
  const audioUrl = normalizeMediaPath(fx.audioUrl);
  let photoLibrary = normalizeAudienceMediaLibrary(fx.photoLibrary, 'photo');
  let audioLibrary = normalizeAudienceMediaLibrary(fx.audioLibrary, 'audio');
  if (photoUrl && !photoLibrary.some(x => x.url === photoUrl)) {
    const m = /^\/media\/[a-f0-9]{64}\/([a-z0-9_-]+\.(?:png|jpe?g|webp|gif))$/i.exec(photoUrl);
    photoLibrary = [{ url: photoUrl, name: m ? m[1] : '', at: 0 }].concat(photoLibrary).slice(0, 100);
  }
  if (audioUrl && !audioLibrary.some(x => x.url === audioUrl)) {
    const m = /^\/media\/[a-f0-9]{64}\/([a-z0-9_-]+\.mp3)$/i.exec(audioUrl);
    audioLibrary = [{ url: audioUrl, name: m ? m[1] : '', at: 0 }].concat(audioLibrary).slice(0, 100);
  }
  return {
    enabled: r.enabled !== false,
    join: {
      enabled: join.enabled !== false,
      message: text(join.message, 'Новый пользователь на моём стриме ({user})'),
      delay: clampAudienceDelay(join.delay)
    },
    leave: {
      enabled: leave.enabled === true,
      message: text(leave.message, 'Пользователь решил покинуть мой канал ({user})')
    },
    // Эффект для OBS: фото + mp3, только локальные загрузки, максимум 10 секунд.
    effect: {
      enabled: fx.enabled === true,
      photoUrl,
      audioUrl,
      caption: text(fx.caption, 'приветствую на моем канале !'),
      captionColor: normalizeMediaCaptionColor(fx.captionColor),
      playSec: clampEffectSeconds(fx.playSec, 5),
      fadeSec: clampEffectSeconds(fx.fadeSec, 2),
      volume: Math.max(0, Math.min(100, Math.round(Number(fx.volume ?? 100)))),
      photoLibrary,
      audioLibrary
    }
  };
}

/** Состояние розыгрыша: режим, скорость, участники, запрещённые пользователи. */
function defaultGiveaway() {
  return {
    active: false,
    keyword: '',
    title: '',
    winners: 1,
    subOnly: false,
    followerOnly: false,
    entries: [],
    startedAt: 0,
    endsAt: 0,
    finishedAt: 0,
    lastWinners: [],
    // История победителей: ник, приз и дата — показывается под чатом.
    winnersHistory: [],
    // 'wheel' — колесо фортуны, 'randomizer' — прокрутка по активным зрителям,
    // 'roll' — мгновенный ролл по слову в чате (без анимации).
    mode: 'wheel',
    // Совместимость со старой схемой: 'random' / 'word'.
    rollAction: 'random',
    // 'slow' — долгая прокрутка, 'fast' — почти сразу.
    speed: 'slow',
    blocked: [],
    lastWinner: null
  };
}

function cleanLogin(v) {
  return String(v || '')
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[^a-z0-9_]/g, '');
}

/** Приводит розыгрыш из старой базы к актуальной схеме. */
function normalizeGiveaway(raw) {
  const g = Object.assign(defaultGiveaway(), raw && typeof raw === 'object' ? raw : {});
  // Старая схема: mode='roll' + rollAction='random' — это рандомайзер с прокруткой.
  if (g.mode === 'roll') g.mode = g.rollAction === 'random' ? 'randomizer' : 'roll';
  else g.mode = g.mode === 'randomizer' ? 'randomizer' : 'wheel';
  g.rollAction = g.rollAction === 'word' ? 'word' : 'random';
  g.speed = g.speed === 'fast' ? 'fast' : 'slow';
  if (g.mode === 'roll') {
    g.active = false;
    g.keyword = String(g.keyword || 'ролл').trim().slice(0, 40) || 'ролл';
  }

  const entries = Array.isArray(g.entries) ? g.entries : [];
  const seenEntries = new Set();
  g.entries = [];
  for (const e of entries) {
    if (!e) continue;
    const login = cleanLogin(typeof e === 'string' ? e : e.login);
    if (!login || seenEntries.has(login)) continue;
    seenEntries.add(login);
    g.entries.push({
      login,
      display: String((typeof e === 'object' && e.display) || login).slice(0, 60),
      at: Number(e && e.at) || 0
    });
  }

  const blocked = Array.isArray(g.blocked) ? g.blocked : [];
  const seenBlocked = new Set();
  g.blocked = [];
  for (const b of blocked) {
    const login = cleanLogin(typeof b === 'string' ? b : b.login);
    if (!login || seenBlocked.has(login)) continue;
    seenBlocked.add(login);
    g.blocked.push({
      login,
      display: String((typeof b === 'object' && b.display) || login).slice(0, 60),
      at: Number(b && b.at) || Date.now()
    });
  }

  if (!Array.isArray(g.lastWinners)) g.lastWinners = [];
  g.lastWinners = g.lastWinners.map(x => String(x || '')).filter(Boolean).slice(0, 20);
  if (!g.lastWinner || typeof g.lastWinner !== 'object') g.lastWinner = null;
  else {
    const login = cleanLogin(g.lastWinner.login);
    g.lastWinner = login ? {
      login,
      display: String(g.lastWinner.display || login).slice(0, 60),
      at: Number(g.lastWinner.at) || Date.now(),
      mode: g.lastWinner.mode === 'roll' ? 'roll' : (g.lastWinner.mode === 'randomizer' ? 'randomizer' : 'wheel'),
      rollAction: g.lastWinner.rollAction === 'word' ? 'word' : 'random'
    } : null;
  }

  const history = Array.isArray(g.winnersHistory) ? g.winnersHistory : [];
  g.winnersHistory = [];
  for (const h of history) {
    if (!h || typeof h !== 'object') continue;
    const login = cleanLogin(h.login);
    if (!login) continue;
    g.winnersHistory.push({
      login,
      display: String(h.display || login).slice(0, 60),
      prize: String(h.prize || h.title || 'Розыгрыш').slice(0, 80),
      at: Number(h.at) || Date.now(),
      mode: h.mode === 'roll' ? 'roll' : (h.mode === 'randomizer' ? 'randomizer' : 'wheel')
    });
  }
  g.winnersHistory.sort((a, b) => b.at - a.at);
  g.winnersHistory = g.winnersHistory.slice(0, 60);
  return g;
}

/** Последние сообщения чата — для живого чата, поиска активных и карточки победителя. */
function normalizeChat(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const c of raw) {
    if (!c || typeof c !== 'object') continue;
    const login = cleanLogin(c.login);
    const text = String(c.text || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 300);
    if (!login || !text) continue;
    out.push({
      login,
      display: String(c.display || login).slice(0, 60),
      text,
      at: Number(c.at) || 0,
      bot: c.bot === true
    });
  }
  return out.slice(-200);
}

/** Данные одного канала. */
function defaults() {
  return {
    createdAt: Date.now(),
    settings: {
      prefix: '!',
      botName: 'Boombot',
      pointsName: 'байты',
      pointsPerMinute: 1,
      announceFollows: true,
      announceSubs: true,
      announceRaids: true,
      joinMessage: '',
      replyToUser: false,
      moderation: {
        enabled: true,
        caps: { enabled: true, percent: 70, minLength: 12, action: 'timeout', duration: 600 },
        links: {
          enabled: true,
          action: 'delete',
          whitelist: ['twitch.tv', 'clips.twitch.tv', 'youtube.com', 'youtu.be']
        },
        symbols: { enabled: true, percent: 60, minLength: 10, action: 'delete' },
        repetition: { enabled: true, minLength: 12, maxRepeat: 4, action: 'delete' },
        emotes: { enabled: true, max: 8, action: 'delete' },
        mentions: { enabled: true, max: 4, action: 'delete' },
        words: [],
        strikes: { enabled: true, timeoutAt: 1, timeout: 900, banAfter: 3 }
      },
      timers: { enabled: true, minLines: 5 },
      daily: { enabled: true, amount: 100 },
      audience: normalizeAudience()
    },
    commands: [],
    timers: DEFAULT_TIMERS,
    users: {},
    // Быстрые действия: бан/мут по кнопке и запреты пользователям на команды.
    quick: normalizeQuick({}),
    // Умный ответчик: по умолчанию выключен, нейросеть не выбрана.
    responder: normalizeSettings({}),
    giveaway: defaultGiveaway(),
    // Живой чат: последние сообщения для панели розыгрыша и поиска активных зрителей.
    chat: [],
    poll: { active: false, question: '', options: [], voters: {}, startedAt: 0, endsAt: 0, finishedAt: 0, result: '' },
    stats: { messages: 0, commands: 0, deleted: 0, timeouts: 0, startedAt: Date.now(), first: null },
    // Журнал последних действий: команды, нарушения, модерация, системные события.
    activity: [],
    // 6-значный код для обмена набором команд и список скачанных паков.
    packCode: '',
    downloadedPacks: []
  };
}

function cloneDefaults() {
  return JSON.parse(JSON.stringify(defaults()));
}

function makeUser() {
  return { points: 0, messages: 0, firstSeen: Date.now(), lastSeen: Date.now(), strikes: 0, watched: 0 };
}

function normalizeWordAction(v) {
  // Удаление сообщений ботом для запрещённых слов больше не используется:
  // доступны только таймаут и бан. Старые правила «delete» становятся таймаутом.
  const a = String(v || 'timeout').toLowerCase();
  return a === 'ban' ? 'ban' : 'timeout';
}

/** Приводит правила запрещённых слов к единому виду. */
function normalizeWords(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    if (!raw) continue;
    const word = String(typeof raw === 'string' ? raw : (raw.word || '')).trim().slice(0, 60);
    if (!word) continue;
    const scope = raw.scope === 'user' ? 'user' : 'all';
    const user = scope === 'user'
      ? String(raw.user || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '')
      : '';
    if (scope === 'user' && !user) continue;
    const key = `${scope}:${user}:${word.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const action = normalizeWordAction(raw.action);
    const duration = action === 'timeout'
      ? Math.min(86400, Math.max(30, Number(raw.duration) || 300))
      : 0;
    out.push({
      id: String(raw.id || '') || ('w' + Date.now().toString(36) + out.length),
      word,
      scope,
      user,
      response: String(raw.response || '').slice(0, 300),
      action,
      duration,
      enabled: raw.enabled !== false
    });
  }
  return out;
}

/** Быстрые действия: локальное состояние банов/мутов и запреты на команды. */
function normalizeQuick(raw) {
  const src = (raw && raw.users && typeof raw.users === 'object' && !Array.isArray(raw.users)) ? raw.users : {};
  const users = {};
  for (const [rawLogin, value] of Object.entries(src)) {
    const login = String(rawLogin || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '');
    if (!login || !value || typeof value !== 'object') continue;
    const commands = Array.isArray(value.commands)
      ? [...new Set(value.commands.map(c => String(c || '').trim().replace(/^!/, '').toLowerCase()).filter(Boolean))].slice(0, 50)
      : [];
    users[login] = {
      banned: !!value.banned,
      muted: !!value.muted,
      until: Math.max(0, Number(value.until) || 0),
      display: String(value.display || '').slice(0, 60),
      commands
    };
  }
  return { users, updatedAt: Math.max(0, Number(raw && raw.updatedAt) || 0) };
}

class Store {
  constructor(file, legacyChannel) {
    this.file = file;
    this.legacyChannel = normChannel(legacyChannel) || 'local';
    this.channels = {};
    this.active = '';
    this._timer = null;
    this._views = new Map();
    // История трансляции общая для всех каналов и не зависит от выбранного.
    this.streamStats = { points: [] };
    this.load();
  }

  /* ------------------------------ чтение ------------------------------- */

  load() {
    try {
      if (!fs.existsSync(this.file)) {
        this.channels[this.legacyChannel] = defaults();
        this.active = this.legacyChannel;
        this.saveNow();
        return;
      }
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (raw && Number(raw.version) >= 3 && raw.channels && typeof raw.channels === 'object') {
        for (const [name, data] of Object.entries(raw.channels)) {
          const key = normChannel(name);
          if (!key) continue;
          this.channels[key] = this.migrateChannel(data || {}, Number(raw.version));
        }
        this.streamStats = normalizeStreamStats(raw.streamStats);
        this.active = normChannel(raw.active);
        if (!this.channels[this.active]) this.active = Object.keys(this.channels)[0] || '';
        if (!this.active) {
          this.channels[this.legacyChannel] = defaults();
          this.active = this.legacyChannel;
        }
        this.save();
        return;
      }
      // v1/v2 — один канал. Кладём его данные в канал из настроек.
      this.channels[this.legacyChannel] = this.migrateChannel(raw || {}, Number((raw && raw.version) || 1));
      this.active = this.legacyChannel;
      this.saveNow();
    } catch (e) {
      const broken = this.file + '.broken-' + Date.now();
      try { fs.copyFileSync(this.file, broken); } catch (_) {}
      this.channels[this.legacyChannel] = defaults();
      this.active = this.legacyChannel;
      this.saveNow();
      console.error('[store] не удалось прочитать базу, создана новая.', e.message);
    }
  }

  migrateChannel(raw, fromVersion) {
    const d = defaults();
    const out = Object.assign(d, raw);
    out.settings = Object.assign(d.settings, raw.settings || {});
    out.settings.moderation = Object.assign(d.settings.moderation, (raw.settings || {}).moderation || {});
    for (const k of ['caps', 'links', 'symbols', 'repetition', 'emotes', 'mentions']) {
      out.settings.moderation[k] = Object.assign(d.settings.moderation[k], (raw.settings || {}).moderation?.[k] || {});
    }
    out.settings.moderation.strikes = Object.assign(d.settings.moderation.strikes, (raw.settings || {}).moderation?.strikes || {});
    out.settings.timers = Object.assign(d.settings.timers, (raw.settings || {}).timers || {});
    out.settings.daily = Object.assign(d.settings.daily, (raw.settings || {}).daily || {});
    out.settings.audience = normalizeAudience((raw.settings || {}).audience);
    out.stats = Object.assign(d.stats, raw.stats || {});
    out.responder = normalizeSettings(raw.responder);
    out.giveaway = normalizeGiveaway(raw.giveaway);
    out.quick = normalizeQuick(raw.quick);
    out.chat = normalizeChat(raw.chat);
    out.poll = Object.assign(d.poll, raw.poll || {});
    if (!Array.isArray(out.poll.options)) out.poll.options = [];
    if (!out.poll.voters || typeof out.poll.voters !== 'object') out.poll.voters = {};

    // Журнал действий и паки команд (обратная совместимость со старыми базами).
    if (!Array.isArray(out.activity)) out.activity = [];
    out.activity = out.activity.filter(e => e && typeof e === 'object').slice(-300);
    if (!/^\d{6}$/.test(String(out.packCode || ''))) out.packCode = '';
    if (!Array.isArray(out.downloadedPacks)) out.downloadedPacks = [];
    out.downloadedPacks = [...new Set(out.downloadedPacks.map(String).filter(id => /^\d{6}$/.test(id)))];

    // Цитаты, музыка и журнал событий убраны из бота — старые поля больше не нужны.
    delete out.quotes;
    delete out.songs;
    delete out.logs;
    delete out.settings.songs;

    // Запрещённые слова: глобальные и для конкретного зрителя.
    out.settings.moderation.words = normalizeWords(out.settings.moderation.words);
    const legacy = (raw.settings && raw.settings.moderation && raw.settings.moderation.blacklist) || {};
    for (const word of Array.isArray(legacy.words) ? legacy.words : []) {
      const clean = String(word || '').trim().slice(0, 60);
      if (!clean) continue;
      if (out.settings.moderation.words.some(r => r.scope === 'all' && r.word.toLowerCase() === clean.toLowerCase())) continue;
      out.settings.moderation.words.push({
        id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        word: clean,
        scope: 'all',
        user: '',
        response: '',
        action: 'timeout',
        duration: 300,
        enabled: true
      });
    }
    delete out.settings.moderation.blacklist;

    if (!Array.isArray(out.commands)) out.commands = d.commands;
    if (!Array.isArray(out.timers)) out.timers = d.timers;
    if (!out.users || typeof out.users !== 'object') out.users = {};

    // В старых таймерах была реклама цитат и музыки — заменяем на актуальный текст.
    for (const timer of out.timers) {
      if (timer && typeof timer.text === 'string' && /!quote|!sr|!song|!queue|цитат|музык/i.test(timer.text)) {
        timer.text = 'Команды бота: !commands · баллы: !points · опросы: !poll · розыгрыши: !giveaway';
      }
    }

    // v2: убираем старые команды и таймер с прямой рекламой — для этого есть вкладка «О нас».
    if (fromVersion < 2) {
      const promo = t => /misevenbat\.surge\.sh|tiktok\.com\/@wyilty015|ByeByeDPI/i.test(String(t || ''));
      out.commands = out.commands.filter(c => !(LEGACY_PROMO_IDS.has(c.id) && promo(c.response)));
      out.timers = out.timers.filter(t => !(t.id === 't1' && promo(t.text)));
      if (!out.timers.some(t => t.id === 't1')) out.timers.unshift(d.timers.find(t => t.id === 't1'));
    }
    return out;
  }

  /* ------------------------------ каналы ------------------------------- */

  ensure(name) {
    const key = normChannel(name);
    if (!key) return null;
    if (!this.channels[key]) {
      this.channels[key] = defaults();
      this._views.delete(key);
      this.save();
    }
    return key;
  }

  select(name) {
    const key = this.ensure(name);
    if (!key) return this.active;
    if (this.active !== key) {
      this.active = key;
      this.save();
    }
    return key;
  }

  get data() {
    if (!this.channels[this.active]) this.ensure(this.active || this.legacyChannel);
    return this.channels[this.active];
  }

  /** Прослойка с данными одного канала — тот же интерфейс, что у Store. */
  view(name) {
    const key = this.ensure(name) || this.active;
    let v = this._views.get(key);
    if (v) return v;
    const self = this;
    v = {
      channel: key,
      get data() { return self.channels[key]; },
      save() { self.save(); },
      saveNow() { self.saveNow(); },
      user(login) {
        const k = String(login || '').toLowerCase();
        if (!k) return null;
        if (!self.channels[key].users[k]) self.channels[key].users[k] = makeUser();
        return self.channels[key].users[k];
      },
      command(trigger) {
        const t = String(trigger || '').toLowerCase().replace(/^!/, '');
        return self.channels[key].commands.find(c => c.trigger.toLowerCase() === t || (c.aliases || []).some(a => String(a).toLowerCase() === t));
      },
      topUsers(limit = 10) {
        return Object.entries(self.channels[key].users)
          .map(([login, u]) => ({ login, points: u.points || 0, messages: u.messages || 0 }))
          .sort((a, b) => b.points - a.points)
          .slice(0, limit);
      }
    };
    this._views.set(key, v);
    return v;
  }

  /** Ключ личных настроек вошедшего зрителя (не путать с каналом Twitch). */
  userKey(login) {
    const key = 'u_' + String(login || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
    return key.length > 2 ? key : '';
  }

  list() {
    return Object.keys(this.channels).filter(channel => !channel.startsWith('u_')).map(channel => {
      const d = this.channels[channel];
      return {
        channel,
        commands: d.commands.length,
        timers: d.timers.length,
        users: Object.keys(d.users).length,
        messages: d.stats.messages,
        active: channel === this.active
      };
    });
  }

  remove(name) {
    const key = normChannel(name);
    if (!key || !this.channels[key]) return false;
    delete this.channels[key];
    this._views.delete(key);
    if (this.active === key) this.active = Object.keys(this.channels)[0] || '';
    if (!this.active) {
      this.channels[this.legacyChannel] = defaults();
      this.active = this.legacyChannel;
    }
    this.save();
    return true;
  }

  /** Полный сброс канала к заводским настройкам: всё включено, списки пусты. */
  reset(name) {
    const key = normChannel(name) || this.active;
    if (!key || !this.channels[key]) return false;
    this.channels[key] = cloneDefaults();
    this._views.delete(key);
    this.saveNow();
    return true;
  }

  /* ------------------------- история трансляции ------------------------ */

  /** Пришёл/ушёл фолловер — точка в истории, даже если сообщение в чат выключено. */
  recordStream(kind, count) {
    this.streamStats = recordStreamPoint(this.streamStats, { kind, count });
    this.save();
  }

  /** Новый максимум онлайна за текущий интервал. */
  recordViewers(count) {
    this.streamStats = recordStreamPoint(this.streamStats, { viewers: count });
    this.save();
  }

  /** Готовые точки для кнопки 24 часа / 7 дней / 30 дней. */
  streamSeries(period) {
    return streamSeries(this.streamStats, period);
  }

  /* --------------------------- запись/удобства -------------------------- */

  save() {
    if (this._timer) return;
    this._timer = setTimeout(() => { this._timer = null; this.saveNow(); }, 400);
    if (this._timer.unref) this._timer.unref();
  }

  saveNow() {
    try {
      const tmp = this.file + '.tmp';
      const doc = { version: 3, active: this.active, channels: this.channels, streamStats: this.streamStats };
      fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[store] ошибка записи:', e.message);
    }
  }

  /* --------------------- совместимость: активный канал ------------------ */

  user(login) { return this.view(this.active).user(login); }

  log(entry) { return this.view(this.active).log(entry); }

  command(trigger) { return this.view(this.active).command(trigger); }

  topUsers(limit = 10) { return this.view(this.active).topUsers(limit); }
}

module.exports = { Store, defaults, defaultGiveaway, normalizeGiveaway, normalizeChat, normChannel, normalizeAudience };
