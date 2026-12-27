'use strict';
/**
 * Веб-панель и API Boombot.
 * По умолчанию слушает только localhost. В публичном режиме (PORT/HOSTED)
 * слушает 0.0.0.0 и требует входа через Twitch.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');
const { normChannel, normalizeAudience } = require('./store');
const { normLogin, SUB_PRICE_RUB, normalizeUserId } = require('./accounts');
const { modelView, normalizeSettings } = require('./responder');
const {
  normalizeTheme, statusInfo, THEME_FONTS, STATUS_LEVELS, STATUS_MAX_SECONDS,
  streamSeries, mergePlain
} = require('./profile');

const SCOPES = {
  bot: 'chat:read chat:edit',
  broadcaster: 'chat:read chat:edit channel:read:subscriptions moderator:read:followers moderation:read moderator:manage:banned_users moderator:manage:chat_messages clips:edit',
  // Владельцу панели достаточно подтвердить личность через Twitch.
  owner: ''
};

// Единственный аккаунт, которому разрешено менять имя бота и его аккаунт.
const OWNER_LOGIN = 'miseven15';
const OWNER_COOKIE = 'mb_owner';
const OWNER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const USER_COOKIE = 'mb_user';
const USER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const BOT_UNLOCK_COOKIE = 'mb_bot_unlock';
const BOT_UNLOCK_MS = 5 * 60 * 1000;

const SUBSCRIPTION_PRODUCT = 'Умный помощник + Умный ответчик';

/**
 * Публичный режим: Railway задаёт PORT и RAILWAY_PUBLIC_DOMAIN. Локально
 * поведение остаётся прежним — панель слушает только 127.0.0.1 и ::1.
 */
function hostedMode() {
  return !!(
    process.env.RAILWAY_PUBLIC_DOMAIN ||
    process.env.BOOMBOT_HOSTED ||
    (process.env.PORT && process.env.NODE_ENV === 'production')
  );
}

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const key = part.slice(0, i).trim();
    if (!key) return;
    try { out[key] = decodeURIComponent(part.slice(i + 1).trim()); }
    catch (_) { out[key] = part.slice(i + 1).trim(); }
  });
  return out;
}

function ownerSignature(secret, exp) {
  return crypto.createHmac('sha256', secret).update('owner:' + exp).digest('hex');
}

function userSignature(secret, login, exp) {
  return crypto.createHmac('sha256', secret).update('user:' + String(login).toLowerCase() + ':' + exp).digest('hex');
}

function botUnlockSignature(secret, exp) {
  return crypto.createHmac('sha256', secret).update('bot-unlock:' + exp).digest('hex');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

/** Загружать можно только настоящие картинки и mp3 — видео и прочее не проходит. */
function looksLikeMedia(buf, ext) {
  if (!Buffer.isBuffer(buf) || !buf.length) return false;
  if (ext === 'png') return buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (ext === 'jpg' || ext === 'jpeg') return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === 'gif') return buf.length > 4 && buf.slice(0, 4).toString('ascii') === 'GIF8';
  if (ext === 'webp') return buf.length > 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  if (ext === 'mp3') return buf.slice(0, 3).toString('ascii') === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
  return false;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('слишком большой запрос')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('некорректный JSON')); }
    });
    req.on('error', reject);
  });
}

class Server {
  constructor({ config, store, core, api, irc, publicDir }) {
    this.config = config;
    this.store = store;
    this.core = core;
    this.api = api;
    this.irc = irc;
    this.publicDir = publicDir;
    this.server = null;
    this.startedAt = Date.now();
    this.states = new Map();
    // Секрет для cookie владельца нужен сразу, а не только после первого входа.
    if (!this.config.get().sessionSecret) {
      this.config.patch({ sessionSecret: crypto.randomBytes(32).toString('hex') });
    }
    // База пользователей панели: вход через Twitch, роли, поддержка, блокировки.
    const dataDir = path.dirname(this.config.file || path.join(this.publicDir, '..', 'data', 'config.json'));
    if (!this.accounts) {
      const { Accounts } = require('./accounts');
      this.accounts = new Accounts(path.join(dataDir, 'accounts.json'));
    }
    // Учёт токенов умного помощника (дневной лимит на аккаунт).
    const { AssistantUsage } = require('./assistant');
    this.assistant = new AssistantUsage(path.join(dataDir, 'assistant.json'));
    // Аватарки зрителей кэшируем, чтобы не дёргать Twitch на каждый опрос панели.
    this.avatarCache = new Map();
    // Фото/MP3 для OBS-оверлеев и очередь недавних срабатываний.
    this.dataDir = dataDir;
    this.uploadDir = path.join(dataDir, 'uploads');
    try { fs.mkdirSync(this.uploadDir, { recursive: true }); } catch (_) {}
    this.overlayEvents = new Map();
    if (this.core && typeof this.core.on === 'function') {
      this.core.on('audience', e => this.onAudienceEvent(e));
    }
  }

  /* ----------------------- эффект для OBS Studio ------------------------ */

  /** Подписанная ссылка: в адресе только ключ набора, без секретов. */
  overlayToken(key) {
    return crypto.createHmac('sha256', this.config.get().sessionSecret)
      .update('overlay:' + String(key || '')).digest('hex');
  }

  /** Обратный разбор ссылки. Возвращает ключ канала/пользователя или ''. */
  overlayKey(token) {
    const t = String(token || '');
    if (!/^[a-f0-9]{64}$/.test(t)) return '';
    for (const key of Object.keys(this.store.channels || {})) {
      if (safeEqual(t, this.overlayToken(key))) return key;
    }
    return '';
  }

  mediaUrl(key, file) {
    return '/media/' + this.overlayToken(key) + '/' + file;
  }

  pushOverlayEvent(key, info) {
    if (!key) return;
    const st = this.overlayEvents.get(key) || { id: 0, events: [] };
    st.id += 1;
    st.events.push({
      id: st.id,
      at: Date.now(),
      user: String((info && info.user) || ''),
      kind: String((info && info.kind) || 'join')
    });
    st.events = st.events.filter(e => Date.now() - e.at < 60000).slice(-30);
    this.overlayEvents.set(key, st);
    if (this.overlayEvents.size > 300) {
      const oldest = [...this.overlayEvents.keys()].slice(0, this.overlayEvents.size - 200);
      for (const k of oldest) this.overlayEvents.delete(k);
    }
  }

  /**
   * Сообщение о фолловере ушло в чат — запускаем эффект у всех, кто настроил
   * свой личный оверлей (у каждого пользователя свои фото и mp3).
   */
  onAudienceEvent(e) {
    if (!e || e.kind !== 'join') return;
    const keys = new Set([normChannel(e.channel)].filter(Boolean));
    for (const key of Object.keys(this.store.channels || {})) {
      if (key.startsWith('u_')) keys.add(key);
    }
    for (const key of keys) {
      const raw = (this.store.channels[key] || {}).settings || {};
      const fx = normalizeAudience(raw.audience).effect;
      if (!fx.enabled || (!fx.photoUrl && !fx.audioUrl)) continue;
      this.pushOverlayEvent(key, { user: e.user, kind: 'join' });
    }
  }

  /** Раздача загруженных файлов по подписанной ссылке из OBS. */
  serveMedia(req, res, p) {
    const parts = p.split('/').filter(Boolean);
    if (parts.length !== 3) return json(res, 404, { ok: false, error: 'не найдено' });
    let name = '';
    try { name = decodeURIComponent(parts[2]); } catch (_) { return json(res, 400, { ok: false, error: 'неверное имя файла' }); }
    const match = /^([a-z0-9_-]{1,80}\.(?:png|jpe?g|webp|gif|mp3))$/i.exec(name);
    const key = this.overlayKey(parts[1]);
    if (!key || !match) return json(res, 403, { ok: false, error: 'нет доступа к файлу' });
    const full = path.join(this.uploadDir, key, match[1].toLowerCase());
    fs.readFile(full, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('не найдено');
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Content-Length': data.length
      });
      res.end(data);
    });
  }

  /* ------------------------------ розыгрыш ------------------------------ */

  /** Подтягивает аватарки из Twitch и кэширует их на 10 минут. */
  async ensureAvatars(logins) {
    const now = Date.now();
    const need = [...new Set((logins || []).map(normLogin).filter(Boolean))]
      .filter(login => {
        const hit = this.avatarCache.get(login);
        return !hit || now - hit.at > 10 * 60000;
      });
    if (!need.length) return;
    try {
      const users = await this.api.getUsers(need.slice(0, 100));
      const got = new Map((users || []).map(u => [String(u.login || '').toLowerCase(), u]));
      for (const login of need) {
        const u = got.get(login);
        this.avatarCache.set(login, {
          url: (u && u.profile_image_url) || '',
          at: now
        });
      }
    } catch (_) {
      // Twitch может быть недоступен — не повторяем запрос каждые 5 секунд.
      for (const login of need) {
        if (!this.avatarCache.has(login)) this.avatarCache.set(login, { url: '', at: now - 9 * 60000 });
      }
    }
    // Кэш не должен расти бесконечно во время долгого стрима.
    if (this.avatarCache.size > 1500) {
      const stale = [...this.avatarCache.keys()].slice(0, this.avatarCache.size - 1000);
      for (const key of stale) this.avatarCache.delete(key);
    }
  }

  avatarOf(login) {
    return (this.avatarCache.get(normLogin(login)) || {}).url || '';
  }

  /** Живые данные для вкладки «Розыгрыш»: чат, активные за 10 минут, запрещённые. */
  async giveawayLive(s) {
    const now = Date.now();
    const cutoff = now - 10 * 60000;
    const chat = (s.data.chat || []).slice(-80);
    const byUser = new Map();
    for (const c of s.data.chat || []) {
      if (!c || !c.login || !c.at || c.at < cutoff) continue;
      let u = byUser.get(c.login);
      if (!u) {
        u = { login: c.login, display: c.display || c.login, at: c.at, count: 0, messages: [] };
        byUser.set(c.login, u);
      }
      u.at = Math.max(u.at, c.at);
      u.display = c.display || u.display;
      u.count++;
      u.messages.push({ text: c.text, at: c.at });
      if (u.messages.length > 6) u.messages.shift();
    }

    const g = s.data.giveaway;
    const rollWord = String(g.keyword || 'ролл');
    const rollPool = this.core.giveawayCandidates({ mode: 'roll', word: rollWord });
    const history = Array.isArray(g.winnersHistory) ? g.winnersHistory.slice(0, 60) : [];
    const blockedList = (g.blocked || []).map(b => {
      const live = byUser.get(b.login);
      return {
        login: b.login,
        display: b.display || (live && live.display) || b.login,
        at: b.at || 0,
        avatar: this.avatarOf(b.login),
        messages: (live && live.messages) || []
      };
    });
    const blockedSet = new Set(blockedList.map(b => b.login));
    const skip = new Set([
      normLogin(this.core.botLogin),
      normLogin(this.core.channel),
      normLogin((this.config.get().broadcaster || {}).login)
    ].filter(Boolean));
    const active = [...byUser.values()]
      .filter(u => !blockedSet.has(u.login) && !skip.has(u.login))
      .sort((a, b) => b.at - a.at)
      .slice(0, 80);

    const extra = (g.lastWinner && g.lastWinner.login) ? [g.lastWinner.login] : [];
    await this.ensureAvatars([
      ...active.map(u => u.login),
      ...blockedList.map(u => u.login),
      ...rollPool.map(u => u.login),
      ...history.slice(0, 30).map(h => h.login),
      ...extra
    ]);

    for (const u of active) u.avatar = this.avatarOf(u.login);

    return {
      chat: chat.map(c => Object.assign({}, c, { avatar: this.avatarOf(c.login) })),
      active,
      blocked: blockedList,
      rollWord,
      rollCandidates: rollPool.map(u => Object.assign({}, u, { avatar: this.avatarOf(u.login) })),
      winnersHistory: history.map(h => Object.assign({}, h, { avatar: this.avatarOf(h.login) })),
      windowMinutes: 10
    };
  }

  /** Свежие сообщения зрителя — для карточки победителя. */
  winnerMessages(s, login, limit = 5) {
    return (s.data.chat || [])
      .filter(c => c && c.login === login)
      .slice(-limit)
      .map(c => ({ text: c.text, at: c.at }));
  }

  /* ---------------------------- паки команд ---------------------------- */

  /** Файл с сохранёнными паками команд (общий для всех каналов). */
  packsFile() {
    const dataDir = path.dirname(this.config.file || path.join(this.publicDir, '..', 'data', 'config.json'));
    return path.join(dataDir, 'packs.json');
  }

  loadPacks() {
    if (this._packs) return this._packs;
    let list = [];
    try {
      const raw = JSON.parse(fs.readFileSync(this.packsFile(), 'utf8'));
      list = Array.isArray(raw) ? raw : (Array.isArray(raw.packs) ? raw.packs : []);
    } catch (_) { list = []; }
    this._packs = list
      .filter(p => p && /^\d{6}$/.test(String(p.id || '')) && Array.isArray(p.commands))
      .map(p => ({
        id: String(p.id),
        name: String(p.name || 'Без названия').slice(0, 60),
        authorLogin: String(p.authorLogin || '').toLowerCase(),
        authorName: String(p.authorName || p.authorLogin || 'Гость').slice(0, 60),
        channel: String(p.channel || ''),
        createdAt: Number(p.createdAt) || Date.now(),
        origin: p.origin === 'live' ? 'live' : 'saved',
        commands: p.commands
      }));
    return this._packs;
  }

  savePacks() {
    try {
      const file = this.packsFile();
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, packs: this._packs || [] }, null, 2));
      fs.renameSync(tmp, file);
    } catch (_) {}
  }

  /** Все занятые 6-значные коды: паки + живые коды каналов. */
  packIdsInUse() {
    const used = new Set();
    for (const pack of this.loadPacks()) used.add(String(pack.id));
    for (const data of Object.values(this.store.channels || {})) {
      if (data && /^\d{6}$/.test(String(data.packCode || ''))) used.add(String(data.packCode));
    }
    return used;
  }

  newPackId() {
    const used = this.packIdsInUse();
    for (let i = 0; i < 60; i++) {
      const id = String(crypto.randomInt(100000, 1000000));
      if (!used.has(id)) return id;
    }
    return String(Date.now()).slice(-6);
  }

  /** Код текущего набора команд канала. Создаётся один раз, когда есть команды. */
  ensurePackCode(s) {
    const current = String(s.data.packCode || '');
    if (/^\d{6}$/.test(current)) return current;
    const id = this.newPackId();
    s.data.packCode = id;
    s.save();
    return id;
  }

  /** Логин, от имени которого действует панель (Twitch-аккаунт или владелец). */
  viewerLogin(req) {
    const acc = this.currentAccount(req);
    if (acc && acc.login) return String(acc.login).toLowerCase();
    const owner = this.config.get().owner || {};
    return owner.login ? String(owner.login).toLowerCase() : '';
  }

  /** Логин для токенов помощника. Гостю без входа токены не выдаются:
      иначе любой мог бы тратить дневной лимит владельца. */
  assistantLogin(req) {
    const acc = this.currentAccount(req);
    if (acc && acc.login) return String(acc.login).toLowerCase();
    if (this.isOwner(req)) {
      const owner = this.config.get().owner || {};
      return owner.login ? String(owner.login).toLowerCase() : '';
    }
    return '';
  }

  subscriptionView(req) {
    const account = this.currentAccount(req);
    const login = account ? account.login : '';
    const subscription = this.accounts.subscriptionInfo(login);
    const pendingGift = account ? this.accounts.pendingGiftFor(login) : null;
    const pendingRequest = login
      ? (this.accounts.subRequests('pending') || []).find(r => r.login === login) || null
      : null;
    return {
      ok: true,
      product: SUBSCRIPTION_PRODUCT,
      price: SUB_PRICE_RUB,
      currency: 'RUB',
      donationUrl: '',
      paymentMethod: 'донат',
      paymentMode: 'manual',
      userId: account ? (this.accounts.ensureUserId(login) || '') : '',
      login,
      subscription,
      pendingGift,
      pendingRequest,
      ownerLogin: OWNER_LOGIN,
      canManage: this.isOwner(req),
      manualRules: [
        'Оплата принимается обычным донатом.',
        'Стоимость подписки: 150 ₽. Это одна подписка на два раздела: «Умный помощник» и «Умный ответчик».',
        'В сообщении к донату обязательно укажите ваш ID пользователя из настроек панели. Для подарка укажите ID получателя.',
        'Если вы отправите больше 150 ₽, сервис примет лишнюю сумму не за подписку, а как обычный донат/излишек платежа. Подписка не продлевается автоматически и дополнительные функции за переплату не выдаются.',
        'После оплаты нажмите «Я оплатил(а)» в панели. Подписка активируется после ручной проверки владельцем.'
      ]
    };
  }

  requireSubscription(req, send) {
    const login = this.assistantLogin(req);
    if (!login) {
      send(401, { ok: false, error: 'Сначала войдите через Twitch', code: 'LOGIN_REQUIRED' });
      return null;
    }
    if (this.accounts.hasSubscription(login)) return login;
    send(403, {
      ok: false,
      error: 'Нужна подписка: «Умный помощник» и «Умный ответчик» доступны по подписке 150 ₽.',
      code: 'SUB_REQUIRED',
      subscription: this.subscriptionView(req)
    });
    return null;
  }

  /** Паки для панели: мои и скачанные. */
  packView(req, s) {
    const viewer = this.viewerLogin(req);
    const all = this.loadPacks();
    const data = (s && s.data) || this.core.store.data;
    const downloadedIds = new Set((data.downloadedPacks || []).map(String));
    return {
      viewer,
      mine: all.filter(p => viewer && p.origin !== 'live' && String(p.authorLogin || '').toLowerCase() === viewer),
      downloaded: all.filter(p => downloadedIds.has(String(p.id)))
    };
  }

  /** Снимок команд для сохранения в пак. */
  packSnapshot(commands) {
    return (Array.isArray(commands) ? commands : []).map(c => ({
      trigger: String(c.trigger || '').replace(/^!/, '').toLowerCase(),
      response: String(c.response || '').slice(0, 480),
      level: Number(c.level) || 0,
      cooldown: Math.max(0, Math.min(3600, Number(c.cooldown) || 0)),
      enabled: c.enabled !== false,
      aliases: Array.isArray(c.aliases) ? c.aliases.map(a => String(a).replace(/^!/, '').toLowerCase()).filter(Boolean) : []
    })).filter(c => c.trigger && c.response);
  }

  /* --------------------------- владелец панели --------------------------- */

  ownerSecret() {
    let secret = this.config.get().sessionSecret;
    if (!secret) {
      secret = crypto.randomBytes(32).toString('hex');
      this.config.patch({ sessionSecret: secret });
    }
    return secret;
  }

  /** Добавляет cookie, не затирая уже выставленные. */
  setCookie(res, value) {
    // На публичном HTTPS-адресе браузер не сохранит cookie без Secure.
    const secure = hostedMode() || /^https:\/\//i.test(this.config.panelBase() || '');
    if (secure && !/;\s*Secure\b/i.test(value)) value += '; Secure';
    const prev = res.getHeader('Set-Cookie');
    const list = Array.isArray(prev) ? prev.slice() : (prev ? [String(prev)] : []);
    list.push(value);
    res.setHeader('Set-Cookie', list);
  }

  /** Аккаунт, вошедший через Twitch (обычный зритель, админ или владелец). */
  currentAccount(req) {
    if (!req || !req.headers) return null;
    const raw = parseCookies(req.headers.cookie)[USER_COOKIE];
    if (!raw) return null;
    const dot1 = raw.indexOf('.');
    const dot2 = raw.lastIndexOf('.');
    if (dot1 <= 0 || dot2 <= dot1) return null;
    const login = normLogin(raw.slice(0, dot1));
    const exp = Number(raw.slice(dot1 + 1, dot2));
    const sig = raw.slice(dot2 + 1);
    if (!login || !Number.isFinite(exp) || exp < Date.now() || !sig) return null;
    if (!safeEqual(sig, userSignature(this.ownerSecret(), login, exp))) return null;
    return this.accounts ? this.accounts.get(login) : null;
  }

  /**
   * Канал, который вошедший пользователь подключил сам. Ищем по Twitch ID,
   * затем по логину. Именно сюда должны попадать его команды, баллы, таймеры
   * и розыгрыши — тогда настройки из панели реально работают в его чате.
   */
  userChannel(account) {
    if (!account) return '';
    const uid = String(account.userId || '').trim();
    const login = normChannel(account.login);
    for (const [key, entry] of Object.entries(this.config.get().channels || {})) {
      if (!entry || !entry.login) continue;
      if (uid && String(entry.userId || '') === uid) return key;
      if (!entry.userId && normChannel(entry.login) === login) return key;
    }
    return '';
  }

  /** true, если в браузере есть действующая cookie владельца. */
  isOwner(req) {
    if (!req || !req.headers) return false;
    const cookies = parseCookies(req.headers.cookie);
    const account = this.currentAccount(req);
    // Если в браузере вошёл Twitch-аккаунт, решает только он. Старая cookie
    // владельца не должна давать права другому человеку за тем же компьютером.
    // Просроченная/битая cookie пользователя не должна навсегда блокировать
    // вход владельца — в этом случае проверяем cookie владельца ниже.
    if (cookies[USER_COOKIE] && account) return account.login === OWNER_LOGIN;
    const token = cookies[OWNER_COOKIE];
    if (token) {
      const dot = token.lastIndexOf('.');
      if (dot > 0) {
        const exp = Number(token.slice(0, dot));
        const sig = token.slice(dot + 1);
        if (Number.isFinite(exp) && exp >= Date.now() && sig) {
          if (safeEqual(sig, ownerSignature(this.ownerSecret(), exp))) return true;
        }
      }
    }
    return false;
  }

  /** Панель уже настроена: есть владелец и Client ID/Secret. */
  isConfigured() {
    const c = this.config.get();
    return !!(c.owner && c.owner.login && c.clientId && c.clientSecret);
  }

  /** Есть ли вход в панель: владелец или Twitch-аккаунт. */
  isAuthed(req) {
    return this.isOwner(req) || !!this.currentAccount(req);
  }

  /** Админ — владелец или назначенный пользователь. */
  isAdmin(req) {
    if (this.isOwner(req)) return true;
    const account = this.currentAccount(req);
    return !!(account && account.role === 'admin');
  }

  blockedInfo(req) {
    const account = this.currentAccount(req);
    if (!account || this.isAdmin(req)) return { blocked: false, until: 0, account };
    const blocked = !!this.accounts.isBlocked(account);
    return { blocked, until: blocked ? account.blockedUntil : 0, account };
  }

  /** Кого админ может ограничить: владельца нельзя, админов — только владелец. */
  canManageTarget(req, target) {
    if (!target || target.login === OWNER_LOGIN || target.role === 'owner') return false;
    if (this.isOwner(req)) return true;
    return target.role === 'user';
  }

  blockedText(until) {
    if (!until) return 'Вы сможете пользоваться ботом только после того, как администратор снимет ограничение.';
    const when = new Date(until).toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
    return `Вы сможете пользоваться ботом только через ${when}.`;
  }

  grantOwner(req, res, info) {
    const exp = Date.now() + OWNER_TTL_MS;
    const sig = ownerSignature(this.ownerSecret(), exp);
    this.setCookie(res, `${OWNER_COOKIE}=${exp}.${sig}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(OWNER_TTL_MS / 1000)}`);
    this.config.patch({ owner: { login: info.login, userId: info.user_id || '' } });
  }

  /** Выдаёт cookie обычного пользователя. */
  grantUser(req, res, account) {
    if (!account) return;
    // Любой не-владелец сбрасывает старую cookie владельца. Иначе после
    // входа другого аккаунта в том же браузере оставались бы права miseven15.
    if (String(account.login).toLowerCase() !== OWNER_LOGIN) this.clearOwner(res);
    const exp = Date.now() + USER_TTL_MS;
    const sig = userSignature(this.ownerSecret(), account.login, exp);
    this.setCookie(res, `${USER_COOKIE}=${account.login}.${exp}.${sig}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(USER_TTL_MS / 1000)}`);
  }

  clearOwner(res) {
    this.setCookie(res, `${OWNER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  clearUser(res) {
    this.setCookie(res, `${USER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    this.setCookie(res, `${BOT_UNLOCK_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  /** Короткое разрешение на смену аккаунта бота после ввода PIN. */
  botUnlocked(req) {
    if (!this.accounts || !this.accounts.botLock.enabled) return true;
    const raw = parseCookies(req && req.headers && req.headers.cookie)[BOT_UNLOCK_COOKIE];
    if (!raw) return false;
    const dot = raw.lastIndexOf('.');
    if (dot <= 0) return false;
    const exp = Number(raw.slice(0, dot));
    const sig = raw.slice(dot + 1);
    if (!Number.isFinite(exp) || exp < Date.now() || !sig) return false;
    return safeEqual(sig, botUnlockSignature(this.ownerSecret(), exp));
  }

  grantBotUnlock(res) {
    const exp = Date.now() + BOT_UNLOCK_MS;
    const sig = botUnlockSignature(this.ownerSecret(), exp);
    this.setCookie(res, `${BOT_UNLOCK_COOKIE}=${exp}.${sig}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(BOT_UNLOCK_MS / 1000)}`);
  }

  clearBotUnlock(res) {
    this.setCookie(res, `${BOT_UNLOCK_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  ownerOnlyPage(res, title, text) {
    res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(page(
      title,
      text + '<br><br>Имя бота и аккаунт бота меняет только <b>miseven15</b>. ' +
        'Аккаунт бота сюда входить не должен — это отдельный аккаунт бота.',
      '/#connection',
      'Открыть панель',
      `<a class="btn ghost" href="/auth/start?type=owner">Войти как ${OWNER_LOGIN}</a>`
    ));
  }

  start() {
    const handler = (req, res) => {
      this.handle(req, res).catch(err => {
        const message = (err && err.message) || 'ошибка';
        // Кривой JSON или слишком большое тело — вина запроса, а не панели.
        const badRequest = /JSON|слишком большой запрос/i.test(message);
        if (!res.headersSent) json(res, badRequest ? 400 : 500, { ok: false, error: message });
        if (badRequest) console.warn('[http] отклонён запрос:', message);
        else console.error('[http]', err && err.stack ? err.stack : err);
      });
    };
    const configure = srv => {
      // Держим keep-alive дольше браузера, чтобы Chrome не ловил закрытые сокеты.
      srv.keepAliveTimeout = 65000;
      srv.headersTimeout = 66000;
      srv.requestTimeout = 30000;
      // Оборванное соединение клиента не должно шуметь в журнале и ронять сервер.
      srv.on('clientError', (err, socket) => {
        try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch (_) {}
      });
      srv.on('connection', socket => { try { socket.setNoDelay(true); } catch (_) {} });
    };

    this.server = http.createServer(handler);
    configure(this.server);
    const hosted = hostedMode();
    const port = Number(process.env.PORT || this.config.get().port) || 8530;
    // Открытая панель: доступна не только с localhost, но и из сети.
    this.server.listen(port, '0.0.0.0', () => {
      const base = this.config.panelBase() || `http://localhost:${port}`;
      console.log(`[http] панель: ${base}`);
      console.log(`[http] панель доступна в сети: http://0.0.0.0:${port}`);
    });
    // Railway иногда держит в настройках Networking старый порт (например 8530),
    // хотя приложение получило PORT=8080. Слушаем оба, чтобы прокси не сбрасывал
    // соединение (ECONNRESET) и белый экран загрузки не появлялся.
    const altPort = Number(this.config.get().port) || 8530;
    if (hosted && altPort !== port) {
      this.altServer = http.createServer(handler);
      configure(this.altServer);
      this.altServer.on('error', err => {
        console.warn('[http] дополнительный порт недоступен:', err && err.message ? err.message : err);
      });
      this.altServer.listen(altPort, '0.0.0.0', () => {
        console.log(`[http] дополнительный порт: http://0.0.0.0:${altPort}`);
      });
    }
    return this.server;
  }

  stop() {
    for (const srv of [this.server, this.altServer, this.server6]) {
      try { if (srv) srv.close(); } catch (_) {}
    }
  }

  async handle(req, res) {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    const method = req.method.toUpperCase();

    // Проверка живой инстанции для Railway / балансировщика. Доступна без входа.
    if (p === '/health' || p === '/api/health') {
      return json(res, 200, { ok: true, version: '3.0.0', uptime: Date.now() - this.startedAt });
    }

    if (p.startsWith('/api/')) return this.apiRoute(p, u, req, res, method);
    if (p === '/connect') return this.connectRoute(req, u, res);
    if (p === '/auth/start') return this.authStart(req, u, res);
    if (p === '/auth/callback') return this.authCallback(req, u, res);
    if (p === '/auth/done') return this.sendFile(res, 'auth-done.html');
    if (p.startsWith('/media/') && method === 'GET') return this.serveMedia(req, res, p);

    // Twitch иногда возвращает ?code=... на корень, если в приложении указан
    // адрес без /auth/callback. Не показываем код в адресной строке — сразу
    // обрабатываем его как обычный OAuth-колбэк.
    if (method === 'GET' && (u.searchParams.get('code') || u.searchParams.get('error')) &&
        (p === '/' || p === '/index.html')) {
      return this.authCallback(req, u, res);
    }

    if (method !== 'GET' && method !== 'HEAD') return json(res, 405, { ok: false, error: 'метод не поддерживается' });
    const file = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
    return this.sendFile(res, file);
  }

  sendFile(res, rel) {
    const safe = path.normalize(rel).replace(/^(\.\.[\\/])+/, '');
    const full = path.join(this.publicDir, safe);
    if (full !== this.publicDir && !full.startsWith(this.publicDir + path.sep)) {
      return json(res, 403, { ok: false, error: 'нет доступа' });
    }
    fs.readFile(full, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('не найдено');
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(data);
    });
  }

  /* ------------------------------- auth ------------------------------- */

  authStart(req, u, res) {
    const c = this.config.get();
    const rawType = u.searchParams.get('type');
    const type = rawType === 'broadcaster'
      ? 'broadcaster'
      : (rawType === 'owner' ? 'owner' : (rawType === 'bot' ? 'bot' : 'user'));
    if (type === 'bot' && !this.isOwner(req)) {
      return this.ownerOnlyPage(res, 'Только владелец может привязать бота',
        'Аккаунт бота привязывается один раз владельцем панели.');
    }
    if (type === 'bot' && !this.botUnlocked(req)) {
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(page(
        'Сначала введите PIN',
        'Смена аккаунта бота заблокирована замком. Открой вкладку «Настройка бота», нажми на красный замок и введи код.',
        '/#botsettings',
        'К настройкам бота'
      ));
    }
    if (!c.clientId || !c.clientSecret) {
      // Не показываем тупиковую ошибку: отправляем в панель, где можно
      // один раз заполнить Twitch-приложение и сразу повторить вход.
      res.writeHead(302, { Location: '/?setup=1#botsettings', 'Cache-Control': 'no-store' });
      return res.end();
    }
    const redirect = this.config.authRedirectUri();
    // Одноразовый nonce вместо роли в state: подделать колбэк снаружи нельзя.
    for (const [k, v] of this.states) {
      if (Date.now() - v.at > 10 * 60 * 1000) this.states.delete(k);
    }
    const state = crypto.randomBytes(24).toString('hex');
    const next = u.searchParams.get('next') === 'connect'
      ? 'connect'
      : (u.searchParams.get('next') === 'support' ? 'support' : '');
    this.states.set(state, { type, at: Date.now(), next });
    const url = new URL('https://id.twitch.tv/oauth2/authorize');
    url.searchParams.set('client_id', c.clientId);
    url.searchParams.set('redirect_uri', redirect);
    url.searchParams.set('response_type', 'code');
    if (SCOPES[type]) url.searchParams.set('scope', SCOPES[type]);
    url.searchParams.set('state', state);
    res.writeHead(302, { Location: url.toString() });
    res.end();
  }

  async authCallback(req, u, res) {
    const code = u.searchParams.get('code');
    const state = u.searchParams.get('state') || '';
    const pending = this.states.get(state);
    const type = pending && ['broadcaster', 'owner', 'user'].includes(pending.type)
      ? pending.type
      : 'bot';
    if (pending) this.states.delete(state);
    if (!code && u.searchParams.get('error')) {
      const reason = u.searchParams.get('error_description') || u.searchParams.get('error');
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(page('Twitch не дал доступ', escHtml(reason), type === 'user' ? '/#support' : '/#connection', 'Вернуться в панель'));
    }
    if (!code) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(page('Twitch не дал доступ', 'Попробуй войти ещё раз из панели.', type === 'user' ? '/#support' : '/#connection', 'Вернуться в панель'));
    }
    if (!pending) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(page('Ссылка устарела', 'Запусти вход заново из панели — так безопаснее. Не перезагружай страницу с кодом из адресной строки.', '/', 'Вернуться в панель'));
    }
    // Защита от повторной привязки бота не владельцем.
    if (type === 'bot' && !this.isOwner(req)) {
      return this.ownerOnlyPage(res, 'Только владелец может привязать бота',
        'Аккаунт бота привязывается владельцем панели — сейчас в браузере нет входа miseven15.');
    }
    if (type === 'bot' && !this.botUnlocked(req)) {
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(page(
        'Сначала введите PIN',
        'Смена аккаунта бота заблокирована замком. Открой вкладку «Настройка бота» и введи код.',
        '/#botsettings',
        'К настройкам бота'
      ));
    }
    try {
      const tok = await this.api.exchangeCode(code);
      const info = await this.api.validate(tok.access_token);
      if (!info) throw new Error('токен не прошёл проверку Twitch');
      const login = String(info.login || '').toLowerCase();
      // Профиль по токену самого пользователя: у зрителя нет ни бот-,
      // ни стример-токена, поэтому Helix через общий аккаунт не сработает.
      let profile = null;
      try { profile = await this.api.getUserProfile(tok.access_token); } catch (_) {}
      const profileInfo = {
        login,
        displayName: (profile && profile.display_name) || info.login,
        avatar: (profile && profile.profile_image_url) || ''
      };

      if (type === 'owner') {
        if (login !== OWNER_LOGIN) {
          res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(page(
            'Это не аккаунт владельца',
            `Ты вошёл как <b>@${escHtml(info.login)}</b>. Панель Boombot принадлежит <b>miseven15</b> — ` +
            'войди под этим аккаунтом. Аккаунт бота для входа в панель не используется.',
            '/#support',
            'Вернуться в панель',
            `<a class="btn ghost" href="/auth/start?type=owner">Попробовать снова</a>`
          ));
        }
        const account = this.accounts.ensure(profileInfo);
        if (account && account.role !== 'owner') {
          account.role = 'owner';
          this.accounts.save();
        }
        this.grantOwner(req, res, info);
        this.grantUser(req, res, account);
        res.writeHead(302, { Location: '/#botsettings' });
        return res.end();
      }

      if (type === 'user') {
        const account = this.accounts.ensure(profileInfo);
        if (!account) throw new Error('не удалось создать аккаунт');
        // Одна кнопка «Войти через Twitch»: владелец получает права сразу,
        // даже если вошёл через обычную пользовательскую ссылку.
        if (login === OWNER_LOGIN) {
          if (account.role !== 'owner') {
            account.role = 'owner';
            this.accounts.save();
          }
          this.grantOwner(req, res, info);
        }
        this.grantUser(req, res, account);
        const blocked = this.accounts.isBlocked(account);
        const next = blocked
          ? '/?blocked=1'
          : (pending.next === 'connect' ? '/connect' : (pending.next === 'support' ? '/#support' : '/'));
        res.writeHead(302, { Location: next });
        return res.end();
      }

      if (type === 'bot') {
        const bots = this.config.listBots();
        const existing = bots.find(b => String(b.login || '').toLowerCase() === login);
        if (!existing && bots.length >= 3) {
          throw new Error('можно привязать не больше 3 аккаунтов бота');
        }
        // Бот — отдельный аккаунт. Если это аккаунт канала, значит человек
        // перепутал вход: подсказываем, а не ломаем привязку.
        if (this.config.listChannels().some(ch => String(ch.login || '').toLowerCase() === login)) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(page(
            'Это аккаунт канала, а не бота',
            'Для бота нужен отдельный Twitch-аккаунт. Войди в Twitch под аккаунтом бота, а не под аккаунтом стримера.',
            '/#botsettings',
            'К настройкам бота'
          ));
        }
        this.config.addBot({
          login: info.login,
          userId: info.user_id,
          token: tok.access_token,
          refresh: tok.refresh_token || '',
          displayName: profileInfo.displayName || info.login
        });
        if (!this.config.get().displayName) this.config.patch({ displayName: profileInfo.displayName });
      } else {
        // У каждого канала свой broadcaster-токен: бот пишет в тот чат,
        // чей аккаунт его подключил. Стример тоже становится пользователем панели.
        const botLogin = String((this.config.get().bot || {}).login || '').toLowerCase();
        if (botLogin && login === botLogin) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(page(
            'Это аккаунт бота',
            'Аккаунт бота нельзя подключить как канал стримера. Войди под своим аккаунтом Twitch — тем, который ведёт канал.',
            '/#connection',
            'Вернуться в панель',
            '<a class="btn ghost" href="/auth/start?type=broadcaster">Войти другим аккаунтом</a>'
          ));
        }
        const account = this.accounts.ensure(profileInfo);
        if (login === OWNER_LOGIN) {
          if (account && account.role !== 'owner') {
            account.role = 'owner';
            this.accounts.save();
          }
          this.grantOwner(req, res, info);
        }
        this.grantUser(req, res, account);
        this.config.addChannel({
          login: info.login,
          userId: info.user_id,
          token: tok.access_token,
          refresh: tok.refresh_token || '',
          displayName: profileInfo.displayName
        });
        this.refreshChannel(info.login);
      }

      // Ник в Twitch не меняется, а отображаемое имя — можно править в панели.
      const next = pending.next === 'connect' ? '/connect' : '/#connection';
      res.writeHead(302, { Location: next });
      res.end();
    } catch (e) {
      const code404 = /redirect_uri|invalid_grant|code/i.test(String(e.message || ''));
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(page(
        'Не получилось войти через Twitch',
        escHtml(e.message) + (code404
          ? '<br><br>Проверь, что в Twitch-приложении указан ровно тот Redirect URL, который показан в панели, а Client ID/Secret сохранены.'
          : ''),
        '/',
        'Вернуться в панель'
      ));
    }
  }

  refreshChannel(channel) {
    const key = normChannel(channel) || normChannel(this.config.get().channel);
    const entry = this.config.getChannel(key) || this.config.get().broadcaster;
    if (!entry || !entry.userId) return;
    this.api.refreshChannelInfo(entry.userId, key)
      .then(info => this.core.setChannelInfo(info, key))
      .catch(() => {});
  }

  /* --------------------------- подключение к чату --------------------------- */

  /**
   * Проверяет, является ли бот модератором канала.
   * Результат информационный: вход в чат он не блокирует.
   */
  async checkBotModerator(channel) {
    const c = this.config.get();
    const key = normChannel(channel) || normChannel(c.channel);
    const entry = this.config.getChannel(key);
    if (!entry || !entry.userId) {
      return { ok: false, code: 'NO_BROADCASTER', channel: key, error: 'Сначала привяжите аккаунт пользователя' };
    }
    if (!c.bot || !c.bot.userId) {
      return { ok: false, code: 'NO_BOT', channel: key, error: 'Аккаунт бота не подключён' };
    }
    if (!key) {
      return { ok: false, code: 'NO_CHANNEL', channel: key, error: 'Не выбран канал для подключения' };
    }
    try {
      const list = await this.api.getModerators(entry.userId, c.bot.userId, key);
      const isMod = list.some(m => String(m.user_id) === String(c.bot.userId));
      if (!isMod) {
        return {
          ok: false,
          code: 'NOT_MOD',
          moderator: false,
          bot: c.bot.login,
          channel: key,
          error: 'Бот не модератор'
        };
      }
      return { ok: true, moderator: true, channel: key };
    } catch (e) {
      const raw = String(e.message || e);
      const scope = /401|403|scope/i.test(raw);
      return {
        ok: false,
        code: 'API',
        channel: key,
        error: scope
          ? 'Twitch не выдал доступ к списку модераторов — переподключите аккаунт пользователя'
          : 'Не удалось проверить модератора: ' + raw
      };
    }
  }

  /**
   * Обновляет токен активного бота, если он истёк или скоро истечёт.
   * Twitch отдаёт короткоживущие токены, поэтому перед входом в чат это нужно.
   */
  async ensureBotToken() {
    const bot = this.config.get().bot;
    if (!bot || !bot.token) return false;
    try {
      const v = await this.api.validate(bot.token);
      if (v && Number(v.expires_in) > 300) return true;
    } catch (_) {}
    if (!bot.refresh) return false;
    try {
      const fresh = await this.api.refreshAccount(bot);
      if (!fresh || !fresh.access_token) return false;
      bot.token = fresh.access_token;
      if (fresh.refresh_token) bot.refresh = fresh.refresh_token;
      this.config.save();
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Вход в чат канала. Статус модератора — информационный и НЕ блокирует вход:
   * наказания выполняются через Helix токеном самого канала (moderator_id = владелец),
   * поэтому бан/таймаут работают даже если аккаунт бота не в списке модераторов.
   */
  async connectToChat(channel) {
    const key = normChannel(channel) || normChannel(this.config.get().channel);
    let check = { ok: false, moderator: false, channel: key, error: '' };
    try {
      check = await this.checkBotModerator(key);
    } catch (e) {
      check = { ok: false, moderator: false, channel: key, error: e.message };
    }
    await this.ensureBotToken();
    const ok = await this.core.joinChannel(key);
    if (!ok) {
      const err = this.core.authError || 'Не удалось подключиться к чату';
      return { ok: false, code: 'CONNECT', channel: key, error: err, moderator: false };
    }
    this.core.authError = '';
    this.refreshChannel(key);
    return {
      ok: true,
      moderator: !!(check && check.moderator),
      channel: key,
      joined: (this.core.status().joined || []).includes(key)
    };
  }

  /** Подключить все привязанные каналы, где бот уже модератор. */
  async connectAll() {
    const list = this.config.listChannels();
    let connected = 0;
    for (const item of list) {
      try {
        const r = await this.connectToChat(item.channel);
        if (r.ok) connected++;
      } catch (_) { /* один канал не должен ломать остальные */ }
    }
    return connected;
  }

  /** Страница /connect: только стример, аккаунт бота привязывается в панели. */
  async connectRoute(req, u, res) {
    const c = this.config.get();
    const owner = this.isOwner(req);
    const requested = normChannel(u.searchParams.get('channel'));
    const key = requested || normChannel(c.channel);
    const channel = key ? this.config.getChannel(key) : null;
    const botLogin = (c.bot && c.bot.login) || '';
    const botReady = !!(c.bot && c.bot.token);
    const appReady = !!(c.clientId && c.clientSecret);

    // Каждый шаг — отдельная карточка, чтобы страница объясняла флоу целиком.
    // Аккаунт бота — только владелец, аккаунт канала — сам стример.
    const steps = [];

    steps.push({
      n: 1,
      title: 'Аккаунт бота',
      done: botReady,
      state: botReady ? 'готово' : 'делает владелец',
      text: botReady
        ? `Подключён <b>@${escHtml(botLogin)}</b>. Аккаунт бота привязывает только владелец панели.`
        : 'Аккаунт бота привязывает только владелец панели. Как только это произойдёт, шаг загорится зелёным.',
      action: owner && !botReady
        ? '<a class="btn" href="/#connection">Открыть панель</a>'
        : ''
    });

    if (botReady && appReady && !channel && !u.searchParams.get('noauto')) {
      res.writeHead(302, { Location: '/auth/start?type=broadcaster&next=connect', 'Cache-Control': 'no-store' });
      return res.end();
    }

    let result = null;
    if (botReady && channel) result = await this.connectToChat(key);

    const connected = !!(result && result.ok);
    const notMod = !!(connected && result && !result.moderator);
    let step3Text = 'Сначала привяжите аккаунт бота и войдите через Twitch — потом здесь появится проверка и подключение.';
    if (result) {
      if (connected) {
        step3Text = notMod
          ? `Бот подключён к чату <b>@${escHtml(result.channel || key)}</b>. Таймауты и баны выполняются через API канала, поэтому работают и без статуса модератора. Чтобы бот отображался модератором, напишите в чате <span class="cmd">/mod ${escHtml(botLogin || 'имя_бота')}</span>.`
          : `Бот модератор канала <b>@${escHtml(result.channel || key)}</b>. Всё готово — Boombot уже в чате и отвечает на команды.`;
      } else {
        step3Text = escHtml(result.error || 'Не удалось подключиться. Попробуйте ещё раз.');
      }
    }
    steps.push({
      n: 2,
      title: 'Настройте бота',
      done: connected,
      state: connected ? 'готово' : (result ? 'ошибка' : 'ждёт шаг 1'),
      text: step3Text,
      action: result
        ? `<a class="btn ghost" href="/connect${key ? '?channel=' + encodeURIComponent(key) : ''}">Проверить снова</a>`
        : ''
    });

    let status = 200;
    let banner = '';
    let title = 'Подключение Boombot';
    let lead = 'Аккаунт бота привязывает владелец, ваш аккаунт Twitch привязывается автоматически при входе. Бот заходит в чат сразу; модерация выполняется через API канала.';

    if (!appReady) {
      status = 400;
      title = 'Сначала настрой Twitch-приложение';
      lead = 'Владельцу нужно сохранить Client ID и Client Secret в локальной панели — без них Twitch не пустит.';
      banner = '<div class="banner bad"><b>Twitch-приложение не настроено.</b> Client ID и Client Secret сохраняются в панели на вкладке «Подключение».</div>';
    } else if (!botReady) {
      status = 400;
      title = 'Бот ещё не привязан в панели';
      lead = 'Аккаунт бота привязывает владелец панели. Как только это произойдёт, здесь можно будет подключить бота.';
      banner = '<div class="banner warn"><b>Бот ещё не привязан в панели.</b> Этот шаг делает владелец — вам входить в аккаунт бота не нужно.</div>';
    } else if (result && !result.ok) {
      status = 400;
      title = 'Не удалось подключить бота';
      banner = `<div class="banner bad">${escHtml(result.error || 'Неизвестная ошибка')}</div>`;
    } else if (connected) {
      banner = notMod
        ? `<div class="banner warn"><b>Бот подключён к чату.</b> Аккаунт <b>@${escHtml(botLogin || 'бот')}</b> не отмечен модератором канала, поэтому таймауты и баны выполняются через API канала — они работают. Для статуса модератора напишите в чате <span class="cmd">/mod ${escHtml(botLogin || 'имя_бота')}</span>.</div>`
        : `<div class="banner ok"><b>Бот подключён к чату.</b> Boombot вошёл в канал <b>@${escHtml(result.channel || key)}</b> и готов отвечать на команды.</div>`;
    } else if (channel) {
      banner = `<div class="banner info"><b>Аккаунт привязан.</b> Канал <b>@${escHtml(channel.login || key)}</b> готов к проверке модератора.</div>`;
    }

    const stepsHtml = steps.map(s => `
      <li class="step ${s.done ? 'done' : 'todo'}">
        <span class="num">${s.done ? '✓' : s.n}</span>
        <div class="body">
          <div class="step-top"><h2>${escHtml(s.title)}</h2><span class="state">${escHtml(s.state)}</span></div>
          <p>${s.text}</p>
          ${s.action ? `<div class="step-action">${s.action}</div>` : ''}
        </div>
      </li>`).join('');

    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escHtml(title)} · Boombot</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin:0; min-height:100vh; display:grid; place-items:center; padding:24px;
      background: radial-gradient(700px 400px at 80% 0%, rgba(77,157,255,.16), transparent 60%),
                  radial-gradient(600px 360px at 10% 90%, rgba(99,230,255,.10), transparent 60%), #08090c;
      color:#eef2f7; font:15.5px/1.6 "Inter","Segoe UI",system-ui,sans-serif;
      -webkit-font-smoothing:antialiased; }
    .box { width:100%; max-width:640px; padding:30px 32px; border:1px solid rgba(16,42,82,.12);
      border-radius:22px; background:#10141b; box-shadow:0 24px 60px rgba(0,0,0,.35); border:1px solid rgba(255,255,255,.08); }
    .logo { display:block; width:56px; height:56px; border-radius:16px; margin-bottom:18px; }
    h1 { font-size:23px; line-height:1.25; margin:0 0 8px; letter-spacing:-.02em; }
    .lead { color:#52637d; margin:0 0 20px; }
    ol { list-style:none; margin:0 0 18px; padding:0; display:grid; gap:10px; }
    .step { display:flex; gap:14px; padding:14px 16px; border:1px solid rgba(255,255,255,.08);
      border-radius:14px; background:#141922; }
    .step.done { border-color:rgba(77,157,255,.35); background:rgba(77,157,255,.10); }
    .num { flex:0 0 28px; height:28px; display:grid; place-items:center; border-radius:9px;
      font-size:13px; font-weight:700; background:#1a2330; color:#74b4ff; }
    .step.done .num { background:linear-gradient(180deg,#74b4ff,#4d9dff); color:#071019; }
    .body { flex:1 1 auto; min-width:0; }
    .step-top { display:flex; flex-wrap:wrap; align-items:baseline; gap:10px; }
    h2 { font-size:15.5px; margin:0; letter-spacing:-.01em; }
    .state { font-size:11.5px; text-transform:uppercase; letter-spacing:.06em; color:#8a97aa; }
    .step.done .state { color:#74b4ff; }
    .body p { margin:4px 0 0; color:#9aa7b8; font-size:14px; }
    .body p b { color:#eef2f7; }
    .step-action { margin-top:10px; }
    .banner { padding:12px 14px; border-radius:12px; font-size:14px; margin:0 0 18px;
      border:1px solid rgba(255,255,255,.08); background:#141922; color:#eef2f7; }
    .banner.ok { border-color:rgba(77,157,255,.4); background:rgba(77,157,255,.1); }
    .banner.warn { border-color:rgba(255,193,94,.45); background:rgba(255,193,94,.14); }
    .banner.bad { border-color:rgba(255,107,107,.4); background:rgba(255,107,107,.1); }
    .banner.info { border-color:rgba(99,230,255,.45); background:rgba(99,230,255,.12); }
    .row { display:flex; flex-wrap:wrap; align-items:center; gap:10px; }
    a { color:#74b4ff; text-decoration:none; }
    .btn { display:inline-flex; align-items:center; justify-content:center; padding:9px 15px;
      border-radius:10px; border:1px solid transparent; font-size:13.5px; font-weight:600;
      background:linear-gradient(180deg,#74b4ff,#4d9dff); color:#071019; }
    .btn:hover { background:linear-gradient(180deg,#8cc1ff,#74b4ff); }
    .btn.ghost { background:#171d27; border-color:rgba(255,255,255,.14); color:#eef2f7; }
    .btn.ghost:hover { background:rgba(77,157,255,.10); border-color:rgba(77,157,255,.4); }
    .hint { font-size:13px; color:#8a97aa; }
    .cmd { display:inline-block; padding:2px 8px; border-radius:7px; font-family:Consolas,monospace;
      font-size:13px; background:rgba(77,157,255,.10); border:1px solid rgba(77,157,255,.25); color:#9fd0ff; }
    .wish { margin:18px 0 0; padding-top:16px; border-top:1px solid rgba(255,255,255,.08);
      color:#8a97aa; font-size:13.5px; text-align:center; }
  </style></head>
  <body><main class="box">
    <img class="logo" src="/avatar-256.png" alt="">
    <h1>${escHtml(title)}</h1>
    <p class="lead">${escHtml(lead)}</p>
    ${banner}
    <ol>${stepsHtml}</ol>
    <div class="row"><a class="btn ghost" href="/">Открыть панель</a></div>
    <p class="wish">Желаем удачи в настройке нашего бота!</p>
  </main></body></html>`);
  }

  /* -------------------------------- api -------------------------------- */

  async apiRoute(p, u, req, res, method) {
    const account = this.currentAccount(req);
    const staff = this.isAdmin(req);
    // Вошедший стример работает с данными СВОЕГО канала (если он его
    // подключил). Пока канала нет — с личной песочницей u_<login>, чтобы
    // настройки не перемешивались с чужими. Staff видит общий канал.
    const personal = !staff && account ? this.store.userKey(account.login) : '';
    const owned = !staff && account ? this.userChannel(account) : '';
    const wanted = owned || personal || normChannel(u.searchParams.get('channel'));
    const channel = wanted || normChannel(this.config.get().channel) || this.core.channel;
    return this.core.runIn(channel, () => this.apiRouteFor(p, u, req, res, method, channel));
  }

  async apiRouteFor(p, u, req, res, method, activeChannel) {
    // Личный ключ (u_...) не становится активным каналом бота.
    if (activeChannel && !activeChannel.startsWith('u_')) this.store.select(activeChannel);
    const s = this.core.store;
    const send = (code, obj) => json(res, code, obj);

    // Отстранённый пользователь видит только состояние (в нём причина) и выход.
    const blockedInfo = this.blockedInfo(req);
    if (blockedInfo.blocked && p !== '/api/state' && p !== '/api/user-logout' && p !== '/api/overlay/poll') {
      return send(403, {
        ok: false,
        error: this.blockedText(blockedInfo.until),
        code: 'BLOCKED',
        blockedUntil: blockedInfo.until
      });
    }

    // Вошедший зритель настраивает свой личный набор — те же разделы, что и у
    // владельца, но данные свои. Управление ботом/аккаунтами остаётся за staff.
    const authed = this.isAuthed(req);
    const staff = this.isAdmin(req);
    const setupMode = !this.isConfigured();
    if (!staff) {
      const personalApi = authed && (
        (p === '/api/settings' && method === 'POST') ||
        p === '/api/commands' ||
        /^\/api\/commands\/[\w-]+$/.test(p) ||
        p === '/api/logs' ||
        p === '/api/server-logs' ||
        p === '/api/timers' ||
        /^\/api\/timers\/[\w-]+$/.test(p) ||
        p === '/api/moderation/words' ||
        /^\/api\/moderation\/words\/[\w-]+$/.test(p) ||
        p === '/api/users' ||
        /^\/api\/users\/[a-z0-9_]+$/.test(p) ||
        p === '/api/giveaway' ||
        p === '/api/poll' ||
        p === '/api/quick' ||
        p === '/api/quick/action' ||
        p === '/api/audience/overlay' ||
        p === '/api/audience/upload' ||
        p === '/api/audience/effect/test' ||
        // Личные настройки оформления и время в панели — каждому вошедшему.
        p === '/api/account/theme' ||
        p === '/api/account/presence'
      );
      const allowed =
        p === '/api/state' ||
        p === '/api/stream/stats' ||
        p === '/api/user-logout' ||
        p === '/api/assistant' ||
        p === '/api/subscription' ||
        p === '/api/subscription/request' ||
        p === '/api/subscription/gift/claim' ||
        p === '/api/subscription/review' ||
        p === '/api/subscription/grant' ||
        p === '/api/subscription/revoke' ||
        p === '/api/account/status' ||
        p === '/api/overlay/poll' ||
        // Умный ответчик — личная настройка каждого вошедшего зрителя.
        p === '/api/responder' ||
        (p === '/api/support' && method === 'POST') ||
        (p === '/api/config' && method === 'POST' && setupMode) ||
        personalApi;
      if (!allowed) {
        if (!authed) {
          return send(401, {
            ok: false,
            error: 'Сначала войдите через Twitch',
            code: 'LOGIN_REQUIRED',
            login: '/auth/start?type=user'
          });
        }
        return send(403, {
          ok: false,
          error: 'Раздел доступен только владельцу и администраторам',
          code: 'STAFF_ONLY'
        });
      }
    }

    if (p === '/api/select-channel' && method === 'POST') {
      const body = await readBody(req);
      const key = normChannel(body.channel || u.searchParams.get('channel'));
      if (!key || !this.config.getChannel(key)) return send(400, { ok: false, error: 'нет такого канала' });
      this.config.patch({ channel: key });
      this.store.select(key);
      this.core.channel = key;
      return send(200, { ok: true, channel: key, config: this.config.publicView(key) });
    }

    // Полный сброс: команды, таймеры, модерация, розыгрыш, баллы и токены
    // возвращаются к начальным значениям. Подключение к Twitch не трогаем.
    if (p === '/api/reset' && method === 'POST') {
      const body = (await readBody(req)) || {};
      const key = normChannel(body.channel) || this.store.active || activeChannel;
      const ok = this.store.reset(key);
      if (!ok) return send(400, { ok: false, error: 'не удалось сбросить настройки' });
      try { this.assistant.resetAll(); } catch (_) {}
      try { this.avatarCache.clear(); } catch (_) {}
      try { this.core.resetRuntime(key); } catch (_) {}
      return send(200, { ok: true, channel: key, message: 'Настройки сброшены до начальных значений' });
    }

    if (p === '/api/state' && method === 'GET') {
      const account = this.currentAccount(req);
      const owner = this.isOwner(req);
      const admin = this.isAdmin(req);
      const blocked = this.blockedInfo(req);
      const lock = this.accounts.botLock;
      const viewer = account ? {
        login: account.login,
        displayName: account.displayName,
        avatar: account.avatar,
        role: account.role
      } : null;
      // Тема и статус — личные данные вошедшего пользователя. Для гостя
      // нормализатор вернёт defaults, чужие настройки никогда не попадают сюда.
      const theme = normalizeTheme(account && account.theme);
      const status = statusInfo(account && account.panelTime ? account.panelTime.seconds : 0);
      const subView = this.subscriptionView(req);
      const base = {
        ok: true,
        authed,
        staff,
        setup: setupMode,
        // Только владелец miseven15 может менять имя бота и его аккаунт.
        owner,
        ownerLogin: OWNER_LOGIN,
        ownerLinked: !!(this.config.get().owner && this.config.get().owner.login),
        admin,
        viewer,
        theme,
        status,
        themeFonts: THEME_FONTS,
        statusLevels: STATUS_LEVELS,
        statusMaxSeconds: STATUS_MAX_SECONDS,
        blocked: blocked.blocked,
        blockedUntil: blocked.until,
        blockedText: blocked.blocked ? this.blockedText(blocked.until) : '',
        botLock: {
          enabled: lock.enabled,
          updatedAt: lock.updatedAt,
          unlocked: this.botUnlocked(req)
        },
        supportNew: admin ? this.accounts.newTicketCount() : 0,
        subscriptionNew: this.isOwner(req) ? this.accounts.subRequestCount('pending') : 0,
        subscription: subView,
        connection: this.core.status(),
        channelInfo: this.core.channelSnapshot(activeChannel),
        activeChannel: this.core.channel,
        scopes: SCOPES,
        version: '3.0.0',
        serverUptime: Date.now() - this.startedAt
      };
      const neutralConfig = {
        port: this.config.get().port,
        clientId: '', clientIdSet: false, clientSecretSet: false, redirectUri: '',
        channel: '', displayName: '', botLogin: '', botDisplayName: 'Boombot',
        botConnected: false, botUserId: '', bots: [], botLimit: 0, activeBot: '',
        broadcasterLogin: '', broadcasterConnected: false, broadcasterUserId: '', channels: []
      };
      // Зритель видит свои данные (по умолчанию пустые) и может их менять.
      return send(200, Object.assign(base, {
        config: staff ? this.config.publicView(activeChannel) : neutralConfig,
        channels: staff ? this.config.listChannels() : [],
        storeChannels: staff ? this.store.list() : [],
        settings: s.data.settings,
        stats: s.data.stats,
        counts: {
          commands: s.data.commands.length,
          timers: s.data.timers.length,
          words: (s.data.settings.moderation.words || []).length,
          users: Object.keys(s.data.users).length
        },
        giveaway: s.data.giveaway,
        poll: s.data.poll,
        ...(staff ? {} : {
          ownerLinked: false,
          connection: {},
          channelInfo: null,
          // Стример видит свой подключённый канал, но не чужие каналы панели.
          activeChannel: this.userChannel(account),
          botLock: { enabled: false, updatedAt: 0, unlocked: false }
        })
      }));
    }

    /* ---------------- личные настройки и график трансляции -------------- */

    if (p === '/api/account/theme') {
      const acc = this.currentAccount(req);
      if (!acc) return send(401, { ok: false, error: 'Сначала войдите через Twitch', code: 'LOGIN_REQUIRED' });
      if (method === 'GET') {
        return send(200, { ok: true, theme: normalizeTheme(acc.theme), fonts: THEME_FONTS });
      }
      if (method === 'POST') {
        const body = (await readBody(req)) || {};
        const theme = this.accounts.setTheme(acc.login, body);
        return send(200, { ok: true, theme, fonts: THEME_FONTS });
      }
    }

    if (p === '/api/account/presence' && method === 'POST') {
      const acc = this.currentAccount(req);
      if (!acc) return send(401, { ok: false, error: 'Сначала войдите через Twitch', code: 'LOGIN_REQUIRED' });
      const body = (await readBody(req)) || {};
      const panelTime = this.accounts.addPanelTime(acc.login, body);
      return send(200, { ok: true, status: statusInfo(panelTime ? panelTime.seconds : 0) });
    }

    if (p === '/api/account/status' && method === 'POST') {
      const acc = this.currentAccount(req);
      if (!acc) return send(401, { ok: false, error: 'Сначала войдите через Twitch', code: 'LOGIN_REQUIRED' });
      if (!this.isOwner(req)) return send(403, { ok: false, error: 'Только владелец может менять статус вручную' });
      const body = (await readBody(req)) || {};
      const level = Math.max(1, Math.min(5, Number(body.level) || 1));
      const { STATUS_LEVELS } = require('./profile');
      const sec = (STATUS_LEVELS.find(l => l.level === level) || STATUS_LEVELS[0]).at;
      const panelTime = this.accounts.setPanelSeconds(acc.login, sec);
      return send(200, { ok: true, status: statusInfo(panelTime ? panelTime.seconds : 0) });
    }

    // График доступен всем: присоединившиеся, ушедшие и максимум онлайна.
    if (p === '/api/stream/stats' && method === 'GET') {
      return send(200, streamSeries(this.store.streamStats, u.searchParams.get('period')));
    }

    /* ------------------------- умный помощник -------------------------- */

    if (p === '/api/assistant' && method === 'GET') {
      const login = this.requireSubscription(req, send);
      if (!login) return;
      return send(200, { ok: true, usage: this.assistant.usage(login), subscription: this.subscriptionView(req) });
    }

    if (p === '/api/assistant' && method === 'POST') {
      const login = this.requireSubscription(req, send);
      if (!login) return;
      const b = (await readBody(req)) || {};
      const text = String(b.text || '').slice(0, 4000);
      if (!text.trim()) return send(400, { ok: false, error: 'пустой запрос' });
      const result = this.assistant.charge(login, text);
      return send(200, Object.assign({ ok: true, subscription: this.subscriptionView(req) }, result));
    }

    /* ----------------------- умный ответчик ---------------------------- */

    if (p === '/api/responder' && method === 'GET') {
      const login = this.assistantLogin(req);
      if (!login) return send(401, { ok: false, error: 'Сначала войдите через Twitch', code: 'LOGIN_REQUIRED' });
      const sub = this.subscriptionView(req);
      return send(200, {
        ok: true,
        responder: sub.subscription.active ? normalizeSettings(s.data.responder) : normalizeSettings({}),
        models: modelView(),
        // Только владелец может менять «отзываться по имени».
        nameLocked: !this.isOwner(req),
        locked: !sub.subscription.active,
        subscription: sub
      });
    }

    if (p === '/api/responder' && method === 'POST') {
      const login = this.requireSubscription(req, send);
      if (!login) return;
      const b = (await readBody(req)) || {};
      const current = normalizeSettings(s.data.responder);
      const payload = Object.assign({}, current, b);
      const wantsEnable = b.enabled === true || (b.enabled === undefined && current.enabled);

      // Включить без выбранной нейросети нельзя — панель тоже просит выбрать.
      if (wantsEnable && !payload.model) {
        return send(400, { ok: false, code: 'MODEL_REQUIRED', error: 'Сначала выбери нейросеть' });
      }
      // Галку «отзываться по имени» разблокирована только у владельца.
      if (!this.isOwner(req)) payload.byName = current.byName;

      const next = normalizeSettings(payload);
      if (next.enabled && !next.model) next.enabled = false;
      s.data.responder = next;
      s.saveNow();
      return send(200, { ok: true, responder: next, models: modelView(), nameLocked: !this.isOwner(req), subscription: this.subscriptionView(req) });
    }

    /* --------------------------- подписка ---------------------------- */

    if (p === '/api/subscription' && method === 'GET') {
      return send(200, this.subscriptionView(req));
    }

    if (p === '/api/subscription/request' && method === 'POST') {
      const acc = this.currentAccount(req);
      if (!acc) return send(401, { ok: false, error: 'Сначала войдите через Twitch', code: 'LOGIN_REQUIRED' });
      const b = (await readBody(req)) || {};
      const target = b.target === 'gift' ? 'gift' : 'self';
      const comment = String(b.comment || '').trim().slice(0, 120);
      const toUserId = normalizeUserId(b.toUserId);
      const result = this.accounts.addSubRequest({
        login: acc.login,
        target,
        toUserId,
        comment
      });
      if (result && result.error === 'PENDING_EXISTS') {
        return send(200, { ok: true, pending: true, request: result.request, subscription: this.subscriptionView(req) });
      }
      if (result && result.error) {
        const map = {
          BAD_COMMENT: 'Укажите комментарий к оплате: ваш ID (и ID получателя для подарка).',
          TARGET_NOT_FOUND: 'Пользователь с таким ID не найден. Проверьте ID в настройках получателя.',
          SELF_GIFT: 'Нельзя подарить подписку самому себе — выберите «Купить себе».',
          NO_USER: 'Сначала войдите через Twitch.'
        };
        return send(400, { ok: false, error: map[result.error] || 'Не удалось создать заявку', code: result.error });
      }
      return send(200, { ok: true, request: result.request, subscription: this.subscriptionView(req) });
    }

    if (p === '/api/subscription/gift/claim' && method === 'POST') {
      const acc = this.currentAccount(req);
      if (!acc) return send(401, { ok: false, error: 'Сначала войдите через Twitch', code: 'LOGIN_REQUIRED' });
      const b = (await readBody(req)) || {};
      const result = this.accounts.claimGift(acc.login, b.giftId);
      if (result && result.error) {
        const map = {
          NOT_FOUND: 'Подарок не найден.',
          ALREADY_CLAIMED: 'Этот подарок уже получен.',
          NO_USER: 'Сначала войдите через Twitch.'
        };
        return send(400, { ok: false, error: map[result.error] || 'Не удалось забрать подарок', code: result.error, subscription: this.subscriptionView(req) });
      }
      return send(200, { ok: true, gift: result.gift, subscription: this.subscriptionView(req) });
    }

    if (p === '/api/subscription/review' && method === 'POST') {
      if (!this.isOwner(req)) return send(403, { ok: false, error: 'Только владелец может подтверждать оплату' });
      const b = (await readBody(req)) || {};
      const action = b.action === 'reject' ? 'reject' : 'approve';
      const result = this.accounts.reviewSubRequest(b.id, action, (this.currentAccount(req) || {}).login || OWNER_LOGIN, b.note);
      if (result && result.error) {
        const map = {
          NOT_FOUND: 'Заявка не найдена.',
          ALREADY_REVIEWED: 'Заявка уже обработана.',
          TARGET_NOT_FOUND: 'Получатель подарка не найден.',
          NO_USER: 'Пользователь не найден.',
          BAD_ACTION: 'Неизвестное действие.'
        };
        return send(400, { ok: false, error: map[result.error] || 'Не удалось обработать заявку', code: result.error });
      }
      return send(200, {
        ok: true,
        request: result.request,
        gift: result.gift || null,
        requests: this.accounts.subRequests(),
        subscription: this.subscriptionView(req)
      });
    }

    if (p === '/api/subscription/grant' && method === 'POST') {
      if (!this.isOwner(req)) return send(403, { ok: false, error: 'Только владелец может выдавать подписку' });
      const b = (await readBody(req)) || {};
      const raw = String(b.login || b.userId || '').trim();
      const byId = normalizeUserId(raw);
      let target = byId ? this.accounts.findByUserId(byId) : null;
      const login = target ? target.login : normLogin(raw);
      if (!login) return send(400, { ok: false, error: 'Укажите ник Twitch или ID пользователя (например 00001)' });
      if (!target) target = this.accounts.get(login);
      if (!target) target = this.accounts.ensure({ login, displayName: login });
      const result = this.accounts.grantSubscription(target.login, (this.currentAccount(req) || {}).login || OWNER_LOGIN);
      if (result && result.error) return send(400, { ok: false, error: 'Не удалось выдать подписку' });
      return send(200, { ok: true, user: result.user, accounts: this.accounts.list() });
    }

    if (p === '/api/subscription/revoke' && method === 'POST') {
      if (!this.isOwner(req)) return send(403, { ok: false, error: 'Только владелец может снимать подписку' });
      const b = (await readBody(req)) || {};
      const raw = String(b.login || b.userId || '').trim();
      const byId = normalizeUserId(raw);
      let target = byId ? this.accounts.findByUserId(byId) : null;
      const login = target ? target.login : normLogin(raw);
      if (!login) return send(400, { ok: false, error: 'Укажите ник Twitch или ID пользователя (MB-...)' });
      const result = this.accounts.revokeSubscription(login);
      if (result && result.error) {
        const msg = result.error === 'OWNER' ? 'Нельзя снять подписку у владельца' : 'Пользователь не найден';
        return send(400, { ok: false, error: msg, code: result.error });
      }
      return send(200, { ok: true, user: result.user, accounts: this.accounts.list() });
    }

    if (p === '/api/subscription/requests' && method === 'GET') {
      if (!this.isOwner(req)) return send(403, { ok: false, error: 'Только владелец может смотреть заявки' });
      return send(200, { ok: true, requests: this.accounts.subRequests(), pending: this.accounts.subRequestCount('pending') });
    }

    /* ------------------- токены помощника: выдача ---------------------- */

    if (p === '/api/assistant/tokens' && (method === 'GET' || method === 'POST')) {
      if (!staff) return send(403, { ok: false, error: 'Только владелец и администраторы' });
      const me = (this.currentAccount(req) || {}).login || (this.isOwner(req) ? OWNER_LOGIN : '');
      if (method === 'GET') {
        return send(200, {
          ok: true,
          self: me,
          usage: me ? this.assistant.usage(me) : null,
          users: this.assistant.list(),
          freeLimit: 10000,
          maxLimit: 100000,
          grantLimit: 1000000
        });
      }
      const b = (await readBody(req)) || {};
      const rawLogin = String(b.login || '').trim();
      const cleanLogin = normLogin(rawLogin);
      if (rawLogin && !cleanLogin) {
        return send(400, { ok: false, error: 'Ник должен быть латиницей: буквы, цифры и _' });
      }
      const target = cleanLogin || me;
      if (!target) return send(400, { ok: false, error: 'Укажите ник пользователя' });
      if (target === OWNER_LOGIN && !this.isOwner(req)) {
        return send(403, { ok: false, error: 'Менять токены владельца может только владелец' });
      }
      const action = String(b.action || 'set');
      if (!['set', 'add', 'reset'].includes(action)) {
        return send(400, { ok: false, error: 'Неизвестное действие' });
      }
      let usage = null;
      if (action === 'add') {
        const delta = Math.round(Number(b.delta ?? b.amount));
        if (!Number.isFinite(delta) || !delta) return send(400, { ok: false, error: 'Укажите количество токенов' });
        usage = this.assistant.addTokens(target, delta);
      } else if (action === 'reset') {
        usage = this.assistant.resetUsed(target);
      } else {
        const limit = Math.round(Number(b.limit ?? b.amount));
        if (!Number.isFinite(limit) || limit < 0) return send(400, { ok: false, error: 'Укажите лимит токенов' });
        usage = this.assistant.setLimitAdmin(target, limit);
      }
      if (!usage) return send(400, { ok: false, error: 'Не удалось изменить токены' });
      return send(200, {
        ok: true,
        login: target,
        self: me,
        usage,
        users: this.assistant.list(),
        freeLimit: 10000,
        maxLimit: 100000,
        grantLimit: 1000000
      });
    }

    /* --------------------------- пользователи --------------------------- */

    if (p === '/api/accounts' && method === 'GET') {
      if (!this.isAdmin(req)) return send(403, { ok: false, error: 'только для администраторов' });
      return send(200, {
        ok: true,
        ownerLogin: OWNER_LOGIN,
        accounts: this.accounts.list(),
        botLock: this.accounts.botLock
      });
    }

    if (p === '/api/accounts/block' && method === 'POST') {
      if (!this.isAdmin(req)) return send(403, { ok: false, error: 'только для администраторов' });
      const b = (await readBody(req)) || {};
      const target = this.accounts.get(b.login);
      if (!target) return send(404, { ok: false, error: 'пользователь не найден' });
      if (!this.canManageTarget(req, target)) {
        return send(403, { ok: false, error: 'нельзя ограничить этого пользователя' });
      }
      const minutes = Number(b.minutes) || 0;
      if (!this.accounts.block(target.login, minutes, (this.currentAccount(req) || {}).login)) {
        return send(400, { ok: false, error: 'не удалось отстранить' });
      }
      return send(200, { ok: true, accounts: this.accounts.list() });
    }

    if (p === '/api/accounts/unblock' && method === 'POST') {
      if (!this.isAdmin(req)) return send(403, { ok: false, error: 'только для администраторов' });
      const b = (await readBody(req)) || {};
      const target = this.accounts.get(b.login);
      if (!target) return send(404, { ok: false, error: 'пользователь не найден' });
      if (!this.canManageTarget(req, target)) {
        return send(403, { ok: false, error: 'нельзя изменить этого пользователя' });
      }
      this.accounts.unblock(target.login);
      return send(200, { ok: true, accounts: this.accounts.list() });
    }

    if (p === '/api/accounts/remove' && method === 'POST') {
      if (!this.isAdmin(req)) return send(403, { ok: false, error: 'только для администраторов' });
      const b = (await readBody(req)) || {};
      const target = this.accounts.get(b.login);
      if (!target) return send(404, { ok: false, error: 'пользователь не найден' });
      if (!this.canManageTarget(req, target)) {
        return send(403, { ok: false, error: 'нельзя удалить этого пользователя' });
      }
      this.accounts.remove(target.login);
      return send(200, { ok: true, accounts: this.accounts.list() });
    }

    if (p === '/api/accounts/role' && method === 'POST') {
      if (!this.isAdmin(req)) return send(403, { ok: false, error: 'только для администраторов' });
      const b = (await readBody(req)) || {};
      const target = this.accounts.get(b.login);
      if (!target) return send(404, { ok: false, error: 'пользователь не найден' });
      const role = b.role === 'admin' ? 'admin' : 'user';
      // Владельца понизить нельзя, чужих администраторов трогает только владелец.
      if (!this.isOwner(req) && (target.role !== 'user' || role !== 'user')) {
        return send(403, { ok: false, error: 'менять роли администраторов может только владелец' });
      }
      if (!this.accounts.setRole(target.login, role)) {
        return send(400, { ok: false, error: 'не удалось изменить роль' });
      }
      return send(200, { ok: true, accounts: this.accounts.list() });
    }

    if (p === '/api/user-logout' && method === 'POST') {
      this.clearUser(res);
      this.clearOwner(res);
      return send(200, { ok: true });
    }

    /* ----------------------------- поддержка ----------------------------- */

    if (p === '/api/support' && method === 'POST') {
      const account = this.currentAccount(req);
      if (!account) {
        return send(401, { ok: false, error: 'Сначала войдите через Twitch', login: '/auth/start?type=user' });
      }
      const b = (await readBody(req)) || {};
      const category = ['problem', 'idea', 'partner'].includes(b.category) ? b.category : '';
      if (!category) return send(400, { ok: false, error: 'выберите тему обращения' });
      const ticket = this.accounts.addTicket({
        category,
        text: b.text,
        login: account.login,
        displayName: account.displayName,
        avatar: account.avatar
      });
      if (!ticket) return send(400, { ok: false, error: 'опишите обращение хотя бы парой слов' });
      return send(200, { ok: true, ticket });
    }

    if (p === '/api/support' && method === 'GET') {
      if (!this.isAdmin(req)) return send(403, { ok: false, error: 'только для администраторов' });
      return send(200, {
        ok: true,
        tickets: this.accounts.tickets(),
        newCount: this.accounts.newTicketCount()
      });
    }

    if (p === '/api/support/resolve' && method === 'POST') {
      if (!this.isAdmin(req)) return send(403, { ok: false, error: 'только для администраторов' });
      const b = (await readBody(req)) || {};
      if (!this.accounts.resolveTicket(String(b.id || ''), (this.currentAccount(req) || {}).login)) {
        return send(404, { ok: false, error: 'обращение не найдено' });
      }
      return send(200, {
        ok: true,
        tickets: this.accounts.tickets(),
        newCount: this.accounts.newTicketCount()
      });
    }

    /* ------------------------------- замок ------------------------------- */

    if (p === '/api/botlock' && method === 'POST') {
      if (!this.isAdmin(req)) return send(403, { ok: false, error: 'только для администраторов' });
      const b = (await readBody(req)) || {};
      if (b.action === 'enable') {
        if (!this.accounts.setPin(b.pin)) {
          return send(400, { ok: false, error: 'PIN должен быть от 4 до 32 символов' });
        }
        this.grantBotUnlock(res);
        return send(200, { ok: true, botLock: this.accounts.botLock, unlocked: true });
      }
      if (b.action === 'disable') {
        if (!this.accounts.disablePin(b.pin)) {
          return send(403, { ok: false, error: 'неверный PIN' });
        }
        this.clearBotUnlock(res);
        return send(200, { ok: true, botLock: this.accounts.botLock, unlocked: true });
      }
      return send(400, { ok: false, error: 'неизвестное действие' });
    }

    if (p === '/api/botlock/unlock' && method === 'POST') {
      if (!this.isAdmin(req)) return send(403, { ok: false, error: 'только для администраторов' });
      const b = (await readBody(req)) || {};
      if (!this.accounts.botLock.enabled) {
        this.grantBotUnlock(res);
        return send(200, { ok: true, unlocked: true, botLock: this.accounts.botLock });
      }
      if (!this.accounts.verifyPin(b.pin)) {
        return send(403, { ok: false, error: 'неверный PIN' });
      }
      this.grantBotUnlock(res);
      return send(200, { ok: true, unlocked: true, botLock: this.accounts.botLock });
    }

    if (p === '/api/settings' && method === 'POST') {
      const body = (await readBody(req)) || {};
      const owner = this.isOwner(req);
      // Имя бота — не настройка канала: менять его может только владелец.
      // Остальные настройки модерации сохраняются как обычно.
      if (body && body.botName !== undefined) {
        if (owner) {
          body.botName = String(body.botName || '').trim().slice(0, 30) || 'Boombot';
        } else {
          delete body.botName;
        }
      }
      if (body && body.audience !== undefined) {
        const existingFx = normalizeAudience(s.data.settings.audience).effect;
        const incoming = normalizeAudience(body.audience);
        const mergeLib = (oldList, newList, selectedUrl, kind) => {
          const out = [];
          const seen = new Set();
          const push = item => {
            if (!item || !item.url || seen.has(item.url)) return;
            seen.add(item.url);
            out.push({
              url: item.url,
              name: String(item.name || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 180),
              at: Math.max(0, Number(item.at) || 0)
            });
          };
          for (const item of (Array.isArray(oldList) ? oldList : [])) push(item);
          for (const item of (Array.isArray(newList) ? newList : [])) push(item);
          if (selectedUrl && !seen.has(selectedUrl)) {
            const isPhoto = /\.(?:png|jpe?g|webp|gif)$/i.test(selectedUrl);
            const isAudio = /\.mp3$/i.test(selectedUrl);
            if ((kind === 'photo' && isPhoto) || (kind === 'audio' && isAudio)) {
              const m = /^\/media\/[a-f0-9]{64}\/([a-z0-9_-]+\.(?:png|jpe?g|webp|gif|mp3))$/i.exec(selectedUrl);
              push({ url: selectedUrl, name: m ? m[1] : '', at: Date.now() });
            }
          }
          return out.slice(0, 100);
        };
        incoming.effect.photoLibrary = mergeLib(existingFx.photoLibrary, incoming.effect.photoLibrary, incoming.effect.photoUrl, 'photo');
        incoming.effect.audioLibrary = mergeLib(existingFx.audioLibrary, incoming.effect.audioLibrary, incoming.effect.audioUrl, 'audio');
        body.audience = incoming;
      }
      // Частичная отправка вложенных объектов не должна стирать соседние ключи.
      s.data.settings = mergePlain(s.data.settings, body || {});
      s.save();
      return send(200, { ok: true, settings: s.data.settings, owner });
    }

    // Персональная ссылка на оверлей: подпись без секретов, действует после перезапуска.
    if (p === '/api/audience/overlay' && method === 'GET') {
      const token = this.overlayToken(activeChannel);
      return send(200, { ok: true, token, urlPath: '/overlay.html?key=' + token });
    }

    // OBS опрашивает этот метод без cookie — ссылка-подпись сама авторизует набор.
    if (p === '/api/overlay/poll' && method === 'GET') {
      const key = this.overlayKey(u.searchParams.get('key'));
      if (!key) return send(403, { ok: false, error: 'неверная ссылка для OBS' });
      const after = Number(u.searchParams.get('after')) || 0;
      const st = this.overlayEvents.get(key) || { id: 0, events: [] };
      const raw = (this.store.channels[key] || {}).settings || {};
      return send(200, {
        ok: true,
        id: st.id,
        events: st.events.filter(e => e.id > after),
        effect: normalizeAudience(raw.audience).effect
      });
    }

    // Загрузка фото или mp3 в личный набор. Всё хранится локально в data/uploads.
    if (p === '/api/audience/upload' && method === 'POST') {
      const body = (await readBody(req, 16 * 1024 * 1024)) || {};
      const kind = body.kind === 'photo' || body.kind === 'audio' ? body.kind : '';
      if (!kind) return send(400, { ok: false, error: 'неизвестный тип файла' });
      const name = String(body.name || '').slice(0, 180);
      const ext = path.extname(name).toLowerCase().slice(1);
      const mime = String(body.mime || '').toLowerCase().split(';')[0];
      const allowed = kind === 'photo'
        ? { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }
        : { mp3: 'audio/mpeg' };
      if (!allowed[ext]) {
        return send(400, { ok: false, error: kind === 'photo' ? 'можно загрузить только фото (PNG, JPG, WEBP, GIF)' : 'можно загрузить только MP3' });
      }
      if (mime && mime !== allowed[ext] && !(kind === 'audio' && (mime === 'audio/mp3' || mime === 'application/octet-stream'))) {
        return send(400, { ok: false, error: 'неподдерживаемый формат файла' });
      }
      let buf = null;
      try {
        const raw = String(body.data || '');
        const comma = raw.indexOf(',');
        const b64 = comma >= 0 && raw.slice(0, 5).toLowerCase() === 'data:' ? raw.slice(comma + 1) : raw;
        buf = Buffer.from(b64, 'base64');
      } catch (_) {}
      const max = kind === 'photo' ? 8 * 1024 * 1024 : 10 * 1024 * 1024;
      if (!buf || !buf.length || buf.length > max) {
        return send(400, { ok: false, error: 'файл пустой или слишком большой' });
      }
      if (!looksLikeMedia(buf, ext)) {
        return send(400, { ok: false, error: kind === 'photo' ? 'это не изображение' : 'это не mp3' });
      }
      const dir = path.join(this.uploadDir, activeChannel || 'local');
      try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { return send(500, { ok: false, error: 'не удалось создать папку загрузок' }); }
      const file = crypto.randomUUID().replace(/-/g, '') + '.' + ext;
      try { fs.writeFileSync(path.join(dir, file), buf); }
      catch (e) { return send(500, { ok: false, error: 'не удалось сохранить файл' }); }

      const url = this.mediaUrl(activeChannel, file);
      const audience = normalizeAudience(s.data.settings.audience);
      const libKey = kind === 'photo' ? 'photoLibrary' : 'audioLibrary';
      const urlKey = kind === 'photo' ? 'photoUrl' : 'audioUrl';
      const library = Array.isArray(audience.effect[libKey]) ? audience.effect[libKey].slice() : [];
      const item = { url, name: name || file, at: Date.now() };
      const idx = library.findIndex(x => x && x.url === url);
      if (idx >= 0) library[idx] = Object.assign({}, library[idx], item);
      else library.unshift(item);
      audience.effect[libKey] = library.slice(0, 100);
      audience.effect[urlKey] = url;
      s.data.settings.audience = normalizeAudience(audience);
      s.save();

      return send(200, {
        ok: true,
        kind,
        name: item.name,
        size: buf.length,
        url,
        audience: s.data.settings.audience
      });
    }

    // Проверка эффекта без ожидания нового фолловера: только свой оверлей.
    if (p === '/api/audience/effect/test' && method === 'POST') {
      const fx = normalizeAudience(s.data.settings.audience).effect;
      if (!fx.enabled || (!fx.photoUrl && !fx.audioUrl)) {
        return send(400, { ok: false, error: 'включите эффект, загрузите фото или mp3 и сохраните настройки' });
      }
      this.pushOverlayEvent(activeChannel, { user: 'проверка', kind: 'join' });
      return send(200, { ok: true });
    }

    if (p === '/api/config' && method === 'POST') {
      const body = (await readBody(req)) || {};
      const cfg = this.config.get();
      const owner = this.isOwner(req);
      // Первый запуск: пока не заданы Client ID/Secret (или владелец ещё
      // ни разу не входил), их нужно вписать до входа владельца.
      // Всё остальное — только для miseven15.
      const bootstrap = !cfg.clientId || !cfg.clientSecret || !(cfg.owner && cfg.owner.login);
      const twitchKeys = ['clientId', 'clientSecret', 'redirectUri'];
      const wantsTwitch = twitchKeys.some(k => body[k] !== undefined && String(body[k]).trim() !== '');
      if (body.displayName !== undefined && !owner) {
        return send(403, { ok: false, error: `Имя бота может менять только ${OWNER_LOGIN}` });
      }
      if (body.port !== undefined && !owner) {
        return send(403, { ok: false, error: `Порт панели может менять только ${OWNER_LOGIN}` });
      }
      if (wantsTwitch && !owner && !bootstrap) {
        return send(403, { ok: false, error: `Настройки Twitch-приложения может менять только ${OWNER_LOGIN}` });
      }
      const patch = {};
      for (const k of ['clientId', 'clientSecret', 'channel', 'redirectUri', 'port', 'displayName']) {
        if (body[k] !== undefined) patch[k] = String(body[k]).trim();
      }
      if (patch.displayName !== undefined) {
        patch.displayName = patch.displayName.replace(/[\r\n\t]/g, ' ').slice(0, 32);
      }
      this.config.patch(patch);
      return send(200, { ok: true, config: this.config.publicView(activeChannel), owner });
    }

    if (p === '/api/owner-logout' && method === 'POST') {
      this.clearOwner(res);
      // Меняем секрет: старые cookie владельца перестают работать сразу.
      this.config.patch({ sessionSecret: crypto.randomBytes(32).toString('hex') });
      return send(200, { ok: true });
    }

    if (p === '/api/select-bot' && method === 'POST') {
      if (!this.isOwner(req)) {
        return send(403, { ok: false, error: `Активного бота выбирает только ${OWNER_LOGIN}` });
      }
      const body = await readBody(req).catch(() => ({}));
      if (!this.config.setActiveBot(body.id || body.login)) {
        return send(400, { ok: false, error: 'аккаунт бота не найден' });
      }
      this.core.disconnect();
      let connected = 0;
      try { connected = await this.connectAll(); } catch (_) { connected = 0; }
      return send(200, {
        ok: true,
        connected,
        config: this.config.publicView(activeChannel),
        connection: this.core.status()
      });
    }

    if (p === '/api/connect' && method === 'POST') {
      const r = await this.connectToChat(activeChannel);
      if (!r.ok) return send(r.code === 'NOT_MOD' ? 403 : 400, { ok: false, error: r.error, code: r.code });
      return send(200, { ok: true, connection: this.core.status() });
    }

    if (p === '/api/mod-check' && method === 'GET') {
      const r = await this.checkBotModerator(activeChannel);
      const entry = this.config.getChannel(activeChannel);
      return send(200, {
        ok: true,
        ready: !!(this.config.get().bot.token && entry && entry.token),
        moderator: !!r.moderator,
        channel: activeChannel,
        code: r.code || '',
        error: r.error || ''
      });
    }

    if (p === '/api/disconnect' && method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const key = normChannel(body.channel);
      if (key) this.core.partChannel(key);
      else this.core.disconnect();
      return send(200, { ok: true });
    }

    if (p === '/api/logout' && method === 'POST') {
      const body = (await readBody(req)) || {};
      const type = body.type === 'broadcaster' ? 'broadcaster' : 'bot';
      const key = normChannel(body.channel) || activeChannel;
      if (type === 'bot') {
        if (!this.isOwner(req)) {
          return send(403, { ok: false, error: `Аккаунт бота может отвязать только ${OWNER_LOGIN}` });
        }
        if (!this.botUnlocked(req)) {
          return send(403, { ok: false, error: 'Смена аккаунта бота заблокирована замком — введите PIN', code: 'LOCKED' });
        }
        const botId = String(body.botId || '').trim();
        if (botId) this.config.removeBot(botId);
        else this.config.clearBots();
        if (!this.config.get().bot.token) this.config.patch({ displayName: '' });
        this.core.disconnect();
      } else {
        this.core.partChannel(key);
        this.config.removeChannel(key);
      }
      return send(200, { ok: true, config: this.config.publicView(), channels: this.config.listChannels() });
    }

    /* ----------------------------- команды ----------------------------- */

    if (p === '/api/commands' && method === 'GET') {
      const packCode = s.data.commands.length ? this.ensurePackCode(s) : '';
      return send(200, { ok: true, commands: s.data.commands, packCode, packs: this.packView(req, s) });
    }
    if (p === '/api/commands' && method === 'POST') {
      const b = await readBody(req);
      const trigger = String(b.trigger || '').trim().replace(/^!/, '').toLowerCase();
      if (!trigger) return send(400, { ok: false, error: 'нужен триггер' });
      if (s.command(trigger)) return send(400, { ok: false, error: 'такая команда уже есть' });
      const cmd = {
        id: 'c' + Date.now().toString(36),
        trigger,
        response: String(b.response || '').slice(0, 480),
        level: Number(b.level) || 0,
        cooldown: Math.max(0, Math.min(3600, Number(b.cooldown) || 0)),
        enabled: b.enabled !== false,
        count: 0,
        aliases: Array.isArray(b.aliases) ? b.aliases.filter(Boolean).map(x => String(x).replace(/^!/, '').toLowerCase()) : []
      };
      s.data.commands.push(cmd);
      s.save();
      return send(200, { ok: true, command: cmd });
    }
    const cmdMatch = p.match(/^\/api\/commands\/([\w-]+)$/);
    if (cmdMatch) {
      const cmd = s.data.commands.find(c => c.id === cmdMatch[1]);
      if (!cmd) return send(404, { ok: false, error: 'нет такой команды' });
      if (method === 'PUT') {
        const b = await readBody(req);
        if (b.trigger !== undefined) cmd.trigger = String(b.trigger).replace(/^!/, '').toLowerCase();
        if (b.response !== undefined) cmd.response = String(b.response).slice(0, 480);
        if (b.level !== undefined) cmd.level = Number(b.level) || 0;
        if (b.cooldown !== undefined) cmd.cooldown = Math.max(0, Math.min(3600, Number(b.cooldown) || 0));
        if (b.enabled !== undefined) cmd.enabled = !!b.enabled;
        if (b.aliases !== undefined) cmd.aliases = Array.isArray(b.aliases) ? b.aliases : [];
        s.save();
        return send(200, { ok: true, command: cmd });
      }
      if (method === 'DELETE') {
        s.data.commands = s.data.commands.filter(c => c.id !== cmd.id);
        s.save();
        return send(200, { ok: true });
      }
    }

    /* --------------------------- паки команд --------------------------- */

    if (p === '/api/logs' && method === 'GET') {
      const limit = Math.min(500, Math.max(1, Number(u.searchParams.get('limit')) || 200));
      const logs = (Array.isArray(s.data.activity) ? s.data.activity : []).slice(-limit).reverse();
      return send(200, { ok: true, logs, channel: this.store.active || this.core.channel || '' });
    }

    if (p === '/api/server-logs' && method === 'GET') {
      const limit = Math.min(1000, Math.max(1, Number(u.searchParams.get('limit')) || 400));
      const dataDir = path.dirname(this.config.file || path.join(process.cwd(), 'data', 'config.json'));
      const logPath = path.join(dataDir, 'panel.log');
      let lines = [];
      try {
        const raw = fs.readFileSync(logPath, 'utf8');
        lines = raw.split(/\r?\n/).filter(Boolean).slice(-limit);
      } catch (_) {}
      return send(200, { ok: true, lines, name: 'panel.log' });
    }

    if (p === '/api/command-packs' && method === 'POST') {
      if (!s.data.commands.length) return send(400, { ok: false, error: 'сначала создайте хотя бы одну команду' });
      const b = await readBody(req).catch(() => ({}));
      const name = String(b.name || '').trim().slice(0, 60);
      if (!name) return send(400, { ok: false, error: 'введите название пака' });
      const acc = this.currentAccount(req);
      const viewer = this.viewerLogin(req);
      const pack = {
        id: this.newPackId(),
        name,
        authorLogin: viewer || 'гость',
        authorName: (acc && (acc.displayName || acc.login)) || this.config.get().displayName || viewer || 'Гость',
        channel: this.store.active || this.core.channel || '',
        createdAt: Date.now(),
        commands: this.packSnapshot(s.data.commands)
      };
      this.loadPacks().push(pack);
      this.savePacks();
      return send(200, { ok: true, pack, packs: this.packView(req, s) });
    }

    if (p === '/api/command-packs/apply' && method === 'POST') {
      const b = await readBody(req).catch(() => ({}));
      const id = String(b.id || '').trim();
      if (!/^\d{6}$/.test(id)) return send(400, { ok: false, error: 'ID должен состоять из 6 цифр' });
      let source = this.loadPacks().find(pack => String(pack.id) === id) || null;
      let packName = source ? source.name : '';
      let commands = source ? source.commands : null;
      if (!source) {
        // Живой код канала: сохраняем снимок текущих команд в «Скачанные».
        const srcName = Object.keys(this.store.channels || {}).find(name => String(this.store.channels[name].packCode || '') === id);
        if (srcName) {
          const owner = this.config.getChannel(srcName) || {};
          const srcLogin = String(owner.login || srcName).toLowerCase();
          const snapshot = this.packSnapshot(this.store.channels[srcName].commands || []);
          packName = 'Команды @' + (owner.login || srcName);
          source = {
            id,
            name: packName,
            authorLogin: srcLogin,
            authorName: String(owner.displayName || owner.login || srcName).slice(0, 60),
            channel: srcName,
            createdAt: Date.now(),
            origin: 'live',
            commands: snapshot
          };
          this.loadPacks().push(source);
          this.savePacks();
          commands = source.commands;
        }
      }
      if (!commands) return send(404, { ok: false, code: 'NOT_FOUND', error: 'Пак с таким ID не найден' });

      const existing = new Set(s.data.commands.map(c => String(c.trigger || '').toLowerCase()));
      let added = 0;
      let skipped = 0;
      for (const raw of commands) {
        const trigger = String(raw.trigger || '').replace(/^!/, '').toLowerCase().trim().slice(0, 32);
        const response = String(raw.response || '').slice(0, 480);
        if (!trigger || !response) continue;
        if (existing.has(trigger)) { skipped++; continue; }
        existing.add(trigger);
        s.data.commands.push({
          id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          trigger,
          response,
          level: Math.max(0, Math.min(4, Number(raw.level) || 0)),
          cooldown: Math.max(0, Math.min(3600, Number(raw.cooldown) || 0)),
          enabled: raw.enabled !== false,
          count: 0,
          aliases: Array.isArray(raw.aliases)
            ? raw.aliases.map(a => String(a).replace(/^!/, '').toLowerCase()).filter(Boolean).slice(0, 10)
            : []
        });
        added++;
      }
      if (source && !s.data.downloadedPacks.includes(source.id)) s.data.downloadedPacks.push(source.id);
      s.save();
      const packCode = s.data.commands.length ? this.ensurePackCode(s) : '';
      return send(200, {
        ok: true,
        name: packName,
        added,
        skipped,
        commands: s.data.commands,
        packCode,
        packs: this.packView(req, s)
      });
    }

    const packMatch = p.match(/^\/api\/command-packs\/(\d{6})$/);
    if (packMatch && method === 'DELETE') {
      const pack = this.loadPacks().find(item => String(item.id) === packMatch[1]);
      if (!pack) return send(404, { ok: false, error: 'пак не найден' });
      const viewer = this.viewerLogin(req);
      if (!this.isOwner(req) && String(pack.authorLogin || '') !== viewer) {
        return send(403, { ok: false, error: 'удалять можно только свои паки' });
      }
      this._packs = this.loadPacks().filter(item => String(item.id) !== packMatch[1]);
      this.savePacks();
      s.data.downloadedPacks = (s.data.downloadedPacks || []).filter(id => String(id) !== packMatch[1]);
      s.save();
      return send(200, { ok: true, packs: this.packView(req, s) });
    }

    /* ----------------------------- таймеры ----------------------------- */

    if (p === '/api/timers' && method === 'GET') return send(200, { ok: true, timers: s.data.timers });
    if (p === '/api/timers' && method === 'POST') {
      const b = await readBody(req);
      const t = {
        id: 't' + Date.now().toString(36),
        text: String(b.text || '').slice(0, 480),
        intervalMin: Math.max(1, Math.min(600, Number(b.intervalMin) || 15)),
        minLines: Math.max(0, Math.min(500, Number(b.minLines) || 5)),
        enabled: b.enabled !== false,
        lines: 0,
        lastAt: 0
      };
      if (!t.text) return send(400, { ok: false, error: 'нужен текст' });
      s.data.timers.push(t);
      s.save();
      return send(200, { ok: true, timer: t });
    }
    const timerMatch = p.match(/^\/api\/timers\/([\w-]+)$/);
    if (timerMatch) {
      const t = s.data.timers.find(x => x.id === timerMatch[1]);
      if (!t) return send(404, { ok: false, error: 'нет такого таймера' });
      if (method === 'PUT') {
        const b = await readBody(req);
        if (b.text !== undefined) t.text = String(b.text).slice(0, 480);
        if (b.intervalMin !== undefined) t.intervalMin = Math.max(1, Math.min(600, Number(b.intervalMin) || 15));
        if (b.minLines !== undefined) t.minLines = Math.max(0, Math.min(500, Number(b.minLines) || 0));
        if (b.enabled !== undefined) t.enabled = !!b.enabled;
        s.save();
        return send(200, { ok: true, timer: t });
      }
      if (method === 'DELETE') {
        s.data.timers = s.data.timers.filter(x => x.id !== t.id);
        s.save();
        return send(200, { ok: true });
      }
    }

    /* ------------------------ запрещённые слова ------------------------ */

    if (p === '/api/moderation/words' && method === 'GET') {
      if (!Array.isArray(s.data.settings.moderation.words)) s.data.settings.moderation.words = [];
      return send(200, { ok: true, words: s.data.settings.moderation.words });
    }
    if (p === '/api/moderation/words' && method === 'POST') {
      if (!Array.isArray(s.data.settings.moderation.words)) s.data.settings.moderation.words = [];
      const b = await readBody(req);
      const word = String(b.word || '').trim().slice(0, 60);
      if (!word) return send(400, { ok: false, error: 'нужно слово' });
      const scope = b.scope === 'user' ? 'user' : 'all';
      const user = scope === 'user'
        ? String(b.user || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_]/g, '')
        : '';
      if (scope === 'user' && !user) return send(400, { ok: false, error: 'нужен ник зрителя' });
      const action = b.action === 'ban' ? 'ban' : 'timeout';
      const duration = action === 'timeout'
        ? Math.min(86400, Math.max(30, (Number(b.durationMin) > 0 ? Number(b.durationMin) * 60 : 0) || Number(b.duration) || 300))
        : 0;
      const words = s.data.settings.moderation.words;
      if (words.some(r => r.word.toLowerCase() === word.toLowerCase() && r.scope === scope && String(r.user || '') === user)) {
        return send(400, { ok: false, error: 'такое правило уже есть' });
      }
      const rule = {
        id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        word,
        scope,
        user,
        response: String(b.response || '').trim().slice(0, 300),
        action,
        duration,
        enabled: true
      };
      words.push(rule);
      s.save();
      return send(200, { ok: true, rule, words });
    }
    const wordMatch = p.match(/^\/api\/moderation\/words\/([\w-]+)$/);
    if (wordMatch) {
      if (!Array.isArray(s.data.settings.moderation.words)) s.data.settings.moderation.words = [];
      const words = s.data.settings.moderation.words;
      const rule = words.find(r => r.id === wordMatch[1]);
      if (!rule) return send(404, { ok: false, error: 'нет такого правила' });
      if (method === 'PUT') {
        const b = await readBody(req);
        if (b.enabled !== undefined) rule.enabled = !!b.enabled;
        if (b.response !== undefined) rule.response = String(b.response || '').trim().slice(0, 300);
        if (b.action !== undefined) {
          rule.action = b.action === 'ban' ? 'ban' : 'timeout';
          if (rule.action !== 'timeout') rule.duration = 0;
        }
        if (b.durationMin !== undefined || b.duration !== undefined) {
          if (rule.action === 'timeout') {
            rule.duration = Math.min(86400, Math.max(30, (Number(b.durationMin) > 0 ? Number(b.durationMin) * 60 : 0) || Number(b.duration) || rule.duration || 300));
          }
        }
        s.save();
        return send(200, { ok: true, rule });
      }
      if (method === 'DELETE') {
        s.data.settings.moderation.words = words.filter(r => r.id !== rule.id);
        s.save();
        return send(200, { ok: true });
      }
    }

    /* ------------------------------- люди ------------------------------ */

    if (p === '/api/users' && method === 'GET') {
      const limit = Math.min(200, Number(u.searchParams.get('limit')) || 50);
      const users = Object.entries(s.data.users)
        .map(([login, x]) => ({ login, points: x.points || 0, messages: x.messages || 0, lastSeen: x.lastSeen || 0, strikes: x.strikes || 0 }))
        .sort((a, b) => b.points - a.points)
        .slice(0, limit);
      return send(200, { ok: true, users });
    }
    const userMatch = p.match(/^\/api\/users\/([\w]+)$/);
    if (userMatch && method === 'POST') {
      const b = await readBody(req);
      const login = userMatch[1].toLowerCase();
      const target = s.user(login);
      if (b.points !== undefined) target.points = Math.max(0, Number(b.points) || 0);
      if (b.delta !== undefined) target.points = Math.max(0, (target.points || 0) + Number(b.delta || 0));
      if (b.strikes !== undefined) target.strikes = Math.max(0, Number(b.strikes) || 0);
      s.save();
      return send(200, { ok: true, user: { login, points: target.points, strikes: target.strikes } });
    }

    /* ------------------------------- чат ------------------------------- */

    if (p === '/api/say' && method === 'POST') {
      const b = await readBody(req);
      const text = String(b.text || '').trim();
      if (!text) return send(400, { ok: false, error: 'пусто' });
      this.core.say(text);
      return send(200, { ok: true, sent: this.core.joined.has(this.core.channel) });
    }

    if (p === '/api/test' && method === 'POST') {
      const b = await readBody(req);
      const result = await this.core.simulate({
        channel: activeChannel,
        login: String(b.login || 'зритель').toLowerCase(),
        display: b.display || b.login || 'Зритель',
        text: String(b.text || ''),
        mod: !!b.mod,
        sub: !!b.sub,
        vip: !!b.vip
      });
      return send(200, { ok: true, result });
    }

    /* ---------------------------- розыгрыш ----------------------------- */

    if (p === '/api/giveaway' && method === 'GET') {
      const live = await this.giveawayLive(s);
      return send(200, Object.assign({ ok: true, giveaway: s.data.giveaway }, live));
    }
    if (p === '/api/giveaway' && method === 'POST') {
      const b = await readBody(req);
      const action = b.action;
      const g = s.data.giveaway;

      if (action === 'start') {
        const started = this.core.giveawayStart({
          keyword: b.keyword, title: b.title, winners: b.winners,
          subOnly: b.subOnly, followerOnly: b.followerOnly, minutes: b.minutes,
          mode: b.mode, rollAction: b.rollAction
        });
        return send(200, { ok: true, giveaway: started });
      }
      if (action === 'stop') {
        g.active = false;
        s.save();
        return send(200, { ok: true, giveaway: g });
      }
      if (action === 'settings') {
        if (b.mode) {
          const next = b.mode === 'roll' ? 'roll' : (b.mode === 'randomizer' ? 'randomizer' : 'wheel');
          if (next !== g.mode) {
            g.mode = next;
            // Держим старую пару mode/rollAction согласованной, иначе после
            // перезапуска «ролл» превратится в рандомайзер.
            g.rollAction = next === 'roll' ? 'word' : 'random';
            // В ролле приём участников не нужен, а рандомайзер работает без него.
            if (next === 'roll') g.active = false;
          }
        }
        if (b.keyword !== undefined) {
          const kw = String(b.keyword || '').trim().slice(0, 40);
          g.keyword = kw || (g.mode === 'roll' ? 'ролл' : (g.keyword || 'участвую'));
        }
        if (b.title !== undefined) g.title = String(b.title || '').trim().slice(0, 80);
        if (b.rollAction) g.rollAction = b.rollAction === 'word' ? 'word' : 'random';
        if (b.speed) g.speed = b.speed === 'fast' ? 'fast' : 'slow';
        s.save();
        return send(200, { ok: true, giveaway: g });
      }
      if (action === 'block' || action === 'unblock') {
        const login = normLogin(b.login);
        if (!login) return send(400, { ok: false, error: 'нужен ник пользователя' });
        const known = (s.data.chat || []).filter(c => c && c.login === login).slice(-1)[0];
        const display = String(b.display || (known && known.display) || login).slice(0, 60);
        if (!Array.isArray(g.blocked)) g.blocked = [];
        if (action === 'block') {
          if (!g.blocked.some(x => x.login === login)) {
            g.blocked.push({ login, display, at: Date.now() });
          }
          g.entries = (g.entries || []).filter(e => e.login !== login);
        } else {
          g.blocked = g.blocked.filter(x => x.login !== login);
        }
        s.save();
        const live = await this.giveawayLive(s);
        return send(200, Object.assign({ ok: true, giveaway: g }, live));
      }
      if (action === 'roll') {
        const r = this.core.giveawayRoll({ mode: b.mode, word: g.keyword });
        if (r.error) return send(400, { ok: false, error: r.error, giveaway: g });
        await this.ensureAvatars([r.winner.login]);
        const winner = Object.assign({}, r.winner, {
          avatar: this.avatarOf(r.winner.login),
          messages: this.winnerMessages(s, r.winner.login, 5)
        });
        const live = await this.giveawayLive(s);
        return send(200, Object.assign({ ok: true, winner, pool: r.pool, prize: r.prize, giveaway: g }, live));
      }
      if (action === 'draw') {
        const r = this.core.giveawayDraw();
        return send(r.error ? 400 : 200, Object.assign({ ok: !r.error }, r, { giveaway: g }));
      }
      if (action === 'pick') {
        const r = this.core.giveawayPick();
        return send(r.error ? 400 : 200, Object.assign({ ok: !r.error }, r, { giveaway: g }));
      }
      if (action === 'reset') {
        Object.assign(g, {
          active: false, keyword: g.mode === 'roll' ? 'ролл' : '', title: '', winners: 1,
          subOnly: false, followerOnly: false,
          entries: [], startedAt: 0, endsAt: 0, finishedAt: 0, lastWinners: [], lastWinner: null
        });
        // История победителей остаётся — её видно под чатом.
        s.save();
        return send(200, { ok: true, giveaway: g });
      }
      return send(400, { ok: false, error: 'неизвестное действие' });
    }

    /* --------------------------- быстрые действия ---------------------- */

    if (p === '/api/quick' && method === 'GET') {
      const c = this.config.get();
      const entry = this.config.getChannel(activeChannel)
        || (activeChannel && activeChannel === normChannel(c.channel) ? c.broadcaster : null);
      const acc = (entry && entry.token) ? entry : (c.broadcaster && c.broadcaster.token ? c.broadcaster : null);
      const broadcasterId = (entry && entry.userId) || (c.broadcaster && c.broadcaster.userId) || '';
      const moderatorId = (acc && acc.userId) || '';
      const q = s.data.quick || { users: {}, updatedAt: 0 };
      let followers = [];
      let total = 0;
      let error = '';

      if (broadcasterId && this.api && this.api.getFollowers) {
        try {
          const r = await this.api.getFollowers(broadcasterId, '', activeChannel);
          followers = Array.isArray(r && r.data) ? r.data : [];
          total = Number(r && r.total) || followers.length;
        } catch (e) { error = e.message; }
      } else {
        error = 'Канал не подключён к Twitch';
      }

      // У владельца и админов кнопки отражают реальное состояние Twitch.
      if (staff && broadcasterId && moderatorId && this.api && followers.length) {
        try {
          const bans = await this.api.getBans(broadcasterId, moderatorId, activeChannel);
          const byId = new Map(bans.map(b => [String(b.user_id || ''), b]));
          followers = followers.map(f => {
            const hit = byId.get(String(f.user_id || ''));
            if (!hit) return Object.assign({}, f, { banned: false, muted: false, until: 0 });
            const until = hit.expires_at ? (Date.parse(hit.expires_at) || 0) : 0;
            return Object.assign({}, f, { banned: !until, muted: !!until, until });
          });
        } catch (e) { error = error || ('бан-лист: ' + e.message); }
      }

      // Локальные пользователи (запреты, личные действия) всегда остаются в списке.
      const seenLogins = new Set(followers.map(f => normLogin(f.user_login)));
      for (const login of Object.keys(q.users || {})) {
        if (seenLogins.has(login)) continue;
        seenLogins.add(login);
        followers.push({
          user_id: '', user_login: login,
          user_name: (q.users[login] && q.users[login].display) || login,
          followed_at: ''
        });
      }

      // Если фолловеров получить не вышло — показываем известных боту зрителей.
      if (!followers.length) {
        for (const msg of (s.data.chat || [])) {
          const login = normLogin(msg.login);
          if (!login || seenLogins.has(login)) continue;
          seenLogins.add(login);
          followers.push({ user_id: '', user_login: login, user_name: msg.display || login, followed_at: '' });
        }
        total = followers.length;
      }

      const list = followers.map(f => {
        const login = normLogin(f.user_login);
        const local = (q.users && q.users[login]) || {};
        return {
          id: String(f.user_id || ''),
          login,
          display: String(f.user_name || local.display || login).slice(0, 60),
          followedAt: String(f.followed_at || ''),
          banned: staff ? !!f.banned : !!local.banned,
          muted: staff ? !!f.muted : !!local.muted,
          until: Number(staff ? (f.until || 0) : (local.until || 0)) || 0,
          commands: Array.isArray(local.commands) ? local.commands : []
        };
      }).filter(u => u.login);

      const restrictions = Object.entries(q.users || {})
        .filter(([, v]) => v && Array.isArray(v.commands) && v.commands.length)
        .map(([login, v]) => ({ login, display: v.display || login, commands: v.commands }));

      return send(200, {
        ok: true,
        followers: list,
        total,
        staff: !!staff,
        live: !error,
        error,
        restrictions,
        commands: (s.data.commands || []).map(cmd => String(cmd.trigger || '').toLowerCase()).filter(Boolean)
      });
    }

    if (p === '/api/quick/action' && method === 'POST') {
      const b = await readBody(req);
      const login = normLogin(b.login);
      const action = String(b.action || '');
      if (!login) return send(400, { ok: false, error: 'нужен ник пользователя' });
      if (!['ban', 'unban', 'mute', 'unmute'].includes(action)) return send(400, { ok: false, error: 'неизвестное действие' });
      const minutes = Math.min(1209600, Math.max(1, Math.round(Number(b.minutes) || 600)));
      const q = s.data.quick || (s.data.quick = { users: {}, updatedAt: 0 });
      if (!q.users || typeof q.users !== 'object') q.users = {};
      const rec = q.users[login] || (q.users[login] = { banned: false, muted: false, until: 0, display: '', commands: [] });
      rec.display = String(b.display || rec.display || login).slice(0, 60);

      let live = false;
      if (staff) {
        const c = this.config.get();
        const entry = this.config.getChannel(activeChannel)
          || (activeChannel && activeChannel === normChannel(c.channel) ? c.broadcaster : null);
        const acc = (entry && entry.token) ? entry : (c.broadcaster && c.broadcaster.token ? c.broadcaster : null);
        const broadcasterId = (entry && entry.userId) || (c.broadcaster && c.broadcaster.userId) || '';
        const moderatorId = (acc && acc.userId) || '';
        let targetId = '';
        try {
          const found = this.api && this.api.getUsers ? await this.api.getUsers([login]) : [];
          targetId = (found && found[0] && found[0].id) || '';
        } catch (_) {}
        if (!broadcasterId || !moderatorId || !targetId) {
          return send(400, { ok: false, error: 'Не удалось определить канал или пользователя Twitch' });
        }
        try {
          const reason = 'Быстрое действие из панели Boombot';
          if (action === 'ban') await this.api.banUser(broadcasterId, moderatorId, targetId, reason, activeChannel);
          else if (action === 'mute') await this.api.timeoutUser(broadcasterId, moderatorId, targetId, minutes, reason, activeChannel);
          else await this.api.unbanUser(broadcasterId, moderatorId, targetId, activeChannel);
          live = true;
        } catch (e) {
          if (action === 'unban' && this.irc && this.irc.connected) {
            this.irc.raw(`PRIVMSG #${activeChannel} :/unban ${login}`);
            live = true;
          } else {
            return send(400, { ok: false, error: e.message });
          }
        }
      }

      rec.banned = action === 'ban';
      rec.muted = action === 'mute';
      rec.until = action === 'mute' ? Date.now() + minutes * 1000 : 0;
      q.updatedAt = Date.now();
      s.save();
      return send(200, { ok: true, login, action, state: rec, live });
    }

    if (p === '/api/quick' && method === 'POST') {
      const b = await readBody(req);
      const incoming = Array.isArray(b.users) ? b.users : [];
      const q = s.data.quick || (s.data.quick = { users: {}, updatedAt: 0 });
      if (!q.users || typeof q.users !== 'object') q.users = {};
      for (const item of incoming) {
        const login = normLogin(item && item.login);
        if (!login) continue;
        const rec = q.users[login] || (q.users[login] = { banned: false, muted: false, until: 0, display: '', commands: [] });
        rec.display = String((item && item.display) || rec.display || login).slice(0, 60);
        rec.commands = Array.isArray(item && item.commands)
          ? [...new Set(item.commands.map(x => String(x || '').trim().replace(/^!/, '').toLowerCase()).filter(Boolean))].slice(0, 50)
          : [];
      }
      q.updatedAt = Date.now();
      s.save();
      return send(200, { ok: true, quick: q });
    }

    /* ------------------------------- опросы ---------------------------- */

    if (p === '/api/poll' && method === 'GET') return send(200, { ok: true, poll: s.data.poll });
    if (p === '/api/poll' && method === 'POST') {
      const b = await readBody(req);
      if (b.action === 'start') {
        const r = this.core.pollStart({
          question: b.question,
          options: Array.isArray(b.options) ? b.options : String(b.options || '').split('\n'),
          minutes: b.minutes
        });
        if (r.error) return send(400, { ok: false, error: r.error });
        this.core.pollAnnounce(r.poll);
        return send(200, { ok: true, poll: r.poll });
      }
      if (b.action === 'stop') {
        const r = this.core.pollStop();
        if (r.error) return send(400, { ok: false, error: r.error });
        this.core.say(r.text);
        return send(200, { ok: true, poll: r.poll, result: r.text });
      }
      if (b.action === 'reset') {
        s.data.poll = { active: false, question: '', options: [], voters: {}, startedAt: 0, endsAt: 0, finishedAt: 0, result: '' };
        s.save();
        return send(200, { ok: true, poll: s.data.poll });
      }
      return send(400, { ok: false, error: 'неизвестное действие' });
    }

    return send(404, { ok: false, error: 'нет такого метода API' });
  }
}

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function page(title, text, back, label, extra) {
  const button = label || 'Вернуться в панель';
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escHtml(title)} · Boombot</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin:0; min-height:100vh; display:grid; place-items:center; padding:24px;
      background: radial-gradient(700px 400px at 80% 0%, rgba(77,157,255,.16), transparent 60%), #08090c;
      color:#eef2f7; font:15.5px/1.6 "Inter","Segoe UI",system-ui,sans-serif;
      -webkit-font-smoothing:antialiased; }
    .box { width:100%; max-width:540px; padding:30px 32px; border:1px solid rgba(16,42,82,.12);
      border-radius:20px; background:#10141b; box-shadow:0 24px 60px rgba(0,0,0,.35); border:1px solid rgba(255,255,255,.08); }
    .logo { display:block; width:56px; height:56px; border-radius:16px; margin-bottom:18px; }
    h1 { font-size:23px; line-height:1.25; margin:0 0 10px; letter-spacing:-.02em; }
    p { color:#9aa7b8; margin:0 0 20px; }
    p b { color:#eef2f7; }
    .row { display:flex; flex-wrap:wrap; gap:10px; }
    a { color:#74b4ff; text-decoration:none; }
    .btn { display:inline-flex; align-items:center; justify-content:center; padding:10px 16px;
      border-radius:11px; border:1px solid transparent; font-size:13.5px; font-weight:600;
      background:linear-gradient(180deg,#74b4ff,#4d9dff); color:#071019; }
    .btn:hover { background:linear-gradient(180deg,#8cc1ff,#74b4ff); }
    .btn.ghost { background:#171d27; border-color:rgba(255,255,255,.14); color:#eef2f7; }
    .btn.ghost:hover { background:rgba(77,157,255,.10); border-color:rgba(77,157,255,.4); }
    .cmd { display:inline-block; padding:2px 8px; border-radius:7px; font-family:Consolas,monospace;
      font-size:13px; background:rgba(77,157,255,.10); border:1px solid rgba(77,157,255,.25); color:#9fd0ff; }
  </style></head>
  <body><div class="box">
    <img class="logo" src="/avatar-256.png" alt="">
    <h1>${title}</h1>
    <p>${text}</p>
    <div class="row"><a class="btn" href="${back}">${escHtml(button)}</a>${extra || ''}</div>
  </div></body></html>`;
}

module.exports = { Server, SCOPES };


