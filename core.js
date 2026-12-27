'use strict';
/**
 * Ядро Boombot: обработка сообщений, команды, модерация, баллы,
 * таймеры, розыгрыши, уведомления.
 */
const { EventEmitter } = require('events');
const { AsyncLocalStorage } = require('node:async_hooks');
const { applyVars, uptimeText, ageText, randInt, pick } = require('./variables');
const moderation = require('./moderation');
const responder = require('./responder');
const { normChannel } = require('./store');

const LEVELS = { everyone: 0, subscriber: 1, vip: 2, moderator: 3, broadcaster: 4 };

const ANSWERS_8BALL = [
  'да', 'нет', 'скорее да', 'скорее нет', 'без сомнений', 'даже не думай',
  'спроси позже', 'не могу сказать', 'всё в твоих руках', 'определённо да'
];

class Core extends EventEmitter {
  constructor({ store, config, irc, api, modIrc, accounts }) {
    super();
    this.rootStore = store;
    this.config = config;
    this.irc = irc;
    this.api = api;
    // Второе подключение — аккаунтом канала. Нужно для удаления сообщений
    // и как резерв, если бот не модератор: у владельца канала права есть всегда.
    this.modIrc = modIrc || null;
    this.accounts = accounts || null;
    this.als = new AsyncLocalStorage();
    this._states = new Map();
    this._fallbackChannel = normChannel(config.get().channel) || store.active || 'local';
    this.connected = false;
    this.botLogin = '';
    this.authError = '';
    this.joined = new Set();
    this.approved = new Set();
    this.latency = 0;
    this.services = {};
    this.responderCooldowns = new Map();
    this.startPointsTimer();
    this.startFollowTimer();
    this.startPollTimer();
  }

  /* --------------------- контекст текущего канала ---------------------- */

  stateFor(channel) {
    const key = normChannel(channel) || this._fallbackChannel;
    let st = this._states.get(key);
    if (!st) {
      st = {
        channel: key,
        store: this.rootStore.view(key),
        channelInfo: null,
        stream: { startedAt: 0, title: '', game: '' },
        cooldowns: new Map(),
        linesSinceTimer: 0,
        pending: [],
        lastFollowCheck: 0,
        knownFollowers: new Set(),
        followersBaseline: null,
        followersTotal: 0,
        permits: new Map(),
        testMode: false,
        simulating: false,
        simVerdict: null
      };
      this._states.set(key, st);
    }
    return st;
  }

  /** Сбросить временные данные канала после общего сброса настроек. */
  resetRuntime(channel) {
    const key = normChannel(channel) || this._fallbackChannel;
    if (!this._states.has(key)) return;
    this._states.set(key, {
      channel: key,
      store: this.rootStore.view(key),
      channelInfo: null,
      stream: { startedAt: 0, title: '', game: '' },
      cooldowns: new Map(),
      linesSinceTimer: 0,
      pending: [],
      lastFollowCheck: 0,
      knownFollowers: new Set(),
      followersBaseline: null,
      followersTotal: 0,
      permits: new Map(),
      testMode: false,
      simulating: false,
      simVerdict: null
    });
    this.responderCooldowns = new Map();
    this.chatSavedAt = 0;
  }

  /** Выполнить функцию в контексте канала (данные, кулдауны, таймеры — свои). */
  runIn(channel, fn) {
    const key = normChannel(channel) || this._fallbackChannel;
    const st = this.stateFor(key);
    return this.als.run(st, fn);
  }

  get channel() {
    const st = this.als.getStore();
    return st ? st.channel : this._fallbackChannel;
  }

  set channel(name) {
    const key = normChannel(name);
    if (key) this._fallbackChannel = key;
  }

  get store() {
    const st = this.als.getStore();
    return st ? st.store : this.rootStore.view(this._fallbackChannel);
  }

  get stream() { return this.stateFor(this.channel).stream; }
  get channelInfo() { return this.stateFor(this.channel).channelInfo; }
  set channelInfo(v) { this.stateFor(this.channel).channelInfo = v; }
  get cooldowns() { return this.stateFor(this.channel).cooldowns; }
  get linesSinceTimer() { return this.stateFor(this.channel).linesSinceTimer; }
  set linesSinceTimer(v) { this.stateFor(this.channel).linesSinceTimer = v; }
  get pending() { return this.stateFor(this.channel).pending; }
  set pending(v) { this.stateFor(this.channel).pending = v; }
  get lastFollowCheck() { return this.stateFor(this.channel).lastFollowCheck; }
  set lastFollowCheck(v) { this.stateFor(this.channel).lastFollowCheck = v; }
  get knownFollowers() { return this.stateFor(this.channel).knownFollowers; }
  set knownFollowers(v) { this.stateFor(this.channel).knownFollowers = v; }
  get followersBaseline() { return this.stateFor(this.channel).followersBaseline; }
  set followersBaseline(v) { this.stateFor(this.channel).followersBaseline = v; }
  get followersTotal() { return this.stateFor(this.channel).followersTotal; }
  set followersTotal(v) { this.stateFor(this.channel).followersTotal = v; }
  get permits() { return this.stateFor(this.channel).permits; }
  set permits(v) { this.stateFor(this.channel).permits = v; }
  get testMode() { return this.stateFor(this.channel).testMode; }
  set testMode(v) { this.stateFor(this.channel).testMode = v; }
  get simulating() { return this.stateFor(this.channel).simulating; }
  set simulating(v) { this.stateFor(this.channel).simulating = v; }
  get _simVerdict() { return this.stateFor(this.channel).simVerdict; }
  set _simVerdict(v) { this.stateFor(this.channel).simVerdict = v; }

  /** Все каналы, для которых есть данные или подключённый аккаунт. */
  knownChannels() {
    const set = new Set(this.rootStore.list().map(c => c.channel));
    const c = this.config.get();
    for (const ch of Object.keys(c.channels || {})) {
      if (this.approved.has(ch) || this.joined.has(ch)) set.add(ch);
    }
    return [...set];
  }

  attach() {
    this.irc.on('message', m => {
      if (!m || !m.channel) return;
      this.runIn(m.channel, () => this.onMessage(m)).catch(e => this.emit('error', e));
    });
    this.irc.on('usernotice', n => {
      if (!n || !n.channel) return;
      this.runIn(n.channel, () => this.onUserNotice(n)).catch(e => this.emit('error', e));
    });
    this.irc.on('notice', n => {
      try {
        require('fs').appendFileSync(
          require('path').join(__dirname, '..', 'data', 'mod-debug.log'),
          `[${new Date().toISOString()}] NOTICE channel=${(n && n.channel) || ''} text=${(n && n.text) || ''}\n`
        );
      } catch (_) {}
      if (/login authentication failed|improperly formatted auth/i.test(n.text || '')) {
        this.authError = 'Twitch не принял токен бота. Переподключи аккаунт в панели.';
        this.emit('auth-error', this.authError);
      }
    });
    this.irc.on('connect', () => {
      this.connected = true;
      this.authError = '';
      this.joined = new Set(this.irc.channels);
      this.emit('status', this.status());
    });
    this.irc.on('disconnect', () => {
      this.connected = false;
      this.joined.clear();
      this.emit('status', this.status());
    });
    this.irc.on('log', line => this.log({ kind: 'system', text: line }));
    this.irc.on('error', e => this.emit('error', e));
  }

  approve(channel) {
    const key = normChannel(channel);
    if (!key) return '';
    this.approved.add(key);
    this.stateFor(key);
    return key;
  }

  isApproved(channel) {
    return this.approved.has(normChannel(channel));
  }

  /** Дождаться подключения IRC (001). */
  waitForConnection(timeoutMs = 10000) {
    if (this.irc.connected && this.connected) return Promise.resolve(true);
    return new Promise(resolve => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.irc.off('connect', onConnect);
        this.irc.off('disconnect', onDisconnect);
        this.off('auth-error', onAuth);
        resolve(!!(ok || (this.irc.connected && this.connected)));
      };
      const onConnect = () => finish(true);
      const onDisconnect = () => { if (this.irc.stopped) finish(false); };
      const onAuth = () => finish(false);
      const timer = setTimeout(() => finish(this.irc.connected && this.connected), timeoutMs);
      if (timer.unref) timer.unref();
      this.irc.once('connect', onConnect);
      this.irc.on('disconnect', onDisconnect);
      this.once('auth-error', onAuth);
    });
  }

  /** Подключить бота ко всем одобренным каналам. */
  connectAll() {
    const c = this.config.get();
    if (!c.bot || !c.bot.login || !c.bot.token) {
      this.authError = 'Аккаунт бота не подключён';
      this.emit('status', this.status());
      return false;
    }
    this.botLogin = String(c.bot.login).toLowerCase();
    const channelsCfg = c.channels || {};
    const list = Object.keys(channelsCfg).filter(ch => channelsCfg[ch] && this.approved.has(ch));
    if (!list.length) {
      // нет привязанных записей — пробуем подключиться только к одобренным каналам
      const fallback = [...this.approved].filter(Boolean);
      if (!fallback.length) {
        this.emit('status', this.status());
        return false;
      }
      this.irc.connect({ login: c.bot.login, token: c.bot.token, channels: fallback });
      return true;
    }
    this.irc.connect({ login: c.bot.login, token: c.bot.token, channels: list });
    return true;
  }

  connect() {
    return this.connectAll();
  }

  /** Войти в чат конкретного канала (после проверки модератора). */
  async joinChannel(channel) {
    const key = this.approve(channel);
    if (!key) return false;
    if (!this.irc.connected) {
      const started = this.connectAll();
      if (!started) return false;
      const ok = await this.waitForConnection(12000);
      if (!ok) return false;
      // 001 handler sets joined from irc.channels; ensure requested channel is included
      this.joined.add(key);
      this.emit('status', this.status());
      return true;
    }
    this.irc.join(key);
    this.joined.add(key);
    this.emit('status', this.status());
    return true;
  }

  partChannel(channel) {
    const key = normChannel(channel);
    if (!key) return false;
    this.approved.delete(key);
    this.joined.delete(key);
    this.irc.part(key);
    this.emit('status', this.status());
    return true;
  }

  disconnect() {
    this.irc.disconnect();
    this.connected = false;
    this.joined.clear();
  }

  setChannelInfo(info, channel) {
    const key = normChannel(channel) || this.channel;
    if (!info || !info.channel) return;
    const st = this.stateFor(key);
    const viewers = Math.max(0, Number(info.stream && info.stream.viewer_count) || 0);
    st.channelInfo = { followers: info.followers, viewers };
    if (viewers && this.rootStore && typeof this.rootStore.recordViewers === 'function') {
      this.rootStore.recordViewers(viewers);
    }
    st.stream.title = info.channel.title || '';
    st.stream.game = info.channel.game_name || '';
    st.stream.startedAt = info.stream && info.stream.started_at ? Date.parse(info.stream.started_at) : 0;
    this.emit('channel', this.channelSnapshot(key));
  }

  channelSnapshot(channel) {
    const st = this.stateFor(normChannel(channel) || this.channel);
    return {
      channel: st.channel,
      title: st.stream.title,
      game: st.stream.game,
      followers: st.channelInfo ? st.channelInfo.followers : null,
      viewers: st.channelInfo ? (st.channelInfo.viewers || 0) : 0,
      live: !!st.stream.startedAt,
      startedAt: st.stream.startedAt
    };
  }

  say(text) {
    // Личные наборы зрителей существуют только в панели — не шлём их в Twitch.
    if (this.testMode || String(this.channel).startsWith('u_')) { this.pending.push(text); return; }
    this.irc.say(this.channel, text);
  }

  log(entry) {
    const e = Object.assign({ at: Date.now(), channel: this.channel }, entry);
    try {
      const s = this.store;
      if (!Array.isArray(s.data.activity)) s.data.activity = [];
      s.data.activity.push(e);
      if (s.data.activity.length > 300) s.data.activity.splice(0, s.data.activity.length - 300);
      s.save();
    } catch (_) {}
    this.emit('log', e);
  }

  status() {
    return {
      connected: this.connected,
      bot: this.botLogin || (this.config.get().bot || {}).login || '',
      displayName: this.config.get().displayName || '',
      channel: this.channel || this.config.get().channel || '',
      joined: [...this.joined],
      authError: this.authError,
      irc: this.irc.stats,
      uptime: this.stream.startedAt ? Date.now() - this.stream.startedAt : 0
    };
  }

  /* -------------------------- умный ответчик --------------------------- */

  hasResponderAccess(login) {
    try {
      if (!this.accounts) return false;
      return this.accounts.hasSubscription(login);
    } catch (_) {
      return false;
    }
  }

  /** Настройки ответчика зрителя: свои, иначе настройки канала. */
  responderSettingsFor(login) {
    if (!this.hasResponderAccess(login)) return null;
    const key = this.rootStore.userKey(login);
    const own = key ? this.rootStore.channels[key] : null;
    if (own && own.responder && own.responder.enabled) return own.responder;
    const channelCfg = this.store.data.responder;
    return channelCfg && channelCfg.enabled ? channelCfg : null;
  }

  /** Отвечает, если сообщение начинается с команды выбранной нейросети. */
  maybeRespond(m, flags) {
    const parsed = responder.parseTrigger(m.text);
    if (!parsed) return;
    if (!this.hasResponderAccess(m.login)) return;
    const cfg = this.responderSettingsFor(m.login);
    if (!cfg || !cfg.enabled || cfg.model !== parsed.model) return;

    const login = String(m.login || '').toLowerCase() || 'зритель';
    const now = Date.now();
    if (now - (this.responderCooldowns.get(login) || 0) < 3000) return;
    if (this.responderCooldowns.size > 500) this.responderCooldowns.clear();
    this.responderCooldowns.set(login, now);

    const who = cfg.byName ? ((flags && flags.display) || m.display || '') : '';
    const text = responder.answer(cfg.model, parsed.question, cfg, who);
    if (!text) return;
    if (this.testMode) { this.pending.push(text); return; }

    // Небольшая пауза — ответ выглядит как живой, «подумал и ответил».
    const ch = this.channel;
    const timer = setTimeout(() => {
      try {
        if (this.connected && this.irc && !String(ch).startsWith('u_')) this.irc.say(ch, text);
      } catch (_) {}
    }, 650 + Math.floor(Math.random() * 450));
    if (timer.unref) timer.unref();
  }

  /* ----------------------------- сообщения ----------------------------- */

  async onMessage(m) {
    const s = this.store;
    const st = s.data.settings;
    if (!m || !m.text) return;
    if (String(m.login).toLowerCase() === this.botLogin) return;

    const tags = m.tags || {};
    const user = s.user(m.login);
    user.messages = (user.messages || 0) + 1;
    user.lastSeen = Date.now();
    if (this.stream.startedAt && user.lastStream !== this.stream.startedAt) {
      user.lastStream = this.stream.startedAt;
    }

    const ctxFlags = {
      isBroadcaster: tags.badges && /broadcaster/.test(tags.badges) || String(m.login).toLowerCase() === this.channel,
      isMod: tags.mod === '1' || (tags.badges && /moderator/.test(tags.badges)),
      isVip: tags.badges && /vip/.test(tags.badges),
      isSub: tags.subscriber === '1' || (tags.badges && /(subscriber|founder)/.test(tags.badges)),
      login: m.login,
      display: m.display || m.login
    };
    const permitUntil = this.permits.get(String(m.login).toLowerCase()) || 0;
    if (permitUntil && permitUntil <= Date.now()) this.permits.delete(String(m.login).toLowerCase());
    ctxFlags.permitLinks = permitUntil > Date.now();

    s.data.stats.messages++;

    // Живой буфер чата: последние сообщения нужны для панели розыгрыша,
    // списка активных зрителей и карточки победителя.
    if (!Array.isArray(s.data.chat)) s.data.chat = [];
    s.data.chat.push({
      login: String(m.login || '').toLowerCase(),
      display: m.display || m.login,
      text: String(m.text || '').slice(0, 300),
      at: Date.now()
    });
    if (s.data.chat.length > 200) s.data.chat.splice(0, s.data.chat.length - 200);
    // Сохраняем буфер чата не чаще раза в 15 секунд — чтобы ролл не терял
    // участников после перезапуска панели, но и не писал файл на каждое слово.
    const chatAt = Date.now();
    if (!this.chatSavedAt || chatAt - this.chatSavedAt > 15000) {
      this.chatSavedAt = chatAt;
      s.save();
    }

    // Первый зритель дня / стрима — для !first.
    const day = new Date().toISOString().slice(0, 10);
    const streamAt = this.stream.startedAt || 0;
    const first = s.data.stats.first;
    if (!first || first.day !== day || (streamAt && first.streamAt !== streamAt)) {
      s.data.stats.first = {
        login: m.login,
        display: m.display || m.login,
        at: Date.now(),
        day,
        streamAt
      };
    }

    // Розыгрыш: вход по ключевому слову
    const g = s.data.giveaway;
    if (g.active && g.keyword) {
      const normalized = m.text.trim().toLowerCase();
      const keyword = g.keyword.toLowerCase();
      if (normalized.startsWith(keyword)) {
        const rest = normalized.slice(keyword.length);
        if (!/[\p{L}\p{N}]/u.test(rest)) this.giveawayJoin(m, ctxFlags);
      }
    }

    // Модерация
    if (!ctxFlags.isBroadcaster) {
      const verdict = moderation.check(m.text, tags, user, st, ctxFlags);
      if (verdict.action) {
        await this.punish(m, verdict, ctxFlags);
        return;
      }
    }

    // Умный ответчик: «misa вопрос», «nina вопрос», «rosy вопрос».
    this.maybeRespond(m, ctxFlags);

    // Команды
    const prefix = st.prefix || '!';
    if (m.text.startsWith(prefix)) {
      const body = m.text.slice(prefix.length).trim();
      if (!body) return;
      const first = body.split(/\s+/)[0].toLowerCase();
      const args = body.split(/\s+/).slice(1);
      await this.runCommand(first, args, { m, user, flags: ctxFlags });
    }

    // Таймеры
    this.tickTimers();
  }

  /** Пишет строку отладки в data/mod-debug.log (временная диагностика модерации). */
  dbg(line) {
    try {
      require('fs').appendFileSync(
        require('path').join(__dirname, '..', 'data', 'mod-debug.log'),
        `[${new Date().toISOString()}] ${line}\n`
      );
    } catch (_) {}
  }

  /** Подключение аккаунтом канала: у владельца права модератора есть всегда. */
  async ensureModIrc(channel) {
    const key = normChannel(channel) || this.channel;
    if (!this.modIrc || !key) return false;
    if (this.modIrc.connected && this.modIrc.channels.has(key)) return true;
    const c = this.config.get();
    const entry = this.config.getChannel(key) || {};
    const fallback = c.broadcaster || {};
    const login = String(entry.login || fallback.login || '').toLowerCase();
    const token = entry.token || fallback.token || '';
    if (!login || !token) return false;
    this.modIrc.connect({ login, token, channels: [key] });
    return new Promise(resolve => {
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.modIrc.off('connect', onConnect);
        this.modIrc.off('disconnect', onDisconnect);
        resolve(!!ok);
      };
      const onConnect = () => finish(true);
      const onDisconnect = () => finish(false);
      const timer = setTimeout(() => finish(this.modIrc.connected), 7000);
      if (timer.unref) timer.unref();
      this.modIrc.once('connect', onConnect);
      this.modIrc.on('disconnect', onDisconnect);
    });
  }

  /** Удалить сообщение нарушителя: Helix, затем IRC от лица канала, затем бот. */
  async deleteOffending(m, broadcasterId, moderatorId) {
    if (!m || !m.id) return false;
    if (this.api && broadcasterId && moderatorId && this.api.deleteChatMessage) {
      try {
        await this.api.deleteChatMessage(broadcasterId, moderatorId, m.id, this.channel);
        this.dbg(`delete ok helix channel=${this.channel} id=${m.id}`);
        return true;
      } catch (e) {
        this.dbg(`delete helix fail: ${e.message}`);
      }
    }
    if (await this.ensureModIrc(this.channel)) {
      this.modIrc.deleteMessage(this.channel, m.id);
      this.dbg(`delete via channel irc channel=${this.channel} id=${m.id}`);
      return true;
    }
    if (this.irc && this.irc.connected) {
      this.irc.deleteMessage(this.channel, m.id);
      this.dbg(`delete via bot irc channel=${this.channel} id=${m.id}`);
      return true;
    }
    return false;
  }

  async punish(m, verdict, flags) {
    if (this.simulating) {
      this._simVerdict = verdict;
      if (verdict.reply) this.say(verdict.reply);
      return;
    }
    const name = m.display || m.login;
    const c = this.config.get();
    const entry = this.config.getChannel(this.channel)
      || (this.channel === normChannel(c.channel) ? c.broadcaster : null)
      || null;
    const acc = (entry && entry.token) ? entry : (c.broadcaster && c.broadcaster.token ? c.broadcaster : null);
    const broadcasterId = (entry && entry.userId) || '';
    const moderatorId = (acc && acc.userId) || '';
    let targetId = (m.tags && m.tags['user-id']) || '';
    if (!targetId && m.login && this.api && this.api.getUsers) {
      try {
        const found = await this.api.getUsers([m.login]);
        targetId = (found && found[0] && found[0].id) || '';
      } catch (_) {}
    }
    this.dbg(`punish action=${verdict.action} user=${m.login} uid=${targetId} channel=${this.channel} broadcaster=${broadcasterId} moderator=${moderatorId} irc=${!!(this.irc && this.irc.connected)} verdict=${JSON.stringify({ action: verdict.action, duration: verdict.duration, reason: verdict.reason, word: verdict.word })}`);

    if (verdict.action === 'timeout' || verdict.action === 'ban') {
      const duration = verdict.action === 'timeout' ? Math.max(1, Number(verdict.duration) || 60) : 0;
      let applied = false;
      // 1) Надёжный путь — Helix API (токен канала с moderator:manage:banned_users).
      if (broadcasterId && moderatorId && targetId && this.api) {
        try {
          if (verdict.action === 'ban') {
            await this.api.banUser(broadcasterId, moderatorId, targetId, verdict.reason, this.channel);
          } else {
            await this.api.timeoutUser(broadcasterId, moderatorId, targetId, duration, verdict.reason, this.channel);
          }
          applied = true;
          this.dbg(`punish ok helix action=${verdict.action} user=${m.login} uid=${targetId}`);
        } catch (e) {
          this.dbg(`punish helix fail action=${verdict.action} user=${m.login}: ${e.message}`);
        }
      }
      // 2) Резерв — IRC-команда, если Helix недоступен.
      if (!applied && this.irc && this.irc.connected) {
        if (verdict.action === 'ban') this.irc.ban(this.channel, m.login, verdict.reason);
        else this.irc.timeout(this.channel, m.login, duration, verdict.reason);
        applied = true;
        this.dbg(`punish ok irc action=${verdict.action} user=${m.login}`);
      }
      // Сначала удаляем сообщение, затем пишем настроенный текст.
      await this.deleteOffending(m, broadcasterId, moderatorId);
      this.say(verdict.reply || (verdict.action === 'ban'
        ? `${name} — бан. Причина: ${verdict.reason}`
        : `${name} — таймаут ${Math.round(duration / 60)} мин. Причина: ${verdict.reason}`));
      this.store.data.stats.timeouts++;
      this.store.data.stats.deleted++;
      this.log({ kind: 'mod', user: m.login, text: m.text, action: verdict.action, reason: verdict.reason });
      this.store.save();
      return;
    }
    if (verdict.action === 'delete') {
      await this.deleteOffending(m, broadcasterId, moderatorId);
      if (verdict.reply) this.say(verdict.reply);
      this.store.data.stats.deleted++;
      this.log({ kind: 'mod', user: m.login, text: m.text, action: 'delete', reason: verdict.reason });
      this.store.save();
    }
  }

  async onUserNotice(n) {
    const tags = n.tags || {};
    const id = tags['msg-id'];
    const st = this.store.data.settings;
    const who = tags.login || tags['display-name'] || '';
    if (id === 'sub' || id === 'resub' || id === 'subgift' || id === 'anonsubgift') {
      if (!st.announceSubs) return;
      const months = tags['msg-param-cumulative-months'] || tags['msg-param-months'] || '';
      const text = id === 'resub'
        ? `${who} продлил подписку${months ? ` (${months} мес.)` : ''} — спасибо!`
        : id === 'subgift'
          ? `${who} подарил подписку — спасибо!`
          : `${who} подписался — спасибо!`;
      this.say(text);
    } else if (id === 'raid') {
      if (!st.announceRaids) return;
      const viewers = tags['msg-param-viewerCount'] || '?';
      this.say(`Рейд от ${who}: ${viewers} зрителей — заходите поздороваться!`);
    }
  }

  /* ------------------------------ команды ------------------------------ */

  levelOf(flags) {
    if (flags.isBroadcaster) return LEVELS.broadcaster;
    if (flags.isMod) return LEVELS.moderator;
    if (flags.isVip) return LEVELS.vip;
    if (flags.isSub) return LEVELS.subscriber;
    return LEVELS.everyone;
  }

  cooldownLeft(key) {
    const until = this.cooldowns.get(key) || 0;
    return Math.max(0, until - Date.now());
  }

  setCooldown(key, seconds) {
    if (seconds > 0) this.cooldowns.set(key, Date.now() + seconds * 1000);
  }

  async runCommand(trigger, args, env) {
    const s = this.store;
    const st = s.data.settings;
    const flags = env.flags;
    const level = this.levelOf(flags);
    const custom = s.command(trigger);

    const baseCtx = {
      store: s,
      user: env.m.login,
      display: env.m.display || env.m.login,
      channel: this.channel,
      args,
      stream: this.stream,
      channelInfo: this.channelInfo,
      services: this.services,
      command: custom
    };

    // Запрет пользователю на конкретную команду — из вкладки «Быстрое действие».
    const restricted = (s.data.quick && s.data.quick.users
      && s.data.quick.users[String(env.m.login || '').toLowerCase()]) || null;
    if (restricted && Array.isArray(restricted.commands) && restricted.commands.length) {
      const used = [String(trigger || '').toLowerCase().replace(/^!/, '')];
      if (custom && custom.trigger) used.push(String(custom.trigger).toLowerCase().replace(/^!/, ''));
      if (used.some(t => t && restricted.commands.indexOf(t) !== -1)) {
        this.say(`@${baseCtx.display}, тебе запрещено пользоваться командой !${custom && custom.trigger ? custom.trigger : trigger}.`);
        return;
      }
    }

    if (custom) {
      if (!custom.enabled) return;
      if (level < (custom.level || 0)) {
        this.say(`@${baseCtx.display}, эта команда доступна с уровня «${levelName(custom.level || 0)}».`);
        return;
      }
      const cdKey = `cmd:${custom.id}:${env.m.login}`;
      const left = this.cooldownLeft(cdKey);
      if (left > 0 && level < LEVELS.moderator) return;
      this.setCooldown(cdKey, custom.cooldown || 0);
      custom.count = (custom.count || 0) + 1;
      s.data.stats.commands++;
      const text = applyVars(custom.response, Object.assign({}, baseCtx, { command: custom }));
      this.say(text);
      this.log({
        kind: 'command',
        user: env.m.login,
        text: '!' + trigger + (args && args.length ? ' ' + args.join(' ') : ''),
        action: 'custom',
        detail: custom.trigger
      });
      s.save();
      return;
    }

    const builtin = BUILTINS[trigger];
    if (!builtin) return;
    if (level < (builtin.level || 0)) {
      this.say(`@${baseCtx.display}, команда доступна с уровня «${levelName(builtin.level || 0)}».`);
      return;
    }
    const cdKey = `b:${trigger}:${env.m.login}`;
    const left = this.cooldownLeft(cdKey);
    if (left > 0 && level < LEVELS.moderator) return;
    this.setCooldown(cdKey, builtin.cooldown == null ? 3 : builtin.cooldown);
    s.data.stats.commands++;
    this.log({
      kind: 'command',
      user: env.m.login,
      text: '!' + trigger + (args && args.length ? ' ' + args.join(' ') : ''),
      action: 'builtin',
      detail: trigger
    });
    try {
      await builtin.run.call(this, Object.assign({}, baseCtx, { trigger, args, flags }));
    } catch (e) {
      this.emit('error', e);
      this.say(`@${baseCtx.display}, команда сломалась: ${String(e.message).slice(0, 80)}`);
    }
  }

  /* ------------------------------- таймеры ------------------------------ */

  tickTimers() {
    const st = this.store.data.settings;
    if (!st.timers.enabled) return;
    this.linesSinceTimer++;
    if (this.linesSinceTimer < (st.timers.minLines || 5)) return;
    const now = Date.now();
    const ready = this.store.data.timers.filter(t => t.enabled && now - (t.lastAt || 0) >= (t.intervalMin || 15) * 60000);
    if (!ready.length) return;
    const t = pick(ready);
    t.lastAt = now;
    t.lines = (t.lines || 0) + 1;
    this.linesSinceTimer = 0;
    this.say(applyVars(t.text, {
      store: this.store, channel: this.channel, args: [], stream: this.stream,
      channelInfo: this.channelInfo, services: this.services
    }));
    this.store.save();
  }

  /* -------------------------------- баллы ------------------------------- */

  startPointsTimer() {
    const t = setInterval(() => this.accruePoints(), 60000);
    if (t.unref) t.unref();
  }

  accruePoints() {
    for (const ch of this.knownChannels()) {
      this.runIn(ch, () => this.accruePointsForChannel());
    }
  }

  accruePointsForChannel() {
    const st = this.store.data.settings;
    const per = Number(st.pointsPerMinute || 0);
    if (per <= 0) return;
    const now = Date.now();
    let touched = false;
    for (const [, u] of Object.entries(this.store.data.users)) {
      if (now - (u.lastSeen || 0) <= 10 * 60000) {
        u.points = (u.points || 0) + per;
        u.watched = (u.watched || 0) + 1;
        touched = true;
      }
    }
    if (touched) this.store.save();
  }

  pointsName() { return this.store.data.settings.pointsName || 'баллы'; }

  rankOf(login) {
    const list = this.store.topUsers(100000);
    const idx = list.findIndex(x => x.login === String(login).toLowerCase());
    return idx === -1 ? null : idx + 1;
  }

  /* ------------------------------ розыгрыш ------------------------------ */

  giveawayStart({ keyword, title, winners, subOnly, followerOnly, minutes, mode, rollAction } = {}) {
    const g = this.store.data.giveaway;
    g.mode = mode === 'roll' ? 'roll' : (mode === 'randomizer' ? 'randomizer' : 'wheel');
    g.rollAction = g.mode === 'roll' ? 'word' : 'random';
    g.active = g.mode !== 'roll';
    g.keyword = String(keyword || (g.mode === 'roll' ? g.keyword : '') || (g.mode === 'roll' ? 'ролл' : 'участвую')).trim();
    if (!g.keyword) g.keyword = g.mode === 'roll' ? 'ролл' : 'участвую';
    g.title = String(title || 'Розыгрыш').trim();
    g.winners = Math.max(1, Math.min(20, Number(winners) || 1));
    g.subOnly = !!subOnly;
    g.followerOnly = !!followerOnly;
    g.entries = [];
    g.startedAt = Date.now();
    g.finishedAt = 0;
    g.lastWinners = [];
    g.lastWinner = null;
    if (minutes && g.mode !== 'roll') g.endsAt = Date.now() + Number(minutes) * 60000;
    else g.endsAt = 0;
    this.store.save();
    return g;
  }

  /** Запрещён ли зритель к участию в розыгрышах этого канала. */
  giveawayBlocked(login) {
    const key = String(login || '').toLowerCase();
    const blocked = this.store.data.giveaway.blocked || [];
    return blocked.some(b => b.login === key);
  }

  giveawayJoin(m, flags) {
    const g = this.store.data.giveaway;
    if (!g.active) return;
    if (this.giveawayBlocked(m.login)) return;
    if (g.subOnly && !flags.isSub && !flags.isMod) {
      this.say(`@${m.display || m.login}, розыгрыш только для подписчиков.`);
      return;
    }
    if (g.entries.some(e => e.login === m.login)) {
      this.say(`@${m.display || m.login}, ты уже в списке (${g.entries.length} участников).`);
      return;
    }
    g.entries.push({ login: m.login, display: m.display || m.login, at: Date.now() });
    this.store.save();
    this.say(`@${m.display || m.login} в игре! Участников: ${g.entries.length}.`);
  }

  /**
   * Кто может выиграть прямо сейчас.
   * wheel — участники по кодовому слову,
   * randomizer — активные зрители за последние 10 минут,
   * roll — те, кто написал слово ролла (по умолчанию «ролл»).
   */
  giveawayCandidates({ mode, rollAction, minutes = 10, word, scanMinutes = 60 } = {}) {
    const g = this.store.data.giveaway;
    const blocked = new Set((g.blocked || []).map(b => b.login));
    const m = mode === 'roll' || mode === 'randomizer' || mode === 'wheel' ? mode : g.mode;
    const skip = new Set([
      String(this.botLogin || '').toLowerCase(),
      String(this.channel || '').toLowerCase()
    ].filter(Boolean));

    if (m === 'roll') {
      const keyword = String(word || g.keyword || 'ролл').trim().toLowerCase();
      const cutoff = Date.now() - Math.max(1, Number(scanMinutes) || 60) * 60000;
      const map = new Map();
      for (const c of this.store.data.chat || []) {
        if (!c || !c.login || !c.at || c.at < cutoff || blocked.has(c.login) || skip.has(c.login)) continue;
        const norm = String(c.text || '').trim().toLowerCase();
        if (!keyword || !norm.startsWith(keyword)) continue;
        if (/[\p{L}\p{N}]/u.test(norm.slice(keyword.length))) continue;
        const prev = map.get(c.login);
        if (!prev) {
          map.set(c.login, { login: c.login, display: c.display || c.login, at: c.at, text: c.text });
        } else {
          prev.at = Math.max(prev.at, c.at);
          prev.display = c.display || prev.display;
          prev.text = c.text || prev.text;
        }
      }
      return [...map.values()];
    }

    if (m === 'randomizer') {
      const cutoff = Date.now() - Math.max(1, Number(minutes) || 10) * 60000;
      const map = new Map();
      for (const c of this.store.data.chat || []) {
        if (!c || !c.login || !c.at || c.at < cutoff || blocked.has(c.login) || skip.has(c.login)) continue;
        const prev = map.get(c.login);
        if (!prev) {
          map.set(c.login, { login: c.login, display: c.display || c.login, at: c.at });
        } else {
          prev.at = Math.max(prev.at, c.at);
          prev.display = c.display || prev.display;
        }
      }
      return [...map.values()];
    }

    return (g.entries || [])
      .filter(e => e && e.login && !blocked.has(e.login))
      .map(e => ({ login: e.login, display: e.display || e.login, at: e.at || 0 }));
  }

  /** Добавляет победителя в историю под чатом (ник, приз, дата). */
  addWinnersHistory(entry) {
    const g = this.store.data.giveaway;
    if (!Array.isArray(g.winnersHistory)) g.winnersHistory = [];
    const login = String((entry && entry.login) || '').toLowerCase();
    if (!login) return;
    g.winnersHistory.unshift({
      login,
      display: String(entry.display || login).slice(0, 60),
      prize: String(entry.prize || 'Розыгрыш').slice(0, 80),
      at: Number(entry.at) || Date.now(),
      mode: entry.mode === 'roll' ? 'roll' : (entry.mode === 'randomizer' ? 'randomizer' : 'wheel')
    });
    if (g.winnersHistory.length > 60) g.winnersHistory.length = 60;
  }

  /** Дублирует сообщение бота в буфер чата — чтобы объявление было видно в панели. */
  pushBotChat(text) {
    try {
      const s = this.store;
      if (!Array.isArray(s.data.chat)) s.data.chat = [];
      const cfg = this.config.get();
      const login = String(this.botLogin || (cfg.bot && cfg.bot.login) || 'boombot').toLowerCase();
      s.data.chat.push({
        login,
        display: String(cfg.displayName || (cfg.bot && cfg.bot.login) || 'Boombot').slice(0, 60),
        text: String(text || '').slice(0, 300),
        at: Date.now(),
        bot: true
      });
      if (s.data.chat.length > 200) s.data.chat.splice(0, s.data.chat.length - 200);
      s.save();
    } catch (_) {}
  }

  giveawayPick() {
    const g = this.store.data.giveaway;
    const pool = this.giveawayCandidates({ mode: g.mode, word: g.keyword });
    if (!pool.length) return { error: this.giveawayEmptyError(g.mode, g.keyword) };
    const winner = pool[Math.floor(Math.random() * pool.length)];
    const title = g.title || 'Розыгрыш';
    const at = Date.now();
    g.lastWinner = {
      login: winner.login,
      display: winner.display || winner.login,
      at,
      mode: g.mode,
      rollAction: g.mode === 'roll' ? 'word' : 'random'
    };
    this.addWinnersHistory({ login: winner.login, display: winner.display, prize: title, at, mode: g.mode });
    const text = `🎲 ${title}: @${winner.display || winner.login} — поздравляем!`;
    this.say(text);
    this.pushBotChat(text);
    this.store.save();
    return { winner: { login: winner.login, display: winner.display || winner.login }, pool };
  }

  /** Понятная причина, почему пул победителей пуст. */
  giveawayEmptyError(mode, word) {
    if (mode === 'roll') return `никто не написал «${String(word || 'ролл')}» в чате`;
    if (mode === 'randomizer') return 'нет активных в чате за 10 минут';
    return 'нет участников';
  }

  /** Крутить колесо/ролл: победитель + пул для анимации. Розыгрыш не завершает. */
  giveawayRoll(opts = {}) {
    const g = this.store.data.giveaway;
    const mode = opts.mode === 'roll' || opts.mode === 'randomizer' || opts.mode === 'wheel' ? opts.mode : g.mode;
    const word = String(opts.word || g.keyword || 'ролл').trim();
    const pool = this.giveawayCandidates({ mode, word });
    if (!pool.length) return { error: this.giveawayEmptyError(mode, word) };

    // В ролле не повторяем прошлого победителя, если есть из кого выбрать.
    let candidates = pool;
    if (mode === 'roll' && pool.length > 1 && g.lastWinner && g.lastWinner.login) {
      const rest = pool.filter(x => x.login !== g.lastWinner.login);
      if (rest.length) candidates = rest;
    }
    const winner = candidates[Math.floor(Math.random() * candidates.length)];
    const title = g.title || 'Розыгрыш';
    const at = Date.now();
    g.lastWinner = {
      login: winner.login,
      display: winner.display || winner.login,
      at,
      mode,
      rollAction: mode === 'roll' ? 'word' : 'random'
    };
    this.addWinnersHistory({ login: winner.login, display: winner.display, prize: title, at, mode });
    this.store.save();
    const text = mode === 'roll'
      ? `🎉 Ролл: выиграл @${winner.display || winner.login} — ${title}`
      : `🎲 ${title}: @${winner.display || winner.login} — поздравляем!`;
    this.say(text);
    this.pushBotChat(text);
    return { winner, pool, prize: title };
  }

  giveawayDraw() {
    const g = this.store.data.giveaway;
    if (!g.active) return { error: 'розыгрыш не запущен' };
    const blocked = new Set((g.blocked || []).map(b => b.login));
    const pool = (g.entries || []).filter(e => e && e.login && !blocked.has(e.login));
    if (!pool.length) return { error: 'нет участников' };
    const winners = [];
    while (winners.length < g.winners && pool.length) {
      const idx = Math.floor(Math.random() * pool.length);
      winners.push(pool.splice(idx, 1)[0]);
    }
    g.active = false;
    g.finishedAt = Date.now();
    g.lastWinners = winners.map(w => w.display);
    const at = Date.now();
    const prize = g.title || 'Розыгрыш';
    for (const w of winners) {
      this.addWinnersHistory({ login: w.login, display: w.display, prize, at, mode: g.mode });
    }
    const last = winners[winners.length - 1];
    g.lastWinner = last ? {
      login: last.login,
      display: last.display || last.login,
      at,
      mode: g.mode,
      rollAction: g.mode === 'roll' ? 'word' : 'random'
    } : null;
    this.store.save();
    const text = `Розыгрыш «${g.title}» завершён. Победител${winners.length > 1 ? 'и' : 'ь'}: ${winners.map(w => '@' + w.display).join(', ')} — поздравляем!`;
    this.say(text);
    this.pushBotChat(text);
    return { winners: g.lastWinners };
  }

  /* -------------------------------- опросы ------------------------------ */

  pollStart({ question, options, minutes } = {}) {
    const q = String(question || '').trim().slice(0, 200);
    const raw = (Array.isArray(options) ? options : [])
      .map(x => String(x || '').trim().slice(0, 60))
      .filter(Boolean);
    const unique = [...new Set(raw)].slice(0, 8);
    if (!q) return { error: 'нужен вопрос опроса' };
    if (unique.length < 2) return { error: 'нужно минимум два варианта' };
    const p = this.store.data.poll;
    p.active = true;
    p.question = q;
    p.options = unique.map(text => ({ text, votes: 0 }));
    p.voters = {};
    p.startedAt = Date.now();
    p.finishedAt = 0;
    p.result = '';
    const mins = Math.max(0, Math.min(1440, Number(minutes) || 0));
    p.endsAt = mins ? Date.now() + mins * 60000 : 0;
    this.store.save();
    return { poll: p };
  }

  pollVote(login, display, value) {
    const p = this.store.data.poll;
    if (!p.active) return { error: 'Сейчас нет активного опроса.' };
    const idx = Math.floor(Number(value)) - 1;
    if (!Number.isInteger(idx) || idx < 0 || idx >= p.options.length) {
      return { error: `Выбери вариант от 1 до ${p.options.length}: !vote 2` };
    }
    const key = String(login || '').toLowerCase();
    const prev = p.voters[key];
    const totalBefore = p.options.reduce((n, o) => n + (o.votes || 0), 0);
    if (prev === idx) {
      return { text: `@${display}, твой голос уже за «${p.options[idx].text}». Всего голосов: ${totalBefore}.`, poll: p };
    }
    if (prev != null && p.options[prev]) p.options[prev].votes = Math.max(0, (p.options[prev].votes || 0) - 1);
    p.options[idx].votes = (p.options[idx].votes || 0) + 1;
    p.voters[key] = idx;
    this.store.save();
    const total = p.options.reduce((n, o) => n + (o.votes || 0), 0);
    const text = prev == null
      ? `@${display}, голос учтён: ${idx + 1}) «${p.options[idx].text}». Всего голосов: ${total}.`
      : `@${display}, голос изменён на ${idx + 1}) «${p.options[idx].text}». Всего голосов: ${total}.`;
    return { text, poll: p };
  }

  pollStop() {
    const p = this.store.data.poll;
    if (!p.active) return { error: 'Опрос не запущен.' };
    p.active = false;
    p.finishedAt = Date.now();
    const total = p.options.reduce((n, o) => n + (o.votes || 0), 0);
    if (!total) {
      p.result = `Опрос «${p.question}» завершён без голосов.`;
      this.store.save();
      return { text: p.result, winners: [], poll: p };
    }
    const max = Math.max(...p.options.map(o => o.votes || 0));
    const winners = p.options.filter(o => (o.votes || 0) === max).map(o => o.text);
    p.result = winners.length > 1
      ? `Опрос «${p.question}» завершён: ничья — ${winners.map(w => `«${w}»`).join(', ')} (по ${max}). Всего голосов: ${total}.`
      : `Опрос «${p.question}» завершён: победил вариант «${winners[0]}» — ${max} из ${total}.`;
    this.store.save();
    return { text: p.result, winners, poll: p };
  }

  pollText() {
    const p = this.store.data.poll;
    if (p.active) {
      const total = p.options.reduce((n, o) => n + (o.votes || 0), 0);
      const opts = p.options.slice(0, 5).map((o, i) => `${i + 1}) ${o.text}`).join(' · ');
      const more = p.options.length > 5 ? ' · …' : '';
      return `📊 «${p.question}»: ${opts}${more} · голосуй: !vote 1 · голосов: ${total}`;
    }
    if (p.finishedAt && p.result) return p.result;
    return 'Опросов пока нет. Модератор может запустить: !poll start Вопрос | Да | Нет';
  }

  pollAnnounce(p) {
    const opts = p.options.slice(0, 5).map((o, i) => `${i + 1}) ${o.text}`).join(' · ');
    const more = p.options.length > 5 ? ' · …' : '';
    this.say(`📊 Опрос: «${p.question}» · ${opts}${more} · голосуй: !vote 1`);
  }

  startPollTimer() {
    const t = setInterval(() => {
      for (const ch of this.knownChannels()) {
        this.runIn(ch, () => {
          const p = this.store.data.poll;
          if (p.active && p.endsAt && Date.now() >= p.endsAt) {
            const res = this.pollStop();
            if (!res.error) this.say(res.text);
          }
          const g = this.store.data.giveaway;
          if (g.active && g.endsAt && Date.now() >= g.endsAt && g.entries.length) {
            this.giveawayDraw();
          }
        });
      }
    }, 5000);
    if (t.unref) t.unref();
  }

  /* --------------------------- ежедневный бонус ------------------------- */

  claimDaily(login, display) {
    const st = this.store.data.settings;
    if (!st.daily || st.daily.enabled === false) return { error: 'Ежедневный бонус сейчас выключен.' };
    const u = this.store.user(login);
    const now = Date.now();
    const last = u.dailyAt || 0;
    const wait = 22 * 3600 * 1000;
    if (now - last < wait) {
      return { error: `Бонус уже получен. Следующий через ${uptimeText(wait - (now - last))}.` };
    }
    const streak = last && now - last <= 48 * 3600 * 1000 ? (u.dailyStreak || 0) + 1 : 1;
    const base = Math.max(1, Math.floor(Number(st.daily.amount) || 100));
    const amount = base + Math.min(7, streak - 1) * 25;
    u.dailyAt = now;
    u.dailyStreak = streak;
    u.points = (u.points || 0) + amount;
    this.store.save();
    return { amount, streak, text: `${display}, ежедневный бонус: +${amount} ${this.pointsName()} (серия ${streak} дн.).` };
  }

  gamble(login, display, amount) {
    const bet = Math.floor(Number(amount) || 0);
    if (bet < 10) return { error: 'Минимальная ставка — 10. Пример: !gamble 100' };
    if (bet > 100000) return { error: 'Максимальная ставка — 100 000.' };
    const u = this.store.user(login);
    if ((u.points || 0) < bet) return { error: `Не хватает ${this.pointsName()}: на счету ${u.points || 0}.` };
    const win = Math.random() < 0.5;
    u.points = (u.points || 0) + (win ? bet : -bet);
    this.store.save();
    return {
      win,
      amount: bet,
      balance: u.points,
      text: `🎲 ${display} ${win ? 'выиграл' : 'проиграл'} ${bet} ${this.pointsName()}. Баланс: ${u.points}.`
    };
  }

  payPoints(fromLogin, fromDisplay, toLogin, amount) {
    const target = String(toLogin || '').toLowerCase().replace(/^@/, '');
    const sum = Math.floor(Number(amount) || 0);
    if (!target) return { error: 'Использование: !pay ник 100' };
    if (target === String(fromLogin).toLowerCase()) return { error: 'Себе переводить не нужно :)' };
    if (sum < 1) return { error: 'Сумма должна быть больше нуля.' };
    if (sum > 100000) return { error: 'Максимум за один перевод — 100 000.' };
    const to = this.store.data.users[target];
    if (!to) return { error: `@${target} ещё не писал в чат — перевести некому.` };
    const from = this.store.user(fromLogin);
    if ((from.points || 0) < sum) return { error: `Не хватает ${this.pointsName()}: на счету ${from.points || 0}.` };
    from.points -= sum;
    to.points = (to.points || 0) + sum;
    this.store.save();
    return { text: `${fromDisplay} перевёл @${target} ${sum} ${this.pointsName()}.`, balance: from.points };
  }

  /* ------------------------------ симулятор ----------------------------- */

  /**
   * Прогон сообщения через тот же конвейер, что и настоящий чат, но без
   * отправки в Twitch и без изменения базы (страйки, баллы, статистика).
   * Возвращает ответы бота и вердикт модерации.
   */
  async simulate(input) {
    const channel = normChannel((input && input.channel) || this.channel) || this._fallbackChannel;
    return this.runIn(channel, () => this._simulate(input));
  }

  async _simulate(input) {
    const s = this.store;
    const text = String((input && input.text) || '').slice(0, 500);
    const rawLogin = String((input && input.login) || 'зритель').toLowerCase();
    const login = (rawLogin.match(/[\p{L}\p{N}_]+/gu) || ['зритель']).join('') || 'зритель';
    const display = String((input && input.display) || login);

    const snapshot = JSON.parse(JSON.stringify({
      users: s.data.users,
      commands: s.data.commands,
      timers: s.data.timers,
      giveaway: s.data.giveaway,
      stats: s.data.stats,
      poll: s.data.poll
    }));
    const permits = new Map(this.permits);
    const prevTest = this.testMode;
    const prevLines = this.linesSinceTimer;

    this.testMode = true;
    this.simulating = true;
    this._simVerdict = null;
    this.pending = [];
    this.linesSinceTimer = 0;

    try {
      await this.onMessage({
        login,
        display,
        text,
        channel: this.channel,
        id: 'sim',
        tags: {
          mod: input && input.mod ? '1' : '0',
          subscriber: input && input.sub ? '1' : '0',
          badges: [
            input && input.mod ? 'moderator/1' : '',
            input && input.sub ? 'subscriber/12' : '',
            input && input.vip ? 'vip/1' : ''
          ].filter(Boolean).join(',')
        }
      });
      return { replies: this.pending.slice(), verdict: this._simVerdict, ok: true };
    } catch (e) {
      return { replies: this.pending.slice(), verdict: this._simVerdict, ok: false, error: String(e.message) };
    } finally {
      s.data.users = snapshot.users;
      s.data.commands = snapshot.commands;
      s.data.timers = snapshot.timers;
      s.data.giveaway = snapshot.giveaway;
      s.data.stats = snapshot.stats;
      s.data.poll = snapshot.poll;
      this.permits = permits;
      this.testMode = prevTest;
      this.simulating = false;
      this.pending = [];
      this.linesSinceTimer = prevLines;
    }
  }

  /* --------------------------- подписки/фолловеры ------------------------ */

  startFollowTimer() {
    // Раз в 15 секунд: так сообщение о новом фолловере приходит быстро,
    // а задержку из настроек (1–20 сек) можно честно выдержать.
    const t = setInterval(() => this.pollFollowers(), 15000);
    if (t.unref) t.unref();
  }

  async pollFollowers() {
    for (const ch of this.knownChannels()) {
      await this.runIn(ch, () => this.pollFollowersForChannel());
    }
  }

  async pollFollowersForChannel() {
    const c = this.config.get();
    const entry = this.config.getChannel(this.channel) || (this.channel === normChannel(c.channel) ? c.broadcaster : null);
    if (!entry || !entry.userId || !this.api) return;
    if (Date.now() - this.lastFollowCheck < 10000) return;
    this.lastFollowCheck = Date.now();
    try {
      const res = await this.api.getFollowers(entry.userId, undefined, this.channel);
      const list = (res.data || []);
      const total = Number(res.total);
      if (!this.followersBaseline) {
        this.followersBaseline = new Map(list.map(f => [String(f.user_id), f.user_name]));
        this.followersTotal = Number.isFinite(total) ? total : list.length;
        return;
      }

      const before = this.followersBaseline;
      const current = new Map(list.map(f => [String(f.user_id), f.user_name]));
      const fresh = list.filter(f => !before.has(String(f.user_id)));
      const gone = [];
      // Ушли — только если общее число фолловеров уменьшилось. Имена с первой
      // страницы ненадёжны (сдвиг страниц даёт «случайные» ники), поэтому
      // не угадываем, кто именно ушёл.
      if (Number.isFinite(total) && total < (Number(this.followersTotal) || 0)) {
        const diff = Math.max(0, (Number(this.followersTotal) || 0) - total);
        for (let i = 0; i < Math.min(diff, 5); i++) gone.push({ user_id: '', user_name: '' });
      }

      this.followersBaseline = current;
      if (Number.isFinite(total)) this.followersTotal = total;

      // История графика ведётся независимо от текста сообщений и их задержки.
      if (this.rootStore && typeof this.rootStore.recordStream === 'function') {
        if (fresh.length) this.rootStore.recordStream('join', fresh.length);
        if (gone.length) this.rootStore.recordStream('leave', gone.length);
      }

      const audience = (this.store.data.settings.audience) || {};
      const custom = audience.enabled !== false;

      if (fresh.length && custom && audience.join && audience.join.enabled !== false) {
        for (const f of fresh.slice(0, 5)) {
          this.queueAudienceMessage(audience.join.message, f.user_name, audience.join.delay, 'join');
        }
      }

      if (gone.length && custom && audience.leave && audience.leave.enabled === true) {
        for (const f of gone.slice(0, 5)) {
          const name = f.user_name || 'кто-то';
          this.queueAudienceMessage(audience.leave.message, name, 0, 'leave');
        }
      }
    } catch (_) {
      /* нет скоупа или канала — молча пропускаем */
    }
  }

  /** Сообщение об аудитории: {user} → ник, иначе ник добавится в скобках. */
  queueAudienceMessage(template, userName, delaySec, kind = 'join') {
    const name = String(userName || '').trim();
    if (!name) return;
    const text = String(template || '').trim();
    if (!text) return;
    const rendered = (/\{user\}/i.test(text) ? text.replace(/\{user\}/gi, name) : `${text} (${name})`).slice(0, 480);
    const wait = Math.max(0, Math.min(20, Number(delaySec) || 0)) * 1000;
    const channel = this.channel;
    const fire = () => {
      if (this.channel !== channel) return; // канал переключили — не пишем не туда
      this.say(rendered);
      // Эффект для OBS стартует в ту же секунду, что и сообщение в чате.
      this.emit('audience', { channel, user: name, kind });
    };
    if (!wait) return fire();
    const t = setTimeout(fire, wait);
    if (t.unref) t.unref();
  }
}

function levelName(level) {
  return {
    0: 'все', 1: 'подписчик', 2: 'VIP', 3: 'модератор', 4: 'стример'
  }[Number(level)] || 'все';
}

/* ------------------------------ встроенные ------------------------------ */

const BUILTINS = {};

BUILTINS.ping = { level: 0, cooldown: 0, run() { this.say(`pong · ${this.irc.latency || 0}ms`); } };

BUILTINS.commands = {
  level: 0, cooldown: 10, run() {
    const custom = this.store.data.commands.filter(c => c.enabled).map(c => '!' + c.trigger);
    const base = ['!points', '!top', '!daily', '!gamble', '!pay', '!watchtime', '!first', '!stats', '!poll', '!vote', '!giveaway', '!uptime', '!8ball', '!roll', '!coinflip', '!lurk', '!clip'];
    const all = [...base, ...custom].slice(0, 24).join(' · ');
    this.say(`Команды: ${all}`);
  }
};

BUILTINS.points = {
  level: 0, cooldown: 3, run(ctx) {
    const u = this.store.user(ctx.user);
    const rank = this.rankOf(ctx.user);
    const name = ctx.args[0] ? ctx.args[0].replace(/^@/, '') : null;
    if (name) {
      const other = this.store.data.users[name.toLowerCase()];
      if (!other) return this.say(`@${name} ещё не писал в чат.`);
      return this.say(`@${name}: ${other.points} ${this.pointsName()}`);
    }
    this.say(`${ctx.display}, у тебя ${u.points} ${this.pointsName()}${rank ? ` · место ${rank}` : ''}`);
  }
};

BUILTINS.top = {
  level: 0, cooldown: 10, run() {
    const top = this.store.topUsers(5).filter(x => x.points > 0);
    if (!top.length) return this.say('Пока ни у кого нет баллов.');
    this.say('Топ: ' + top.map((x, i) => `${i + 1}. ${x.login} — ${x.points}`).join(' · '));
  }
};

BUILTINS.give = {
  level: LEVELS.moderator, cooldown: 0, run(ctx) {
    if (ctx.args[0] === 'all') {
      const per = Math.max(1, Math.floor(Number(ctx.args[1]) || 10));
      const users = Object.entries(this.store.data.users).filter(([, u]) => Date.now() - u.lastSeen < 30 * 60000);
      users.forEach(([, u]) => { u.points = (u.points || 0) + per; });
      this.store.save();
      return this.say(`Выдал по ${per} ${this.pointsName()} активным в чате (${users.length} чел.).`);
    }
    const target = (ctx.args[0] || '').replace(/^@/, '').toLowerCase();
    const amount = Math.floor(Number(ctx.args[1]));
    if (!target || !amount) return this.say('Использование: !give ник 100');
    const u = this.store.user(target);
    u.points = (u.points || 0) + amount;
    this.store.save();
    this.say(`@${target} получает ${amount} ${this.pointsName()}.`);
  }
};

BUILTINS.uptime = {
  level: 0, cooldown: 5, run() {
    if (!this.stream.startedAt) return this.say('Стрим сейчас офлайн.');
    this.say(`Стрим идёт ${uptimeText(Date.now() - this.stream.startedAt)}.`);
  }
};

BUILTINS.followage = {
  level: 0, cooldown: 10, async run(ctx) {
    const ch = this.config.getChannel(this.channel);
    if (!ch || !ch.userId) return this.say('Стример ещё не подключил аккаунт.');
    const target = (ctx.args[0] || ctx.user).replace(/^@/, '').toLowerCase();
    try {
      const users = await this.api.getUsers(target);
      const u = users[0];
      if (!u) return this.say(`Не нашёл пользователя ${target}.`);
      const f = await this.api.getFollow(u.id, ch.userId, this.channel);
      if (!f) return this.say(`@${target} пока не подписан на канал.`);
      this.say(`@${target} с нами ${ageText(Date.now() - Date.parse(f.followed_at))}.`);
    } catch (e) {
      this.say(`Не получилось узнать: ${String(e.message).slice(0, 60)}`);
    }
  }
};

BUILTINS.accountage = {
  level: 0, cooldown: 10, async run(ctx) {
    const target = (ctx.args[0] || ctx.user).replace(/^@/, '').toLowerCase();
    try {
      const users = await this.api.getUsers(target);
      const u = users[0];
      if (!u) return this.say(`Не нашёл пользователя ${target}.`);
      this.say(`@${u.display_name} в Twitch ${ageText(Date.now() - Date.parse(u.created_at))}.`);
    } catch (e) {
      this.say('Не получилось узнать возраст аккаунта.');
    }
  }
};

BUILTINS.title = { level: 0, cooldown: 10, run() { this.say(this.stream.title ? `Название стрима: ${this.stream.title}` : 'Название пока не задано.'); } };
BUILTINS.game = { level: 0, cooldown: 10, run() { this.say(this.stream.game ? `Играем в ${this.stream.game}` : 'Категория не выбрана.'); } };

BUILTINS['8ball'] = {
  level: 0, cooldown: 3, run(ctx) {
    const q = ctx.args.join(' ').trim();
    if (!q) return this.say('Задай вопрос: !8ball получится?');
    this.say(`${pick(ANSWERS_8BALL)}.`);
  }
};

BUILTINS.roll = {
  level: 0, cooldown: 3, run(ctx) {
    const m = (ctx.args[0] || '').match(/^(\d{1,2})d(\d{1,4})$/i);
    if (m) {
      const n = Math.min(10, Number(m[1]));
      const sides = Math.min(1000, Number(m[2]));
      const rolls = Array.from({ length: n }, () => randInt(1, sides));
      return this.say(`🎲 ${rolls.join(' + ')} = ${rolls.reduce((a, b) => a + b, 0)}`);
    }
    const max = Math.min(100000, Math.max(2, Number(ctx.args[0]) || 100));
    this.say(`🎲 выпало ${randInt(1, max)} (1–${max})`);
  }
};

BUILTINS.coinflip = { level: 0, cooldown: 3, run() { this.say(`🪙 ${pick(['орёл', 'решка'])}`); } };

BUILTINS.lurk = {
  level: 0, cooldown: 30, run(ctx) {
    const u = this.store.user(ctx.user);
    u.lurking = true;
    this.store.save();
    this.say(`${ctx.display} ушёл в лurk — вернись, когда сможешь.`);
  }
};

BUILTINS.unlurk = {
  level: 0, cooldown: 5, run(ctx) {
    const u = this.store.user(ctx.user);
    u.lurking = false;
    this.store.save();
    this.say(`${ctx.display} снова здесь.`);
  }
};

BUILTINS.so = {
  level: LEVELS.moderator, cooldown: 5, async run(ctx) {
    const target = (ctx.args[0] || '').replace(/^@/, '').toLowerCase();
    if (!target) return this.say('Использование: !so ник');
    try {
      const users = await this.api.getUsers(target);
      const u = users[0];
      if (!u) return this.say(`Не нашёл ${target}.`);
      const ch = await this.api.getChannel(u.id, this.channel);
      const game = ch && ch.game_name ? `, играет в ${ch.game_name}` : '';
      this.say(`Залетайте к @${u.display_name} — twitch.tv/${u.display_name}${game}. Отличный стример!`);
    } catch (_) {
      this.say(`Залетайте к @${target} — twitch.tv/${target}`);
    }
  }
};

BUILTINS.giveaway = {
  level: LEVELS.moderator, cooldown: 0, run(ctx) {
    const sub = (ctx.args[0] || '').toLowerCase();
    if (sub === 'start') {
      const keyword = ctx.args[1] || 'участвую';
      const winners = Number(ctx.args[2]) || 1;
      const g = this.giveawayStart({ keyword, title: 'Розыгрыш', winners });
      this.say(`Розыгрыш запущен! Пиши «${g.keyword}» в чат. Победителей: ${g.winners}.`);
    } else if (sub === 'stop') {
      const g = this.store.data.giveaway;
      g.active = false;
      this.store.save();
      this.say('Приём участников закрыт.');
    } else if (sub === 'draw') {
      const res = this.giveawayDraw();
      if (res.error) this.say(`Не могу провести: ${res.error}.`);
    } else {
      this.say('Использование: !giveaway start слово [победителей] · stop · draw');
    }
  }
};

BUILTINS.join = {
  level: 0, cooldown: 0, run(ctx) {
    const g = this.store.data.giveaway;
    if (!g.active) return this.say('Сейчас нет активного розыгрыша.');
    this.giveawayJoin({ login: ctx.user, display: ctx.display }, ctx.flags);
  }
};

BUILTINS.winner = {
  level: 0, cooldown: 5, run() {
    const g = this.store.data.giveaway;
    this.say(g.lastWinners && g.lastWinners.length ? `Последний победитель: ${g.lastWinners.join(', ')}` : 'Розыгрышей ещё не было.');
  }
};

BUILTINS.timeout = {
  level: LEVELS.moderator, cooldown: 0, run(ctx) {
    const target = (ctx.args[0] || '').replace(/^@/, '');
    const sec = Math.min(86400, Math.max(1, Number(ctx.args[1]) || 600));
    if (!target) return this.say('Использование: !timeout ник секунды причина');
    if (this.connected) this.irc.timeout(this.channel, target, sec, ctx.args.slice(2).join(' '));
    this.say(`@${target} — таймаут ${Math.round(sec / 60)} мин.`);
  }
};

BUILTINS.ban = {
  level: LEVELS.moderator, cooldown: 0, run(ctx) {
    const target = (ctx.args[0] || '').replace(/^@/, '');
    if (!target) return this.say('Использование: !ban ник причина');
    if (this.connected) this.irc.ban(this.channel, target, ctx.args.slice(1).join(' '));
    this.say(`@${target} забанен.`);
  }
};

BUILTINS.daily = {
  level: 0, cooldown: 5, run(ctx) {
    const res = this.claimDaily(ctx.user, ctx.display);
    this.say(res.error || res.text);
  }
};

BUILTINS.gamble = {
  level: 0, cooldown: 5, run(ctx) {
    const res = this.gamble(ctx.user, ctx.display, ctx.args[0]);
    this.say(res.error || res.text);
  }
};

BUILTINS.pay = {
  level: 0, cooldown: 5, run(ctx) {
    const res = this.payPoints(ctx.user, ctx.display, ctx.args[0], ctx.args[1]);
    this.say(res.error || res.text);
  }
};

BUILTINS.watchtime = {
  level: 0, cooldown: 10, run(ctx) {
    const target = (ctx.args[0] || ctx.user).replace(/^@/, '').toLowerCase();
    const u = this.store.data.users[target];
    if (!u) return this.say(`@${target} ещё не появлялся в чате.`);
    const mins = u.watched || 0;
    const h = Math.floor(mins / 60);
    const left = mins % 60;
    const text = h ? `${h} ч ${left} мин` : `${left} мин`;
    this.say(`${target === ctx.user ? ctx.display : '@' + target} в чате ${text} · ${u.points || 0} ${this.pointsName()}.`);
  }
};

BUILTINS.first = {
  level: 0, cooldown: 10, run() {
    const f = this.store.data.stats.first;
    if (!f) return this.say('Первого зрителя ещё не было.');
    const ago = Date.now() - f.at;
    const when = ago < 60000 ? 'только что' : `${ageText(ago)} назад`;
    this.say(`Первым в чате был @${f.display} — ${when}.`);
  }
};

BUILTINS.stats = {
  level: 0, cooldown: 15, run() {
    const st = this.store.data.stats;
    const users = Object.keys(this.store.data.users).length;
    const first = st.first ? st.first.display : '—';
    this.say(`Статистика: сообщений ${st.messages} · команд ${st.commands} · зрителей ${users} · первый сегодня ${first} · таймаутов ${st.timeouts}.`);
  }
};

BUILTINS.poll = {
  level: 0, cooldown: 3, run(ctx) {
    const sub = (ctx.args[0] || '').toLowerCase();
    const mod = this.levelOf(ctx.flags) >= LEVELS.moderator;
    if (sub === 'start') {
      if (!mod) return this.say('Запускать опросы может только модератор.');
      const rest = ctx.args.slice(1).join(' ');
      const parts = rest.split('|').map(x => x.trim()).filter(Boolean);
      const minutes = Number(parts[parts.length - 1]) || 0;
      if (parts.length > 2 && minutes && /^\d+$/.test(parts[parts.length - 1])) parts.pop();
      const [question, ...options] = parts;
      const res = this.pollStart({ question, options, minutes });
      if (res.error) return this.say(`Не получилось: ${res.error}.`);
      return this.pollAnnounce(res.poll);
    }
    if (sub === 'stop') {
      if (!mod) return this.say('Останавливать опрос может только модератор.');
      const res = this.pollStop();
      return this.say(res.error || res.text);
    }
    this.say(this.pollText());
  }
};

BUILTINS.vote = {
  level: 0, cooldown: 0, run(ctx) {
    if (!ctx.args[0]) return this.say(this.pollText());
    const res = this.pollVote(ctx.user, ctx.display, ctx.args[0]);
    this.say(res.error || res.text);
  }
};

BUILTINS.permit = {
  level: LEVELS.moderator, cooldown: 0, run(ctx) {
    const target = (ctx.args[0] || '').replace(/^@/, '').toLowerCase();
    if (!target) return this.say('Использование: !permit ник [секунды]');
    const sec = Math.max(10, Math.min(900, Number(ctx.args[1]) || 120));
    this.permits.set(target, Date.now() + sec * 1000);
    this.say(`@${target} может отправлять ссылки ${Math.round(sec / 60 * 10) / 10} мин.`);
  }
};

BUILTINS.clip = {
  level: LEVELS.moderator, cooldown: 30, async run(ctx) {
    const ch = this.config.getChannel(this.channel);
    if (!ch || !ch.userId) return this.say('Стример не подключил аккаунт.');
    try {
      const clip = await this.api.createClip(ch.userId, this.channel);
      if (!clip) return this.say('Twitch не вернул клип — попробуй ещё раз.');
      this.say(`🎬 Клип готов: ${clip.edit_url || clip.url || 'clips.twitch.tv'}`);
    } catch (e) {
      this.say(`Клип не создался: ${String(e.message).slice(0, 60)}`);
    }
  }
};

BUILTINS.bot = {
  level: 0, cooldown: 30, run() {
    this.say('Boombot — бот, который отвечает в чате. Создатель: miseven15. Ссылки и контакты — в панели на вкладке «О нас». !commands');
  }
};

module.exports = { Core, LEVELS, levelName };
