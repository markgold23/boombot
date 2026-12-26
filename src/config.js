'use strict';
const fs = require('fs');
const path = require('path');

function normChannel(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/^https?:\/\/(www\.)?twitch\.tv\//, '')
    .replace(/[^a-z0-9_]/g, '');
}

function emptyAccount() {
  return { login: '', userId: '', token: '', refresh: '' };
}

function normBot(raw) {
  const login = String((raw && raw.login) || '').toLowerCase();
  return {
    id: String((raw && raw.id) || login || ''),
    login: (raw && raw.login) || '',
    userId: String((raw && raw.userId) || ''),
    token: String((raw && raw.token) || ''),
    refresh: String((raw && raw.refresh) || ''),
    displayName: String((raw && raw.displayName) || ''),
    addedAt: Number(raw && raw.addedAt) || 0
  };
}

const MAX_BOTS = 3;

const DEFAULT_CONFIG = {
  port: 8530,
  clientId: '',
  clientSecret: '',
  redirectUri: 'http://localhost:8530/auth/callback',
  // Публичный адрес панели (если она открыта не только на localhost).
  // Пусто = панель работает локально по http://localhost:<port>.
  panelUrl: '',
  channel: '',
  displayName: '',
  // До трёх аккаунтов бота. Активный выбирается ползунком в «Подключении».
  bots: [],
  activeBot: '',
  // Активный бот лежит здесь же — старый код читает config.bot.
  bot: emptyAccount(),
  broadcaster: emptyAccount(),
  channels: {},
  // Владелец панели (miseven15). Заполняется после входа через Twitch.
  owner: { login: '', userId: '' },
  // Секрет для подписи cookie владельца, создаётся автоматически.
  sessionSecret: ''
};

class Config {
  constructor(file) {
    this.file = file;
    this.data = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.data = Object.assign({}, DEFAULT_CONFIG, raw);
        this.data.bot = Object.assign({}, DEFAULT_CONFIG.bot, raw.bot || {});
        this.data.broadcaster = Object.assign({}, DEFAULT_CONFIG.broadcaster, raw.broadcaster || {});
        this.data.channels = Object.assign({}, raw.channels || {});
        this.data.owner = Object.assign({}, DEFAULT_CONFIG.owner, raw.owner || {});
        this.data.displayName = String(raw.displayName || '');
        this.data.sessionSecret = String(raw.sessionSecret || '');

        this.data.bots = (Array.isArray(raw.bots) ? raw.bots : [])
          .map(normBot)
          .filter(b => b.login || b.token);
        // Старая схема: один бот в поле bot.
        if (!this.data.bots.length && (this.data.bot.login || this.data.bot.token)) {
          this.data.bots.push(normBot(Object.assign({}, this.data.bot, {
            id: this.data.bot.login || 'bot',
            addedAt: Date.now()
          })));
        }
        this.data.activeBot = String(raw.activeBot || '');
        this.syncBots();
        this.migrateChannels();
      } else {
        this.save();
      }
    } catch (e) {
      console.error('[config] ошибка чтения, беру значения по умолчанию:', e.message);
    }
    this.applyEnv();
  }

  /**
   * Публичный хостинг (Railway): секреты и адрес панели приходят из переменных
   * окружения. Локально ничего не меняется — всё остаётся в data/config.json.
   */
  applyEnv() {
    const env = process.env;
    if (env.TWITCH_CLIENT_ID) this.data.clientId = String(env.TWITCH_CLIENT_ID);
    if (env.TWITCH_CLIENT_SECRET) this.data.clientSecret = String(env.TWITCH_CLIENT_SECRET);
    const base = env.BOOMBOT_PUBLIC_URL || env.PANEL_URL ||
      (env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + env.RAILWAY_PUBLIC_DOMAIN : '');
    if (base && !this.data.panelUrl) this.data.panelUrl = String(base).replace(/\/+$/, '');
  }

  /** Приводит список ботов к единому виду и синхронизирует config.bot. */
  syncBots() {
    const seen = new Set();
    const list = [];
    for (const raw of (this.data.bots || [])) {
      const bot = normBot(raw);
      if (!bot.login && !bot.token) continue;
      const key = bot.id || bot.login;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(bot);
    }
    this.data.bots = list.slice(0, MAX_BOTS);
    let active = this.data.bots.find(b => b.id === this.data.activeBot || b.login === this.data.activeBot);
    if (!active) active = this.data.bots.find(b => b.token) || this.data.bots[0] || null;
    this.data.activeBot = active ? (active.id || active.login) : '';
    this.data.bot = active || emptyAccount();
    return active;
  }

  activeBotEntry() {
    return this.data.bots.find(b => b.id === this.data.activeBot || b.login === this.data.activeBot) || null;
  }

  listBots() {
    return this.data.bots.map(b => ({
      id: b.id || b.login,
      login: b.login,
      userId: b.userId,
      displayName: b.displayName || b.login,
      connected: !!b.token,
      active: (b.id || b.login) === this.data.activeBot,
      addedAt: b.addedAt || 0
    }));
  }

  addBot(info) {
    const login = String((info && info.login) || '').toLowerCase();
    if (!login) throw new Error('нужен логин бота');
    let bot = this.data.bots.find(b => String(b.login || '').toLowerCase() === login);
    if (bot) {
      Object.assign(bot, {
        login: info.login,
        userId: info.userId || bot.userId || '',
        token: info.token || bot.token || '',
        refresh: info.refresh || bot.refresh || '',
        displayName: info.displayName || bot.displayName || '',
        id: bot.id || login
      });
    } else {
      if (this.data.bots.length >= MAX_BOTS) throw new Error('можно привязать не больше 3 аккаунтов бота');
      bot = normBot({
        id: login,
        login: info.login,
        userId: info.userId,
        token: info.token,
        refresh: info.refresh,
        displayName: info.displayName,
        addedAt: Date.now()
      });
      this.data.bots.push(bot);
    }
    this.data.activeBot = bot.id || login;
    this.syncBots();
    this.save();
    return this.data.bot;
  }

  removeBot(idOrLogin) {
    const key = String(idOrLogin || '').toLowerCase();
    if (!key) return false;
    const idx = this.data.bots.findIndex(b => String(b.id || '').toLowerCase() === key || String(b.login || '').toLowerCase() === key);
    if (idx === -1) return false;
    const removed = this.data.bots[idx];
    this.data.bots.splice(idx, 1);
    if (this.data.activeBot === (removed.id || removed.login)) this.data.activeBot = '';
    this.syncBots();
    this.save();
    return true;
  }

  clearBots() {
    this.data.bots = [];
    this.data.activeBot = '';
    this.syncBots();
    this.save();
  }

  setActiveBot(idOrLogin) {
    const key = String(idOrLogin || '').toLowerCase();
    const bot = this.data.bots.find(b => String(b.id || '').toLowerCase() === key || String(b.login || '').toLowerCase() === key);
    if (!bot) return false;
    this.data.activeBot = bot.id || bot.login;
    this.syncBots();
    this.save();
    return true;
  }

  /** Старая схема: один broadcaster + channel → список каналов. */
  migrateChannels() {
    const b = this.data.broadcaster;
    const key = normChannel(this.data.channel || (b && b.login));
    if (key && b && b.login && b.token && !this.data.channels[key]) {
      this.data.channels[key] = {
        login: b.login,
        userId: b.userId || '',
        token: b.token,
        refresh: b.refresh || '',
        addedAt: Date.now()
      };
    }
    if (!this.data.channel) {
      this.data.channel = Object.keys(this.data.channels)[0] || '';
    }
    // Основной аккаунт площадки = выбранный канал (для старых мест API).
    const first = this.data.channels[this.data.channel] || Object.values(this.data.channels)[0];
    if (first && !this.data.broadcaster.token) {
      this.data.broadcaster = {
        login: first.login, userId: first.userId, token: first.token, refresh: first.refresh
      };
    }
  }

  get() { return this.data; }

  patch(patch) {
    if (!patch || typeof patch !== 'object') return this.data;
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'bot') {
        const active = this.activeBotEntry();
        if (active) {
          Object.assign(active, v || {});
          if (!active.id) active.id = String(active.login || '').toLowerCase();
        } else if (v && v.login) {
          const login = String(v.login).toLowerCase();
          let bot = this.data.bots.find(b => String(b.login || '').toLowerCase() === login);
          if (bot) Object.assign(bot, v);
          else if (this.data.bots.length < MAX_BOTS) {
            this.data.bots.push(normBot(Object.assign({}, v, { id: login, addedAt: Date.now() })));
          }
          this.data.activeBot = login;
        } else {
          this.data.bot = Object.assign({}, this.data.bot, v || {});
        }
        this.syncBots();
      } else if (k === 'bots') {
        this.data.bots = (Array.isArray(v) ? v : []).map(normBot);
        this.syncBots();
      } else if (k === 'activeBot') {
        this.data.activeBot = String(v || '');
        this.syncBots();
      } else if (k === 'broadcaster' || k === 'owner') {
        this.data[k] = Object.assign({}, this.data[k], v || {});
      } else if (['port', 'clientId', 'clientSecret', 'redirectUri', 'panelUrl', 'channel', 'displayName', 'sessionSecret'].includes(k)) {
        this.data[k] = k === 'channel' ? normChannel(v) : v;
      }
    }
    this.save();
    return this.data;
  }

  /* ------------------------------ каналы ------------------------------- */

  getChannel(name) {
    return this.data.channels[normChannel(name)] || null;
  }

  listChannels() {
    return Object.entries(this.data.channels)
      .filter(([, c]) => c && c.login)
      .map(([channel, c]) => ({
        channel,
        login: c.login,
        userId: c.userId || '',
        displayName: c.displayName || '',
        connected: !!c.token,
        addedAt: c.addedAt || 0
      }))
      .sort((a, b) => a.addedAt - b.addedAt);
  }

  addChannel(info) {
    const key = normChannel(info && (info.login || info.channel));
    if (!key) throw new Error('нужен логин канала');
    const prev = this.data.channels[key] || {};
    this.data.channels[key] = {
      login: info.login || prev.login || key,
      userId: info.userId || prev.userId || '',
      token: info.token || prev.token || '',
      refresh: info.refresh || prev.refresh || '',
      displayName: info.displayName != null ? info.displayName : (prev.displayName || ''),
      addedAt: prev.addedAt || Date.now()
    };
    this.data.channel = key;
    // Держим основной broadcaster в актуальном состоянии.
    this.data.broadcaster = {
      login: this.data.channels[key].login,
      userId: this.data.channels[key].userId,
      token: this.data.channels[key].token,
      refresh: this.data.channels[key].refresh
    };
    this.save();
    return this.data.channels[key];
  }

  removeChannel(name) {
    const key = normChannel(name);
    if (!key || !this.data.channels[key]) return false;
    delete this.data.channels[key];
    if (this.data.channel === key) {
      this.data.channel = Object.keys(this.data.channels)[0] || '';
    }
    const first = this.data.channels[this.data.channel];
    this.data.broadcaster = first
      ? { login: first.login, userId: first.userId, token: first.token, refresh: first.refresh }
      : emptyAccount();
    this.save();
    return true;
  }

  save() {
    try {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[config] не сохранилось:', e.message);
    }
  }

  panelBase() {
    return String(this.data.panelUrl || '').trim().replace(/\/+$/, '');
  }

  // URL, который реально уходит в Twitch. Если задан публичный адрес панели,
  // колбэк должен быть на нём — иначе OAuth не пройдёт.
  authRedirectUri() {
    const base = this.panelBase();
    if (base) return base + '/auth/callback';
    return this.data.redirectUri || `http://localhost:${this.data.port || 8530}/auth/callback`;
  }

  publicView(channel) {
    const c = this.data;
    const key = normChannel(channel) || normChannel(c.channel) || Object.keys(c.channels)[0] || '';
    const entry = c.channels[key] || {};
    const bot = this.activeBotEntry() || emptyAccount();
    return {
      port: c.port,
      clientId: c.clientId ? c.clientId.slice(0, 4) + '…' : '',
      clientIdSet: !!c.clientId,
      clientSecretSet: !!c.clientSecret,
      redirectUri: c.redirectUri,
      effectiveRedirectUri: this.authRedirectUri(),
      panelUrl: this.panelBase(),
      channel: key,
      displayName: c.displayName || '',
      botLogin: bot.login || '',
      botDisplayName: c.displayName || bot.displayName || bot.login || 'Boombot',
      botConnected: !!bot.token,
      botUserId: bot.userId || '',
      bots: this.listBots(),
      botLimit: MAX_BOTS,
      activeBot: c.activeBot || '',
      broadcasterLogin: entry.login || '',
      broadcasterConnected: !!entry.token,
      broadcasterUserId: entry.userId || '',
      channels: this.listChannels()
    };
  }
}

module.exports = { Config, DEFAULT_CONFIG, normChannel, MAX_BOTS };
