'use strict';
/**
 * Boombot — аккаунты панели и обращения в поддержку.
 *
 * Отдельный файл data/accounts.json:
 *   { version: 1, users: { login: {...} }, tickets: [], botLock: {...} }
 * В users попадают все, кто вошёл через Twitch. Роли: user / admin / owner.
 */
const fs = require('fs');
const crypto = require('crypto');

const { normalizeTheme, normalizePresence, addPresence } = require('./profile');

const OWNER_LOGIN = 'miseven15';
const MAX_TICKETS = 500;
const MAX_SUB_REQUESTS = 300;
const MAX_GIFTS = 300;
const SUB_PRICE_RUB = 150;

function normLogin(v) {
  return String(v || '')
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/^https?:\/\/(www\.)?twitch\.tv\//, '')
    .replace(/[^a-z0-9_]/g, '');
}

function now() { return Date.now(); }

function emptyPin() {
  return { enabled: false, salt: '', hash: '', updatedAt: 0 };
}

function emptySubscription() {
  return { active: false, type: '', by: '', at: 0, orderId: '' };
}

function newUserId(existing, preferred) {
  const used = new Set((existing || []).map(v => normalizeUserId(v)).filter(Boolean));
  const pref = normalizeUserId(preferred);
  if (pref && !used.has(pref)) return pref;
  for (let i = 0; i < 10000; i++) {
    const n = String(Math.floor(Math.random() * 100000)).padStart(5, '0');
    if (!used.has(n)) return n;
  }
  for (let n = 0; n <= 99999; n++) {
    const s = String(n).padStart(5, '0');
    if (!used.has(s)) return s;
  }
  return String(Date.now()).slice(-5).padStart(5, '0');
}

function normalizeUserId(v) {
  const raw = String(v || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (/^\d{1,5}$/.test(raw)) return raw.padStart(5, '0');
  // legacy format support
  if (/^MB-[A-F0-9]{8}$/.test(raw)) return raw;
  return '';
}

function defaults() {
  return { version: 2, users: {}, tickets: [], botLock: emptyPin(), subRequests: [], gifts: [] };
}

class Accounts {
  constructor(file) {
    this.file = file;
    this.data = defaults();
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.file)) {
        this.saveNow();
        return;
      }
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = defaults();
      if (raw && typeof raw === 'object') {
        if (raw.users && typeof raw.users === 'object') {
          for (const [login, user] of Object.entries(raw.users)) {
            const key = normLogin(login);
            if (!key || !user) continue;
            this.data.users[key] = this.normalizeUser(key, user);
          }
        }
        if (Array.isArray(raw.tickets)) {
          this.data.tickets = raw.tickets
            .filter(t => t && t.id && t.login)
            .map(t => this.normalizeTicket(t))
            .slice(-MAX_TICKETS);
        }
        this.data.botLock = Object.assign(emptyPin(), raw.botLock || {});
        if (Array.isArray(raw.subRequests)) {
          this.data.subRequests = raw.subRequests
            .filter(r => r && r.id && r.login)
            .map(r => this.normalizeSubRequest(r))
            .slice(-MAX_SUB_REQUESTS);
        }
        if (Array.isArray(raw.gifts)) {
          this.data.gifts = raw.gifts
            .filter(g => g && g.id && g.fromLogin && g.toLogin)
            .map(g => this.normalizeGift(g))
            .slice(-MAX_GIFTS);
        }
      }
      // Владелец всегда существует и всегда owner.
      const owner = this.data.users[OWNER_LOGIN];
      if (owner) owner.role = 'owner';
      this.ensureUserIds();
      this.save();
    } catch (e) {
      const broken = this.file + '.broken-' + now();
      try { fs.copyFileSync(this.file, broken); } catch (_) {}
      this.data = defaults();
      this.saveNow();
      console.error('[accounts] не удалось прочитать базу, создана новая.', e.message);
    }
  }

  normalizeSubscription(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const active = r.active === true;
    const type = ['paid', 'gift', 'grant', 'owner'].includes(r.type) ? r.type : (active ? 'grant' : '');
    return {
      active,
      type,
      by: normLogin(r.by) || '',
      at: Number(r.at) || 0,
      orderId: String(r.orderId || '').slice(0, 80)
    };
  }

  normalizeUser(login, raw) {
    const role = raw.role === 'owner' && login === OWNER_LOGIN
      ? 'owner'
      : (raw.role === 'admin' ? 'admin' : 'user');
    const subscription = this.normalizeSubscription(raw.subscription);
    if (login === OWNER_LOGIN) {
      subscription.active = true;
      subscription.type = 'owner';
      subscription.by = OWNER_LOGIN;
      subscription.at = subscription.at || now();
    }
    return {
      login,
      userId: normalizeUserId(raw.userId) || '',
      displayName: String(raw.displayName || login).slice(0, 60),
      avatar: String(raw.avatar || ''),
      role,
      createdAt: Number(raw.createdAt) || now(),
      lastLogin: Number(raw.lastLogin) || 0,
      blocked: raw.blocked === true || Number(raw.blockedUntil) > now(),
      blockedUntil: Number(raw.blockedUntil) || 0,
      blockedAt: Number(raw.blockedAt) || 0,
      blockedBy: String(raw.blockedBy || ''),
      // Личные настройки и время в панели: доступны только этому аккаунту.
      theme: normalizeTheme(raw.theme),
      panelTime: normalizePresence(raw.panelTime),
      subscription
    };
  }

  normalizeSubRequest(raw) {
    const status = ['pending', 'approved', 'rejected'].includes(raw.status) ? raw.status : 'pending';
    return {
      id: String(raw.id),
      login: normLogin(raw.login) || 'unknown',
      displayName: String(raw.displayName || raw.login || '').slice(0, 60),
      avatar: String(raw.avatar || ''),
      target: raw.target === 'gift' ? 'gift' : 'self',
      toUserId: normalizeUserId(raw.toUserId) || '',
      toLogin: normLogin(raw.toLogin) || '',
      toDisplayName: String(raw.toDisplayName || '').slice(0, 60),
      amount: SUB_PRICE_RUB,
      comment: String(raw.comment || '').slice(0, 120),
      status,
      createdAt: Number(raw.createdAt) || now(),
      reviewedAt: Number(raw.reviewedAt) || 0,
      reviewedBy: normLogin(raw.reviewedBy) || '',
      note: String(raw.note || '').slice(0, 300)
    };
  }

  normalizeGift(raw) {
    const status = ['pending', 'claimed', 'cancelled'].includes(raw.status) ? raw.status : 'pending';
    return {
      id: String(raw.id),
      fromLogin: normLogin(raw.fromLogin) || 'unknown',
      fromDisplayName: String(raw.fromDisplayName || raw.fromLogin || '').slice(0, 60),
      toLogin: normLogin(raw.toLogin) || 'unknown',
      toDisplayName: String(raw.toDisplayName || raw.toLogin || '').slice(0, 60),
      toUserId: normalizeUserId(raw.toUserId) || '',
      orderId: String(raw.orderId || '').slice(0, 80),
      status,
      createdAt: Number(raw.createdAt) || now(),
      claimedAt: Number(raw.claimedAt) || 0
    };
  }

  normalizeTicket(raw) {
    const category = ['problem', 'idea', 'partner'].includes(raw.category) ? raw.category : 'problem';
    return {
      id: String(raw.id),
      login: normLogin(raw.login) || 'unknown',
      displayName: String(raw.displayName || raw.login || '').slice(0, 60),
      avatar: String(raw.avatar || ''),
      category,
      text: String(raw.text || '').slice(0, 2000),
      createdAt: Number(raw.createdAt) || now(),
      status: raw.status === 'resolved' ? 'resolved' : 'new',
      resolvedAt: Number(raw.resolvedAt) || 0,
      resolvedBy: String(raw.resolvedBy || '')
    };
  }

  ensureUserIds() {
    const used = new Set();
    const entries = Object.values(this.data.users);
    for (const u of entries) {
      const id = normalizeUserId(u.userId);
      if (/^\d{5}$/.test(id) && !used.has(id)) {
        u.userId = id;
        used.add(id);
      } else {
        u.userId = '';
      }
    }
    // Owner gets fixed ID 00001 when free.
    const owner = entries.find(u => u.login === OWNER_LOGIN);
    if (owner) {
      if (owner.userId !== '00001') {
        if (!used.has('00001')) {
          if (owner.userId) used.delete(owner.userId);
          owner.userId = '00001';
          used.add('00001');
        } else if (!owner.userId) {
          owner.userId = newUserId(Array.from(used));
          used.add(owner.userId);
        }
      }
    }
    for (const u of entries) {
      if (u.userId) continue;
      const id = newUserId(Array.from(used), u.login === OWNER_LOGIN ? '00001' : '');
      u.userId = id;
      used.add(id);
    }
  }

  userIdFor(login) {
    const u = this.get(login);
    if (!u) return '';
    let id = normalizeUserId(u.userId);
    if (!id) {
      this.ensureUserIds();
      id = normalizeUserId((this.get(u.login) || u).userId);
      this.save();
    }
    return id || '';
  }

  ensureUserId(login) {
    const key = normLogin(login);
    if (!key) return '';
    const u = this.get(key) || this.ensure({ login: key, displayName: key });
    if (!u) return '';
    let id = normalizeUserId(u.userId);
    if (!id) {
      this.ensureUserIds();
      id = normalizeUserId((this.get(key) || u).userId);
      this.save();
    }
    return id || '';
  }

  findByUserId(userId) {
    return this.getByUserId(userId);
  }

  getByUserId(userId) {
    const id = normalizeUserId(userId);
    if (!id) return null;
    return Object.values(this.data.users).find(u => normalizeUserId(u.userId) === id) || null;
  }

  hasSubscription(login) {
    // Подписка отключена: умный помощник и умный ответчик бесплатны для всех.
    return true;
  }

  subscriptionInfo(login) {
    const key = normLogin(login);
    const u = this.get(login);
    const owner = key === OWNER_LOGIN || !!(u && (u.login === OWNER_LOGIN || u.role === 'owner'));
    return {
      active: true,
      type: 'free',
      by: OWNER_LOGIN,
      at: now(),
      orderId: '',
      owner,
      price: 0
    };
  }

  pendingGiftFor(login) {
    const key = normLogin(login);
    const gifts = Array.isArray(this.data.gifts) ? this.data.gifts : [];
    const g = gifts.find(x => x.status === 'pending' && normLogin(x.toLogin) === key);
    if (!g) return null;
    return Object.assign({}, g);
  }

  pendingGiftCount(login) {
    const key = normLogin(login);
    return (this.data.gifts || []).filter(x => x.status === 'pending' && normLogin(x.toLogin) === key).length;
  }

  subRequestCount(status) {
    const list = Array.isArray(this.data.subRequests) ? this.data.subRequests : [];
    if (!status) return list.length;
    return list.filter(r => r.status === status).length;
  }

  save() {
    if (this._timer) return;
    this._timer = setTimeout(() => { this._timer = null; this.saveNow(); }, 250);
    if (this._timer.unref) this._timer.unref();
  }

  saveNow() {
    try {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[accounts] ошибка записи:', e.message);
    }
  }

  /* ------------------------------ аккаунты ------------------------------ */

  get(login) {
    return this.data.users[normLogin(login)] || null;
  }

  list() {
    return Object.values(this.data.users)
      .map(u => Object.assign({}, u, { blocked: this.isBlocked(u) }))
      .sort((a, b) => {
        if (a.role === 'owner' && b.role !== 'owner') return -1;
        if (b.role === 'owner' && a.role !== 'owner') return 1;
        if (a.role === 'admin' && b.role !== 'admin') return -1;
        if (b.role === 'admin' && a.role !== 'admin') return 1;
        return (b.lastLogin || 0) - (a.lastLogin || 0);
      });
  }

  /** Создаёт или обновляет аккаунт после входа через Twitch. */
  ensure(info) {
    const login = normLogin(info && info.login);
    if (!login) return null;
    const prev = this.data.users[login] || null;
    const owner = login === OWNER_LOGIN;
    const prevSub = this.normalizeSubscription(prev ? prev.subscription : null);
    if (owner) {
      prevSub.active = true;
      prevSub.type = 'owner';
      prevSub.by = OWNER_LOGIN;
      prevSub.at = prevSub.at || now();
    }
    const user = {
      login,
      userId: normalizeUserId(prev && prev.userId) || '',
      displayName: String((info && info.displayName) || (prev && prev.displayName) || login).slice(0, 60),
      avatar: String((info && info.avatar) || (prev && prev.avatar) || ''),
      role: owner ? 'owner' : (prev ? prev.role : 'user'),
      createdAt: prev ? prev.createdAt : now(),
      lastLogin: now(),
      blocked: prev ? prev.blocked : false,
      blockedUntil: prev ? prev.blockedUntil : 0,
      blockedAt: prev ? prev.blockedAt : 0,
      blockedBy: prev ? prev.blockedBy : '',
      theme: normalizeTheme(prev ? prev.theme : null),
      panelTime: normalizePresence(prev ? prev.panelTime : null),
      subscription: prevSub
    };
    this.data.users[login] = user;
    if (!user.userId) this.ensureUserIds();
    this.save();
    return user;
  }

  /** Цвет текста и шрифт конкретного пользователя. */
  setTheme(login, raw) {
    const user = this.get(login);
    if (!user) return null;
    user.theme = normalizeTheme(raw);
    this.save();
    return user.theme;
  }

  /** Учёт времени в панели: пульс от вкладки, с ограниченным приростом. */
  addPanelTime(login, payload) {
    const user = this.get(login);
    if (!user) return null;
    user.panelTime = addPresence(user.panelTime, payload, now());
    this.save();
    return user.panelTime;
  }

  setPanelSeconds(login, seconds) {
    const user = this.get(login);
    if (!user) return null;
    const sec = Math.max(0, Math.min(144000, Math.floor(Number(seconds) || 0)));
    user.panelTime = normalizePresence({ ...(user.panelTime || {}), seconds: sec, lastAt: now(), updatedAt: now() });
    this.save();
    return user.panelTime;
  }

  remove(login) {
    const key = normLogin(login);
    if (!key || key === OWNER_LOGIN) return false;
    if (!this.data.users[key]) return false;
    delete this.data.users[key];
    this.data.tickets = this.data.tickets.filter(t => t.login !== key);
    this.save();
    return true;
  }

  setRole(login, role) {
    const key = normLogin(login);
    const user = this.data.users[key];
    if (!user || key === OWNER_LOGIN) return false;
    if (!['user', 'admin'].includes(role)) return false;
    user.role = role;
    this.save();
    return true;
  }

  block(login, minutes, by) {
    const key = normLogin(login);
    const user = this.data.users[key];
    if (!user || key === OWNER_LOGIN || user.role === 'admin') return false;
    const mins = Math.max(0, Math.min(60 * 24 * 365, Number(minutes) || 0));
    user.blocked = true;
    user.blockedUntil = mins ? now() + mins * 60 * 1000 : 0;
    user.blockedAt = now();
    user.blockedBy = normLogin(by) || '';
    this.save();
    return true;
  }

  unblock(login) {
    const key = normLogin(login);
    const user = this.data.users[key];
    if (!user) return false;
    user.blocked = false;
    user.blockedUntil = 0;
    user.blockedAt = 0;
    user.blockedBy = '';
    this.save();
    return true;
  }

  isBlocked(user) {
    if (!user || user.login === OWNER_LOGIN || user.role === 'owner') return false;
    if (user.blocked !== true) return false;
    if (!user.blockedUntil) return true;
    if (user.blockedUntil <= now()) {
      // Срок вышел — снимаем блокировку при следующем обращении.
      user.blocked = false;
      user.blockedUntil = 0;
      this.save();
      return false;
    }
    return true;
  }

  /* --------------------------------- PIN -------------------------------- */

  hashPin(pin, salt) {
    return crypto.scryptSync(String(pin), salt, 32).toString('hex');
  }

  setPin(pin) {
    const clean = String(pin || '').trim();
    if (clean.length < 4 || clean.length > 32) return false;
    const salt = crypto.randomBytes(16).toString('hex');
    this.data.botLock = {
      enabled: true,
      salt,
      hash: this.hashPin(clean, salt),
      updatedAt: now()
    };
    this.save();
    return true;
  }

  verifyPin(pin) {
    const lock = this.data.botLock;
    if (!lock || !lock.enabled || !lock.hash || !lock.salt) return false;
    const clean = String(pin || '').trim();
    if (!clean) return false;
    const want = Buffer.from(lock.hash, 'hex');
    const got = Buffer.from(this.hashPin(clean, lock.salt), 'hex');
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  }

  disablePin(pin) {
    if (this.data.botLock.enabled) {
      if (!this.verifyPin(pin)) return false;
    }
    this.data.botLock = emptyPin();
    this.save();
    return true;
  }

  get botLock() {
    return Object.assign({}, this.data.botLock, {
      enabled: this.data.botLock.enabled === true && !!this.data.botLock.hash
    });
  }

  /* ------------------------------ подписки ------------------------------ */

  subRequests(status) {
    const list = Array.isArray(this.data.subRequests) ? this.data.subRequests.slice() : [];
    const filtered = status ? list.filter(r => r.status === status) : list;
    return filtered.sort((a, b) => b.createdAt - a.createdAt);
  }

  addSubRequest(info) {
    const login = normLogin(info && info.login);
    const user = this.get(login);
    if (!user) return { error: 'NO_USER' };
    const target = info && info.target === 'gift' ? 'gift' : 'self';
    const comment = String(info && info.comment || '').trim().slice(0, 120);
    if (comment.length < 2) return { error: 'BAD_COMMENT' };

    let toUser = user;
    let toUserId = normalizeUserId(user.userId);
    if (target === 'gift') {
      toUserId = normalizeUserId(info && info.toUserId);
      toUser = this.getByUserId(toUserId);
      if (!toUser) return { error: 'TARGET_NOT_FOUND' };
      if (toUser.login === user.login) return { error: 'SELF_GIFT' };
    }

    const existing = (this.data.subRequests || []).find(r => r.status === 'pending' && r.login === login && r.target === target && r.toUserId === toUserId);
    if (existing) return { error: 'PENDING_EXISTS', request: Object.assign({}, existing) };

    const req = {
      id: 'sr' + now().toString(36) + crypto.randomBytes(3).toString('hex'),
      login,
      displayName: String(user.displayName || login).slice(0, 60),
      avatar: String(user.avatar || ''),
      target,
      toUserId,
      toLogin: toUser.login,
      toDisplayName: String(toUser.displayName || toUser.login).slice(0, 60),
      amount: SUB_PRICE_RUB,
      comment,
      status: 'pending',
      createdAt: now(),
      reviewedAt: 0,
      reviewedBy: '',
      note: ''
    };
    this.data.subRequests.push(req);
    if (this.data.subRequests.length > MAX_SUB_REQUESTS) this.data.subRequests = this.data.subRequests.slice(-MAX_SUB_REQUESTS);
    this.save();
    return { ok: true, request: Object.assign({}, req) };
  }

  reviewSubRequest(id, action, by, note) {
    const req = (this.data.subRequests || []).find(r => r.id === String(id || ''));
    if (!req) return { error: 'NOT_FOUND' };
    if (req.status !== 'pending') return { error: 'ALREADY_REVIEWED', request: Object.assign({}, req) };
    const reviewer = normLogin(by) || '';
    req.reviewedAt = now();
    req.reviewedBy = reviewer;
    req.note = String(note || '').slice(0, 300);

    if (action === 'reject') {
      req.status = 'rejected';
      this.save();
      return { ok: true, request: Object.assign({}, req) };
    }

    if (action !== 'approve') return { error: 'BAD_ACTION' };

    if (req.target === 'gift') {
      const toUser = this.get(req.toLogin) || this.getByUserId(req.toUserId);
      if (!toUser) return { error: 'TARGET_NOT_FOUND' };
      const gift = {
        id: 'g' + now().toString(36) + crypto.randomBytes(3).toString('hex'),
        fromLogin: req.login,
        fromDisplayName: String(req.displayName || req.login).slice(0, 60),
        toLogin: toUser.login,
        toDisplayName: String(toUser.displayName || toUser.login).slice(0, 60),
        toUserId: normalizeUserId(toUser.userId),
        orderId: req.id,
        status: 'pending',
        createdAt: now(),
        claimedAt: 0
      };
      this.data.gifts.push(gift);
      if (this.data.gifts.length > MAX_GIFTS) this.data.gifts = this.data.gifts.slice(-MAX_GIFTS);
      req.status = 'approved';
      this.save();
      return { ok: true, request: Object.assign({}, req), gift: Object.assign({}, gift) };
    }

    const user = this.get(req.login);
    if (!user) return { error: 'NO_USER' };
    user.subscription = {
      active: true,
      type: 'paid',
      by: reviewer || 'system',
      at: now(),
      orderId: req.id
    };
    req.status = 'approved';
    this.save();
    return { ok: true, request: Object.assign({}, req), user: Object.assign({}, user) };
  }

  grantSubscription(login, by) {
    const user = this.get(login);
    if (!user) return { error: 'NOT_FOUND' };
    if (user.login === OWNER_LOGIN) return { ok: true, user: Object.assign({}, user) };
    user.subscription = { active: true, type: 'grant', by: normLogin(by) || OWNER_LOGIN, at: now(), orderId: '' };
    this.save();
    return { ok: true, user: Object.assign({}, user) };
  }

  revokeSubscription(login) {
    const key = normLogin(login);
    if (key === OWNER_LOGIN) return { error: 'OWNER' };
    const user = this.get(key);
    if (!user) return { error: 'NOT_FOUND' };
    if (user.role === 'owner') return { error: 'OWNER' };
    user.subscription = emptySubscription();
    this.save();
    return { ok: true, user: Object.assign({}, user) };
  }

  claimGift(login, giftId) {
    const key = normLogin(login);
    const user = this.get(key);
    if (!user) return { error: 'NO_USER' };
    const gift = (this.data.gifts || []).find(g => g.id === String(giftId || '') && normLogin(g.toLogin) === key);
    if (!gift) return { error: 'NOT_FOUND' };
    if (gift.status !== 'pending') return { error: 'ALREADY_CLAIMED', gift: Object.assign({}, gift) };
    gift.status = 'claimed';
    gift.claimedAt = now();
    if (user.login !== OWNER_LOGIN) {
      user.subscription = { active: true, type: 'gift', by: gift.fromLogin, at: now(), orderId: gift.orderId || gift.id };
    }
    this.save();
    return { ok: true, gift: Object.assign({}, gift), user: Object.assign({}, user) };
  }

  /* ------------------------------ поддержка ----------------------------- */

  tickets() {
    return this.data.tickets.slice().sort((a, b) => b.createdAt - a.createdAt);
  }

  addTicket(info) {
    const category = ['problem', 'idea', 'partner'].includes(info.category) ? info.category : 'problem';
    const text = String(info.text || '').trim().slice(0, 2000);
    if (text.length < 3) return null;
    const ticket = {
      id: 't' + now().toString(36) + crypto.randomBytes(3).toString('hex'),
      login: normLogin(info.login) || 'unknown',
      displayName: String(info.displayName || info.login || '').slice(0, 60),
      avatar: String(info.avatar || ''),
      category,
      text,
      createdAt: now(),
      status: 'new',
      resolvedAt: 0,
      resolvedBy: ''
    };
    this.data.tickets.push(ticket);
    if (this.data.tickets.length > MAX_TICKETS) {
      this.data.tickets = this.data.tickets.slice(-MAX_TICKETS);
    }
    this.save();
    return ticket;
  }

  resolveTicket(id, by) {
    const ticket = this.data.tickets.find(t => t.id === id);
    if (!ticket) return false;
    ticket.status = 'resolved';
    ticket.resolvedAt = now();
    ticket.resolvedBy = normLogin(by) || '';
    this.save();
    return true;
  }

  newTicketCount() {
    return this.data.tickets.filter(t => t.status !== 'resolved').length;
  }
}

module.exports = { Accounts, OWNER_LOGIN, normLogin, SUB_PRICE_RUB, normalizeUserId };
