'use strict';
/**
 * Twitch: OAuth, Helix API и IRC-клиент чата.
 * Без внешних библиотек — только https/tls из Node.
 */
const https = require('https');
const tls = require('tls');
const { EventEmitter } = require('events');

const OAUTH = 'https://id.twitch.tv/oauth2';
const HELIX = 'https://api.twitch.tv/helix';

function httpsJson(method, url, { headers = {}, body = null, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const payload = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = https.request({
      method,
      hostname: u.hostname,
      path: u.pathname + u.search,
      headers: Object.assign(
        { 'User-Agent': 'Boombot/1.0' },
        payload ? { 'Content-Type': payload.trim().startsWith('{') ? 'application/json' : 'application/x-www-form-urlencoded' } : {},
        payload ? { 'Content-Length': Buffer.byteLength(payload) } : {},
        headers
      )
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch (_) { data = { raw: text }; }
        resolve({ status: res.statusCode, data, text });
      });
    });
    req.setTimeout(timeout, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function normChannel(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/^https?:\/\/(www\.)?twitch\.tv\//, '')
    .replace(/[^a-z0-9_]/g, '');
}

class TwitchAPI {
  constructor(getConfig, onChange) {
    this.getConfig = getConfig;
    this.onChange = onChange || (() => {});
    this.cache = { channel: null, stream: null, followers: null, users: {}, at: 0, channels: {} };
  }

  get cfg() { return this.getConfig(); }

  /** Аккаунт для запроса: свой токен канала, иначе основной/бот. */
  accountFor(kind = 'broadcaster', channel = '') {
    const c = this.cfg;
    const key = normChannel(channel);
    if (key && c.channels && c.channels[key] && c.channels[key].token) return c.channels[key];
    if (c[kind] && c[kind].token) return c[kind];
    if (c.broadcaster && c.broadcaster.token) return c.broadcaster;
    if (c.bot && c.bot.token) return c.bot;
    return c[kind] || c.broadcaster || c.bot || {};
  }

  async validate(token) {
    const r = await httpsJson('GET', `${OAUTH}/validate`, { headers: { Authorization: 'OAuth ' + token } });
    if (r.status !== 200) return null;
    return r.data;
  }

  async exchangeCode(code) {
    const c = this.cfg;
    const body = new URLSearchParams({
      client_id: c.clientId,
      client_secret: c.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: String(c.panelUrl || '').trim().replace(/\/+$/, '')
        ? String(c.panelUrl).trim().replace(/\/+$/, '') + '/auth/callback'
        : (c.redirectUri || `http://localhost:${c.port || 8530}/auth/callback`)
    }).toString();
    const r = await httpsJson('POST', `${OAUTH}/token`, { body });
    if (r.status !== 200) throw new Error('Twitch token: ' + (r.data && r.data.message || r.status));
    return r.data;
  }

  async refreshAccount(acc) {
    const c = this.cfg;
    if (!acc || !acc.refresh) throw new Error('нет refresh token');
    const body = new URLSearchParams({
      client_id: c.clientId,
      client_secret: c.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: acc.refresh
    }).toString();
    const r = await httpsJson('POST', `${OAUTH}/token`, { body });
    if (r.status !== 200) throw new Error('Twitch refresh: ' + (r.data && r.data.message || r.status));
    return r.data;
  }

  async refresh(kind) {
    return this.refreshAccount(this.cfg[kind]);
  }

  async helix(path, params, kind = 'broadcaster', channel = '') {
    const c = this.cfg;
    const acc = this.accountFor(kind, channel);
    if (!acc || !acc.token) throw new Error('нет токена ' + kind);
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    const r = await httpsJson('GET', `${HELIX}${path}${qs}`, {
      headers: {
        'Client-Id': c.clientId,
        Authorization: 'Bearer ' + acc.token
      }
    });
    if (r.status === 401) {
      try {
        const fresh = await this.refreshAccount(acc);
        acc.token = fresh.access_token;
        if (fresh.refresh_token) acc.refresh = fresh.refresh_token;
        this.onChange();
        return this.helix(path, params, kind, channel);
      } catch (e) {
        throw new Error('токен истёк и не обновился: ' + e.message);
      }
    }
    if (r.status >= 400) {
      throw new Error(`Helix ${path}: ${r.status} ${(r.data && r.data.message) || ''}`.trim());
    }
    return r.data;
  }

  async getUsers(logins) {
    const list = (Array.isArray(logins) ? logins : [logins]).filter(Boolean);
    if (!list.length) return [];
    const r = await this.helix('/users', { login: list });
    return r.data || [];
  }

  /**
   * Профиль по токену конкретного пользователя.
   * Нужен для входа в панель: у обычного зрителя нет ни бот-, ни стример-токена.
   */
  async getUserProfile(token) {
    if (!token) return null;
    const c = this.cfg;
    const r = await httpsJson('GET', `${HELIX}/users`, {
      headers: {
        'Client-Id': c.clientId,
        Authorization: 'Bearer ' + token
      }
    });
    if (r.status !== 200) return null;
    return (r.data && r.data.data && r.data.data[0]) || null;
  }

  async getUserById(id) {
    const r = await this.helix('/users', { id });
    return (r.data || [])[0] || null;
  }

  async getChannel(broadcasterId, channel = '') {
    const r = await this.helix('/channels', { broadcaster_id: broadcasterId }, 'broadcaster', channel);
    return (r.data || [])[0] || null;
  }

  async getStream(broadcasterId, channel = '') {
    const r = await this.helix('/streams', { user_id: broadcasterId }, 'broadcaster', channel);
    return (r.data || [])[0] || null;
  }

  async getFollowers(broadcasterId, after, channel = '') {
    const params = { broadcaster_id: broadcasterId, first: 100 };
    if (after) params.after = after;
    return this.helix('/channels/followers', params, 'broadcaster', channel);
  }

  async getFollow(fromId, toId, channel = '') {
    const r = await this.helix('/channels/followers', { broadcaster_id: toId, user_id: fromId }, 'broadcaster', channel);
    return (r.data || [])[0] || null;
  }

  /**
   * Список модераторов канала. Нужен broadcaster-токен со scope moderation:read.
   * Если бот не в списке — подключать его к чату нельзя.
   */
  async getModerators(broadcasterId, userId, channel = '') {
    const params = { broadcaster_id: broadcasterId, first: 100 };
    if (userId) params.user_id = userId;
    const r = await this.helix('/moderation/moderators', params, 'broadcaster', channel);
    return (r.data || []);
  }

  async isModerator(broadcasterId, userId, channel = '') {
    const list = await this.getModerators(broadcasterId, userId, channel);
    return list.some(m => String(m.user_id) === String(userId));
  }

  /** Активные баны и таймауты канала (для кнопок «разбанить» / «снять мут»). */
  async getBans(broadcasterId, moderatorId, channel = '') {
    const params = { broadcaster_id: broadcasterId, moderator_id: moderatorId, first: 100 };
    const r = await this.helix('/moderation/banned', params, 'broadcaster', channel);
    return Array.isArray(r && r.data) ? r.data : [];
  }

  async createClip(broadcasterId, channel = '') {
    const acc = this.accountFor('broadcaster', channel);
    const r = await httpsJson('POST', `${HELIX}/clips?broadcaster_id=${encodeURIComponent(broadcasterId)}`, {
      headers: { 'Client-Id': this.cfg.clientId, Authorization: 'Bearer ' + acc.token }
    });
    if (r.status >= 400) throw new Error('клип: ' + r.status);
    return (r.data.data || [])[0] || null;
  }

  /** Бан или таймаут через Helix. duration = 0 → бан навсегда. */
  async moderateBan(broadcasterId, moderatorId, userId, duration, reason, channel = '') {
    const acc = this.accountFor('broadcaster', channel);
    const qs = new URLSearchParams({ broadcaster_id: broadcasterId, moderator_id: moderatorId }).toString();
    const data = { user_id: String(userId), reason: String(reason || '').slice(0, 100) };
    if (Number(duration) > 0) data.duration = Math.min(1209600, Math.max(1, Math.round(Number(duration))));
    const r = await httpsJson('POST', `${HELIX}/moderation/bans?${qs}`, {
      headers: { 'Client-Id': this.cfg.clientId, Authorization: 'Bearer ' + (acc.token || this.cfg.bot.token) },
      body: { data }
    });
    if (r.status >= 400) throw new Error('модерация: ' + r.status + ' ' + ((r.data && r.data.message) || ''));
    return r.data;
  }

  async timeoutUser(broadcasterId, moderatorId, userId, duration, reason, channel = '') {
    return this.moderateBan(broadcasterId, moderatorId, userId, duration, reason, channel);
  }

  async banUser(broadcasterId, moderatorId, userId, reason, channel = '') {
    return this.moderateBan(broadcasterId, moderatorId, userId, 0, reason, channel);
  }

  /** Снимает бан или таймаут. duration не нужен — Twitch различает их по факту записи. */
  async unbanUser(broadcasterId, moderatorId, userId, channel = '') {
    const acc = this.accountFor('broadcaster', channel);
    const qs = new URLSearchParams({
      broadcaster_id: broadcasterId,
      moderator_id: moderatorId,
      user_id: String(userId)
    }).toString();
    const r = await httpsJson('DELETE', `${HELIX}/moderation/bans?${qs}`, {
      headers: { 'Client-Id': this.cfg.clientId, Authorization: 'Bearer ' + (acc.token || this.cfg.bot.token) }
    });
    if (r.status >= 400 && r.status !== 404) {
      throw new Error('разбан: ' + r.status + ' ' + ((r.data && r.data.message) || ''));
    }
    return r.data;
  }

  /** Удаление сообщения через Helix (нужен scope moderator:manage:chat_messages). */
  async deleteChatMessage(broadcasterId, moderatorId, messageId, channel = '') {
    const acc = this.accountFor('broadcaster', channel);
    const qs = new URLSearchParams({ broadcaster_id: broadcasterId, moderator_id: moderatorId, message_id: messageId }).toString();
    const r = await httpsJson('DELETE', `${HELIX}/moderation/chat?${qs}`, {
      headers: { 'Client-Id': this.cfg.clientId, Authorization: 'Bearer ' + (acc.token || this.cfg.bot.token) }
    });
    if (r.status >= 400) throw new Error('удаление: ' + r.status + ' ' + ((r.data && r.data.message) || ''));
    return r.data;
  }

  async refreshChannelInfo(broadcasterId, channel = '') {
    const key = normChannel(channel) || normChannel(this.cfg.channel) || 'default';
    const [ch, st, fl] = await Promise.allSettled([
      this.getChannel(broadcasterId, channel),
      this.getStream(broadcasterId, channel),
      this.getFollowers(broadcasterId, undefined, channel)
    ]);
    const info = {
      channel: ch.status === 'fulfilled' ? ch.value : null,
      stream: st.status === 'fulfilled' ? st.value : null,
      followers: fl.status === 'fulfilled' && fl.value ? fl.value.total : null,
      at: Date.now()
    };
    if (!this.cache.channels) this.cache.channels = {};
    this.cache.channels[key] = info;
    // Совместимость со старыми местами, которые читают cache напрямую.
    this.cache.channel = info.channel;
    this.cache.stream = info.stream;
    this.cache.followers = info.followers;
    this.cache.at = info.at;
    return info;
  }
}

function parseTags(raw) {
  const tags = {};
  if (!raw) return tags;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    const k = part.slice(0, i);
    let v = part.slice(i + 1);
    v = v.replace(/\\([sn:r\\])/g, (m, ch) => ({ s: ' ', n: '\n', ':': ';', r: '\r', '\\': '\\' }[ch]));
    tags[k] = v;
  }
  return tags;
}

class IrcClient extends EventEmitter {
  constructor() {
    super();
    this.socket = null;
    this.connected = false;
    this.channels = new Set();
    this.login = '';
    this.token = '';
    this.queue = [];
    this.sending = false;
    this.windowStart = 0;
    this.windowCount = 0;
    this.reconnectDelay = 2000;
    this.stopped = true;
    this.latency = 0;
    this.stats = { sent: 0, received: 0, dropped: 0 };
  }

  connect({ login, token, channels, channel }) {
    this.disconnect();
    this.stopped = false;
    this.login = String(login || '').toLowerCase();
    const list = (Array.isArray(channels) ? channels : (channel ? [channel] : []))
      .map(normChannel)
      .filter(Boolean);
    this.channels = new Set(list);
    const clean = String(token || this.token || '').replace(/^oauth:/i, '');
    this.token = clean;
    if (!this.login || !this.channels.size || !clean) {
      this.emit('error', new Error('нужны логин бота, токен и хотя бы один канал'));
      return;
    }

    const socket = tls.connect({ host: 'irc.chat.twitch.tv', port: 6697, servername: 'irc.chat.twitch.tv' }, () => {
      socket.write('CAP REQ :twitch.tv/tags twitch.tv/commands twitch.tv/membership\r\n');
      socket.write('PASS oauth:' + clean + '\r\n');
      socket.write('NICK ' + this.login + '\r\n');
    });
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.setKeepAlive(true, 30000);

    let buffer = '';
    socket.on('data', chunk => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\r\n')) !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (line) this.handleLine(line);
      }
    });

    socket.on('close', () => {
      const wasConnected = this.connected;
      this.connected = false;
      this.emit('disconnect');
      if (!this.stopped) {
        const delay = Math.min(this.reconnectDelay, 30000);
        this.reconnectDelay = Math.round(this.reconnectDelay * 1.6);
        this.emit('log', `соединение закрыто, переподключение через ${Math.round(delay / 1000)} с`);
        setTimeout(() => {
          if (!this.stopped) this.connect({ login: this.login, token: this.token, channels: [...this.channels] });
        }, delay).unref();
        if (!wasConnected) this.emit('error', new Error('не удалось подключиться к чату Twitch'));
      }
    });

    socket.on('error', err => { this.emit('error', err); });

    this.emit('log', `подключаюсь как ${this.login} к ${[...this.channels].map(c => '#' + c).join(', ')}`);
  }

  join(channel) {
    const key = normChannel(channel);
    if (!key) return false;
    this.channels.add(key);
    if (this.connected) this.raw('JOIN #' + key);
    return true;
  }

  part(channel) {
    const key = normChannel(channel);
    if (!key) return false;
    this.channels.delete(key);
    if (this.connected) this.raw('PART #' + key);
    return true;
  }

  handleLine(line) {
    this.stats.received++;
    let rest = line;
    let tags = {};
    if (rest.startsWith('@')) {
      const sp = rest.indexOf(' ');
      tags = parseTags(rest.slice(1, sp));
      rest = rest.slice(sp + 1);
    }
    let prefix = '';
    if (rest.startsWith(':')) {
      const sp = rest.indexOf(' ');
      prefix = rest.slice(1, sp);
      rest = rest.slice(sp + 1);
    }
    const sp = rest.indexOf(' ');
    let command = sp === -1 ? rest : rest.slice(0, sp);
    let paramsRaw = sp === -1 ? '' : rest.slice(sp + 1);

    if (command === 'PING') {
      this.raw('PONG :tmi.twitch.tv');
      return;
    }

    if (command === '001') {
      this.connected = true;
      this.reconnectDelay = 2000;
      for (const ch of this.channels) this.raw('JOIN #' + ch);
      this.emit('connect');
      this.flush();
      return;
    }

    if (command === 'RECONNECT') {
      this.emit('log', 'Twitch просит переподключиться');
      try { this.socket.destroy(); } catch (_) {}
      return;
    }

    if (command === 'PRIVMSG' || command === 'USERNOTICE' || command === 'NOTICE' || command === 'CLEARCHAT' || command === 'CLEARMSG') {
      const parts = paramsRaw.split(' ');
      const target = parts[0] || '';
      let text = '';
      const colon = paramsRaw.indexOf(' :');
      if (colon !== -1) text = paramsRaw.slice(colon + 2);

      if (command === 'PRIVMSG') {
        const login = prefix.split('!')[0] || '';
        this.emit('message', {
          login,
          display: tags['display-name'] || login,
          text,
          tags,
          id: tags.id,
          channel: target.replace(/^#/, '')
        });
      } else if (command === 'USERNOTICE') {
        this.emit('usernotice', { tags, text, channel: target.replace(/^#/, ''), login: prefix.split('!')[0] || '' });
      } else if (command === 'NOTICE') {
        this.emit('notice', { text, channel: target.replace(/^#/, ''), tags });
      } else if (command === 'CLEARMSG') {
        this.emit('clearmsg', { tags });
      } else if (command === 'CLEARCHAT') {
        this.emit('clearchat', { tags, text, channel: target.replace(/^#/, '') });
      }
    }
  }

  raw(line) {
    if (!this.socket || this.socket.destroyed) {
      try { require('fs').appendFileSync(require('path').join(__dirname, '..', 'data', 'mod-debug.log'), `[${new Date().toISOString()}] irc.raw DROPPED (no socket) line=${String(line).slice(0,180)}\n`); } catch (_) {}
      return false;
    }
    try {
      this.socket.write(line + '\r\n');
      if (/\/(timeout|ban|delete)\b/.test(String(line))) try { require('fs').appendFileSync(require('path').join(__dirname, '..', 'data', 'mod-debug.log'), `[${new Date().toISOString()}] irc.raw SENT ${String(line).slice(0,220)}\n`); } catch (_) {}
      return true;
    } catch (e) {
      try { require('fs').appendFileSync(require('path').join(__dirname, '..', 'data', 'mod-debug.log'), `[${new Date().toISOString()}] irc.raw ERR ${e.message} line=${String(line).slice(0,180)}\n`); } catch (_) {}
      return false;
    }
  }

  say(channel, text) {
    const key = normChannel(channel) || [...this.channels][0];
    if (!key || !text) return;
    const parts = String(text).match(/[\s\S]{1,480}/g) || [];
    for (const part of parts.slice(0, 3)) this.queue.push({ kind: 'say', channel: key, text: part });
    this.flush();
  }

  action(channel, text) {
    const key = normChannel(channel) || [...this.channels][0];
    if (!key) return;
    this.queue.push({ kind: 'action', channel: key, text: String(text).slice(0, 400) });
    this.flush();
  }

  deleteMessage(channel, id) {
    const key = normChannel(channel) || [...this.channels][0];
    if (!key || !id) return;
    this.queue.push({ kind: 'raw', channel: key, line: `PRIVMSG #${key} :/delete ${id}` });
    this.flush();
  }

  timeout(channel, login, seconds, reason) {
    const key = normChannel(channel) || [...this.channels][0];
    if (!key) return;
    this.queue.push({ kind: 'raw', channel: key, line: `PRIVMSG #${key} :/timeout ${login} ${Math.max(1, Math.round(seconds))} ${String(reason || '').slice(0, 100)}` });
    this.flush();
  }

  ban(channel, login, reason) {
    const key = normChannel(channel) || [...this.channels][0];
    if (!key) return;
    this.queue.push({ kind: 'raw', channel: key, line: `PRIVMSG #${key} :/ban ${login} ${String(reason || '').slice(0, 100)}` });
    this.flush();
  }

  flush() {
    if (this.sending || !this.connected || !this.queue.length) return;
    const now = Date.now();
    if (now - this.windowStart > 30000) { this.windowStart = now; this.windowCount = 0; }
    if (this.windowCount >= 20) {
      const wait = 30000 - (now - this.windowStart) + 50;
      this.sending = true;
      setTimeout(() => { this.sending = false; this.flush(); }, Math.max(50, wait)).unref();
      return;
    }
    this.sending = true;
    const item = this.queue.shift();
    this.windowCount++;
    this.stats.sent++;
    if (item.kind === 'say') this.raw(`PRIVMSG #${item.channel} :${item.text}`);
    else if (item.kind === 'action') this.raw(`PRIVMSG #${item.channel} :\u0001ACTION ${item.text}\u0001`);
    else this.raw(item.line);
    setTimeout(() => { this.sending = false; this.flush(); }, 1300).unref();
  }

  disconnect() {
    this.stopped = true;
    this.connected = false;
    this.queue = [];
    if (this.socket) {
      try { this.socket.destroy(); } catch (_) {}
      this.socket = null;
    }
  }
}

module.exports = { TwitchAPI, IrcClient, parseTags, httpsJson };
