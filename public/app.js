'use strict';
/* Boombot — панель управления. Ванильный JS, без сборки. */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const view = $('#view');
const nav = $('#nav');
const toastEl = $('#toast');

/** OAuth нельзя открывать внутри iframe: Twitch запрещает встраивание.
    Поэтому вход всегда уводит верхнее окно, а не панель-рамку. */
function panelUrl(url) {
  try { return new URL(url, location.origin).href; } catch (_) { return url; }
}

function topGo(url) {
  // Абсолютный адрес панели: если страница открыта внутри iframe на другом
  // домене, относительный /auth/start иначе уедет на чужой сайт.
  const target = panelUrl(url);
  try {
    if (window.top && window.top !== window) {
      window.top.location.href = target;
      return;
    }
  } catch (_) { /* другое происхождение — ниже обычный переход */ }
  location.href = target;
}

const LEVEL_NAMES = ['все', 'подписчики', 'VIP', 'модераторы', 'стример'];

const META = {
  overview: { title: 'Обзор', sub: 'Всё, что происходит в чате — в одном окне' },
  subscription: { title: 'Доступ', sub: 'Умный помощник и умный ответчик доступны бесплатно' },
  assistant: { title: 'Умный помощник', sub: 'AI Технологии Boombot — вопросы, разделы и команды' },
  responder: { title: 'Умный ответчик', sub: 'Misa GPT · Nina GPT · Rosy Nano — три характера в чате' },
  commands: { title: 'Команды', sub: 'Свои команды с переменными, кулдаунами и уровнями доступа' },
  timers: { title: 'Таймеры', sub: 'Автоматические сообщения в чат по времени и активности' },
  moderation: { title: 'Модерация', sub: 'Капс, ссылки, спам и запрещённые слова — бот следит сам' },
  quick: { title: 'Быстрое действие', sub: 'Фолловеры канала, бан и мут по кнопке, запреты на команды' },
  logs: { title: 'Логи', sub: 'Последние действия: команды, нарушения и модерация' },
  points: { title: 'Баллы', sub: 'Баллы за активность, топ зрителей и ручные начисления' },
  giveaway: { title: 'Розыгрыш', sub: 'Кодовое слово, приз, автостоп, колесо фортуны и рулетка' },
  poll: { title: 'Опросы', sub: 'Голосование в чате: вопрос, варианты и живые результаты' },
  audience: { title: 'Отслеживание аудитории', sub: 'Сообщения о новых фолловерах и уходах с канала' },
  settings: { title: 'Настройки', sub: 'Ваш цвет текста, шрифт и статус аккаунта — только для вас' },
  connection: { title: 'Подключение', sub: 'Аккаунты Twitch и каналы, к которым подключён бот' },
  botsettings: { title: 'Настройка бота', sub: 'Имя, аккаунт бота, Twitch-приложение и замок' },
  users: { title: 'Пользователи', sub: 'Все, кто вошёл через Twitch — роли и ограничения' },
  support: { title: 'Поддержка', sub: 'Расскажите о проблеме, идее или сотрудничестве' },
  tickets: { title: 'Проблемы и решения', sub: 'Обращения пользователей: проблемы, идеи и сотрудничество' },
  about: { title: 'О нас', sub: 'Все ссылки проекта MisevenBat в одном месте' },
  creators: { title: 'Создатели', sub: 'Кто придумал и собрал Boombot' }
};

const LINKS = {
  twitch: 'https://twitch.tv/miseven15',
  youtube: 'https://www.youtube.com/@qonemein60',
  tiktok: 'https://tiktok.com/@wyilty015',
  site: 'https://boombot.surge.sh'
};

// Наши проекты. Если адрес сайта другой — поменяй ссылку здесь,
// и она обновится сразу во вкладке «О нас».
const PROJECTS = [
  { name: 'MisevenBat', url: 'https://misevenbat.surge.sh', desc: 'Главный сайт и штаб проекта', tag: 'основной', icon: 'M' },
  { name: 'MisevenHack', url: 'https://misevenhack.netlify.app', desc: 'Полезные инструменты', tag: 'сайт', icon: 'H' },
  { name: 'MisevenFortuns', url: 'https://misevenfortuns.netlify.app', desc: 'Развлечения и удача', tag: 'сайт', icon: 'F' },
  { name: 'MisevenClick', url: 'https://misevenclick.netlify.app', desc: 'Мини-игры и кликер', tag: 'сайт', icon: 'C' }
];

const BUILTINS = [
  ['!commands', 'список доступных команд'],
  ['!points [ник]', 'баллы — свои или другого зрителя'],
  ['!top', 'топ-5 по баллам'],
  ['!daily', 'ежедневный бонус и серия дней'],
  ['!gamble 100', 'ставка баллов: удвоить или потерять'],
  ['!pay ник 100', 'перевести баллы другому зрителю'],
  ['!watchtime [ник]', 'сколько времени зритель провёл в чате'],
  ['!first', 'первый зритель этого стрима'],
  ['!stats', 'статистика канала и чата'],
  ['!give ник 100', 'выдать баллы (модер)'],
  ['!uptime', 'сколько идёт стрим'],
  ['!followage [ник]', 'как давно зритель подписан'],
  ['!accountage [ник]', 'возраст Twitch-аккаунта'],
  ['!title / !game', 'название стрима и категория'],
  ['!8ball вопрос', 'шар предсказаний'],
  ['!roll [2d6]', 'кубики'],
  ['!coinflip', 'орёл или решка'],
  ['!lurk / !unlurk', 'режим зрителя'],
  ['!so ник', 'шаут канала (модер)'],
  ['!poll start Вопрос | Да | Нет', 'опрос в чате (модер), !vote 1 — голос'],
  ['!permit ник 120', 'разрешить зрителю ссылки на время (модер)'],
  ['!clip', 'создать клип стрима (модер)'],
  ['!giveaway start слово 1', 'розыгрыш: старт / stop / draw (модер)'],
  ['!winner', 'последний победитель'],
  ['!timeout ник 600', 'таймаут (модер)'],
  ['!ban ник', 'бан (модер)'],
  ['!ping / !bot', 'проверка связи и информация о боте']
];

/* ------------------------------ состояние ------------------------------ */

let state = null;
let tab = 'overview';
let toastTimer = null;

const CMD = { items: [], loaded: false, editing: null, creating: false, q: '', packCode: '', packs: { viewer: '', mine: [], downloaded: [] }, packsFilter: 'mine', saveOpen: false, applyId: '', confirmOpen: false };
const TIMER = { items: [], loaded: false, editing: null, creating: false };
const USERS = { items: [], loaded: false };
const SUPPORT = { category: '', tickets: [], loaded: false, section: 'problem', newCount: 0 };

/** Состояние умного помощника: история чата, лимит токенов и таймер. */
const AI = {
  messages: [], usage: null, loaded: false, busy: false,
  // Выдача токенов владельцем/админом — отдельный список, грузится по запросу.
  admin: { loaded: false, self: '', users: [], grantLimit: 1000000, pick: '' }
};

/** Состояние вкладки «Умный ответчик» (не путать с «Умным помощником»). */
const RESP = { data: null, models: [], loaded: false, nameLocked: true, busy: false, attention: false };

/** Состояние вкладки «Быстрое действие». */
const QUICK = { data: null, loaded: false, q: '', pick: '', onlyRestricted: false };

/** График трансляции в «Обзоре»: переключатели, период и готовые точки. */
const STREAM = {
  period: '24h',
  data: null,
  show: { joined: true, left: true, peak: false },
  loading: false,
  at: 0
};
const STREAM_PERIODS = [
  { id: '24h', label: '24 часа' },
  { id: '7d', label: '7 дней' },
  { id: '30d', label: '30 дней' }
];
const STATUS_FALLBACK = [
  { level: 1, name: 'новичок', at: 0, color: '#35c46a' },
  { level: 2, name: 'развитый', at: 3600, color: '#26975a' },
  { level: 3, name: 'опытный', at: 18000, color: '#f2c94c' },
  { level: 4, name: 'постоянный пользователь', at: 54000, color: '#ff8a3d' },
  { level: 5, name: 'уважаемый посетитель', at: 144000, color: '#ff5252' }
];
const THEME_SWATCHES = ['#f2f5f8', '#63e6ff', '#4d9dff', '#b5f2c9', '#ffc93e', '#ff8a3d', '#ff6b6b', '#c9a7ff'];
let presenceLast = Date.now();
let lastPollSig = '';
let stateFailCount = 0;
let stateWarned = false;

/** Сбрасывает кэши данных панели. Нужен при выходе из аккаунта и его смене,
    чтобы показатели и списки прошлого пользователя не оставались на экране. */
function resetCaches() {
  CMD.items = [];
  CMD.loaded = false;
  CMD.editing = null;
  CMD.creating = false;
  CMD.q = '';
  CMD.packCode = '';
  CMD.packs = { viewer: '', mine: [], downloaded: [] };
  CMD.packsFilter = 'mine';
  CMD.saveOpen = false;
  CMD.applyId = '';
  CMD.confirmOpen = false;
  TIMER.items = [];
  TIMER.loaded = false;
  TIMER.editing = null;
  TIMER.creating = false;
  USERS.items = [];
  USERS.loaded = false;
  SUPPORT.category = '';
  SUPPORT.tickets = [];
  SUPPORT.loaded = false;
  SUPPORT.newCount = 0;
  LOGS.items = [];
  LOGS.filter = 'all';
  LOGS.loaded = false;
  LOGS.at = 0;
  AI.messages = [];
  AI.usage = null;
  AI.loaded = false;
  AI.busy = false;
  AI.admin = { loaded: false, self: '', users: [], grantLimit: 1000000, pick: '' };
  RESP.data = null;
  RESP.models = [];
  RESP.loaded = false;
  RESP.nameLocked = true;
  RESP.busy = false;
  RESP.attention = false;
  QUICK.data = null;
  QUICK.loaded = false;
  QUICK.q = '';
  QUICK.pick = '';
  QUICK.onlyRestricted = false;
  STREAM.data = null;
  STREAM.at = 0;
  lastPollSig = '';
  presenceLast = Date.now();
}

/* ------------------------------ утилиты ------------------------------- */

function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmt(n) {
  return Number(n || 0).toLocaleString('ru-RU');
}

function fmtTime(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function fmtDur(ms) {
  if (!ms || ms < 1000) return '—';
  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (d) return `${d} д ${h} ч`;
  if (h) return `${h} ч ${m} мин`;
  return `${m} мин`;
}

/** '3.0.0' → '3.0' для аккуратной подписи версии. */
function versionLabel(v) {
  const m = String(v || '').match(/^(\d+)\.(\d+)(?:\.\d+)?(?:-beta\.?\d*)?$/i);
  if (!m) return String(v || '');
  const beta = /-beta/i.test(String(v));
  return `${m[1]}.${m[2]}${beta ? ' beta' : ''}`;
}

const THEME_DEFAULT_COLOR = '#f2f5f8';
const LEGACY_THEME_COLOR = '#14213a';
const THEME_DEFAULT_FONT = '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
const THEME_FONT_PRESETS = [
  { id: 'inter', label: 'Inter — по умолчанию', css: THEME_DEFAULT_FONT },
  { id: 'segoe', label: 'Segoe UI', css: '"Segoe UI", system-ui, sans-serif' },
  { id: 'georgia', label: 'Georgia', css: 'Georgia, "Times New Roman", serif' },
  { id: 'mono', label: 'Моноширинный', css: '"JetBrains Mono", "Cascadia Code", Consolas, monospace' },
  { id: 'arial', label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
  { id: 'comic', label: 'Comic Sans MS', css: '"Comic Sans MS", "Trebuchet MS", sans-serif' }
];

function normalizeThemeClient(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const color = String(r.textColor || '').trim().toLowerCase();
  const textColor = /^#[0-9a-f]{6}$/.test(color) && color !== LEGACY_THEME_COLOR && isReadableOnDark(color)
    ? color : THEME_DEFAULT_COLOR;
  let fontFamily = String(r.fontFamily || '').trim().replace(/\s+/g, ' ');
  if (!fontFamily || fontFamily.length > 120 || !/^[A-Za-z0-9 ,'"_\-]+$/.test(fontFamily)) {
    fontFamily = THEME_DEFAULT_FONT;
  }
  return { textColor, fontFamily };
}

function isReadableOnDark(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b >= 105;
}

function applyTheme(raw) {
  const t = normalizeThemeClient(raw || (state && state.theme));
  document.documentElement.style.setProperty('--text', t.textColor);
  document.documentElement.style.setProperty('--font', t.fontFamily);
  document.body.style.color = t.textColor;
  document.body.style.fontFamily = t.fontFamily;
  return t;
}

function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (!h && !m) return s + ' сек';
  if (!h) return m + ' мин';
  if (!m) return h + ' ч';
  return h + ' ч ' + m + ' мин';
}

function statusInfoClient(sec) {
  const levels = (state && state.statusLevels) || STATUS_FALLBACK;
  const max = Math.max(1, Number(state && state.statusMaxSeconds) || levels[levels.length - 1].at || 144000);
  const total = Math.max(0, Math.min(max, Math.floor(Number(sec) || 0)));
  let idx = 0;
  for (let i = 1; i < levels.length; i++) if (total >= levels[i].at) idx = i;
  const cur = levels[idx] || levels[0];
  const next = levels[idx + 1] || null;
  return {
    seconds: total,
    level: cur.level || idx + 1,
    name: cur.name || '',
    color: cur.color || '#35c46a',
    percent: Math.round(total / max * 100),
    levelPercent: next ? Math.round((total - cur.at) / Math.max(1, next.at - cur.at) * 100) : 100,
    nextName: next ? next.name : '',
    nextSeconds: next ? Math.max(0, next.at - total) : 0
  };
}

function streamLabel(at, period) {
  const d = new Date(at);
  if (period === '24h') return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (period === '7d') return d.toLocaleDateString('ru-RU', { weekday: 'short', hour: '2-digit' });
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
}

async function loadStreamStats(period, force) {
  const want = period || STREAM.period || '24h';
  STREAM.period = want;
  if (!force && STREAM.data && STREAM.data.period === want && Date.now() - STREAM.at < 15000) {
    renderStreamSummary();
    renderStreamChart();
    return;
  }
  if (STREAM.loading) return;
  STREAM.loading = true;
  try {
    const data = await api('/api/stream/stats?period=' + encodeURIComponent(want));
    if (data && data.ok !== false) {
      STREAM.data = data;
      STREAM.at = Date.now();
    }
  } catch (_) { /* график недоступен — не мешаем обзору */ }
  STREAM.loading = false;
  renderStreamControls();
  renderStreamSummary();
  renderStreamChart();
}

function renderStreamControls() {
  $$('#stream-toggles .stream-chip').forEach(btn => {
    const key = btn.dataset.stream;
    if (!key) return;
    btn.classList.toggle('active', !!STREAM.show[key]);
    btn.setAttribute('aria-pressed', STREAM.show[key] ? 'true' : 'false');
  });
  $$('#stream-periods .period-chip').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.period === STREAM.period);
  });
}

function renderStreamSummary() {
  const box = document.getElementById('stream-summary');
  if (!box) return;
  const totals = (STREAM.data && STREAM.data.totals) || { joined: 0, left: 0, peak: 0 };
  const joinedOn = !!STREAM.show.joined;
  const leftOn = !!STREAM.show.left;
  const peakOn = !!STREAM.show.peak;
  box.innerHTML = [
    `<div class="stream-pill ${joinedOn ? 'on joined' : ''}"><span class="swatch joined"></span><span>Присоединилось</span><b>${fmt(totals.joined)}</b></div>`,
    `<div class="stream-pill ${leftOn ? 'on left' : ''}"><span class="swatch left"></span><span>Ушло</span><b>${fmt(totals.left)}</b></div>`,
    `<div class="stream-pill ${peakOn ? 'on peak' : ''}"><span class="swatch peak"></span><span>Макс активность</span><b>${fmt(totals.peak)}</b></div>`
  ].join('');
}

function renderStreamChart() {
  const chart = document.getElementById('stream-chart');
  const axis = document.getElementById('stream-axis');
  if (!chart) return;
  const points = (STREAM.data && STREAM.data.points) || [];
  if (!points.length) {
    chart.innerHTML = '<div class="stream-empty">Пока нет данных. Бот начнёт собирать статистику автоматически.</div>';
    if (axis) axis.innerHTML = '';
    return;
  }
  const show = STREAM.show;
  const showCount = show.joined || show.left;
  const maxCount = Math.max(1, ...points.map(p => Math.max(show.joined ? p.joined : 0, show.left ? p.left : 0)));
  const maxPeak = Math.max(1, ...points.map(p => show.peak ? p.viewers : 0));
  const w = 900;
  const h = 220;
  const pad = { l: 10, r: 10, t: 12, b: 8 };
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  const step = points.length > 1 ? innerW / (points.length - 1) : innerW;
  const x = i => pad.l + (points.length > 1 ? i * step : innerW / 2);
  const yCount = v => pad.t + innerH - (v / maxCount) * innerH;
  const yPeak = v => pad.t + innerH - (v / maxPeak) * innerH;

  const build = (key, yfn) => points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${yfn(p[key]).toFixed(1)}`).join(' ');
  const area = (key, yfn) => {
    if (!points.length) return '';
    const line = points.map((p, i) => `L${x(i).toFixed(1)},${yfn(p[key]).toFixed(1)}`).join(' ');
    return `M${x(0).toFixed(1)},${(pad.t + innerH).toFixed(1)} ${line.slice(1)} L${x(points.length - 1).toFixed(1)},${(pad.t + innerH).toFixed(1)} Z`;
  };

  let parts = '';
  if (show.joined) {
    parts += `<path class="area joined" d="${area('joined', yCount)}"></path>`;
    parts += `<path class="line joined" d="${build('joined', yCount)}"></path>`;
  }
  if (show.left) {
    parts += `<path class="area left" d="${area('left', yCount)}"></path>`;
    parts += `<path class="line left" d="${build('left', yCount)}"></path>`;
  }
  if (show.peak) {
    parts += `<path class="area peak" d="${area('viewers', yPeak)}"></path>`;
    parts += `<path class="line peak" d="${build('viewers', yPeak)}"></path>`;
  }
  if (!show.joined && !show.left && !show.peak) {
    parts = `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="#98a2b3" font-size="14">Включите хотя бы один показатель кнопками сверху</text>`;
  }

  const grid = [0.25, 0.5, 0.75].map(r => {
    const yy = (pad.t + innerH * (1 - r)).toFixed(1);
    return `<line x1="${pad.l}" y1="${yy}" x2="${w - pad.r}" y2="${yy}" class="grid-line"></line>`;
  }).join('');

  chart.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" class="stream-svg" role="img" aria-label="График активности трансляции">
      ${grid}
      ${parts}
    </svg>`;

  if (axis) {
    const count = Math.min(6, points.length);
    const ticks = [];
    for (let i = 0; i < count; i++) {
      const idx = Math.round(i * (points.length - 1) / Math.max(1, count - 1));
      ticks.push(`<span>${esc(streamLabel(points[idx].at, STREAM.period))}</span>`);
    }
    axis.innerHTML = ticks.join('');
  }
}

function toast(text, kind) {
  toastEl.textContent = text;
  toastEl.className = 'toast show ' + (kind || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.className = 'toast ' + (kind || ''); }, 3200);
}

async function api(path, opts) {
  let url = path;
  // Все запросы панели идут в выбранный канал.
  if (state && state.activeChannel && path.startsWith('/api/') && !/[?&]channel=/.test(path)) {
    url += (path.includes('?') ? '&' : '?') + 'channel=' + encodeURIComponent(state.activeChannel);
  }
  const options = Object.assign({ method: 'GET' }, opts || {});
  // Свой таймаут: зависший запрос не должен блокировать опрос панели.
  const timeout = Number(options.timeout) > 0 ? Number(options.timeout) : 15000;
  delete options.timeout;
  if (options.body && typeof options.body !== 'string') {
    options.headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    options.body = JSON.stringify(options.body);
  }
  let timer = null;
  let ctrl = null;
  if (!options.signal && typeof AbortController !== 'undefined') {
    ctrl = new AbortController();
    options.signal = ctrl.signal;
    timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, timeout);
  }
  try {
    const res = await fetch(url, options);
    let data = null;
    try { data = await res.json(); } catch (_) { /* пусто */ }
    if (!res.ok || (data && data.ok === false)) {
      throw new Error((data && data.error) || `HTTP ${res.status}`);
    }
    return data || {};
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('сервер не отвечает, попробуйте ещё раз');
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withBusy(btn, fn) {
  if (btn && btn.disabled) return;
  if (btn) { btn.disabled = true; btn.dataset.label = btn.textContent; }
  try {
    return await fn();
  } finally {
    if (btn) { btn.disabled = false; }
  }
}

function dotClass() {
  if (!state) return 'warn';
  if (state.connection && state.connection.connected) return 'on';
  if (state.connection && state.connection.authError) return 'off';
  return 'warn';
}

function levelOptions(selected) {
  return LEVEL_NAMES.map((name, i) => `<option value="${i}"${Number(selected) === i ? ' selected' : ''}>${name}</option>`).join('');
}

function pluralRu(n, one, few, many) {
  const v = Math.abs(Math.floor(n)) % 100;
  const last = v % 10;
  if (v > 10 && v < 20) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

function humanMinutes(total) {
  const n = Math.max(1, Math.round(Number(total) || 1));
  const days = Math.floor(n / 1440);
  const hours = Math.floor((n % 1440) / 60);
  const mins = n % 60;
  const parts = [];
  if (days) parts.push(days + ' ' + pluralRu(days, 'день', 'дня', 'дней'));
  if (hours) parts.push(hours + ' ' + pluralRu(hours, 'час', 'часа', 'часов'));
  if (mins || !parts.length) parts.push(mins + ' ' + pluralRu(mins, 'минута', 'минуты', 'минут'));
  return parts.join(' ');
}

function sw(name, on, label) {
  return `<label class="switch"><input type="checkbox" name="${name}"${on ? ' checked' : ''}><span class="switch-track"></span>${label ? `<span class="switch-label">${esc(label)}</span>` : ''}</label>`;
}

function empty(text) { return `<div class="empty">${text}</div>`; }

/** Владелец панели — только аккаунт miseven15 после входа через Twitch. */
function isOwner() { return !!(state && state.owner); }

/** Администратор — владелец или назначенный пользователь. */
function isAdmin() { return !!(state && (state.admin || state.owner)); }

/** Есть ли вообще вход в панель (владелец или Twitch-аккаунт). */
function isAuthed() {
  return !!(state && (state.authed || state.owner || state.admin || state.viewer));
}

/** Панель настроена, но человек ещё не вошёл — показываем экран входа. */
function needsLogin() {
  return !!(state && state.setup === false && !isAuthed());
}

/** Обычный зритель без прав администратора. */
function isViewerOnly() {
  return !!(state && isAuthed() && !isAdmin() && state.setup === false);
}

// Вошедший зритель видит те же рабочие разделы, что и владелец, но настраивает
// свой личный набор: пока он ничего не заполнил, списки пусты.
const VIEWER_READ_TABS = new Set();
const VIEWER_TABS = new Set([
  'overview', 'commands', 'timers', 'moderation', 'quick', 'logs',
  'points', 'giveaway', 'poll', 'audience', 'settings',
  'subscription', 'assistant', 'responder', 'support', 'about', 'creators'
]);

/** Первый запуск: пока Twitch-приложение не заполнено или владелец ещё ни разу не входил,
    вкладку настроек должен видеть каждый — иначе некому вписать Client ID. */
function needsBootstrap() {
  const c = (state && state.config) || {};
  return !state.ownerLinked || !c.clientIdSet || !c.clientSecretSet;
}

/** Можно ли открыть вкладку «Настройка бота». */
function canOpenBotSettings() {
  return isOwner() || needsBootstrap();
}

function viewer() { return (state && state.viewer) || null; }

function roleName(role) {
  if (role === 'owner') return 'владелец';
  if (role === 'admin') return 'администратор';
  return 'пользователь';
}

function avatarHtml(user, cls) {
  const name = (user && (user.displayName || user.login)) || '?';
  const src = user && user.avatar;
  return src
    ? `<img class="${cls || 'avatar-img'}" src="${esc(src)}" alt="" loading="lazy">`
    : `<span class="${cls || 'avatar-img'} avatar-empty">${esc(String(name).slice(0, 1).toUpperCase())}</span>`;
}

/* ------------------------------- окна -------------------------------- */

function closeModal() {
  const back = $('.modal-backdrop');
  if (back) back.remove();
}

function openModal(html, opts) {
  closeModal();
  const back = document.createElement('div');
  back.className = 'modal-backdrop';
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(back);
  const box = back.querySelector('.modal');
  if (!opts || opts.dismiss !== false) {
    back.addEventListener('click', e => { if (e.target === back) closeModal(); });
  }
  const first = box.querySelector('input, textarea, select, button');
  if (first) setTimeout(() => first.focus(), 30);
  return { back, box, close: closeModal };
}

function askConfirm(title, text, okLabel) {
  return new Promise(resolve => {
    const m = openModal(`
      <h3>${esc(title)}</h3>
      <p class="modal-text">${text || ''}</p>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-modal="no">Нет</button>
        <button class="btn btn-primary" data-modal="yes">${esc(okLabel || 'Да')}</button>
      </div>`);
    const done = value => { m.close(); resolve(value); };
    m.box.querySelector('[data-modal="no"]').addEventListener('click', () => done(false));
    m.box.querySelector('[data-modal="yes"]').addEventListener('click', () => done(true));
  });
}

function askBlockDuration(login) {
  return new Promise(resolve => {
    const m = openModal(`
      <h3>Отстранить @${esc(login)}?</h3>
      <p class="modal-text">На сколько времени ограничить доступ к боту? Пока ограничение действует, пользователь увидит сообщение, когда сможет вернуться.</p>
      <div class="duration-grid">
        <button class="btn btn-mini" data-min="15">15 минут</button>
        <button class="btn btn-mini" data-min="60">1 час</button>
        <button class="btn btn-mini" data-min="1440">24 часа</button>
        <button class="btn btn-mini" data-min="10080">7 дней</button>
        <button class="btn btn-mini btn-danger" data-min="0">Навсегда</button>
      </div>
      <div class="field" style="margin-top:14px">
        <label>Своё время в минутах</label>
        <input class="input" type="number" min="0" max="525600" id="block-custom" placeholder="например 120">
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-modal="no">Отмена</button>
        <button class="btn btn-danger" data-modal="custom">Отстранить</button>
      </div>`);
    const done = value => { m.close(); resolve(value); };
    m.box.querySelector('[data-modal="no"]').addEventListener('click', () => done(null));
    m.box.querySelectorAll('[data-min]').forEach(btn => btn.addEventListener('click', () => done(Number(btn.dataset.min))));
    m.box.querySelector('[data-modal="custom"]').addEventListener('click', () => {
      const v = Number(m.box.querySelector('#block-custom').value);
      if (!Number.isFinite(v) || v < 0) return toast('Укажите количество минут', 'err');
      done(Math.floor(v));
    });
  });
}

/** Подтверждение политики Twitch перед включением мата для Rosy. */
function askTwitchPolicy() {
  return new Promise(resolve => {
    const m = openModal(`
      <h3>Политика Twitch и ненормативная лексика</h3>
      <p class="modal-text">
        Ты включаешь для Rosy мат и нецензурную брань. Такие сообщения могут нарушать
        <a href="https://www.twitch.tv/p/legal/community-guidelines/" target="_blank" rel="noopener noreferrer">правила сообщества Twitch</a>
        и привести к предупреждению, таймауту или бану аккаунта.
      </p>
      <div class="callout warn">
        Нажимая «Принимаю», ты подтверждаешь, что ознакомлен(а) с политикой Twitch, понимаешь риски
        и берёшь ответственность за включённый режим на себя. Вопросы по этому режиму не адресуются Boombot.
        Режим относится только к Rosy — Misa и Nina остаются без мата.
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-modal="no">Отмена</button>
        <button class="btn btn-danger" data-modal="yes">Принимаю и включаю</button>
      </div>`, { dismiss: false });

    const done = value => {
      document.removeEventListener('keydown', onKey, true);
      m.back.removeEventListener('click', onBack);
      m.close();
      resolve(value);
    };
    const onKey = e => { if (e.key === 'Escape') done(false); };
    const onBack = e => { if (e.target === m.back) done(false); };
    document.addEventListener('keydown', onKey, true);
    m.back.addEventListener('click', onBack);
    m.box.querySelector('[data-modal="no"]').addEventListener('click', () => done(false));
    m.box.querySelector('[data-modal="yes"]').addEventListener('click', () => done(true));
  });
}

/** Окно мута: два ползунка — минуты и дни, максимум 14 дней по правилам Twitch. */
function askMuteDuration(login) {
  return new Promise(resolve => {
    const MAX_MIN = 20160; // 14 суток — предел Helix /moderation/bans
    const m = openModal(`
      <h3>Мут для @${esc(login)}</h3>
      <p class="modal-text">Выбери длительность: минуты и дни складываются. Минимум 1 минута, максимум 14 дней.</p>
      <div class="mute-sliders">
        <div class="resp-row">
          <div class="resp-row-top">
            <div class="resp-row-title">Минуты</div>
            <span class="resp-value" id="mute-min-value">10 мин</span>
          </div>
          <input class="slider" type="range" min="0" max="1439" step="1" value="10" id="mute-minutes">
          <div class="slider-scale"><span>0</span><span>1439</span></div>
        </div>
        <div class="resp-row">
          <div class="resp-row-top">
            <div class="resp-row-title">Дни</div>
            <span class="resp-value" id="mute-days-value">0 дн</span>
          </div>
          <input class="slider" type="range" min="0" max="14" step="1" value="0" id="mute-days">
          <div class="slider-scale"><span>0</span><span>14</span></div>
        </div>
      </div>
      <div class="callout info mute-summary" id="mute-summary">Итого: 10 минут</div>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-modal="no">Отмена</button>
        <button class="btn btn-primary" data-modal="yes">Замутить</button>
      </div>`, { dismiss: false });

    const minSlider = m.box.querySelector('#mute-minutes');
    const daySlider = m.box.querySelector('#mute-days');
    const minLabel = m.box.querySelector('#mute-min-value');
    const dayLabel = m.box.querySelector('#mute-days-value');
    const summary = m.box.querySelector('#mute-summary');

    const read = () => {
      let days = Math.min(14, Math.max(0, Number(daySlider.value) || 0));
      const maxMinutes = Math.min(1439, MAX_MIN - days * 1440);
      let mins = Math.min(maxMinutes, Math.max(0, Number(minSlider.value) || 0));
      minSlider.max = String(maxMinutes);
      if (days === 0 && mins === 0) mins = 1;
      minSlider.value = String(mins);
      daySlider.value = String(days);
      const total = days * 1440 + mins;
      minLabel.textContent = mins + ' ' + pluralRu(mins, 'минута', 'минуты', 'минут');
      dayLabel.textContent = days + ' ' + pluralRu(days, 'день', 'дня', 'дней');
      summary.textContent = 'Итого: ' + humanMinutes(total);
      return total;
    };
    minSlider.addEventListener('input', read);
    daySlider.addEventListener('input', read);
    read();

    const done = value => {
      document.removeEventListener('keydown', onKey, true);
      m.back.removeEventListener('click', onBack);
      m.close();
      resolve(value);
    };
    const onKey = e => { if (e.key === 'Escape') done(null); };
    const onBack = e => { if (e.target === m.back) done(null); };
    document.addEventListener('keydown', onKey, true);
    m.back.addEventListener('click', onBack);
    m.box.querySelector('[data-modal="no"]').addEventListener('click', () => done(null));
    m.box.querySelector('[data-modal="yes"]').addEventListener('click', () => done(read()));
  });
}

function askPin(title, text) {
  return new Promise(resolve => {
    const m = openModal(`
      <h3>${esc(title)}</h3>
      <p class="modal-text">${text || ''}</p>
      <div class="field">
        <label>PIN-код</label>
        <input class="input" type="password" id="pin-input" maxlength="32" autocomplete="current-password" placeholder="••••">
      </div>
      <div class="modal-actions">
        <button class="btn btn-ghost" data-modal="no">Отмена</button>
        <button class="btn btn-primary" data-modal="yes">Подтвердить</button>
      </div>`);
    const input = m.box.querySelector('#pin-input');
    const done = value => { m.close(); resolve(value); };
    m.box.querySelector('[data-modal="no"]').addEventListener('click', () => done(null));
    m.box.querySelector('[data-modal="yes"]').addEventListener('click', () => done(input.value));
    input.addEventListener('keydown', e => { if (e.key === 'Enter') done(input.value); });
  });
}

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

/* ------------------------------ каркас -------------------------------- */

function applyChrome() {
  if (!state) return;
  const conn = state.connection || {};
  const cls = dotClass();
  const active = state.activeChannel || (state.config && state.config.channel) || '';
  const joined = conn.joined || [];
  const inChat = !!active && joined.includes(active);

  const sel = $('#channel-select');
  if (sel) {
    const list = state.channels || [];
    const signature = list.map(x => x.channel + ':' + (x.displayName || x.login || '')).join('|') + '::' + active;
    if (sel.dataset.sig !== signature) {
      sel.dataset.sig = signature;
      sel.innerHTML = list.length
        ? list.map(x => `<option value="${esc(x.channel)}"${x.channel === active ? ' selected' : ''}>${esc(x.displayName || x.login || x.channel)}</option>`).join('')
        : '<option value="">нет каналов</option>';
      sel.disabled = !list.length;
    }
  }

  const pill = $('#conn-pill');
  const label = inChat
    ? `В чате · #${active}`
    : (joined.length
      ? `В чате: ${joined.length} ${joined.length === 1 ? 'канал' : 'канала'}`
      : (conn.authError ? 'Ошибка входа' : 'Не подключён'));
  pill.className = 'conn-pill' + (inChat ? ' on' : '');
  pill.innerHTML = `<span class="dot ${cls}"></span><span>${esc(label)}</span>`;

  const side = inChat
    ? '#' + active + ' · в сети'
    : (joined.length ? `${joined.length} канала в сети` : (conn.authError ? 'нужен вход в Twitch' : 'бот офлайн'));
  $('#side-status').innerHTML = `<span class="dot ${cls}"></span><span class="mini-status-text">${esc(side)}</span>`;
  const meta = META[tab] || META.overview;
  $('#page-title').textContent = meta.title;
  $('#page-sub').textContent = meta.sub;
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));

  // Иконка текущей вкладки рядом с названием — берём её из пункта меню.
  const pageIcon = $('#page-icon');
  if (pageIcon) {
    const sourceTab = META[tab] ? tab : 'overview';
    const source = document.querySelector(`.nav-item[data-tab="${sourceTab}"] svg`);
    pageIcon.dataset.tab = sourceTab;
    if (source && pageIcon.dataset.icon !== sourceTab) {
      const first = !pageIcon.dataset.icon;
      pageIcon.dataset.icon = sourceTab;
      pageIcon.innerHTML = source.outerHTML;
      if (!first) {
        pageIcon.classList.remove('pulse');
        void pageIcon.offsetWidth;
        pageIcon.classList.add('pulse');
      }
    }
  }

  const admin = isAdmin();
  const owner = isOwner();
  const locked = needsLogin();
  const viewerOnly = isViewerOnly();
  $$('.nav-item').forEach(b => {
    const name = b.dataset.tab;
    if (locked) { b.hidden = true; return; }
    if (viewerOnly) { b.hidden = !VIEWER_TABS.has(name); return; }
    if (b.hasAttribute('data-admin-only')) { b.hidden = !admin; return; }
    if (b.hasAttribute('data-owner-only')) {
      b.hidden = !(owner || (name === 'botsettings' && canOpenBotSettings()));
      return;
    }
    b.hidden = false;
  });
  const pick = $('.channel-pick');
  if (pick) pick.hidden = !admin;
  updateTokenChip();
  const badge = $('#tickets-badge');
  if (badge) {
    const n = Number(state.supportNew) || 0;
    badge.hidden = !admin || !n;
    badge.textContent = n > 99 ? '99+' : String(n);
  }
  const sb = $('#sub-badge');
  if (sb) {
    const n = Number(state.subscriptionNew) || 0;
    sb.hidden = !isOwner() || !n;
    sb.textContent = n > 99 ? '99+' : String(n);
  }
  const topSub = document.getElementById('top-sub-btn');
  if (topSub) { topSub.hidden = !isAuthed(); if (!topSub.dataset.bound) { topSub.dataset.bound='1'; topSub.addEventListener('click', (e)=>{ e.preventDefault(); e.stopPropagation(); openSubModal(); }); } }
  applyUserBox();
  const topLogout = document.getElementById('top-logout');
  if (topLogout) topLogout.hidden = !isAuthed();
}

function applyUserBox() {
  const box = $('#user-box');
  if (!box || !state) return;
  const me = viewer();
  const admin = isAdmin();
  const avatar = $('#user-box-avatar');
  const name = $('#user-box-name');
  const role = $('#user-box-role');
  const badge = $('#user-box-badge');
  const login = $('#user-box-login');
  const connect = $('#user-box-connect');
  const logout = $('#user-box-logout');

  box.classList.toggle('has-user', !!me);
  name.textContent = me ? (me.displayName || me.login) : 'Гость';
  role.textContent = me ? '@' + me.login + ' · ' + roleName(me.role) : 'не авторизован';
  if (me && me.avatar) {
    avatar.src = me.avatar;
    avatar.hidden = false;
  } else {
    avatar.removeAttribute('src');
    avatar.hidden = true;
  }
  badge.hidden = !admin;
  badge.textContent = isOwner() ? 'ВЛАДЕЛЕЦ' : 'АДМИН';
  login.hidden = !!me;
  login.textContent = 'Войти через Twitch';
  login.href = panelUrl('/auth/start?type=user');
  login.target = '_top';
  // Подключать бота может только владелец панели.
  if (connect) connect.hidden = !isOwner();
  logout.hidden = !me;
}

/* ---------------------- токены умного помощника ----------------------- */

const TOKEN_HIDDEN_KEY = 'mb_token_hidden';
let tokenResetSeen = 0;

function tokensHidden() {
  try { return localStorage.getItem(TOKEN_HIDDEN_KEY) === '1'; } catch (_) { return false; }
}

function setTokensHidden(value) {
  try { localStorage.setItem(TOKEN_HIDDEN_KEY, value ? '1' : '0'); } catch (_) {}
}

/** Остаток до обновления токенов в формате ЧЧ:ММ:СС. */
function tokenCountdown(usage) {
  const u = usage || AI.usage;
  if (!u || !u.resetAt) return '--:--:--';
  let total = Math.max(0, Math.floor((u.resetAt - Date.now()) / 1000));
  const h = Math.floor(total / 3600);
  total %= 3600;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
}

function updateTokenChip() {
  const chip = $('#token-chip');
  if (!chip) return;
  const show = !!state && isAuthed() && !needsLogin();
  chip.hidden = !show;
  if (!show) return;
  const u = AI.usage;
  const req = $('#token-chip-requests');
  if (req) {
    req.textContent = u ? `${u.requestsLeft} / ${Math.max(1, Math.round(u.limit / u.cost))}` : '—';
  }
  const bar = $('#token-bar');
  if (bar) bar.style.width = u && u.limit ? Math.max(2, Math.min(100, (u.left / u.limit) * 100)) + '%' : '0%';
  const time = $('#token-time');
  if (time) time.textContent = tokensHidden() ? '••:••:••' : tokenCountdown(u);
  const eye = $('#token-eye');
  if (eye) {
    eye.classList.toggle('off', tokensHidden());
    eye.title = tokensHidden() ? 'Показать таймер' : 'Скрыть таймер';
    eye.setAttribute('aria-label', eye.title);
  }
}

function assistantUsageHtml() {
  const u = AI.usage;
  if (!u) {
    return `<div class="ai-usage-card"><div class="ai-usage-head"><span>Токены сегодня</span><b>загрузка…</b></div></div>`;
  }
  const pct = u.limit ? Math.max(0, Math.min(100, (u.left / u.limit) * 100)) : 0;
  return `
    <div class="ai-usage-card">
      <div class="ai-usage-head">
        <span>Токены сегодня</span>
        <b>${fmt(u.used)} <em>/ ${fmt(u.limit)}</em></b>
      </div>
      <div class="ai-usage-bar"><i style="width:${pct}%"></i></div>
      <div class="ai-usage-meta">
        <span>Осталось запросов: <b>${u.requestsLeft}</b></span>
        <span>Обычный запрос — ${fmt(u.cost)}, длинный (100+ слов) — ${fmt(u.longCost)}</span>
      </div>
      <div class="ai-reset">Обновление через <b id="ai-reset-time">${tokensHidden() ? '••:••:••' : tokenCountdown(u)}</b></div>
    </div>`;
}

function updateAssistantUsage() {
  const box = $('#ai-usage');
  if (box) box.innerHTML = assistantUsageHtml();
}

/* --------------- выдача токенов: владелец и администраторы --------------- */

async function loadAssistantAdmin(force) {
  if (!isAdmin()) { AI.admin.loaded = false; return; }
  if (AI.admin.loaded && !force) return;
  try {
    const r = await api('/api/assistant/tokens');
    AI.admin.self = r.self || '';
    AI.admin.users = Array.isArray(r.users) ? r.users : [];
    AI.admin.grantLimit = Number(r.grantLimit) || 1000000;
    AI.admin.loaded = true;
  } catch (_) {
    AI.admin.loaded = false;
  }
}

function assistantAdminHtml() {
  if (!isAdmin()) return '';
  const a = AI.admin;
  const users = a.users || [];
  const target = a.pick || a.self || '';
  const rows = users.length
    ? users.map(u => `
      <button type="button" class="ai-token-user${a.pick === u.login ? ' active' : ''}" data-act="ai-token-pick" data-login="${esc(u.login)}">
        <b>@${esc(u.login)}</b>
        <span>${fmt(u.used)} / ${fmt(u.limit)} · осталось ${fmt(u.left)}</span>
      </button>`).join('')
    : `<p class="hint">Пока никто не пользовался помощником. Токены можно выдать по нику вручную.</p>`;
  return `
    <div class="ai-admin-card" id="ai-admin">
      <div class="ai-admin-head">
        <div>
          <b>Выдача токенов</b>
          <span>владелец и администраторы · до ${fmt(a.grantLimit)} токенов в день</span>
        </div>
        <button class="btn btn-mini" type="button" data-act="ai-token-refresh"${a.loaded ? '' : ' disabled'}>Обновить</button>
      </div>
      <form class="ai-token-form" data-form="ai-tokens">
        <div class="field">
          <label>Ник на Twitch</label>
          <input class="input" name="login" value="${esc(target)}" placeholder="например: miseven15" maxlength="40" required>
        </div>
        <div class="field">
          <label>Действие</label>
          <select class="input" name="action">
            <option value="set">Выставить лимит</option>
            <option value="add">Добавить / списать</option>
            <option value="reset">Обнулить расход</option>
          </select>
        </div>
        <div class="field">
          <label>Токены</label>
          <input class="input" name="amount" type="number" min="0" step="1000" value="10000">
        </div>
        <button class="btn btn-primary" type="submit">Применить</button>
      </form>
      <p class="hint">«Добавить / списать» прибавляет число к текущему лимиту — для списания введите отрицательное значение. «Обнулить расход» возвращает использованные сегодня токены.</p>
      <div class="ai-token-list">${rows}</div>
    </div>`;
}

function paintAssistantAdmin() {
  const box = $('#ai-admin');
  if (!box) return;
  box.outerHTML = assistantAdminHtml();
}

async function loadAssistant(force) {
  if (!state || !isAuthed()) { AI.usage = null; AI.loaded = false; return; }
  if (AI.loaded && !force) return;
  try {
    const r = await api('/api/assistant');
    AI.usage = r.usage || null;
    AI.loaded = true;
  } catch (_) {
    AI.usage = null;
  }
}

/* ------------------------------ экран входа --------------------------- */

function renderLoginGate() {
  const title = $('#page-title');
  const sub = $('#page-sub');
  if (title) title.textContent = 'Вход';
  if (sub) sub.textContent = 'Войдите через Twitch, чтобы открыть панель';
  view.innerHTML = `
    <div class="login-gate">
      <div class="login-gate-mark" aria-hidden="true">🔒</div>
      <h2>Вход в панель Boombot</h2>
      <p>Панель управления показывает статистику канала, команды и настройки. Чтобы продолжить, войдите через Twitch — после выхода показатели больше не остаются на экране.</p>
      <a class="btn btn-primary" href="${panelUrl('/auth/start?type=user')}" target="_top">Войти через Twitch</a>
      <p class="hint">Данные канала видны только владельцу <b>miseven15</b> и администраторам.</p>
    </div>`;
}

function renderBlocked() {
  const me = viewer();
  view.innerHTML = `
    <div class="blocked-card">
      <div class="blocked-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/></svg>
      </div>
      <h2>Доступ ограничен</h2>
      <p>${esc(state.blockedText || 'Вы сможете пользоваться ботом только после того, как администратор снимет ограничение.')}</p>
      ${me ? `<div class="blocked-who">${avatarHtml(me, 'avatar-img avatar-lg')}<div><b>@${esc(me.login)}</b><span>${esc(me.displayName || me.login)}</span></div></div>` : ''}
      <div class="row-tight" style="justify-content:center;margin-top:18px">
        <button class="btn btn-ghost" data-act="user-logout">Выйти из аккаунта</button>
      </div>
    </div>`;
}

const ADMIN_TABS = new Set(['tickets']);
const OWNER_TABS = new Set(['users', 'botsettings', 'connection']);

async function openTab(next, push) {
  view.classList.remove('view-locked');
  if (next === 'subscription') { return openSubModal(); }
  closeSubModal();
  if (!META[next]) next = 'overview';
  if (needsLogin()) {
    tab = 'login';
    if (push !== false) history.replaceState(null, '', '#login');
    applyChrome();
    return renderLoginGate();
  }
  if (state && state.blocked) {
    tab = 'blocked';
    applyChrome();
    return renderBlocked();
  }
  if (isViewerOnly() && !VIEWER_TABS.has(next)) next = 'assistant';
  if (OWNER_TABS.has(next) && !isOwner()) {
    const allowedSetup = next === 'botsettings' && canOpenBotSettings();
    if (!allowedSetup) next = isViewerOnly() ? 'assistant' : 'overview';
  }
  if (ADMIN_TABS.has(next) && !isAdmin()) next = isViewerOnly() ? 'assistant' : 'overview';
  tab = next;
  CMD.loaded = false;
  TIMER.loaded = false;
  if (push !== false) history.replaceState(null, '', '#' + next);
  applyChrome();
  view.innerHTML = '<div class="loading">Загружаю данные…</div>';
  try {
    await RENDER[tab]();
    applyViewerReadonly();
  } catch (e) {
    view.innerHTML = empty('Не удалось загрузить: ' + esc(e.message));
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/** Обычный зритель видит разделы, но не может менять настройки канала. */
let VIEWER_OBSERVER = null;

function disableViewerControls() {
  view.querySelectorAll('button, input, select, textarea').forEach(el => {
    if (el.hasAttribute('data-tab') || el.hasAttribute('data-ai-tab') || el.hasAttribute('data-ai-say')) return;
    el.disabled = true;
  });
}

function applyViewerReadonly() {
  const readonly = isViewerOnly() && VIEWER_READ_TABS.has(tab);
  document.body.classList.toggle('viewer-readonly', readonly);
  if (!readonly) return;
  const old = view.querySelector('.viewer-note');
  if (old) old.remove();
  const note = document.createElement('div');
  note.className = 'viewer-note';
  note.innerHTML = '<b>Только просмотр.</b> Менять настройки могут владелец и администраторы.';
  view.prepend(note);
  disableViewerControls();
  // Часть блоков обновляется без полной перерисовки — новые кнопки тоже
  // должны остаться неактивными.
  if (!VIEWER_OBSERVER && typeof MutationObserver !== 'undefined') {
    VIEWER_OBSERVER = new MutationObserver(() => {
      if (isViewerOnly() && VIEWER_READ_TABS.has(tab)) disableViewerControls();
    });
    VIEWER_OBSERVER.observe(view, { childList: true, subtree: true });
  }
}

/* ------------------------------- обзор -------------------------------- */

async function renderOverview() {
  const s = state.stats || {};
  const c = state.counts || {};
  const ch = state.channelInfo || {};
  const conn = state.connection || {};
  const gw = state.giveaway || {};
  const inChat = (conn.joined || []).includes(state.activeChannel || conn.channel);

  view.innerHTML = `
    <div class="grid grid-4">
      <div class="stat accent">
        <div class="stat-label">Сообщений</div>
        <div class="stat-value" id="s-msgs">${fmt(s.messages)}</div>
        <div class="stat-hint">всего обработано</div>
      </div>
      <div class="stat cyan">
        <div class="stat-label">Команд</div>
        <div class="stat-value" id="s-cmds">${fmt(s.commands)}</div>
        <div class="stat-hint">${fmt(c.commands)} своих команд</div>
      </div>
      <div class="stat">
        <div class="stat-label">Зрителей в базе</div>
        <div class="stat-value" id="s-users">${fmt(c.users)}</div>
        <div class="stat-hint">${fmt(c.words)} запрещённых слов · ${fmt(c.timers)} таймеров</div>
      </div>
      <div class="stat">
        <div class="stat-label">Модерация</div>
        <div class="stat-value" id="s-mods">${fmt((s.deleted || 0) + (s.timeouts || 0))}</div>
        <div class="stat-hint">удалено и наказано</div>
      </div>
    </div>

    <div class="section-title"><h2>Состояние</h2><span class="hint">обновляется автоматически</span></div>
    <div class="grid grid-main">
      <div class="card">
        <div class="card-head">
          <div><h3>Канал и чат</h3><p>${esc(state.config.channel ? 'twitch.tv/' + state.config.channel : 'канал не выбран')}</p></div>
          ${isAdmin() ? `
          <div class="card-actions">
            <div class="bot-power">
              <span class="bot-power-label" id="ov-power-state">${inChat ? 'Бот включён' : 'Бот выключен'}</span>
              <label class="switch switch-power" title="Включить или выключить бота">
                <input type="checkbox" id="ov-bot-switch"${inChat ? ' checked' : ''} aria-label="Подключение бота">
                <span class="switch-track"></span>
              </label>
              <span class="bot-power-hint">выкл / вкл</span>
            </div>
            ${inChat ? '<button class="btn btn-mini" data-act="chat-reconnect">Переподключить</button>' : ''}
          </div>` : ''}
        </div>
        <div class="status-grid">
          <div class="status-box">
            <div class="who"><span class="dot ${dotClass()}"></span><span id="ov-chat">${inChat ? 'Бот в чате' : 'Бот не в чате'}</span></div>
            <div class="meta">${conn.bot ? '@' + esc(conn.bot) : 'чат не подключён'}</div>
          </div>
          <div class="status-box">
            <div class="who"><span class="dot ${ch.live ? 'on' : ''}"></span><span id="ov-live">${ch.live ? 'Стрим идёт' : 'Стрим офлайн'}</span></div>
            <div class="meta" id="ov-uptime">${ch.live ? 'в эфире ' + fmtDur(Date.now() - ch.startedAt) : 'аптайм появится в эфире'}</div>
          </div>
        </div>
        <div class="divider"></div>
        <dl class="kv">
          <dt>Название стрима</dt><dd id="ov-title" class="truncate">${esc(ch.title || '—')}</dd>
          <dt>Категория</dt><dd id="ov-game">${esc(ch.game || '—')}</dd>
          <dt>Фолловеров</dt><dd id="ov-followers">${ch.followers != null ? fmt(ch.followers) : '—'}</dd>
          <dt>Панель работает</dt><dd>${fmtDur(state.serverUptime)}</dd>
          <dt>IRC</dt><dd id="ov-irc">отправлено ${fmt(conn.irc && conn.irc.sent)} · получено ${fmt(conn.irc && conn.irc.received)}</dd>
        </dl>
        ${conn.authError ? `<div class="callout" style="margin-top:14px"><span>⚠</span><div>${esc(conn.authError)} — открой вкладку <b>Подключение</b> и привяжи аккаунт заново.</div></div>` : ''}
      </div>

      <div class="card">
        <div class="card-head"><div><h3>Быстрые действия</h3><p>без переходов по вкладкам</p></div></div>
        ${isAdmin() ? `
        <form data-form="say">
          <div class="field">
            <label>Написать в чат от имени бота</label>
            <div class="row-tight">
              <input class="input" name="text" placeholder="Привет, чат! 👋" maxlength="460" autocomplete="off">
              <button class="btn btn-primary" type="submit">Отправить</button>
            </div>
            <span class="hint">${conn.connected ? 'уйдёт в #' + esc(conn.channel || '') : 'бот не подключён — сообщение не отправится'}</span>
          </div>
        </form>
        <div class="divider"></div>` : ''}
        <div class="row-tight">
          <button class="btn btn-mini" data-act="goto" data-tab="giveaway">Розыгрыш${gw.active ? ' · идёт' : ''}</button>
          <button class="btn btn-mini" data-act="goto" data-tab="moderation">Модерация</button>
          <button class="btn btn-mini" data-act="goto" data-tab="commands">Команды</button>
        </div>
        ${gw.active ? `<div class="callout info" style="margin-top:14px"><span>🎁</span><div>Розыгрыш «<b>${esc(gw.title || 'без названия')}</b>»: пишите «<b>${esc(gw.keyword)}</b>» · участников ${fmt(gw.entries ? gw.entries.length : 0)}</div></div>` : ''}
      </div>
    </div>

    <div class="section-title"><h2>График трансляции</h2><span class="hint">присоединившиеся, ушедшие и пик онлайна — на одном графике</span></div>
    <div class="card stream-card" id="stream-card">
      <div class="stream-toolbar">
        <div class="row-tight" id="stream-toggles">
          <button type="button" class="chip stream-chip" data-stream="joined">Присоединились</button>
          <button type="button" class="chip stream-chip" data-stream="left">Ушли</button>
          <button type="button" class="chip stream-chip" data-stream="peak">Макс активность на трансляции</button>
        </div>
        <div class="row-tight" id="stream-periods">
          ${STREAM_PERIODS.map(p => `<button type="button" class="chip stream-chip period-chip" data-period="${p.id}">${p.label}</button>`).join('')}
        </div>
      </div>
      <div class="stream-summary" id="stream-summary"></div>
      <div class="stream-chart" id="stream-chart"><div class="loading">Загружаю график…</div></div>
      <div class="stream-axis" id="stream-axis"></div>
      <div class="hint" style="margin-top:10px">Данные собираются сами: подписки и отписки — из Twitch, максимум онлайна — раз в минуту во время эфира.</div>
    </div>

    ${isAdmin() ? `
    <div class="section-title"><h2>Тест команд без чата</h2><span class="hint">ничего не отправится в Twitch и не изменит статистику</span></div>
    <div class="card">
      <div class="row" style="margin-bottom:12px">
        <div class="field" style="max-width:200px">
          <label>Ник зрителя</label>
          <input class="input" id="test-login" value="зритель" maxlength="30" autocomplete="off">
        </div>
        <div class="row-tight" style="padding-bottom:9px">
          <label class="check"><input type="checkbox" id="test-mod"> модер</label>
          <label class="check"><input type="checkbox" id="test-sub"> саб</label>
          <label class="check"><input type="checkbox" id="test-vip"> VIP</label>
        </div>
      </div>
      <div class="console">
        <div class="console-body" id="test-out">
          <div class="line sys"><span class="msg">Напиши команду или обычное сообщение — бот ответит так же, как в чате. Попробуй «!points», «!8ball получится?» или капс для проверки модерации.</span></div>
        </div>
        <div class="console-foot">
          <input class="input" id="test-text" placeholder="!points" maxlength="460" autocomplete="off">
          <button class="btn btn-primary" data-act="test-run">Прогнать</button>
        </div>
      </div>
    </div>` : ''}

    ${isAdmin() ? `
    <div class="section-title"><h2>Сброс настроек</h2><span class="hint">вернуть всё к стартовым значениям</span></div>
    <div class="card">
      <div class="row" style="justify-content:space-between;align-items:center;gap:14px">
        <div>
          <h3 style="margin:0">Сбросить настройки бота</h3>
          <p class="hint" style="margin:5px 0 0">Команды, таймеры, модерация, розыгрыш, опросы, баллы и токены помощника вернутся к начальным значениям — всё включено, списки пусты. Подключение к Twitch и аккаунты останутся.</p>
        </div>
        <button class="btn btn-danger" data-act="reset-settings">Сбросить всё</button>
      </div>
    </div>` : ''}
  `;

  const input = $('#test-text');
  if (input) {
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runTest(); } });
  }
  renderStreamControls();
  renderStreamSummary();
  loadStreamStats(STREAM.period, true);
}

function applyOverviewLive() {
  if (tab !== 'overview' || !state) return;
  const s = state.stats || {};
  const c = state.counts || {};
  const ch = state.channelInfo || {};
  const conn = state.connection || {};
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('s-msgs', fmt(s.messages));
  set('s-cmds', fmt(s.commands));
  set('s-users', fmt(c.users));
  set('s-mods', fmt((s.deleted || 0) + (s.timeouts || 0)));
  const activeId = (state && state.activeChannel) || (state && state.config && state.config.channel) || '';
  const powerOn = !!(activeId && (conn.joined || []).includes(activeId));
  // Статус чата должен совпадать с тумблером: смотрим именно активный канал.
  set('ov-chat', powerOn ? 'Бот в чате' : 'Бот не в чате');
  const powerSwitch = document.getElementById('ov-bot-switch');
  if (powerSwitch && !powerSwitch.disabled) powerSwitch.checked = powerOn;
  set('ov-power-state', powerOn ? 'Бот включён' : 'Бот выключен');
  set('ov-live', ch.live ? 'Стрим идёт' : 'Стрим офлайн');
  set('ov-uptime', ch.live ? 'в эфире ' + fmtDur(Date.now() - ch.startedAt) : 'аптайм появится в эфире');
  set('ov-title', ch.title || '—');
  set('ov-game', ch.game || '—');
  set('ov-followers', ch.followers != null ? fmt(ch.followers) : '—');
  set('ov-irc', `отправлено ${fmt(conn.irc && conn.irc.sent)} · получено ${fmt(conn.irc && conn.irc.received)}`);
}

function addTestLine(kind, who, text) {
  const out = $('#test-out');
  if (!out) return;
  const line = document.createElement('div');
  line.className = 'line ' + kind;
  line.innerHTML = `<span class="who">${esc(who)}</span><span class="msg">${esc(text)}</span>`;
  out.appendChild(line);
  while (out.children.length > 40) out.removeChild(out.firstChild);
  out.scrollTop = out.scrollHeight;
}

async function runTest() {
  const input = $('#test-text');
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;
  const login = ($('#test-login') || {}).value || 'зритель';
  const flags = {
    mod: ($('#test-mod') || {}).checked,
    sub: ($('#test-sub') || {}).checked,
    vip: ($('#test-vip') || {}).checked
  };
  addTestLine('user', login, text);
  input.value = '';
  try {
    const r = await api('/api/test', { method: 'POST', body: Object.assign({ login, display: login, text }, flags) });
    const res = r.result || {};
    if (res.verdict && res.verdict.action) {
      const v = res.verdict;
      addTestLine('sys', 'модерация', `действие: ${v.action}${v.duration ? ' · ' + Math.round(v.duration / 60) + ' мин' : ''} · причина: ${v.reason} · страйк ${v.strikes}`);
    }
    if (!res.replies || !res.replies.length) {
      if (!res.verdict) addTestLine('sys', 'бот', 'промолчал');
    } else {
      res.replies.forEach(reply => addTestLine('bot', 'Boombot', reply));
    }
    if (res.error) addTestLine('sys', 'ошибка', res.error);
  } catch (e) {
    addTestLine('sys', 'ошибка', e.message);
  }
}

/* ------------------------------ команды ------------------------------- */

async function loadCommands(force) {
  if (CMD.loaded && !force) return;
  const r = await api('/api/commands');
  CMD.items = r.commands || [];
  CMD.packCode = r.packCode || '';
  CMD.packs = r.packs || { viewer: '', mine: [], downloaded: [] };
  CMD.loaded = true;
}

async function renderCommands() {
  await loadCommands();
  const q = CMD.q.trim().toLowerCase();
  const list = CMD.items.filter(c => !q || c.trigger.toLowerCase().includes(q) || String(c.response).toLowerCase().includes(q));
  const editing = CMD.editing ? CMD.items.find(c => c.id === CMD.editing) : null;
  const packList = CMD.packsFilter === 'mine' ? (CMD.packs.mine || []) : (CMD.packs.downloaded || []);

  view.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div><h3>Свои команды</h3><p>${fmt(CMD.items.length)} команд · переменные: $(user), $(count), $(points), $(args), $(random 1-6)</p></div>
        <div class="card-actions">
          <button class="btn btn-primary" data-act="cmd-new">+ Новая команда</button>
        </div>
      </div>

      ${CMD.creating || editing ? commandForm(editing) : ''}

      <div class="row" style="margin-bottom:12px">
        <div class="field" style="max-width:280px">
          <label>Поиск</label>
          <input class="input" id="cmd-search" placeholder="триггер или текст ответа" value="${esc(CMD.q)}">
        </div>
      </div>

      ${list.length ? `
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Команда</th><th>Ответ</th><th>Кулдаун</th><th>Доступ</th><th class="num">Вызовов</th><th></th></tr></thead>
            <tbody>
              ${list.map(c => `
                <tr>
                  <td class="mono nowrap">!${esc(c.trigger)}${c.aliases && c.aliases.length ? `<div class="dim" style="font-size:11px">${c.aliases.map(a => '!' + esc(a)).join(' ')}</div>` : ''}</td>
                  <td><div class="truncate" title="${esc(c.response)}">${esc(c.response)}</div></td>
                  <td class="muted nowrap">${c.cooldown ? c.cooldown + ' с' : 'нет'}</td>
                  <td><span class="badge ${c.level > 0 ? 'cyan' : ''}">${LEVEL_NAMES[c.level] || 'все'}</span></td>
                  <td class="num">${fmt(c.count)}</td>
                  <td class="nowrap" style="text-align:right">
                    <label class="switch" title="Включена">
                      <input type="checkbox" data-act="cmd-toggle" data-id="${esc(c.id)}"${c.enabled ? ' checked' : ''}>
                      <span class="switch-track"></span>
                    </label>
                    <button class="btn btn-mini btn-icon" data-act="cmd-edit" data-id="${esc(c.id)}" title="Изменить">
                      <svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>
                    </button>
                    <button class="btn btn-mini btn-icon btn-danger" data-act="cmd-del" data-id="${esc(c.id)}" title="Удалить">
                      <svg viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/></svg>
                    </button>
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>` : empty(q ? 'Ничего не нашлось.' : 'Своих команд пока нет. Создай первую — например, !правила или !расписание.')}
    </div>

    <div class="section-title"><h2>Встроенные команды</h2><span class="hint">работают всегда</span></div>
    <div class="card">
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Команда</th><th>Что делает</th></tr></thead>
          <tbody>${BUILTINS.map(([cmd, desc]) => `<tr><td class="mono nowrap lime">${esc(cmd)}</td><td class="muted">${esc(desc)}</td></tr>`).join('')}</tbody>
        </table>
      </div>
    </div>

    <div class="section-title"><h2>Паки команд</h2><span class="hint">обмен наборами команд по 6-значному ID</span></div>
    <div class="card">
      <div class="card-head">
        <div>
          <h3>Ваш ID для обмена</h3>
          <p>${CMD.packCode
            ? `Код текущего набора: <span class="mono lime" style="font-size:17px">${esc(CMD.packCode)}</span>. Передайте его другому — по нему загрузят ваши команды.`
            : 'Создайте хотя бы одну команду — и здесь появится ваш 6-значный ID.'}</p>
        </div>
        <div class="card-actions">
          <button class="btn btn-primary" data-act="pack-save-open">Сохранить свой пак команд</button>
        </div>
      </div>

      ${CMD.saveOpen ? `
        <form class="inline-form" data-form="pack-save">
          <h4>Сохранить пак команд</h4>
          <div class="field">
            <label>Название пака <span class="req">*</span></label>
            <input class="input" name="name" maxlength="60" placeholder="Например: модерация и приветствия" required>
            <span class="hint">Сохранится текущий список команд — его можно будет загрузить по ID.</span>
          </div>
          <div class="row-tight">
            <div style="flex:1"></div>
            <button class="btn" type="button" data-act="pack-save-cancel">Выйти</button>
            <button class="btn btn-primary" type="submit">Сохранить</button>
          </div>
        </form>` : ''}

      <div class="row" style="align-items:flex-end;gap:8px;margin:14px 0 4px">
        <div class="field" style="max-width:240px;margin:0">
          <label>ID пака для загрузки</label>
          <input class="input" id="pack-id" inputmode="numeric" maxlength="6" placeholder="6 цифр" value="${esc(CMD.applyId)}">
        </div>
        <button class="btn btn-primary" data-act="pack-apply" title="Загрузить пак команд">+</button>
      </div>
      ${CMD.confirmOpen ? `
        <div class="connect-note warn" style="margin-top:10px">
          <b>Вы точно хотите загрузить этот пак команд?</b>
          <span class="mono">${esc(CMD.applyId)}</span>
          <div class="row-tight" style="margin-top:8px">
            <button class="btn btn-primary" data-act="pack-confirm-yes">Да</button>
            <button class="btn" data-act="pack-confirm-no">Нет</button>
          </div>
        </div>` : ''}

      <div class="section-title" style="margin-top:18px">
        <h2 style="font-size:15px">Сохранённые паки</h2>
        <div class="row-tight">
          <button class="btn btn-mini ${CMD.packsFilter === 'mine' ? 'btn-primary' : ''}" data-act="pack-filter" data-filter="mine">Мои (${(CMD.packs.mine || []).length})</button>
          <button class="btn btn-mini ${CMD.packsFilter === 'downloaded' ? 'btn-primary' : ''}" data-act="pack-filter" data-filter="downloaded">Скачанные (${(CMD.packs.downloaded || []).length})</button>
        </div>
      </div>
      ${packList.length ? `
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Название</th><th>ID</th><th>Автор</th><th class="num">Команд</th><th>Сохранён</th><th></th></tr></thead>
            <tbody>
              ${packList.map(p => `
                <tr>
                  <td><b>${esc(p.name)}</b></td>
                  <td class="mono nowrap lime">${esc(p.id)}</td>
                  <td class="muted">@${esc(p.authorLogin || p.authorName || 'гость')}</td>
                  <td class="num">${fmt((p.commands || []).length)}</td>
                  <td class="muted nowrap">${p.createdAt ? new Date(p.createdAt).toLocaleDateString('ru-RU') : '—'}</td>
                  <td class="nowrap" style="text-align:right">
                    <button class="btn btn-mini" data-act="pack-load" data-id="${esc(p.id)}">Загрузить</button>
                    ${CMD.packsFilter === 'mine' ? `<button class="btn btn-mini btn-danger" data-act="pack-del" data-id="${esc(p.id)}">Удалить</button>` : ''}
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>` : empty(CMD.packsFilter === 'mine'
          ? 'Своих паков пока нет. Создайте команды и нажмите «Сохранить свой пак команд».'
          : 'Скачанных паков пока нет. Вставьте чужой ID выше и нажмите «+».')}
    </div>
  `;

  const search = $('#cmd-search');
  if (search) {
    search.addEventListener('input', e => { CMD.q = e.target.value; renderCommands().then(() => { const el = $('#cmd-search'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); });
  }
}

function commandForm(c) {
  const isEdit = !!c;
  const item = c || { trigger: '', response: '', level: 0, cooldown: 5, aliases: [], enabled: true };
  return `
    <form class="inline-form" data-form="command" data-id="${isEdit ? esc(item.id) : ''}">
      <h4>${isEdit ? 'Изменить команду' : 'Новая команда'}</h4>
      <div class="split">
        <div class="field">
          <label>Триггер <span class="req">*</span></label>
          <input class="input" name="trigger" value="${esc(item.trigger)}" placeholder="расписание" maxlength="32" required>
          <span class="hint">без «!» — бот добавит сам</span>
        </div>
        <div class="field">
          <label>Кулдаун, секунд</label>
          <input class="input" name="cooldown" type="number" min="0" max="3600" value="${Number(item.cooldown) || 0}">
        </div>
      </div>
      <div class="field">
        <label>Ответ бота <span class="req">*</span></label>
        <textarea class="textarea" name="response" maxlength="480" required placeholder="Ответ команды. Например: Расписание стримов — в описании канала">${esc(item.response)}</textarea>
        <span class="hint">Переменные: $(user) $(count) $(points) $(rank) $(args) $(random 1-6) $(time)</span>
      </div>
      <div class="split">
        <div class="field">
          <label>Кому доступна</label>
          <select class="select" name="level">${levelOptions(item.level)}</select>
        </div>
        <div class="field">
          <label>Алиасы</label>
          <input class="input" name="aliases" value="${esc((item.aliases || []).join(', '))}" placeholder="сайт, link">
          <span class="hint">через запятую</span>
        </div>
      </div>
      <div class="row-tight">
        <label class="check"><input type="checkbox" name="enabled"${item.enabled !== false ? ' checked' : ''}> включена</label>
        <div style="flex:1"></div>
        <button class="btn" type="button" data-act="cmd-cancel">Отмена</button>
        <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить' : 'Создать'}</button>
      </div>
    </form>`;
}

/* ------------------------------- таймеры ------------------------------ */

async function loadTimers(force) {
  if (TIMER.loaded && !force) return;
  const r = await api('/api/timers');
  TIMER.items = r.timers || [];
  TIMER.loaded = true;
}

async function renderTimers() {
  await loadTimers();
  const editing = TIMER.editing ? TIMER.items.find(t => t.id === TIMER.editing) : null;

  view.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div><h3>Автоматические сообщения</h3><p>Бот пишет сам, когда в чате достаточно активности</p></div>
        <div class="card-actions"><button class="btn btn-primary" data-act="timer-new">+ Новый таймер</button></div>
      </div>

      ${TIMER.creating || editing ? timerForm(editing) : ''}

      ${TIMER.items.length ? TIMER.items.map(t => `
        <div class="status-box" style="margin-bottom:9px">
          <div class="row-tight" style="justify-content:space-between;align-items:flex-start">
            <div style="min-width:0;flex:1">
              <div style="font-size:13px;margin-bottom:3px">${esc(t.text)}</div>
              <div class="dim" style="font-size:11.5px">каждые ${t.intervalMin} мин · после ${t.minLines || 0} сообщений · отправлен ${fmt(t.lines)} раз${t.lastAt ? ' · последний ' + fmtTime(t.lastAt) : ''}</div>
            </div>
            <div class="row-tight" style="flex:none">
              <label class="switch" title="Включён">
                <input type="checkbox" data-act="timer-toggle" data-id="${esc(t.id)}"${t.enabled ? ' checked' : ''}>
                <span class="switch-track"></span>
              </label>
              <button class="btn btn-mini btn-icon" data-act="timer-edit" data-id="${esc(t.id)}" title="Изменить">
                <svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>
              </button>
              <button class="btn btn-mini btn-icon btn-danger" data-act="timer-del" data-id="${esc(t.id)}" title="Удалить">
                <svg viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/></svg>
              </button>
            </div>
          </div>
        </div>`).join('') : empty('Таймеров нет. Добавь, например, напоминание про сайт раз в 15 минут.')}

      <div class="divider"></div>
      <label class="check" style="margin-bottom:8px"><input type="checkbox" id="timers-enabled"${state.settings.timers.enabled ? ' checked' : ''}> таймеры включены</label>
      <div class="row">
        <div class="field" style="max-width:200px">
          <label>Минимум сообщений в чате</label>
          <input class="input" id="timers-minlines" type="number" min="1" max="200" value="${Number(state.settings.timers.minLines) || 5}">
        </div>
        <button class="btn" data-act="timer-settings">Сохранить</button>
      </div>
    </div>
  `;
}

function timerForm(t) {
  const isEdit = !!t;
  const item = t || { text: '', intervalMin: 15, minLines: 5, enabled: true };
  return `
    <form class="inline-form" data-form="timer" data-id="${isEdit ? esc(item.id) : ''}">
      <h4>${isEdit ? 'Изменить таймер' : 'Новый таймер'}</h4>
      <div class="field">
        <label>Текст сообщения <span class="req">*</span></label>
        <textarea class="textarea" name="text" maxlength="480" required placeholder="Полезное сообщение в чат, например: Не забывай пить воду 💙">${esc(item.text)}</textarea>
      </div>
      <div class="row">
        <div class="field"><label>Интервал, минут</label><input class="input" name="intervalMin" type="number" min="1" max="600" value="${Number(item.intervalMin) || 15}"></div>
        <div class="field"><label>После N сообщений</label><input class="input" name="minLines" type="number" min="0" max="500" value="${Number(item.minLines) || 0}"></div>
        <label class="check" style="padding-bottom:10px"><input type="checkbox" name="enabled"${item.enabled !== false ? ' checked' : ''}> включён</label>
        <div style="flex:1"></div>
        <button class="btn" type="button" data-act="timer-cancel">Отмена</button>
        <button class="btn btn-primary" type="submit">${isEdit ? 'Сохранить' : 'Создать'}</button>
      </div>
    </form>`;
}

/* ------------------------------ модерация ----------------------------- */

function renderModeration() {
  const st = state.settings;
  const m = st.moderation;
  const words = Array.isArray(m.words) ? m.words : [];
  const personal = words.filter(w => w.scope === 'user').length;
  const wordActionLabel = (w) => {
    const a = w && w.action === 'ban' ? 'ban' : 'timeout';
    if (a === 'ban') return '<span class="badge" style="border-color:rgba(239,68,68,.45);color:#fca5a5">Бан</span>';
    return `<span class="badge" style="border-color:rgba(245,158,11,.45);color:#fcd34d">Таймаут ${Math.max(1, Math.round((Number(w.duration) || 300) / 60))} мин</span>`;
  };

  view.innerHTML = `
    <div class="card mod-words">
      <div class="card-head">
        <div><h3>Запрещённые слова</h3><p>настраиваемое наказание: таймаут или бан + ответ бота</p></div>
        <span class="badge">${fmt(words.length)} слов${personal ? ` · ${fmt(personal)} личных` : ''}</span>
      </div>

      <form data-form="word"> 
        <div class="split">
          <div class="field">
            <label>Слово или фраза <span class="req">*</span></label>
            <input class="input" name="word" maxlength="60" placeholder="привет" required>
          </div>
          <div class="field">
            <label>Кому запрещено</label>
            <select class="select" name="scope">
              <option value="all">всем в чате</option>
              <option value="user">одному зрителю</option>
            </select>
          </div>
        </div>
        <div class="split">
          <div class="field">
            <label>Наказание</label>
            <select class="select" name="action">
              <option value="timeout">Таймаут</option>
              <option value="ban">Бан</option>
            </select>
            <span class="hint">бот не удаляет сообщения за слова — только таймаут или бан</span>
          </div>
          <div class="field">
            <label>Таймаут, минут</label>
            <input class="input" name="durationMin" type="number" min="1" max="1440" value="5">
            <span class="hint">используется только при «Таймаут»</span>
          </div>
        </div>
        <div class="split">
          <div class="field">
            <label>Ник зрителя</label>
            <input class="input" name="user" maxlength="30" placeholder="нужен для «одному зрителю»" autocomplete="off">
            <span class="hint">без @, регистр не важен</span>
          </div>
          <div class="field">
            <label>Ответ бота</label>
            <input class="input" name="response" maxlength="300" placeholder="@{user}, так писать нельзя">
            <span class="hint">пусто — обычный ответ · {user} и {word} подставятся</span>
          </div>
        </div>
        <div class="row-tight">
          <button class="btn btn-primary" type="submit">Добавить слово</button>
          <span class="hint">наказание применяется по правилу сразу (без накопления страйков)</span>
        </div>
      </form>

      ${words.length ? `
        <div class="table-wrap" style="margin-top:20px">
          <table class="table">
            <thead><tr><th>Слово</th><th>Кому</th><th>Наказание</th><th>Ответ</th><th>Вкл.</th><th></th></tr></thead>
            <tbody>
              ${words.map(w => {
                const where = w.scope === 'user' ? '@' + esc(w.user || '—') : 'всем';
                const reply = w.response ? w.response : (w.scope === 'user'
                  ? `@зритель, тебе запрещено писать слово «${w.word}»`
                  : `@зритель, слово «${w.word}» запрещено в чате`);
                return `<tr>
                  <td class="mono">${esc(w.word)}</td>
                  <td><span class="badge ${w.scope === 'user' ? 'cyan' : ''}">${where}</span></td>
                  <td>${wordActionLabel(w)}</td>
                  <td class="muted"><div class="truncate" title="${esc(reply)}">${esc(reply)}</div></td>
                  <td>
                    <label class="switch" title="Включено">
                      <input type="checkbox" data-act="word-toggle" data-id="${esc(w.id)}"${w.enabled !== false ? ' checked' : ''}>
                      <span class="switch-track"></span>
                    </label>
                  </td>
                  <td class="nowrap" style="text-align:right">
                    <button class="btn btn-mini btn-icon btn-danger" data-act="word-del" data-id="${esc(w.id)}" title="Удалить">
                      <svg viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/></svg>
                    </button>
                  </td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>` : empty('Пока пусто. Добавьте слово и выберите наказание: таймаут или бан.')}
    </div>

    <form data-form="moderation">
      <div class="section-title"><h2>Основные настройки</h2><span class="hint">работают для всего чата</span></div>
      <div class="card">
        <div class="card-head">
          <div><h3>Модерация включена</h3><p>выключи, если хочешь отключить все фильтры сразу</p></div>
          ${sw('moderation.enabled', m.enabled, m.enabled ? 'включена' : 'выключена')}
        </div>
        <div class="row">
          <div class="field" style="max-width:160px"><label>Префикс команд</label><input class="input" name="prefix" value="${esc(st.prefix)}" maxlength="3"></div>
          <div class="field" style="max-width:220px">
            <label>Имя в чате</label>
            <input class="input" name="botName" value="${esc(st.botName)}" maxlength="30"${isOwner() ? '' : ' disabled'}>
            <span class="hint">${isOwner() ? 'можно менять' : 'меняет только miseven15'}</span>
          </div>
        </div>
        <div class="row-tight">
          <label class="check"><input type="checkbox" name="announceSubs"${st.announceSubs ? ' checked' : ''}> подписки</label>
          <label class="check"><input type="checkbox" name="announceRaids"${st.announceRaids ? ' checked' : ''}> рейды</label>
        </div>
        <p class="hint">Сообщения о новых фолловерах и уходах настраиваются во вкладке «Отслеживание аудитории».</p>
      </div>

      <div class="section-title"><h2>Фильтры чата</h2><span class="hint">каждое нарушение добавляет страйк</span></div>
      <div class="grid grid-2">
        <div class="card">
          <div class="card-head"><div><h3>Капс</h3><p>слишком много заглавных букв</p></div>${sw('caps.enabled', m.caps.enabled)}</div>
          <div class="split">
            <div class="field"><label>Больше, % заглавных</label><input class="input" name="caps.percent" type="number" min="30" max="100" value="${m.caps.percent}"></div>
            <div class="field"><label>Не проверять короче</label><input class="input" name="caps.minLength" type="number" min="2" max="200" value="${m.caps.minLength}"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><div><h3>Ссылки</h3><p>остальные ссылки бот удаляет</p></div>${sw('links.enabled', m.links.enabled)}</div>
          <div class="field">
            <label>Разрешённые сайты</label>
            <textarea class="textarea" name="links.whitelist" rows="3" style="min-height:64px">${esc((m.links.whitelist || []).join('\n'))}</textarea>
            <span class="hint">по одному домену на строку</span>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><div><h3>Символы</h3><p>много знаков препинания подряд</p></div>${sw('symbols.enabled', m.symbols.enabled)}</div>
          <div class="split">
            <div class="field"><label>Больше, % символов</label><input class="input" name="symbols.percent" type="number" min="20" max="100" value="${m.symbols.percent}"></div>
            <div class="field"><label>Не проверять короче</label><input class="input" name="symbols.minLength" type="number" min="2" max="200" value="${m.symbols.minLength}"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><div><h3>Повторы</h3><p>одинаковые символы или слова</p></div>${sw('repetition.enabled', m.repetition.enabled)}</div>
          <div class="field"><label>Сколько повторов разрешено</label><input class="input" name="repetition.maxRepeat" type="number" min="2" max="20" value="${Number(m.repetition.maxRepeat) || 4}"></div>
        </div>

        <div class="card">
          <div class="card-head"><div><h3>Эмодзи</h3><p>эмоут-спам</p></div>${sw('emotes.enabled', m.emotes.enabled)}</div>
          <div class="field"><label>Максимум эмодзи в сообщении</label><input class="input" name="emotes.max" type="number" min="2" max="40" value="${m.emotes.max}"></div>
        </div>

        <div class="card">
          <div class="card-head"><div><h3>Упоминания</h3><p>много @ в одном сообщении</p></div>${sw('mentions.enabled', m.mentions.enabled)}</div>
          <div class="field"><label>Максимум @</label><input class="input" name="mentions.max" type="number" min="1" max="30" value="${m.mentions.max}"></div>
        </div>
      </div>

      <div class="card" style="margin-top:14px">
        <div class="card-head"><div><h3>Что делает бот при нарушении</h3><p>сначала таймаут, потом бан</p></div></div>
        <div class="split">
          <div class="field"><label>Таймаут, минут</label><input class="input" name="strikes.timeoutMin" type="number" min="1" max="1440" value="${Math.max(1, Math.round((Number(m.strikes.timeout) || 900) / 60))}"></div>
          <div class="field"><label>Бан после N нарушений</label><input class="input" name="strikes.banAfter" type="number" min="1" max="20" value="${Number(m.strikes.banAfter) || 3}"></div>
        </div>
        <span class="hint">наказание за каждое запрещённое слово настраивается в карточке «Запрещённые слова» выше (таймаут/бан).</span>
      </div>

      <div class="row-tight" style="margin-top:16px">
        <button class="btn btn-primary" type="submit">Сохранить настройки</button>
        <span class="hint">применяются сразу, перезапуск не нужен</span>
      </div>
    </form>
  `;
}

/* -------------------------------- баллы ------------------------------- */

async function renderPoints() {
  const [usersRes] = await Promise.all([api('/api/users?limit=100')]);
  const users = usersRes.users || [];
  const st = state.settings;

  view.innerHTML = `
    <div class="card">
      <div class="card-head"><div><h3>Как начисляются баллы</h3><p>за сообщения в чате — автоматически</p></div></div>
      <form data-form="points">
        <div class="row">
          <div class="field" style="max-width:220px"><label>Название</label><input class="input" name="pointsName" value="${esc(st.pointsName)}" maxlength="24"></div>
          <div class="field" style="max-width:220px"><label>За минуту активности</label><input class="input" name="pointsPerMinute" type="number" min="0" max="100" value="${Number(st.pointsPerMinute) || 0}"></div>
          <button class="btn btn-primary" type="submit">Сохранить</button>
        </div>
        <span class="hint">начисляются зрителям, которые писали в чат за последние 10 минут</span>
      </form>
    </div>

    <div class="section-title"><h2>Топ зрителей</h2><span class="hint">${fmt(users.length)} записей</span></div>
    <div class="card">
      <div class="row" style="margin-bottom:12px">
        <div class="field" style="max-width:280px"><label>Поиск по нику</label><input class="input" id="points-search" placeholder="ник"></div>
      </div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>#</th><th>Зритель</th><th class="num">${esc(st.pointsName)}</th><th class="num">Сообщений</th><th class="num">Страйки</th><th>Последний раз</th><th></th></tr></thead>
          <tbody id="points-body">
            ${users.length ? users.map((u, i) => `
              <tr data-login="${esc(u.login)}">
                <td class="muted">${i + 1}</td>
                <td class="mono">${esc(u.login)}</td>
                <td class="num lime">${fmt(u.points)}</td>
                <td class="num">${fmt(u.messages)}</td>
                <td class="num ${u.strikes ? 'red' : ''}">${fmt(u.strikes)}</td>
                <td class="dim nowrap">${fmtTime(u.lastSeen)}</td>
                <td class="nowrap" style="text-align:right">
                  <button class="btn btn-mini" data-act="points-add" data-login="${esc(u.login)}" data-delta="100">+100</button>
                  <button class="btn btn-mini" data-act="points-add" data-login="${esc(u.login)}" data-delta="-100">−100</button>
                  <button class="btn btn-mini btn-ghost" data-act="points-set" data-login="${esc(u.login)}" data-points="${u.points}">изменить</button>
                </td>
              </tr>`).join('') : `<tr><td colspan="7">${empty('Зрителей пока нет — как только кто-то напишет в чат, он появится здесь.')}</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const search = $('#points-search');
  if (search) {
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      $$('#points-body tr[data-login]').forEach(tr => {
        tr.style.display = !q || tr.dataset.login.includes(q) ? '' : 'none';
      });
    });
  }
}

/* ------------------------------ розыгрыш ------------------------------ */

let GW_ANIM = { wheel: 0, roulette: 0 };
const GW_WHEEL = { rot: 0 };
let GW_BUSY = false;
let GW_LIVE = {
  chat: [], active: [], blocked: [], windowMinutes: 10,
  rollWord: 'ролл', rollCandidates: [], winnersHistory: []
};
let GW_UI = { spun: false, blockedView: false, sig: '' };

const GW_COLORS = ['#4d9dff', '#39c6a0', '#ffb84d', '#ff6b8b', '#9b7bff', '#39d0e0', '#7bd84f', '#ff8f4d'];

function gwSettings(g) {
  const src = g || {};
  return {
    mode: src.mode === 'roll' ? 'roll' : (src.mode === 'randomizer' ? 'randomizer' : 'wheel'),
    speed: src.speed === 'fast' ? 'fast' : 'slow'
  };
}

/** Подпись состояния: если не изменилась — не перерисовываем вкладку и не сбрасываем анимацию. */
function gwSig(g) {
  const s = gwSettings(g);
  const src = g || {};
  const hist = src.winnersHistory || [];
  return ((src.entries || []).map(e => e.login).join('|')) +
    '|' + s.mode + '|' + s.speed +
    '|' + String(src.keyword || '') + '|' + String(src.title || '') +
    '|' + hist.length + '@' + ((hist[0] && hist[0].at) || 0) +
    '|' + (src.lastWinner && src.lastWinner.at || 0);
}

function gwTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function gwAvatar(url, login, cls) {
  const c = 'gw-avatar' + (cls ? ' ' + cls : '');
  if (url) return `<img class="${c}" src="${esc(url)}" alt="" loading="lazy">`;
  return `<span class="${c} ph">${esc(String(login || '?').slice(0, 1).toUpperCase())}</span>`;
}

function gwChatHtml() {
  const chat = (GW_LIVE.chat || []).slice(-60);
  if (!chat.length) return empty('Сообщений пока нет. Как только зрители начнут писать — они появятся здесь.');
  return chat.map(c => `
    <div class="gw-chat-line${c.bot ? ' gw-chat-bot' : ''}">
      ${gwAvatar(c.avatar, c.login, 'sm')}
      <div class="gw-chat-body">
        <div class="gw-chat-top"><b>${esc(c.display || c.login)}</b><time>${gwTime(c.at)}</time></div>
        <div class="gw-chat-text">${esc(c.text)}</div>
      </div>
    </div>`).join('');
}

function gwDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }) +
    ', ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function gwHistoryHtml() {
  const list = GW_LIVE.winnersHistory || [];
  if (!list.length) return empty('Победителей пока нет. Сделайте первый ролл — история появится здесь.');
  return list.map(h => `
    <div class="gw-history-row">
      ${gwAvatar(h.avatar, h.login, 'sm')}
      <div class="gw-history-main">
        <b>@${esc(h.display || h.login)}</b>
        <span>${esc(h.prize || 'Розыгрыш')}</span>
      </div>
      <time>${gwDate(h.at)}</time>
    </div>`).join('');
}

function gwPaintHistory() {
  const el = $('#gw-history');
  if (el) el.innerHTML = gwHistoryHtml();
  const count = $('#gw-history-count');
  if (count) count.textContent = String((GW_LIVE.winnersHistory || []).length);
}

function gwUsersHtml() {
  const blocked = GW_UI.blockedView;
  const list = blocked ? (GW_LIVE.blocked || []) : (GW_LIVE.active || []);
  if (!list.length) {
    return blocked
      ? empty('Список запрещённых пуст. Нажмите «Запретить участие», чтобы добавить зрителя.')
      : empty('Пока никто не писал в чат за последние 10 минут.');
  }
  return list.map(u => {
    const last = (u.messages && u.messages.length) ? u.messages[u.messages.length - 1] : null;
    const sub = blocked ? 'запрещён · нажмите, чтобы вернуть' : (last ? last.text : 'был(а) в чате');
    return `<button class="gw-user${blocked ? ' blocked' : ''}" type="button" data-act="${blocked ? 'gw-unblock' : 'gw-block'}" data-login="${esc(u.login)}" data-display="${esc(u.display || u.login)}">
      ${gwAvatar(u.avatar, u.login, 'sm')}
      <span class="gw-user-main"><b>@${esc(u.display || u.login)}</b><span>${esc(String(sub).slice(0, 90))}</span></span>
      <span class="gw-user-tag">${blocked ? 'Вернуть' : 'Запретить'}</span>
    </button>`;
  }).join('');
}

function gwViewButtonsHtml() {
  const active = (GW_LIVE.active || []).length;
  const blocked = (GW_LIVE.blocked || []).length;
  return `
    <button class="btn btn-mini ${GW_UI.blockedView ? 'btn-ghost' : 'btn-danger'}" type="button" data-act="gw-view" data-view="active">Запретить участие <span class="gw-pill">${active}</span></button>
    <button class="btn btn-mini ${GW_UI.blockedView ? 'btn-primary' : 'btn-ghost'}" type="button" data-act="gw-view" data-view="blocked">Запрещённые пользователи <span class="gw-pill">${blocked}</span></button>`;
}

function gwPoolText(g) {
  const s = gwSettings(g);
  if (s.mode === 'roll') {
    const n = (GW_LIVE.rollCandidates || []).length;
    const word = GW_LIVE.rollWord || (g && g.keyword) || 'ролл';
    return `${fmt(n)} ${n === 1 ? 'написал' : 'написали'} «${word}» · окно 60 минут`;
  }
  if (s.mode === 'randomizer') {
    const n = (GW_LIVE.active || []).length;
    return `${fmt(n)} ${n === 1 ? 'активный зритель' : (n > 1 && n < 5 ? 'активных зрителя' : 'активных зрителей')} за 10 минут`;
  }
  const n = (g.entries || []).length;
  return `${fmt(n)} ${n === 1 ? 'участник' : (n > 1 && n < 5 ? 'участника' : 'участников')} в игре`;
}

function gwPreviewPool(g) {
  const s = gwSettings(g);
  if (s.mode === 'roll') return (GW_LIVE.rollCandidates || []).map(u => ({ login: u.login, display: u.display || u.login }));
  if (s.mode === 'randomizer') return (GW_LIVE.active || []).map(u => ({ login: u.login, display: u.display || u.login }));
  return (g.entries || []).map(e => ({ login: e.login, display: e.display || e.login }));
}

function gwWheelEntries(pool, winner) {
  const src = (pool && pool.length ? pool : (winner ? [winner] : []));
  const max = 18;
  let list = src.map(e => ({ login: e.login, display: e.display || e.login }));
  if (list.length > max) {
    const sampled = [];
    for (let i = 0; i < max; i++) sampled.push(list[Math.floor(i * list.length / max)]);
    list = sampled;
  }
  if (winner) {
    const has = list.some(e => e.login === winner.login);
    if (!has) {
      const w = { login: winner.login, display: winner.display || winner.login };
      if (list.length >= max) list[list.length - 1] = w;
      else list.push(w);
    }
  }
  return list;
}

function gwPaintLive() {
  const chat = $('#gw-chat');
  if (chat) {
    chat.innerHTML = gwChatHtml();
    chat.scrollTop = chat.scrollHeight;
  }
  const chatCount = $('#gw-chat-count');
  if (chatCount) chatCount.textContent = String((GW_LIVE.chat || []).length);

  const users = $('#gw-users');
  if (users) users.innerHTML = gwUsersHtml();
  const actions = $('#gw-block-actions');
  if (actions) actions.innerHTML = gwViewButtonsHtml();

  const hint = $('#gw-pool-hint');
  if (hint) hint.textContent = gwPoolText(state.giveaway || {});
  gwPaintHistory();
  const spin = $('#gw-spin');
  if (spin && !GW_BUSY) {
    const g = state.giveaway || {};
    spin.disabled = gwPreviewPool(g).length === 0;
  }
}

function gwStartCardHtml(g, settings, entries, minutesLeft) {
  const commonEnds = `
    <div class="row-tight" style="margin-top:12px">
      <button class="btn btn-primary" type="submit">${g.active ? 'Перезапустить' : 'Запустить'}</button>
      ${g.active ? '<button class="btn btn-danger btn-ghost" type="button" data-act="gw-stop">Остановить</button>' : ''}
      <button class="btn btn-ghost" type="button" data-act="gw-reset">Сбросить</button>
    </div>`;

  if (settings.mode === 'roll') {
    const word = (g.keyword || GW_LIVE.rollWord || 'ролл');
    const n = (GW_LIVE.rollCandidates || []).length;
    return `
      <div class="card gw-start-card">
        <div class="card-head"><div><h3>Настройки ролла</h3><p>один клик выбирает зрителя, который написал слово</p></div><span class="badge lime">без анимации</span></div>
        <form data-form="giveaway-roll">
          <div class="split">
            <div class="field"><label>Слово ролла <span class="req">*</span></label><input class="input" name="keyword" value="${esc(word)}" maxlength="40" required></div>
            <div class="field"><label>Приз / название</label><input class="input" name="title" value="${esc(g.title || '')}" placeholder="Например: ключ от игры" maxlength="80"></div>
          </div>
          <p class="hint">Сейчас слово написали <b>${fmt(n)}</b> чел. Кнопка «Ролл» сразу выбирает победителя, «Реролл» — нового. Розыгрыш запускать не нужно.</p>
          <div class="row-tight" style="margin-top:12px">
            <button class="btn btn-primary" type="submit">Сохранить настройки</button>
            <button class="btn btn-ghost" type="button" data-act="gw-reset">Сбросить</button>
          </div>
        </form>
      </div>`;
  }

  if (settings.mode === 'randomizer') {
    return `
      <div class="card gw-start-card">
        <div class="card-head"><div><h3>Рандомайзер</h3><p>случайный зритель, который писал в чат за последние 10 минут</p></div><span class="badge lime">без слова</span></div>
        <form data-form="giveaway">
          <div class="field"><label>Приз / название</label><input class="input" name="title" value="${esc(g.title || '')}" placeholder="Например: ключ от игры" maxlength="80"></div>
          <p class="hint">Кодовое слово не нужно: победитель выбирается из активных зрителей. Запрещённые пользователи не участвуют.</p>
          ${commonEnds}
        </form>
      </div>`;
  }

  return `
    <div class="card gw-start-card">
      <div class="card-head">
        <div>
          <h3>${g.active ? 'Розыгрыш идёт' : 'Параметры розыгрыша'}</h3>
          <p>зрители пишут кодовое слово — каждый участвует один раз</p>
        </div>
        <span class="badge ${g.active ? 'lime' : ''}">${g.active ? 'активен' : 'не запущен'}</span>
      </div>
      <form data-form="giveaway">
        <div class="split">
          <div class="field"><label>Кодовое слово <span class="req">*</span></label><input class="input" name="keyword" value="${esc(g.keyword || 'участвую')}" maxlength="40" required></div>
          <div class="field"><label>Победителей</label><input class="input" name="winners" type="number" min="1" max="20" value="${Number(g.winners) || 1}"></div>
        </div>
        <div class="split">
          <div class="field"><label>Приз</label><input class="input" name="title" value="${esc(g.title || '')}" placeholder="Например: ключ от игры" maxlength="80"></div>
          <div class="field"><label>Автостоп, минут</label><input class="input" name="minutes" type="number" min="0" max="1440" value="${minutesLeft || 0}"><span class="hint">0 — без автостопа${minutesLeft ? ` · осталось ~${minutesLeft} мин` : ''}</span></div>
        </div>
        <label class="check" style="margin-bottom:12px"><input type="checkbox" name="subOnly"${g.subOnly ? ' checked' : ''}> только подписчики</label>
        <div class="hint" style="margin-bottom:4px">${gwPoolText(g)}</div>
        ${commonEnds}
      </form>
      ${g.lastWinners && g.lastWinners.length ? `<div class="callout info" style="margin-top:14px"><span>🏆</span><div>Победители: <b>${g.lastWinners.map(esc).join(', ')}</b></div></div>` : ''}
    </div>`;
}

async function loadGwLive() {
  const r = await api('/api/giveaway');
  if (r.giveaway) state.giveaway = r.giveaway;
  GW_LIVE = {
    chat: r.chat || [],
    active: r.active || [],
    blocked: r.blocked || [],
    windowMinutes: r.windowMinutes || 10,
    rollWord: r.rollWord || (r.giveaway && r.giveaway.keyword) || 'ролл',
    rollCandidates: r.rollCandidates || [],
    winnersHistory: r.winnersHistory || (r.giveaway && r.giveaway.winnersHistory) || []
  };
  return r;
}

async function renderGiveaway() {
  try { await loadGwLive(); } catch (_) { /* покажем то, что уже есть */ }

  const g = state.giveaway || { entries: [] };
  const settings = gwSettings(g);
  const entries = g.entries || [];
  const minutesLeft = g.active && g.endsAt ? Math.max(1, Math.ceil((g.endsAt - Date.now()) / 60000)) : 0;
  const pool = gwPreviewPool(g);
  const isRoll = settings.mode === 'roll';
  const isRandomizer = settings.mode === 'randomizer';
  const modeTitle = isRoll ? 'Ролл' : (isRandomizer ? 'Рандомайзер' : 'Колесо фортуны');
  const rollWord = GW_LIVE.rollWord || g.keyword || 'ролл';
  const spinLabel = GW_UI.spun ? 'Реролл' : (isRoll ? 'Ролл' : 'Крутить');
  const resultText = pool.length
    ? (isRoll ? `Готово: ${fmt(pool.length)} участник(ов) по слову «${esc(rollWord)}»` : 'Готово к запуску')
    : (isRoll ? `Пока никто не написал «${esc(rollWord)}»` : (isRandomizer ? 'Нет активных зрителей за 10 минут' : 'Нужен хотя бы один участник'));

  view.innerHTML = `
    <div class="gw-page-head">
      <div>
        <h2>Розыгрыш</h2>
        <p>чат Twitch слева, победители — ниже чата · запрещённые пользователи не участвуют</p>
      </div>
      <span class="badge ${g.active ? 'lime' : ''}">${isRoll ? 'ролл по слову' : (g.active ? 'приём участников открыт' : 'розыгрыш не запущен')}</span>
    </div>

    <div class="gw-layout">
      <div class="gw-col gw-col-left">
        <div class="card gw-chat-card">
          <div class="card-head">
            <div><h3>Чат Twitch</h3><p>последние сообщения канала</p></div>
            <span class="badge lime" id="gw-chat-count">${(GW_LIVE.chat || []).length}</span>
          </div>
          <div class="gw-chat-list" id="gw-chat">${gwChatHtml()}</div>
        </div>

        <div class="card gw-history-card">
          <div class="card-head"><div><h3>Победители</h3><p>кто выиграл, что выиграл и когда</p></div><span class="badge" id="gw-history-count">${(GW_LIVE.winnersHistory || []).length}</span></div>
          <div class="gw-history-list" id="gw-history">${gwHistoryHtml()}</div>
        </div>

        <div class="card gw-block-card">
          <div class="card-head"><div><h3>Запрет участия</h3><p>нажмите на зрителя, чтобы запретить или вернуть</p></div></div>
          <div class="row-tight gw-block-actions" id="gw-block-actions">${gwViewButtonsHtml()}</div>
          <div class="gw-user-list" id="gw-users">${gwUsersHtml()}</div>
        </div>
      </div>

      <div class="gw-col gw-col-right">
        <div class="card gw-controls-card">
          <div class="gw-control-grid">
            <div class="gw-control">
              <label>Выбор рулетки</label>
              <div class="gw-select" data-select="mode">
                <button class="gw-select-btn" type="button" data-act="gw-toggle-select">${modeTitle}<span class="gw-caret">▾</span></button>
                <div class="gw-select-menu">
                  <button type="button" data-act="gw-mode" data-mode="wheel" class="${settings.mode === 'wheel' ? 'active' : ''}">Колесо фортуны</button>
                  <button type="button" data-act="gw-mode" data-mode="randomizer" class="${isRandomizer ? 'active' : ''}">Рандомайзер</button>
                  <button type="button" data-act="gw-mode" data-mode="roll" class="${isRoll ? 'active' : ''}">Ролл</button>
                </div>
              </div>
              <span class="hint">${isRoll ? 'мгновенный выбор по слову в чате' : (isRandomizer ? 'прокрутка по активным зрителям' : 'классическое колесо')}</span>
            </div>

            ${isRoll ? '' : `
            <div class="gw-control">
              <label>Скорость прокрутки</label>
              <div class="gw-speed-btns">
                <button class="btn btn-mini ${settings.speed === 'slow' ? 'active' : ''}" type="button" data-act="gw-speed" data-speed="slow">Долгая прокрутка</button>
                <button class="btn btn-mini ${settings.speed === 'fast' ? 'active' : ''}" type="button" data-act="gw-speed" data-speed="fast">Быстрая</button>
              </div>
              <span class="hint">${settings.speed === 'fast' ? 'победитель покажется почти сразу' : 'плавная прокрутка с интригой'}</span>
            </div>`}
          </div>

          <div class="gw-stage ${isRoll ? 'gw-stage-roll' : ''}">
            ${isRoll ? `
            <div class="gw-roll-box">
              <div class="gw-roll-word">«${esc(rollWord)}»</div>
              <div class="gw-roll-count">${fmt(pool.length)} ${pool.length === 1 ? 'участник' : (pool.length > 1 && pool.length < 5 ? 'участника' : 'участников')}</div>
              <div class="gw-roll-note">Ролл без прокрутки — победитель появляется сразу</div>
            </div>` : (isRandomizer ? `
            <div class="roulette-shell">
              <div class="roulette-window" id="gw-roulette-window"><div class="roulette-strip" id="gw-roulette-strip"></div></div>
              <span class="roulette-pointer" aria-hidden="true"></span>
            </div>` : `
            <div class="gw-wheel-wrap">
              <canvas id="gw-wheel" width="380" height="380" aria-label="Колесо фортуны"></canvas>
              <span class="gw-wheel-pointer" aria-hidden="true"></span>
            </div>`)}

            <div class="gw-stage-side">
              <div class="gw-stage-mode">${isRoll ? 'Ролл · по слову' : (isRandomizer ? 'Рандомайзер' : 'Колесо фортуны')}</div>
              <button class="btn btn-primary btn-gw-spin" type="button" id="gw-spin" data-act="gw-spin"${pool.length ? '' : ' disabled'}>${spinLabel}</button>
              <div class="gw-visual-result" id="gw-result">${resultText}</div>
              <span class="hint" id="gw-pool-hint">${gwPoolText(g)}</span>
            </div>
          </div>
        </div>

        ${gwStartCardHtml(g, settings, entries, minutesLeft)}
      </div>
    </div>
  `;

  GW_UI.sig = gwSig(g);
  setupGiveawayVisuals(pool);
}

/* ------------------------- колесо и рулетка -------------------------- */

function gwDrawWheel(ctx, size, entries, rot) {
  const cx = size / 2;
  const cy = size / 2;
  const radius = size / 2 - 12;
  ctx.clearRect(0, 0, size, size);

  if (!entries.length) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#121722';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#7d8798';
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Нет участников', cx, cy);
    return;
  }

  const n = entries.length;
  const seg = (Math.PI * 2) / n;
  for (let i = 0; i < n; i++) {
    const start = -Math.PI / 2 - seg / 2 + i * seg + rot;
    const end = start + seg;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, start, end);
    ctx.closePath();
    ctx.fillStyle = GW_COLORS[i % GW_COLORS.length];
    ctx.globalAlpha = i % 2 ? 0.88 : 1;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(8, 10, 14, 0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();

    const mid = -Math.PI / 2 + i * seg + rot;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(mid);
    ctx.fillStyle = '#081019';
    ctx.font = `700 ${n > 18 ? 9 : (n > 12 ? 10 : 12)}px system-ui, sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(entries[i].display || entries[i].login).slice(0, 18), radius - 16, 0);
    ctx.restore();
  }

  ctx.beginPath();
  ctx.arc(cx, cy, 44, 0, Math.PI * 2);
  ctx.fillStyle = '#0d1118';
  ctx.fill();
  ctx.strokeStyle = 'rgba(77,157,255,0.5)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#dbe9ff';
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('Boombot', cx, cy);
}

function setupGiveawayVisuals(pool) {
  GW_ANIM.wheel++;
  GW_ANIM.roulette++;
  GW_WHEEL.rot = 0;
  GW_BUSY = false;

  const canvas = $('#gw-wheel');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    if (ctx) gwDrawWheel(ctx, 380, gwWheelEntries(pool), 0);
  }

  const strip = $('#gw-roulette-strip');
  if (strip) {
    if (!pool.length) {
      strip.innerHTML = '<div class="roulette-item">Нет участников</div>';
    } else {
      const items = [];
      for (let i = 0; i < 24; i++) items.push(pool[i % pool.length]);
      strip.innerHTML = items.map(e => `<div class="roulette-item">${esc(e.display || e.login)}</div>`).join('');
      strip.style.transform = 'translateY(0)';
    }
  }
}

async function animateGwWheel(pool, winner, speed) {
  const canvas = $('#gw-wheel');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const list = gwWheelEntries(pool, winner);
  const idx = Math.max(0, list.findIndex(e => e.login === winner.login));
  const n = list.length;
  const seg = (Math.PI * 2) / n;
  const jitter = (Math.random() - 0.5) * seg * 0.35;
  const targetMod = -idx * seg + jitter;
  const twoPi = Math.PI * 2;
  const cur = GW_WHEEL.rot;
  const turns = speed === 'fast' ? 1.5 : 6;
  const target = cur + twoPi * turns + (((targetMod - cur) % twoPi) + twoPi) % twoPi;
  const token = ++GW_ANIM.wheel;
  const started = performance.now();
  const duration = speed === 'fast' ? 700 : 4600;

  await new Promise(resolve => {
    const tick = now => {
      if (token !== GW_ANIM.wheel) return resolve();
      const k = Math.min(1, (now - started) / duration);
      const ease = 1 - Math.pow(1 - k, 3);
      GW_WHEEL.rot = cur + (target - cur) * ease;
      gwDrawWheel(ctx, 380, list, GW_WHEEL.rot);
      if (k < 1) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });

  if (token === GW_ANIM.wheel) {
    GW_WHEEL.rot = ((target % twoPi) + twoPi) % twoPi;
    gwDrawWheel(ctx, 380, list, GW_WHEEL.rot);
  }
}

async function animateGwRoulette(pool, winner, speed) {
  const windowEl = $('#gw-roulette-window');
  const strip = $('#gw-roulette-strip');
  if (!windowEl || !strip || !pool.length) return;

  const itemH = 44;
  const total = speed === 'fast' ? 30 : 64;
  const targetIndex = total - (speed === 'fast' ? 5 : 10);
  const items = [];
  for (let i = 0; i < total; i++) items.push(pool[i % pool.length]);
  items[targetIndex] = winner;

  strip.innerHTML = items.map((e, i) => `<div class="roulette-item${i === targetIndex ? ' win' : ''}">${esc(e.display || e.login)}</div>`).join('');
  strip.style.transition = 'none';
  strip.style.transform = 'translateY(0)';

  const endY = -(targetIndex * itemH + itemH / 2 - windowEl.clientHeight / 2);
  const token = ++GW_ANIM.roulette;
  const started = performance.now();
  const duration = speed === 'fast' ? 600 : 5200;

  await new Promise(resolve => {
    const tick = now => {
      if (token !== GW_ANIM.roulette) return resolve();
      const k = Math.min(1, (now - started) / duration);
      const ease = 1 - Math.pow(1 - k, 5);
      strip.style.transform = `translateY(${endY * ease}px)`;
      if (k < 1) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
}

function showGwWinner(winner, mode) {
  if (!winner) return;
  const name = winner.display || winner.login || 'зритель';
  const initial = String(name).slice(0, 1).toUpperCase();
  const avatar = winner.avatar
    ? `<img class="gw-winner-avatar" src="${esc(winner.avatar)}" alt="">`
    : `<div class="gw-winner-avatar gw-avatar-ph">${esc(initial)}</div>`;
  const msgs = (winner.messages || []).slice(-5);

  const m = openModal(`
    <div class="gw-winner">
      <div class="gw-winner-label">Победитель</div>
      <div class="gw-winner-avatar-wrap">${avatar}</div>
      <h3 class="gw-winner-nick">@${esc(name)}</h3>
      <div class="gw-winner-mode">${mode === 'roll' ? 'Ролл' : (mode === 'randomizer' ? 'Рандомайзер' : 'Колесо фортуны')}</div>
      <div class="gw-winner-chat">
        ${msgs.length
          ? msgs.map(msg => `<div class="gw-winner-msg"><span>${esc(msg.text)}</span><time>${gwTime(msg.at)}</time></div>`).join('')
          : '<div class="gw-winner-empty">Сообщений в чате пока нет</div>'}
      </div>
      <button class="btn btn-primary" type="button" data-modal="close">Закрыть</button>
    </div>`);
  m.back.classList.add('gw-winner-back');
  m.box.classList.add('gw-winner-box');
  const close = m.box.querySelector('[data-modal="close"]');
  if (close) close.addEventListener('click', m.close);
}

async function spinGiveaway() {
  if (GW_BUSY) return;
  const btn = $('#gw-spin');
  const out = $('#gw-result');
  GW_BUSY = true;
  if (btn) btn.disabled = true;
  if (out) out.textContent = 'Крутим…';

  let r;
  try {
    r = await api('/api/giveaway', { method: 'POST', body: { action: 'roll' } });
  } catch (err) {
    GW_BUSY = false;
    if (btn) btn.disabled = false;
    if (out) out.textContent = 'Не удалось выбрать победителя';
    return toast(err.message, 'err');
  }

  state.giveaway = r.giveaway || state.giveaway;
  GW_LIVE = {
    chat: r.chat || GW_LIVE.chat,
    active: r.active || GW_LIVE.active,
    blocked: r.blocked || GW_LIVE.blocked,
    windowMinutes: r.windowMinutes || GW_LIVE.windowMinutes,
    rollWord: r.rollWord || GW_LIVE.rollWord,
    rollCandidates: r.rollCandidates || GW_LIVE.rollCandidates,
    winnersHistory: r.winnersHistory || GW_LIVE.winnersHistory
  };

  const settings = gwSettings(state.giveaway || {});
  const winner = r.winner;
  const pool = (r.pool && r.pool.length) ? r.pool : [{ login: winner.login, display: winner.display }];

  if (settings.mode === 'wheel') await animateGwWheel(pool, winner, settings.speed);
  else if (settings.mode === 'randomizer') await animateGwRoulette(pool, winner, settings.speed);
  // Ролл без анимации: победитель показывается сразу.

  GW_BUSY = false;
  GW_UI.spun = true;
  GW_UI.sig = gwSig(state.giveaway);
  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Реролл';
  }
  if (out) out.innerHTML = `Победитель: <b>@${esc(winner.display || winner.login)}</b>`;
  gwPaintLive();
  showGwWinner(winner, settings.mode);
}

async function refreshGiveaway(force) {
  if (tab !== 'giveaway') return;
  try {
    const r = await api('/api/giveaway');
    const g = r.giveaway || {};
    const sig = gwSig(g);
    state.giveaway = g;
    GW_LIVE = {
      chat: r.chat || [],
      active: r.active || [],
      blocked: r.blocked || [],
      windowMinutes: r.windowMinutes || 10,
      rollWord: r.rollWord || (g && g.keyword) || 'ролл',
      rollCandidates: r.rollCandidates || [],
      winnersHistory: r.winnersHistory || (g && g.winnersHistory) || []
    };
    if (force || (!GW_BUSY && sig !== GW_UI.sig)) {
      return renderGiveaway();
    }
    gwPaintLive();
  } catch (_) { /* пропускаем */ }
}

document.addEventListener('click', e => {
  if (e.target && e.target.id === 'gift-claim-btn') { claimGift(); return; }
  if (e.target && e.target.id === 'gift-close-btn') { closeGiftModal('gift-claim-modal'); GIFT_UI.showing = null; return; }
  const gBackdrop = e.target.closest('#gift-modal');
  if (gBackdrop && e.target === gBackdrop) { closeGiftModal('gift-modal'); return; }
  const gcBackdrop = e.target.closest('#gift-claim-modal');
  if (gcBackdrop && e.target === gcBackdrop) { closeGiftModal('gift-claim-modal'); GIFT_UI.showing = null; return; }
  if (!e.target.closest('.gw-select')) {
    view.querySelectorAll('.gw-select.open').forEach(x => x.classList.remove('open'));
  }
});

/* ----------------------------- подключение ---------------------------- */

async function renderConnection() {
  const c = state.config || {};
  const conn = state.connection || {};
  const channels = state.channels || c.channels || [];
  const allBots = Array.isArray(c.bots) ? c.bots : [];
  const bots = allBots.slice(0, Number(c.botLimit) || 3);
  const botLimit = Number(c.botLimit) || 3;
  const active = c.channel || state.activeChannel || '';
  const joined = conn.joined || [];
  const inChat = !!active && joined.includes(active);
  const owner = isOwner();
  const me = viewer();

  let mod = { ready: false, moderator: false, code: '', error: '' };
  try {
    mod = await api('/api/mod-check');
  } catch (e) {
    mod = { ready: false, moderator: false, code: 'ERR', error: e.message };
  }

  const isMod = mod.moderator === true;
  const ready = !!(c.botConnected && c.broadcasterConnected && active);

  const stateBadge = inChat
    ? '<span class="badge lime">бот в чате</span>'
    : (ready && isMod
      ? '<span class="badge cyan">готов к подключению</span>'
      : '<span class="badge amber">не подключён</span>');

  let note = '';
  if (!bots.length) {
    note = '<div class="connect-note"><b>Аккаунты бота ещё не привязаны.</b> Добавьте до трёх аккаунтов в блоке «Аккаунты ботов» ниже — активный будет писать в чат.</div>';
  } else if (!c.broadcasterConnected) {
    if (me) {
      try {
        if (!sessionStorage.getItem('mb_bind_done')) {
          sessionStorage.setItem('mb_bind_done', '1');
          top.location.href = panelUrl('/auth/start?type=broadcaster&next=connect');
          view.innerHTML = '<div class="loading">Привязываю аккаунт…</div>';
          return;
        }
      } catch (_) {}
      note = `<div class="connect-note"><b>Нужен доступ Twitch.</b> <button class="link-btn" data-act="bind-user">Привязать аккаунт</button> — откроется авторизация Twitch в этой вкладке.</div>`;
    } else {
      note = `<div class="connect-note"><b>Войдите через Twitch.</b> <a class="link-btn" href="${panelUrl('/auth/start?type=broadcaster&next=connect')}" target="_top">Войти</a> — после входа аккаунт привяжется автоматически.</div>`;
    }
  } else if (!active) {
    note = '<div class="connect-note warn"><b>Не выбран канал.</b> Выберите канал в списке ниже.</div>';
  } else if (mod.code === 'NOT_MOD' || (ready && !isMod && mod.code !== 'API' && mod.code !== 'ERR')) {
    note = `<div class="connect-note warn">
      <b>Бот не отмечен модератором канала <span class="mono">${esc(active)}</span>.</b>
      Это не мешает работе: таймауты и баны выполняются через API канала. Для статуса модератора напиши
      <span class="code-inline">/mod ${esc(c.botLogin || 'имя_бота')}</span> и нажми <button class="link-btn" data-act="mod-check">проверить снова</button>.
    </div>`;
  } else if (mod.code === 'API' || mod.code === 'ERR') {
    note = `<div class="connect-note warn"><b>Не удалось проверить модератора.</b> ${esc(mod.error || 'Twitch не ответил')}. На работу таймаутов и банов это не влияет.</div>`;
  } else if (isMod) {
    note = `<div class="connect-note ok"><b>Бот модератор.</b> Всё готово — можно входить в чат канала <span class="mono">${esc(active)}</span>.</div>`;
  }

  const botRows = bots.length ? bots.map(b => `
    <div class="bot-account${b.active ? ' active' : ''}">
      <div class="bot-account-main">
        <span class="dot ${b.connected ? 'on' : 'off'}"></span>
        <div>
          <b>@${esc(b.login)}</b>
          <span>${esc(b.displayName || b.login)}${b.userId ? ' · id ' + esc(b.userId) : ''}</span>
        </div>
      </div>
      <div class="bot-account-badges">
        ${b.active ? '<span class="badge cyan">активный</span>' : ''}
        <span class="badge ${b.connected ? 'lime' : 'amber'}">${b.connected ? 'токен есть' : 'нет токена'}</span>
      </div>
      <div class="bot-account-actions">
        <button class="btn btn-mini btn-danger btn-ghost" data-act="bot-remove" data-bot="${esc(b.id || b.login)}">Отвязать</button>
      </div>
    </div>`).join('') : empty('Пока ни один аккаунт бота не привязан.');

  const canAddBot = bots.length < botLimit;
  const activeIndex = Math.max(0, bots.findIndex(b => b.active));
  const botIds = bots.map(b => b.id || b.login).join(',');

  const channelRows = channels.length ? channels.map(item => {
    const ch = item.channel;
    const isActive = ch === active;
    const inThisChat = joined.includes(ch);
    return `<div class="channel-row${isActive ? ' active' : ''}">
      <div class="channel-main">
        <span class="dot ${inThisChat ? 'on' : (item.connected ? 'warn' : 'off')}"></span>
        <div>
          <b>#${esc(ch)}</b>
          <span>${esc(item.displayName || item.login || ch)}</span>
        </div>
      </div>
      <div class="channel-badges">
        ${isActive ? '<span class="badge cyan">выбран</span>' : ''}
        ${inThisChat
          ? '<span class="badge lime">в чате</span>'
          : (item.connected ? '<span class="badge">подключён</span>' : '<span class="badge amber">нет токена</span>')}
      </div>
      <div class="channel-actions">
        ${isActive ? '' : `<button class="btn btn-mini" data-act="channel-select" data-channel="${esc(ch)}">Открыть</button>`}
        ${inThisChat
          ? `<button class="btn btn-mini btn-ghost" data-act="chat-disconnect" data-channel="${esc(ch)}">Выйти</button>`
          : `<button class="btn btn-mini btn-primary" data-act="channel-connect" data-channel="${esc(ch)}"${c.botConnected ? '' : ' disabled'}>Подключить</button>`}
        <button class="btn btn-mini btn-danger btn-ghost" data-act="logout-channel" data-channel="${esc(ch)}">Отвязать</button>
      </div>
    </div>`;
  }).join('') : empty('Каналов пока нет. Привяжите аккаунт пользователя — он появится в списке.');

  view.innerHTML = `
    <div class="connect-card">
      <div class="connect-head">
        <div>
          <h3>Подключить бота к каналу</h3>
          <p>До трёх аккаунтов бота. Активный бот пишет в каждый канал, который его подключил.</p>
        </div>
        ${stateBadge}
      </div>

      <div class="connect-steps">
        <div class="connect-step ${bots.length ? 'done' : ''}">
          <span class="step-num">${bots.length ? '✓' : '1'}</span>
          <div class="step-body">
            <b>Аккаунты бота</b>
            <span>Можно привязать до трёх Twitch-аккаунтов. Переключение — ползунком в блоке ниже.</span>
            <span class="step-meta">${bots.length ? bots.map(b => '@' + b.login).join(' · ') : 'аккаунт не привязан'}</span>
          </div>
          ${bots.length
            ? `<span class="step-state ok">${bots.length} из ${botLimit}</span>`
            : (owner
              ? '<button class="btn btn-primary btn-mini" data-act="bot-add">Привязать</button>'
              : '<span class="hint">только владелец</span>')}
        </div>
      </div>

      ${note}
      <p class="connect-wish">Желаем удачи в настройке нашего бота!</p>
    </div>

    <div class="section-title"><h2>Аккаунты ботов</h2><span class="hint">${bots.length} из ${botLimit} · максимум ${botLimit}</span></div>
    <div class="card">
      <div class="bot-accounts">${botRows}</div>
      <div class="row-tight" style="margin-top:14px">
        ${canAddBot
          ? `<button class="btn btn-primary" data-act="bot-add">${bots.length ? 'Добавить новый аккаунт бота' : 'Привязать аккаунт бота'}</button>`
          : `<span class="badge lime">привязано ${bots.length} из ${botLimit}</span>`}
        <span class="hint">${canAddBot ? `осталось ${botLimit - bots.length} ${botLimit - bots.length === 1 ? 'слот' : 'слота'}` : 'больше трёх аккаунтов добавить нельзя'}</span>
      </div>

      ${bots.length > 1 ? `
        <div class="bot-switch">
          <div class="bot-switch-copy">
            <h3>Активный бот</h3>
            <p>Ползунок останавливается только на привязанных аккаунтах. Сейчас пишет <b>@${esc((bots.find(b => b.active) || bots[0]).login)}</b>.</p>
          </div>
          <div class="bot-switch-control">
            <div class="bot-slider-wrap">
              <input class="bot-slider" id="bot-slider" type="range" min="0" max="${bots.length - 1}" step="1" value="${activeIndex}" data-ids="${esc(botIds)}" aria-label="Активный аккаунт бота">
            </div>
            <div class="bot-switch-labels">
              ${bots.map((b, i) => `<span class="${i === activeIndex ? 'on' : ''}">@${esc(b.login)}</span>`).join('')}
            </div>
          </div>
        </div>` : `<p class="hint" style="margin:14px 0 0">Добавьте второй аккаунт бота — появится вертикальный ползунок переключения.</p>`}
    </div>

    <div class="section-title"><h2>Каналы</h2><span class="hint">${channels.length} ${channels.length === 1 ? 'канал' : 'каналов'} · данные, команды и баллы у каждого свои</span></div>
    <div class="card">
      <div class="channel-list">${channelRows}</div>
      <div class="callout info" style="margin-top:16px">
        <span>➕</span>
        <div>Чтобы подключить ещё один канал, привяжи его Twitch-аккаунт. Затем выдай боту модератора в этом канале и нажми «Подключить».</div>
      </div>
      <div class="row-tight" style="margin-top:14px">
        <a class="btn btn-primary" href="${panelUrl('/auth/start?type=broadcaster')}" target="_blank" rel="noopener">Добавить канал</a>
      </div>
    </div>

    <div class="connect-tip">
      Имя бота, замок и настройки Twitch-приложения переехали во вкладку
      <button class="link-btn" data-act="goto" data-tab="botsettings">Настройка бота</button>.
    </div>
  `;
}

/* -------------------------------- опросы ------------------------------ */

async function renderPoll() {
  const r = await api('/api/poll');
  const p = r.poll || {};
  const options = Array.isArray(p.options) ? p.options : [];
  const total = options.reduce((n, o) => n + (o.votes || 0), 0);
  const max = Math.max(1, ...options.map(o => o.votes || 0));
  const active = !!p.active;

  const bars = options.length ? `<div class="poll-list">${options.map((o, i) => {
    const pct = total ? Math.round((o.votes || 0) / total * 100) : 0;
    const width = total ? Math.max(3, Math.round((o.votes || 0) / max * 100)) : 0;
    return `<div class="poll-row">
      <div class="poll-row-head"><span>${i + 1}. ${esc(o.text)}</span><b>${fmt(o.votes || 0)} · ${pct}%</b></div>
      <div class="poll-bar"><i style="width:${width}%"></i></div>
    </div>`;
  }).join('')}</div>` : empty('Вариантов пока нет.');

  const when = active && p.endsAt
    ? `до ${new Date(p.endsAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`
    : 'без ограничения времени';

  view.innerHTML = `
    <div class="grid grid-main">
      <div class="card">
        <div class="card-head">
          <div>
            <h3>${p.question ? esc(p.question) : 'Опрос в чате'}</h3>
            <p>${active ? `идёт · ${when} · голосов ${fmt(total)}` : (p.result ? 'завершён' : 'запусти новый опрос')}</p>
          </div>
          <span class="badge ${active ? 'lime' : ''}">${active ? 'активен' : 'не запущен'}</span>
        </div>
        ${bars}
        ${p.result ? `<div class="callout info" style="margin-top:14px"><span>📊</span><div>${esc(p.result)}</div></div>` : ''}
        <div class="row-tight" style="margin-top:16px">
          ${active ? `<button class="btn btn-danger" data-act="poll-stop">Завершить опрос</button>` : ''}
          ${options.length ? `<button class="btn btn-ghost" data-act="poll-reset">Сбросить</button>` : ''}
        </div>
        <div class="hint" style="margin-top:10px">Зрители голосуют в чате: <span class="mono">!vote 1</span> · сменить голос можно в любой момент.</div>
      </div>

      <div class="card">
        <div class="card-head"><div><h3>Новый опрос</h3><p>вопрос и варианты — каждый с новой строки</p></div></div>
        <form data-form="poll">
          <div class="field">
            <label>Вопрос</label>
            <input class="input" name="question" maxlength="200" required placeholder="Какой фильм смотрим в субботу?">
          </div>
          <div class="field">
            <label>Варианты</label>
            <textarea class="textarea" name="options" required placeholder="Хоррор&#10;Комедия&#10;Аниме"></textarea>
            <span class="hint">от 2 до 8 вариантов</span>
          </div>
          <div class="row">
            <div class="field" style="max-width:160px">
              <label>Длительность, мин</label>
              <input class="input" name="minutes" type="number" min="0" max="1440" value="10">
              <span class="hint">0 — без таймера</span>
            </div>
            <button class="btn btn-primary" type="submit">Запустить</button>
          </div>
        </form>
      </div>
    </div>

    <div class="section-title"><h2>Как это работает</h2></div>
    <div class="card">
      <ul class="hint-list">
        <li>Опрос объявляется в чате автоматически, вместе с номерами вариантов.</li>
        <li>Голос — <span class="mono">!vote 2</span>; повторный голос меняет выбор, а не добавляет новый.</li>
        <li>Когда время выйдет, бот сам подведёт итог и назовёт победителя.</li>
        <li>Модератор может запустить опрос и из чата: <span class="mono">!poll start Вопрос | Да | Нет | 10</span>.</li>
      </ul>
    </div>
  `;
}

/* --------------------------- аудитория -------------------------------- */

let _audLib = { open: false, kind: 'photo' };

function audMediaLabel(url, kind) {
  const fx = (((state || {}).settings || {}).audience || {}).effect || {};
  const list = kind === 'audio' ? (fx.audioLibrary || []) : (fx.photoLibrary || []);
  const found = Array.isArray(list) ? list.find(x => x && x.url === url) : null;
  if (found && found.name) return found.name;
  if (!url) return kind === 'audio' ? 'MP3 пока не загружен' : 'Фото пока не загружено';
  try {
    const part = String(url).split('/').pop() || '';
    return part || 'Загруженный файл';
  } catch (_) { return 'Загруженный файл'; }
}

function renderAudLibModal() {
  const root = $('#aud-lib-root');
  if (!root) return;
  if (!_audLib.open) { root.innerHTML = ''; return; }
  const fx = (((state || {}).settings || {}).audience || {}).effect || {};
  const kind = _audLib.kind === 'audio' ? 'audio' : 'photo';
  const list = (kind === 'audio' ? fx.audioLibrary : fx.photoLibrary) || [];
  const selected = kind === 'audio' ? String(fx.audioUrl || '') : String(fx.photoUrl || '');
  const items = Array.isArray(list) ? list.slice().sort((a, b) => (b.at || 0) - (a.at || 0)) : [];
  root.innerHTML = `
    <div class="aud-lib-backdrop" data-act="aud-lib-close">
      <div class="aud-lib-modal">
        <div class="aud-lib-head">
          <h3>Сохранённые файлы</h3>
          <button class="btn btn-mini btn-ghost" type="button" data-act="aud-lib-close">✕</button>
        </div>
        <div class="aud-lib-tabs">
          <button class="btn btn-mini ${kind === 'photo' ? 'btn-primary' : ''}" type="button" data-act="aud-lib-tab" data-kind="photo">Фото</button>
          <button class="btn btn-mini ${kind === 'audio' ? 'btn-primary' : ''}" type="button" data-act="aud-lib-tab" data-kind="audio">Музыка</button>
        </div>
        <div class="aud-lib-list">
          ${items.length ? items.map(item => {
            const active = item.url === selected;
            const when = item.at ? new Date(item.at).toLocaleString('ru-RU') : '';
            return `
              <button type="button" class="aud-lib-item ${active ? 'active' : ''}" data-act="aud-lib-pick" data-kind="${kind}" data-url="${esc(item.url || '')}">
                ${kind === 'photo'
                  ? `<img class="aud-lib-thumb" src="${esc(item.url || '')}" alt="">`
                  : `<div class="aud-lib-thumb aud-lib-thumb-audio">MP3</div>`}
                <span class="aud-lib-meta">
                  <b>${esc(item.name || 'Файл')}</b>
                  <span>${active ? 'Используется сейчас' : 'Сохранено ранее'}${when ? ' · ' + esc(when) : ''}</span>
                </span>
              </button>`;
          }).join('') : `<div class="empty">${kind === 'photo' ? 'Сохранённых фото пока нет. Загрузите изображение — оно появится здесь.' : 'Сохранённой музыки пока нет. Загрузите MP3 — он появится здесь.'}</div>`}
        </div>
      </div>
    </div>`;
}

async function renderAudience() {
  const a = (state.settings && state.settings.audience) || {};
  const join = a.join || {};
  const leave = a.leave || {};
  const fx = a.effect || {};
  const enabled = a.enabled !== false;
  const joinOn = join.enabled !== false;
  const leaveOn = leave.enabled === true;
  const delay = Math.min(20, Math.max(1, Number(join.delay) || 5));
  const playSec = Math.min(10, Math.max(1, Math.round(Number(fx.playSec) || 5)));
  const fadeSec = Math.min(10, Math.max(1, Math.round(Number(fx.fadeSec) || 2)));
  const volume = Math.min(100, Math.max(0, Math.round(Number(fx.volume ?? 100))));
  const photoUrl = String(fx.photoUrl || '');
  const audioUrl = String(fx.audioUrl || '');
  const caption = fx.caption == null ? 'приветствую на моем канале !' : String(fx.caption);
  const captionColor = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(fx.captionColor || '')) ? String(fx.captionColor) : '#ffffff';
  const photoPreview = photoUrl
    ? `<img src="${esc(photoUrl)}" alt="Фото для OBS">`
    : '<span class="hint">Фото пока не загружено</span>';
  const audioPreview = audioUrl
    ? `<audio controls preload="none" src="${esc(audioUrl)}"></audio>`
    : '<span class="hint">MP3 пока не загружен</span>';

  let overlayUrl = '';
  try {
    const link = await api('/api/audience/overlay');
    if (link && link.urlPath) overlayUrl = location.origin + link.urlPath;
  } catch (_) {}
  const overlayText = overlayUrl || 'Не удалось получить ссылку — обновите страницу';

  view.innerHTML = `
    <form data-form="audience">
      <div class="card">
        <div class="card-head">
          <div>
            <h3>Отслеживание аудитории</h3>
            <p>бот пишет в чат, когда на канал подписываются или отписываются</p>
          </div>
          ${sw('enabled', enabled, enabled ? 'включено' : 'выключено')}
        </div>
        <p class="hint" style="margin:0">Работает по списку фолловеров Twitch. Нужен привязанный канал и право «moderator:read:followers» — оно уже входит в стандартное подключение.</p>
      </div>

      <div class="section-title"><h2>При присоединении пользователя</h2><span class="hint">новый фолловер</span></div>
      <div class="card">
        <div class="card-head">
          <div><h3>Новый пользователь</h3><p>сообщение о том, кто подписался на канал</p></div>
          ${sw('join.enabled', joinOn, joinOn ? 'включено' : 'выключено')}
        </div>
        <div class="field">
          <label for="aud-join-msg">При присоединении пользователя</label>
          <input class="input" id="aud-join-msg" name="join.message" maxlength="300" value="${esc(join.message || '')}" placeholder="Новый пользователь на моём стриме ({user})">
          <span class="hint">{user} заменится на ник. Если не указать — ник добавится в скобках.</span>
        </div>
        <div class="field" style="margin-bottom:0">
          <label for="aud-join-delay">Когда отправить сообщение · <b id="aud-join-delay-label">${delay} сек</b></label>
          <input class="slider" id="aud-join-delay" type="range" min="1" max="20" step="1" name="join.delay" value="${delay}">
          <div class="slider-scale"><span>1 сек</span><span>20 сек</span></div>
        </div>
      </div>

      <div class="audience-divider" role="separator" aria-hidden="true"><span></span></div>

      <div class="section-title"><h2>При отсоединении от канала</h2><span class="hint">отписка от канала</span></div>
      <div class="card">
        <div class="card-head">
          <div><h3>Пользователь ушёл</h3><p>сообщение о том, кто отписался от канала</p></div>
          ${sw('leave.enabled', leaveOn, leaveOn ? 'включено' : 'выключено')}
        </div>
        <div class="field">
          <label for="aud-leave-msg">Сообщение при отсоединении от канала</label>
          <input class="input" id="aud-leave-msg" name="leave.message" maxlength="300" value="${esc(leave.message || '')}" placeholder="Пользователь решил покинуть мой канал ({user})">
          <span class="hint">{user} заменится на ник. Если не указать — ник добавится в скобках.</span>
        </div>
        <p class="hint" style="margin:0">Уход определяется по списку фолловеров: сообщение может прийти с задержкой до 15 секунд.</p>
      </div>

      <div class="audience-divider" role="separator" aria-hidden="true"><span></span></div>

      <div class="section-title"><h2>Звуковой эффект и фото при отслеживании</h2><span class="hint">для OBS Studio</span></div>
      <div class="card">
        <div class="card-head">
          <div><h3>Фото и MP3 для нового фолловера</h3><p>срабатывает вместе с сообщением в чате</p></div>
          ${sw('effect.enabled', fx.enabled === true, fx.enabled === true ? 'включено' : 'выключено')}
        </div>

        <div class="callout info obs-link">
          <div>
            <div class="callout-title">Ссылка для OBS Studio</div>
            <div class="code" id="aud-overlay-url">${esc(overlayText)}</div>
            <span class="hint">Добавьте её в OBS как источник «Браузер». У каждого пользователя своя ссылка и свои файлы.</span>
          </div>
          <button class="btn btn-mini" type="button" data-act="copy" data-copy="${esc(overlayUrl)}">Копировать</button>
        </div>

        <div class="field">
          <label for="aud-photo-file">Фото · только изображение, видео нельзя</label>
          <div class="aud-file-row">
            <input class="input" id="aud-photo-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-aud-upload="photo">
            <button class="btn btn-icon aud-lib-btn" type="button" data-act="aud-lib-open" data-kind="photo" title="Сохранённые фото" aria-label="Сохранённые фото">📁</button>
          </div>
          <input type="hidden" name="effect.photoUrl" id="aud-photo-url" value="${esc(photoUrl)}">
          <div class="hint" id="aud-photo-name">${esc(audMediaLabel(photoUrl, 'photo'))}</div>
          <div class="media-preview" id="aud-photo-preview">${photoPreview}</div>
        </div>

        <div class="field">
          <label for="aud-audio-file">Звук · только MP3</label>
          <div class="aud-file-row">
            <input class="input" id="aud-audio-file" type="file" accept="audio/mpeg,.mp3" data-aud-upload="audio">
            <button class="btn btn-icon aud-lib-btn" type="button" data-act="aud-lib-open" data-kind="audio" title="Сохранённая музыка" aria-label="Сохранённая музыка">📁</button>
          </div>
          <input type="hidden" name="effect.audioUrl" id="aud-audio-url" value="${esc(audioUrl)}">
          <div class="hint" id="aud-audio-name">${esc(audMediaLabel(audioUrl, 'audio'))}</div>
          <div class="media-preview" id="aud-audio-preview">${audioPreview}</div>
          <div class="field" style="margin-top:10px;margin-bottom:0">
            <label for="aud-audio-volume">Громкость предпрослушивания · <b id="aud-audio-volume-label">${volume}%</b></label>
            <input class="slider" id="aud-audio-volume" type="range" min="0" max="100" step="1" name="effect.volume" value="${volume}">
            <div class="slider-scale"><span>0%</span><span>100%</span></div>
            <span class="hint">Этот уровень сохраняется и используется при фоллоу в OBS.</span>
          </div>
        </div>

        <div class="split">
          <div class="field">
            <label for="aud-caption">Текст под картинкой</label>
            <input class="input" id="aud-caption" name="effect.caption" maxlength="120" value="${esc(caption)}" placeholder="приветствую на моем канале !">
            <span class="hint">Показывается в OBS под фото во время эффекта</span>
          </div>
          <div class="field">
            <label for="aud-caption-color">Цвет текста</label>
            <div class="aud-color-row">
              <input class="input" id="aud-caption-color" type="color" name="effect.captionColor" value="${esc(captionColor)}">
              <span class="hint">Цвет надписи под картинкой</span>
            </div>
          </div>
        </div>

        <div class="field">
          <label for="aud-play-time">Сколько играть музыку · <b id="aud-play-label">${playSec} сек</b></label>
          <input class="slider" id="aud-play-time" type="range" min="1" max="10" step="1" name="effect.playSec" value="${playSec}">
          <div class="slider-scale"><span>1 сек</span><span>10 сек</span></div>
        </div>

        <div class="field">
          <label for="aud-fade-time">Плавное исчезновение · <b id="aud-fade-label">${fadeSec} сек</b></label>
          <input class="slider" id="aud-fade-time" type="range" min="1" max="10" step="1" name="effect.fadeSec" value="${fadeSec}">
          <div class="slider-scale"><span>1 сек</span><span>10 сек</span></div>
        </div>

        <div class="row-tight">
          <button class="btn btn-mini" type="button" data-act="audience-test">Проверить эффект</button>
          <span class="hint">В OBS включите «Управлять звуком через веб-источник», чтобы слышать MP3.</span>
        </div>
      </div>

      <div id="aud-lib-root"></div>

      <div class="row-tight" style="margin-top:18px;align-items:center">
        <button class="btn btn-primary" type="submit">Сохранить</button>
        <span class="hint">${enabled ? 'Настройки применяются сразу после сохранения.' : 'Включите отслеживание, чтобы сообщения отправлялись в чат.'}</span>
      </div>
    </form>`;

  const bindSlider = (id, labelId) => {
    const input = $(id);
    const out = $(labelId);
    if (input && out) input.addEventListener('input', () => { out.textContent = input.value + ' сек'; });
  };
  bindSlider('#aud-join-delay', '#aud-join-delay-label');
  bindSlider('#aud-play-time', '#aud-play-label');
  bindSlider('#aud-fade-time', '#aud-fade-label');
  const form = $('form[data-form="audience"]');
  if (!form) return;
  const audVol = document.getElementById('aud-audio-volume');
  const audVolLabel = document.getElementById('aud-audio-volume-label');
  const applyAudVol = () => {
    const v = Math.min(100, Math.max(0, Math.round(Number(audVol?.value ?? 100))));
    if (audVolLabel) audVolLabel.textContent = v + '%';
    form.querySelectorAll('#aud-audio-preview audio').forEach(a => { a.volume = v / 100; });
  };
  if (audVol) audVol.addEventListener('input', applyAudVol);
  applyAudVol();
  for (const input of form.querySelectorAll('[data-aud-upload]')) {
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const kind = input.dataset.audUpload;
      const name = String(file.name || '');
      const type = String(file.type || '').toLowerCase();
      if (kind === 'photo' && !/^image\/(png|jpeg|webp|gif)$/.test(type)) {
        input.value = '';
        return toast('Можно загрузить только фото: PNG, JPG, WEBP или GIF', 'err');
      }
      if (kind === 'audio' && (!/\.mp3$/i.test(name) || !['audio/mpeg', 'audio/mp3', ''].includes(type))) {
        input.value = '';
        return toast('Можно загрузить только MP3', 'err');
      }
      await withBusy(input, async () => {
        try {
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || '').split(',').pop() || '');
            reader.onerror = () => reject(new Error('не удалось прочитать файл'));
            reader.readAsDataURL(file);
          });
          const res = await api('/api/audience/upload', {
            method: 'POST',
            timeout: 60000,
            body: { kind, name, mime: type, data: base64 }
          });
          if (!form.isConnected) return;
          if (res && res.audience) state.settings.audience = res.audience;
          const hidden = $(kind === 'photo' ? '#aud-photo-url' : '#aud-audio-url');
          const preview = $(kind === 'photo' ? '#aud-photo-preview' : '#aud-audio-preview');
          const nameEl = $(kind === 'photo' ? '#aud-photo-name' : '#aud-audio-name');
          if (hidden) hidden.value = res.url || '';
          if (preview) {
            preview.innerHTML = kind === 'photo'
              ? `<img src="${esc(res.url)}" alt="Фото для OBS">`
              : `<audio controls preload="none" src="${esc(res.url)}"></audio>`;
            if (kind === 'audio') applyAudVol();
          }
          if (nameEl) nameEl.textContent = audMediaLabel(res.url || '', kind);
          input.value = '';
          renderAudLibModal();
          toast(kind === 'photo' ? 'Фото загружено — нажмите «Сохранить»' : 'MP3 загружен — нажмите «Сохранить»', 'ok');
        } catch (err) {
          input.value = '';
          toast(err.message, 'err');
        }
      });
    });
  }

  renderAudLibModal();
}

/* ----------------------- настройки и статус ---------------------------- */

function themePresetId(css) {
  const hit = THEME_FONT_PRESETS.find(f => f.css === css);
  return hit ? hit.id : 'custom';
}

function readSettingsThemeForm() {
  const color = $('#set-text-color');
  const preset = $('#set-font-preset');
  const custom = $('#set-font-custom');
  const fontFamily = preset && preset.value === 'custom'
    ? (custom ? custom.value : '')
    : ((THEME_FONT_PRESETS.find(f => f.id === (preset ? preset.value : '')) || THEME_FONT_PRESETS[0]).css);
  return normalizeThemeClient({ textColor: color ? color.value : '', fontFamily });
}

function previewSettingsTheme() {
  const t = readSettingsThemeForm();
  const prev = $('#settings-preview');
  if (prev) {
    prev.style.color = t.textColor;
    prev.style.fontFamily = t.fontFamily;
  }
  const pick = $('#set-text-color');
  const txt = $('#set-text-color-text');
  if (txt && pick) txt.value = pick.value;
  syncSettingsFontState();
}

function syncSettingsFontState() {
  const preset = $('#set-font-preset');
  const custom = $('#set-font-custom');
  if (!custom) return;
  const on = preset && preset.value === 'custom';
  custom.disabled = !on;
  custom.placeholder = on ? 'Например: "Trebuchet MS", sans-serif' : 'Включится при выборе «Свой шрифт»';
}

function renderStatusCard(statusRaw) {
  const info = statusRaw && statusRaw.level ? statusRaw : statusInfoClient((statusRaw && statusRaw.seconds) || 0);
  const box = $('#settings-status');
  if (!box) return;
  const next = info.nextName
    ? `До уровня «${esc(info.nextName)}» осталось ${esc(fmtDuration(info.nextSeconds))}`
    : 'Это максимальный уровень, вы достигли вершины.';
  const levels = (state && state.statusLevels) || STATUS_FALLBACK;
  box.innerHTML = `
    <div class="status-level-head">
      <div>
        <div class="status-level-name" style="--level-color:${esc(info.color)}">${esc(String(info.level))} уровень · ${esc(info.name)}</div>
        <div class="hint">Времени на сайте: <b>${esc(fmtDuration(info.seconds))}</b> · прогресс ${esc(String(info.percent))}%</div>
      </div>
      <span class="badge level-badge" style="--level-color:${esc(info.color)}">${esc(String(info.percent))}%</span>
    </div>
    <div class="level-scale" style="--level-color:${esc(info.color)};--level-pct:${esc(String(info.percent))}%">
      <i></i>
    </div>
    <div class="level-steps">
      ${levels.map(l => {
        const done = info.seconds >= l.at;
        const cur = info.level === l.level;
        return `<span class="level-step ${done ? 'done' : ''} ${cur ? 'cur' : ''}" style="--level-color:${esc(l.color)}" title="от ${esc(fmtDuration(l.at))}">${esc(String(l.level))}. ${esc(l.name)}</span>`;
      }).join('')}
    </div>
    <div class="hint" style="margin-top:10px">${next}</div>`;
}

function updateSettingsStatus() {
  if (tab !== 'settings') return;
  const st = state && state.status ? state.status : statusInfoClient(0);
  renderStatusCard(st);
  const stBox = document.getElementById('settings-status');
  if (isOwner() && stBox && !document.getElementById('owner-status-apply')) {
    const levels = (state && state.statusLevels) || STATUS_FALLBACK;
    stBox.insertAdjacentHTML('beforeend', `
      <div class="field" style="margin-top:14px">
        <label>Статус аккаунта (только владелец)</label>
        <div class="row-tight">
          <select class="input" id="owner-status-level">${levels.map(l => `<option value="${l.level}" ${Number(st.level)===Number(l.level)?'selected':''}>${l.level}. ${esc(l.name)}</option>`).join('')}</select>
          <button class="btn btn-primary btn-mini" type="button" id="owner-status-apply">Выдать себе статус</button>
        </div>
        <span class="hint">Можно сразу поставить себе нужный уровень статуса.</span>
      </div>`);
    bindOwnerStatusApply();
  } else {
    const sel = document.getElementById('owner-status-level');
    if (sel) sel.value = String(st.level || 1);
  }
}

function subInfo() {
  return (state && state.subscription) || {};
}
function hasSub() {
  const s = subInfo();
  return !!(s.subscription && s.subscription.active);
}
function subPendingGift() {
  const s = subInfo();
  return s.pendingGift || null;
}
function subStatusLabel(sub) {
  if (!sub || !sub.active) return 'Нет активной подписки';
  if (sub.type === 'owner') return 'Активна: бесплатный доступ владельца';
  if (sub.type === 'gift') return 'Активна: подарок';
  if (sub.type === 'grant') return 'Активна: выдана владельцем';
  if (sub.type === 'paid') return 'Активна: оплачена';
  return 'Активна';
}

let GIFT_UI = { showing: null, claiming: false };

function closeGiftModal(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = true;
}
function openGiftModal(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = false;
}

function maybeShowGiftModal() {
  const gift = subPendingGift();
  if (!gift || !isAuthed()) return;
  if (GIFT_UI.showing === gift.id) return;
  if (document.getElementById('gift-claim-modal') && !document.getElementById('gift-claim-modal').hidden) return;
  GIFT_UI.showing = gift.id;
  const text = document.getElementById('gift-modal-text');
  if (text) text.textContent = `${gift.fromDisplayName || gift.fromLogin || 'Пользователь'} подарил(а) вам платную подписку.`;
  openGiftModal('gift-modal');
}

async function claimGift() {
  const gift = subPendingGift();
  if (!gift || GIFT_UI.claiming) return;
  GIFT_UI.claiming = true;
  try {
    const r = await api('/api/subscription/gift/claim', { method: 'POST', body: { giftId: gift.id } });
    closeGiftModal('gift-modal');
    const tr = document.getElementById('gift-transfer');
    const txt = document.getElementById('gift-claim-text');
    const g = r.gift || gift;
    if (tr) tr.innerHTML = `<div class="gift-person"><span class="gift-role">Отправитель</span><b>${esc(g.fromDisplayName || g.fromLogin)}</b><span>@${esc(g.fromLogin || '')}</span></div><div class="gift-arrow">→</div><div class="gift-person"><span class="gift-role">Получатель</span><b>${esc(g.toDisplayName || g.toLogin || (viewer()||{}).displayName || '')}</b><span>@${esc(g.toLogin || (viewer()||{}).login || '')}</span></div>`;
    if (txt) txt.textContent = 'Вам подарили платную подписку на «Умный помощник» и «Умный ответчик».';
    openGiftModal('gift-claim-modal');
    state = await api('/api/state');
    applyChrome();
    if (tab === 'subscription') await renderSubscription();
    toast('Подписка активирована', 'ok');
  } catch (e) {
    toast(e.message, 'err');
  } finally {
    GIFT_UI.claiming = false;
  }
}

function subLockOverlay(title) {
  const info = subInfo();
  const price = info.price || 150;
  const isAssistant = /помощник/i.test(String(title || ''));
  const desc = isAssistant
    ? 'Чтобы пользоваться «Умным помощником», необходимо приобрести подписку.'
    : 'Чтобы пользоваться «Умным ответчиком», необходимо приобрести подписку.';
  return `<div class="sub-lock-wrap">
    <div class="sub-lock-blur" aria-hidden="true">
      <div class="grid grid-main">
        <div class="card"><div class="card-head"><div><h3>${esc(title)}</h3><p>Раздел доступен по подписке</p></div></div><div class="skeleton-lines"><span></span><span></span><span style="width:62%"></span></div></div>
        <div class="card"><div class="card-head"><div><h3>Настройки</h3><p>Доступ после активации подписки</p></div></div><div class="skeleton-lines"><span></span><span style="width:70%"></span></div></div>
      </div>
      <div class="card" style="margin-top:16px"><div class="skeleton-lines"><span></span><span></span><span></span><span style="width:55%"></span></div></div>
    </div>
    <div class="sub-lock-overlay">
      <div class="sub-lock-modal">
        <div class="sub-paywall-badge">Подписка ${price} ₽</div>
        <h3>${esc(title)}</h3>
        <p>${esc(desc)}</p>
        <button class="btn btn-primary btn-lg" type="button" data-act="sub-open">Купить подписку</button>
      </div>
    </div>
  </div>`;
}


async function openSubModal() {
  const modal = document.getElementById('sub-modal');
  const body = document.getElementById('sub-modal-body');
  if (!modal || !body) return openTab('subscription');
  modal.hidden = false;
  document.body.classList.add('modal-open');
  body.innerHTML = '<div class="card"><div class="hint">Загрузка подписки…</div></div>';
  try { await renderSubscription(body); } catch (e) { body.innerHTML = '<div class="card"><div class="hint">Не удалось загрузить подписку</div></div>'; console.error(e); }
}
function closeSubModal() {
  const modal = document.getElementById('sub-modal');
  if (modal) modal.hidden = true;
  if (!document.querySelector('.modal-backdrop:not([hidden])')) document.body.classList.remove('modal-open');
}
document.addEventListener('click', async (e) => { /* sub-open-capture */
  const actEl = e.target.closest('[data-act="sub-open"], [data-act="sub-close"], [data-act="toggle-id"], [data-act="copy"]');
  if (actEl) {
    const a = actEl.getAttribute('data-act');
    if (a === 'sub-open') { e.preventDefault(); openSubModal(); return; }
    if (a === 'sub-close') { e.preventDefault(); closeSubModal(); return; }
    if ((a === 'toggle-id' || a === 'copy') && !view.contains(actEl)) {
      e.preventDefault();
      if (a === 'copy') {
        const text = String(actEl.dataset.copy || '').trim();
        if (!text) { toast('ID пока недоступен', 'err'); return; }
        try { await navigator.clipboard.writeText(text); toast('Скопировано', 'ok'); }
        catch (_) { toast('Не удалось скопировать — выдели вручную', 'err'); }
        return;
      }
      const targetId = actEl.dataset.target;
      const code = targetId ? document.getElementById(targetId) : actEl.closest('.sub-id-prominent')?.querySelector('code[data-id]');
      if (!code) return;
      const real = code.dataset.id || '';
      if (!real) { toast('ID пока недоступен', 'err'); return; }
      const shown = code.textContent === real;
      code.textContent = shown ? '•••••' : real;
      actEl.textContent = shown ? '👁 Показать' : '🙈 Скрыть';
      actEl.setAttribute('aria-label', shown ? 'Показать ID' : 'Скрыть ID');
      return;
    }
  }
  const m = document.getElementById('sub-modal');
  if (m && !m.hidden && e.target === m) closeSubModal();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSubModal(); });
async function renderSubscription(targetEl) {
  const out = targetEl || view;
  if (!isAuthed()) {
    out.innerHTML = `<div class=\"card\">${empty('Войдите через Twitch, чтобы управлять подпиской.')}</div>`;
    return;
  }
  let info = subInfo();
  try { info = await api('/api/subscription'); state.subscription = info; } catch (_) {}
  const sub = info.subscription || {};
  const pendingReq = info.pendingRequest;
  const pendingGift = info.pendingGift;
  const rules = Array.isArray(info.manualRules) ? info.manualRules : [];
  const owner = isOwner();
  let requests = [];
  if (owner) {
    try { const r = await api('/api/subscription/requests'); requests = r.requests || []; } catch (_) {}
  }
  const pendingCount = requests.filter(r => r.status === 'pending').length;

  out.innerHTML = `
    <div class="sub-buy-layout">
      <div class="card sub-buy-card">
        <div class="sub-buy-head">
          <div>
            <span class="sub-paywall-badge">Подписка ${info.price || 150} ₽</span>
            <h2>Подписка на AI-функции</h2>
            <p>Одна подписка открывает «Умный помощник» и «Умный ответчик».</p>
          </div>
          <span class="badge ${sub.active ? 'lime' : 'amber'}">${sub.active ? 'Активна' : 'Не активна'}</span>
        </div>
        <div class="sub-price-box" style="margin-top:18px">
          <div><div class="sub-price">${info.price || 150} ₽</div><div class="hint">за обе функции</div></div>
          <div class="sub-status-pill ${sub.active ? 'ok' : ''}">${esc(subStatusLabel(sub))}</div>
        </div>
        <div class="sub-id-prominent"><div><div class="label">Ваш ID пользователя</div><code id="sub-my-id" data-id="${esc(info.userId || '')}">•••••</code></div><div class="row-tight"><button class="btn btn-mini btn-ghost id-eye" type="button" data-act="toggle-id" data-target="sub-my-id" aria-label="Показать ID">👁 Показать</button><button class="btn btn-mini btn-ghost" type="button" data-act="copy" data-copy="${esc(info.userId || '')}">Копировать ID</button></div></div>
        <div class="sub-buy-actions">
          <button class="btn btn-primary btn-lg" type="button" id="sub-buy-toggle">${sub.active ? 'Подписка активна' : 'Купить подписку'}</button>
          ${sub.active ? '<span class="hint">У вас уже есть доступ к «Умному помощнику» и «Умному ответчику».</span>' : '<span class="hint">После оплаты заявка отправится владельцу на ручную проверку.</span>'}
        </div>
        <form id="sub-request-form" class="sub-request-form" data-form="sub-request" ${sub.active ? 'hidden' : ''}>
          <input type="hidden" name="target" id="sub-target" value="self">
          <div class="field"><label>Тип подписки</label><div class="row-tight">
            <label class="sub-choice"><input type="radio" name="targetPick" value="self" checked> Себе</label>
            <label class="sub-choice"><input type="radio" name="targetPick" value="gift"> Подарок пользователю</label>
          </div></div>
          <div class="field" id="sub-gift-field" hidden>
            <label>ID пользователя получателя подарка</label>
            <input class="input mono" name="toUserId" id="sub-toUserId" maxlength="20" placeholder="Например: 00001">
            <span class="hint">ID получатель может найти в своей панели: Настройки → ID пользователя.</span>
          </div>
          <div class="field">
            <label>Комментарий к оплате / подтверждение</label>
            <input class="input" name="comment" id="sub-comment" maxlength="120" ${sub.active ? '' : 'required'} placeholder="Укажите ваш ID и, для подарка, ID получателя">
            <span class="hint">Оплата — обычным донатомом по ссылке оплаты. В сообщении укажите ваш ID. Владелец проверит оплату и активирует подписку вручную.</span>
          </div>
          <div class="row-tight"><button class="btn btn-primary" type="submit">Я оплатил(а)</button></div>
        </form>
        ${pendingReq ? `<div class="callout info" style="margin-top:14px"><span>⏳</span><div><b>Заявка ожидает проверки.</b><div class="hint">Тип: ${pendingReq.target === 'gift' ? 'подарок' : 'покупка себе'} · комментарий: ${esc(pendingReq.comment || '')}${pendingReq.toUserId ? ' · получатель ID: ' + esc(pendingReq.toUserId) : ''}</div></div></div>` : ''}
        ${pendingGift ? `<div class="callout ok" style="margin-top:14px"><span>🎁</span><div><b>У вас есть подарок!</b><div class="hint">От @${esc(pendingGift.fromLogin || '')}. Нажмите, чтобы забрать.</div><button class="btn btn-mini btn-primary" type="button" data-act="gift-open" style="margin-top:8px">Забрать подарок</button></div></div>` : ''}
      </div>
    </div>
    ${owner ? `
    <div class="section-title" style="margin-top:18px"><h2>Заявки на подписку</h2><span class="hint">${pendingCount} ожидают проверки</span></div>
    <div class="card">
      <form id="sub-grant-form" class="row-tight" style="margin-bottom:14px;align-items:flex-end" data-form="sub-grant">
        <div class="field" style="flex:1;min-width:260px;margin:0"><label>Выдать подписку по нику или ID</label><input class="input" name="login" maxlength="40" placeholder="ник Twitch или ID (00001)"></div>
        <button class="btn btn-primary" type="submit">Выдать</button>
      </form>
      <div class="user-list">${requests.length ? requests.map(r => `
          <div class="user-row"><div class="user-main"><div class="user-text">
            <b>${esc(r.displayName || r.login)} <span class="dim">@${esc(r.login)}</span></b>
            <span>${r.target === 'gift' ? 'Подарок для @' + esc(r.toLogin || '') + ' · ID ' + esc(r.toUserId || '') : 'Покупка себе'}</span>
            <div class="user-badges"><span class="badge ${r.status === 'pending' ? 'amber' : (r.status === 'approved' ? 'lime' : 'red')}">${r.status === 'pending' ? 'ожидает' : (r.status === 'approved' ? 'подтверждена' : 'отклонена')}</span><span class="dim">${fmtTime(r.createdAt)}</span></div>
            <div class="hint" style="margin-top:4px">Комментарий: ${esc(r.comment || '—')}</div>
          </div></div><div class="user-actions">${r.status === 'pending' ? `<button class="btn btn-mini btn-primary" data-act="sub-review" data-id="${esc(r.id)}" data-action="approve">Подтвердить</button><button class="btn btn-mini btn-danger" data-act="sub-review" data-id="${esc(r.id)}" data-action="reject">Отклонить</button>` : `<span class="user-locked-note">${r.reviewedBy ? 'обработал @' + esc(r.reviewedBy) : ''}</span>`}</div></div>`).join('') : empty('Заявок пока нет.')}</div>
    </div>` : ''}
  `;

  const subForm = document.getElementById('sub-request-form');
  const giftField = document.getElementById('sub-gift-field');
  const targetInput = document.getElementById('sub-target');
  const applyTarget = (t) => { const gift = t === 'gift'; if (targetInput) targetInput.value = gift ? 'gift' : 'self'; if (giftField) giftField.hidden = !gift; };
  out.querySelectorAll('input[name="targetPick"]').forEach(r => r.addEventListener('change', () => applyTarget(r.value)));
  applyTarget('self');
  const buyToggle = out.querySelector('#sub-buy-toggle');
  if (buyToggle && subForm && !sub.active) { buyToggle.addEventListener('click', () => { subForm.hidden = !subForm.hidden; if (!subForm.hidden) subForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }); subForm.hidden = true; }
}

async function renderSettings() {
  if (!isAuthed()) {
    view.innerHTML = `<div class="card">${empty('Войдите через Twitch, чтобы открыть личные настройки.')}</div>`;
    return;
  }
  const theme = normalizeThemeClient(state && state.theme);
  const presetId = themePresetId(theme.fontFamily);
  const custom = presetId === 'custom' ? theme.fontFamily : '';
  const status = state && state.status ? state.status : statusInfoClient(0);

  view.innerHTML = `
    <div class="grid grid-main">
      <div class="card">
        <div class="card-head">
          <div><h3>Оформление</h3><p>цвет текста и шрифт сохраняются только в вашем аккаунте</p></div>
        </div>
        <div class="sub-id-prominent" style="margin:0 0 14px">
          <div><div class="label">Ваш ID пользователя</div><code id="settings-user-id" data-id="${esc((state && state.subscription && state.subscription.userId) || '')}">•••••</code></div>
          <div class="row-tight">
            <button class="btn btn-mini btn-ghost id-eye" type="button" id="settings-id-toggle" data-act="toggle-id" data-target="settings-user-id" aria-label="Показать ID">👁 Показать</button>
            <button class="btn btn-mini btn-ghost" type="button" data-act="copy" data-copy="${esc((state && state.subscription && state.subscription.userId) || '')}">Копировать ID</button>
          </div>
        </div>
        <form id="settings-form">
          <div class="field">
            <label>Цвет текста на сайте</label>
            <div class="row-tight" style="align-items:center">
              <input class="input color-input" type="color" id="set-text-color" value="${esc(theme.textColor)}">
              <input class="input mono" id="set-text-color-text" value="${esc(theme.textColor)}" maxlength="7" style="max-width:140px">
            </div>
            <div class="swatches" id="settings-swatches">
              ${THEME_SWATCHES.map(c => `<button type="button" class="swatch-btn" data-color="${c}" style="--sw:${c}" title="${c}" aria-label="Цвет ${c}"></button>`).join('')}
            </div>
          </div>

          <div class="field">
            <label>Шрифт</label>
            <select class="input" id="set-font-preset">
              ${THEME_FONT_PRESETS.map(f => `<option value="${esc(f.id)}" ${presetId === f.id ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}
              <option value="custom" ${presetId === 'custom' ? 'selected' : ''}>Свой шрифт</option>
            </select>
            <input class="input" id="set-font-custom" value="${esc(custom)}" maxlength="120" ${presetId === 'custom' ? '' : 'disabled'} placeholder="Включится при выборе «Свой шрифт»">
            <span class="hint">Другие пользователи увидят свой шрифт и цвет — ваши настройки ни на кого не влияют.</span>
          </div>

          <div class="field">
            <label>Пример</label>
            <div class="settings-preview" id="settings-preview" style="color:${esc(theme.textColor)};font-family:${esc(theme.fontFamily)}">
              Boombot 3.0 — так будет выглядеть текст в панели.
            </div>
          </div>

          <div class="settings-save-row">
            <div class="row-tight">
              <button class="btn btn-primary" type="submit">Сохранить</button>
              <button class="btn btn-ghost" type="button" data-act="user-logout">Выйти</button>
            </div>
            <button class="btn btn-danger" type="button" data-act="user-logout">Выйти из аккаунта</button>
          </div>
        </form>
      </div>

      <div class="card">
        <div class="card-head">
          <div><h3>Статус аккаунта</h3><p>уровень растёт, пока вы пользуетесь Boombot</p></div>
        </div>
        <div id="settings-status"></div>
        <div class="hint" style="margin-top:12px">Шкала от 0 до 100%: новичок → развитый → опытный → постоянный пользователь → уважаемый посетитель (1 ч / 5 ч / 15 ч / 40 ч).</div>
      </div>
    </div>`;

  renderStatusCard(status);
  syncSettingsFontState();
  previewSettingsTheme();
  const stBox = document.getElementById('settings-status');
  if (isOwner() && stBox) {
    const levels = (state && state.statusLevels) || STATUS_FALLBACK;
    stBox.insertAdjacentHTML('beforeend', `
      <div class="field" style="margin-top:14px">
        <label>Статус аккаунта (только владелец)</label>
        <div class="row-tight">
          <select class="input" id="owner-status-level">${levels.map(l => `<option value="${l.level}" ${Number(status.level)===Number(l.level)?'selected':''}>${l.level}. ${esc(l.name)}</option>`).join('')}</select>
          <button class="btn btn-primary btn-mini" type="button" id="owner-status-apply">Выдать себе статус</button>
        </div>
        <span class="hint">Можно сразу поставить себе нужный уровень статуса.</span>
      </div>`);
  }

  const form = $('#settings-form');
  if (form) {
    form.addEventListener('input', (e) => {
      if (e.target.id === 'set-text-color-text') {
        const v = String(e.target.value || '').trim();
        if (/^#[0-9a-f]{6}$/i.test(v)) $('#set-text-color').value = v.toLowerCase();
      }
      if (e.target.id === 'set-text-color' || e.target.id === 'set-font-preset' || e.target.id === 'set-font-custom' || e.target.id === 'set-text-color-text') {
        previewSettingsTheme();
      }
    });
    form.addEventListener('click', (e) => {
      const sw = e.target.closest('[data-color]');
      if (!sw) return;
      const c = sw.getAttribute('data-color');
      const pick = $('#set-text-color');
      if (pick && c) pick.value = c;
      previewSettingsTheme();
    });
  }

  // id toggle handled via delegated click (data-act="toggle-id")
  bindOwnerStatusApply();
}

function bindOwnerStatusApply() {
  const stApply = document.getElementById('owner-status-apply');
  if (!stApply || stApply.dataset.bound) return;
  stApply.dataset.bound = '1';
  stApply.addEventListener('click', async () => {
    const lvl = Number(document.getElementById('owner-status-level')?.value || 1);
    try {
      await withBusy(stApply, async () => {
        const r = await api('/api/account/status', { method:'POST', body:{ level:lvl } });
        state.status = r.status || state.status;
        toast('Статус обновлён', 'ok');
        renderSettings();
      });
    } catch(e) { toast(e.message, 'err'); }
  });
}

let presenceTimer = null;
let presenceBound = false;

async function sendPresencePulse(force) {
  if (!isAuthed() || !state || state.blocked) return;
  if (document.hidden && !force) return;
  const now = Date.now();
  const elapsed = Math.max(0, Math.floor((now - presenceLast) / 1000));
  if (elapsed < 10 && !force) return;
  const seconds = Math.min(300, elapsed || 60);
  presenceLast = now;
  try {
    const r = await api('/api/account/presence', { method: 'POST', body: { seconds, at: now } });
    if (r && r.status) {
      state.status = r.status;
      if (tab === 'settings') updateSettingsStatus();
    }
  } catch (_) { /* не мешаем панели */ }
}

function startPresenceTracking() {
  if (presenceTimer) clearInterval(presenceTimer);
  presenceLast = Date.now();
  if (!isAuthed()) return;
  presenceTimer = setInterval(() => sendPresencePulse(false), 60000);
  if (!presenceBound) {
    presenceBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) sendPresencePulse(true);
      else presenceLast = Date.now();
    });
    window.addEventListener('pagehide', () => sendPresencePulse(true));
  }
  sendPresencePulse(true);
}

/* --------------------------------- о нас ------------------------------- */

async function renderAbout() {
  const s = state.stats || {};
  const socials = [
    { href: LINKS.twitch, icon: '🟣', title: 'Twitch', value: 'twitch.tv/miseven15', text: 'Стримы, общение и чат с ботом' },
    { href: LINKS.youtube, icon: '▶️', title: 'YouTube', value: 'youtube.com/@qonemein60', text: 'Видео, нарезки и записи стримов' },
    { href: LINKS.tiktok, icon: '🎵', title: 'TikTok', value: '@wyilty015', text: 'Короткие видео и моменты со стримов' }
  ];

  view.innerHTML = `
    <div class="hero">
      <img class="hero-avatar" src="avatar.png" alt="Boombot">
      <div class="hero-text">
        <h2>Boombot</h2>
        <p>Чат-бот для Twitch: команды, баллы, модерация, опросы, розыгрыши и уведомления. Создатель — miseven15.</p>
        <div class="row-tight">
          <a class="btn btn-mini" href="${esc(LINKS.site)}" target="_blank" rel="noopener">Сайт бота ↗</a>
          <span class="chip"><b>v${esc(versionLabel(state.version || '3.0.0'))}</b></span>
        </div>
      </div>
    </div>

    <div class="section-title"><h2>Соцсети</h2><span class="hint">где нас найти</span></div>
    <div class="link-grid">
      ${socials.map(l => `
        <a class="link-card" href="${esc(l.href)}" target="_blank" rel="noopener">
          <span class="link-icon">${l.icon}</span>
          <span class="link-body">
            <b>${esc(l.title)}</b>
            <span class="link-value">${esc(l.value)}</span>
            <span class="link-note">${esc(l.text)}</span>
          </span>
          <span class="link-arrow">↗</span>
        </a>`).join('')}
    </div>

    <div class="section-title"><h2>Наши проекты</h2><span class="hint">все сайты команды</span></div>
    <div class="project-grid">
      ${PROJECTS.map(p => {
        const domain = p.url.replace(/^https?:\/\//, '');
        return `<a class="project-card" href="${esc(p.url)}" target="_blank" rel="noopener">
          <span class="project-icon">${esc(p.icon)}</span>
          <span class="project-body">
            <span class="project-name">${esc(p.name)} <span class="project-open">↗</span></span>
            <span class="project-url">${esc(domain)}</span>
            <span class="project-desc">${esc(p.desc)}</span>
          </span>
          <span class="project-badge"><span class="dot on"></span>${esc(p.tag)}</span>
        </a>`;
      }).join('')}
    </div>

    <div class="grid grid-2" style="margin-top:18px">
      <div class="card">
        <div class="card-head"><div><h3>Что умеет бот</h3><p>коротко о главном</p></div></div>
        <ul class="hint-list">
          <li>Команды и таймеры с переменными, кулдаунами и уровнями доступа.</li>
          <li>Баллы за активность, ежедневный бонус, ставки, переводы и топ.</li>
          <li>Автомодерация: капс, ссылки, спам, упоминания и запрещённые слова.</li>
          <li>Розыгрыши по слову, опросы и клипы.</li>
          <li>Уведомления о подписках, рейдах и новых фолловерах.</li>
        </ul>
      </div>
      <div class="card">
        <div class="card-head"><div><h3>Данные и безопасность</h3><p>всё хранится только на этом ПК</p></div></div>
        <ul class="hint-list">
          <li>Панель: <span class="mono">${esc(c.panelUrl || location.origin)}</span>.</li>
          <li>Пароли не запрашиваются — только Twitch-токены.</li>
          <li>База канала — один файл <span class="mono">db.json</span> в папке <span class="mono">data</span>.</li>
        </ul>
      </div>
    </div>
  `;
}

/* ------------------------------- создатели ----------------------------- */

async function renderCreators() {
  view.innerHTML = `
    <div class="section-title"><h2>Создатели проекта</h2><span class="hint">MisevenBat · Boombot</span></div>
    <div class="grid grid-2">
      <div class="card creator-card">
        <div class="creator-top">
          <img class="creator-avatar" src="avatar.png" alt="">
          <div>
            <h3>miseven15</h3>
            <span class="badge lime">автор проекта</span>
          </div>
        </div>
        <p>Придумал MisevenBat и Boombot: канал, идея, контент, настройка и развитие бота. Отвечает за всё, что зрители видят в чате и в панели.</p>
        <div class="row-tight">
          <span class="chip">автор канала</span>
          <a class="btn btn-mini" href="#about" data-act="goto" data-tab="about">Все ссылки — в «О нас»</a>
        </div>
      </div>

      <div class="card creator-card">
        <div class="creator-top">
          <div class="creator-avatar ai">AI</div>
          <div>
            <h3>ИИ-ассистент OpenCode</h3>
            <span class="badge cyan">разработчик</span>
          </div>
        </div>
        <p>Написал код бота и панели, продумал модерацию, команды, опросы и дизайн. Помогает с обновлениями, тестами и текстами для Twitch.</p>
        <div class="row-tight">
          <span class="chip">Node.js</span>
          <span class="chip">без зависимостей</span>
          <span class="chip">тесты</span>
        </div>
      </div>
    </div>

    <div class="section-title"><h2>Команда программистов</h2><span class="hint">кто за что отвечает</span></div>
    <div class="grid grid-3 role-grid">
      <div class="card role-card">
        <span class="role-icon">🧩</span>
        <h3>Бэкенд и чат</h3>
        <p>Подключение к Twitch IRC, команды, баллы, таймеры и хранение данных.</p>
        <span class="role-who">miseven15 · ИИ-ассистент</span>
      </div>
      <div class="card role-card">
        <span class="role-icon">🎨</span>
        <h3>Интерфейс и дизайн</h3>
        <p>Панель управления, синяя палитра MisevenBat, оверлей для OBS и аватар.</p>
        <span class="role-who">miseven15 · ИИ-ассистент</span>
      </div>
      <div class="card role-card">
        <span class="role-icon">🛡️</span>
        <h3>Модерация и безопасность</h3>
        <p>Фильтры чата, страйки, права доступа и защита панели от чужих подключений.</p>
        <span class="role-who">miseven15</span>
      </div>
      <div class="card role-card">
        <span class="role-icon">🧪</span>
        <h3>Тесты и проверка</h3>
        <p>Автотесты команд и API, симулятор чата и проверка живого подключения.</p>
        <span class="role-who">ИИ-ассистент</span>
      </div>
      <div class="card role-card">
        <span class="role-icon">📣</span>
        <h3>Контент и сообщество</h3>
        <p>Стримы, ролики, TikTok и общение с чатом — то, ради чего всё работает.</p>
        <span class="role-who">miseven15</span>
      </div>
      <div class="card role-card">
        <span class="role-icon">🚀</span>
        <h3>Развитие</h3>
        <p>Новые команды и функции появляются по запросам зрителей и автора канала.</p>
        <span class="role-who">вся команда</span>
      </div>
    </div>
  `;
}


/* ----------------------------- пользователи --------------------------- */

const ICON_BLOCK = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>';
const ICON_TRASH = '<svg viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5"/><path d="M14 11v5"/></svg>';
const ICON_CROWN = '<svg viewBox="0 0 24 24"><path d="M3 8l4.5 3L12 4l4.5 7L21 8l-2 11H5z"/><path d="M5 19h14"/></svg>';

async function renderUsers() {
  if (!isOwner()) {
    view.innerHTML = empty('Раздел «Пользователи» доступен только владельцу панели.');
    return;
  }
  const r = await api('/api/accounts');
  USERS.items = r.accounts || [];
  USERS.loaded = true;
  const me = viewer();
  const owner = isOwner();

  const rows = USERS.items.length ? USERS.items.map(u => {
    const can = owner ? u.role !== 'owner' : u.role === 'user';
    const blocked = !!u.blocked;
    const until = blocked ? (u.blockedUntil ? 'до ' + fmtTime(u.blockedUntil) : 'навсегда') : '';
    const isMe = me && me.login === u.login;
    const sub = u.subscription || {};
    const subActive = !!sub.active || u.role === 'owner';
    const subLabel = u.role === 'owner' ? 'подписка: владелец' : (subActive ? ('подписка: ' + (sub.type === 'gift' ? 'подарок' : (sub.type === 'grant' ? 'выдана' : (sub.type === 'paid' ? 'оплачена' : 'активна')))) : 'подписки нет');
    const uid = u.userId || '—';
    return `<div class="user-row${blocked ? ' is-blocked' : ''}">
      <div class="user-actions">
        ${owner && u.role !== 'owner' ? `<button class="btn btn-mini btn-ghost" data-act="${subActive ? 'sub-revoke-user' : 'sub-grant-user'}" data-login="${esc(u.login)}">${subActive ? 'Снять подписку' : 'Выдать подписку'}</button>` : ''}
        ${can
          ? `<button class="btn btn-mini btn-ghost" data-act="${blocked ? 'user-unblock' : 'user-block'}" data-login="${esc(u.login)}">${blocked ? ICON_BLOCK + ' Разблокировать' : ICON_BLOCK + ' Отстранить'}</button>
             <button class="btn btn-mini btn-danger" data-act="user-remove" data-login="${esc(u.login)}">${ICON_TRASH} Удалить</button>
             <button class="btn btn-mini btn-ghost" data-act="user-role" data-login="${esc(u.login)}" data-role="${u.role === 'admin' ? 'user' : 'admin'}">${ICON_CROWN} ${u.role === 'admin' ? 'Снять администратора' : 'Сделать администратором'}</button>`
          : `<span class="user-locked-note">${u.role === 'owner' ? 'владелец панели' : 'управляет только владелец'}</span>`}
      </div>
      <div class="user-main">
        ${avatarHtml(u, 'avatar-img')}
        <div class="user-text">
          <b>${esc(u.displayName || u.login)}${isMe ? ' <span class="dim">— это вы</span>' : ''}</b>
          <span>@${esc(u.login)} · ID: <code class="mono">${esc(uid)}</code> · ${u.role === 'owner' ? 'владелец' : (u.role === 'admin' ? 'администратор' : 'пользователь')} · ${esc(subLabel)}${blocked ? ' · отстранён ' + until : ''}</span>
        </div>
      </div>
    </div>`;
  }).join('') : empty('Пока никто не входил.');

  view.innerHTML = `
    <div class="section-title"><h2>Все пользователи</h2><span class="hint">${USERS.items.length} ${USERS.items.length === 1 ? 'аккаунт' : 'аккаунтов'} · вход через Twitch</span></div>
    <div class="callout info" style="margin-bottom:14px">
      <span>🛡️</span>
      <div>Администраторы получают те же возможности, что и владелец, но аккаунт бота и его имя остаются только у <b>miseven15</b>. Ограничить или удалить владельца нельзя. Подписку может выдавать/снимать только владелец.</div>
    </div>
    <div class="card user-list">${rows}</div>
  `;
}

/* ---------------------------- настройка бота -------------------------- */

async function renderBotSettings() {
  const c = state.config || {};
  const scopes = state.scopes || {};
  const owner = isOwner();
  const lock = state.botLock || {};
  const locked = !!lock.enabled;
  const unlocked = !!lock.unlocked || !locked;
  const displayName = c.displayName || c.botDisplayName || c.botLogin || 'Boombot';
  const canEditName = owner && c.botConnected;
  // Client ID/Secret нужно вписать до первого входа владельца.
  const canEditTwitch = owner || !c.clientIdSet || !c.clientSecretSet;

  if (!isOwner()) {
    if (!canOpenBotSettings()) {
      view.innerHTML = empty('Раздел «Настройка бота» доступен только владельцу панели.');
      return;
    }
    // Первый запуск: панель ещё никого не знает, поэтому вписать
    // Twitch-приложение может любой, кто открыл её на этом компьютере.
    const ready = c.clientIdSet && c.clientSecretSet;
    view.innerHTML = `
      <div class="setup-banner">
        <div class="setup-banner-icon">${ready ? '✅' : '🚀'}</div>
        <div class="setup-banner-text">
          <h3>${ready ? 'Twitch-приложение готово' : 'Первый запуск: подключите Twitch-приложение'}</h3>
          <p>${ready
            ? 'Осталось войти через Twitch под аккаунтом <b>miseven15</b> — права владельца появятся автоматически.'
            : 'Панель работает локально. Чтобы вход через Twitch заработал, создайте приложение на dev.twitch.tv и вставьте сюда Client ID и Client Secret.'}</p>
        </div>
        ${ready ? `<a class="btn btn-primary" href="${panelUrl('/auth/start?type=owner')}" target="_top">Войти через Twitch</a>` : ''}
      </div>

      <div class="section-title"><h2>Twitch-приложение</h2><span class="hint">создаётся один раз на dev.twitch.tv</span></div>
      <div class="card">
        <form data-form="config">
          <div class="split">
            <div class="field">
              <label>Client ID</label>
              <input class="input" name="clientId" placeholder="${c.clientIdSet ? 'уже сохранён · ' + esc(c.clientId) : 'вставь Client ID'}" autocomplete="off">
              <span class="hint">пустое поле — оставить текущий</span>
            </div>
            <div class="field">
              <label>Client Secret</label>
              <input class="input" name="clientSecret" type="password" placeholder="${c.clientSecretSet ? 'уже сохранён' : 'вставь Client Secret'}" autocomplete="new-password">
              <span class="hint">хранится только на этом компьютере</span>
            </div>
          </div>
          <div class="field">
            <label>Redirect URL</label>
            <div class="row-tight">
              <div class="code" style="flex:1 1 260px" id="redirect-url">${esc(c.effectiveRedirectUri || c.redirectUri)}</div>
              <button class="btn btn-mini" type="button" data-act="copy" data-copy="${esc(c.effectiveRedirectUri || c.redirectUri)}">Копировать</button>
            </div>
            <span class="hint">ровно этот адрес должен быть указан в настройках Twitch-приложения (OAuth Redirect URLs)</span>
          </div>
          <div class="field">
            <label>Публичный адрес панели</label>
            <input class="input" name="panelUrl" placeholder="${c.panelUrl ? esc(c.panelUrl) : 'https://ваш-адрес-панели'}" autocomplete="off">
            <span class="hint">пусто — ссылки на сайте ведут на localhost. После изменения: node tools/sync-panel-url.js и обновление сайта</span>
          </div>
          <button class="btn btn-primary" type="submit">Сохранить</button>
        </form>
      </div>

      <div class="section-title"><h2>Как получить Client ID и Secret</h2><span class="hint">около двух минут</span></div>
      <div class="card">
        <div class="checklist">
          <div class="checklist-item"><span>Откройте <a href="https://dev.twitch.tv/console/apps" target="_blank" rel="noopener">dev.twitch.tv/console/apps</a> и войдите под своим Twitch-аккаунтом.</span></div>
          <div class="checklist-item"><span>Нажмите <b>Register Your Application</b> и укажите любое название, например <b>Boombot</b>.</span></div>
          <div class="checklist-item"><span>В поле <b>OAuth Redirect URLs</b> вставьте <span class="mono">${esc(c.effectiveRedirectUri || c.redirectUri)}</span>, категорию выберите <b>Chat Bot</b>.</span></div>
          <div class="checklist-item"><span>Скопируйте <b>Client ID</b> и нажмите <b>New Secret</b>, затем скопируйте <b>Client Secret</b>.</span></div>
          <div class="checklist-item"><span>Вставьте оба значения в форму выше и нажмите <b>Сохранить</b>.</span></div>
        </div>
      </div>
    `;
    return;
  }

  view.innerHTML = `
    <div class="section-title"><h2>Имя бота</h2><span class="hint">видно в чате</span></div>
    <div class="card">
      <div class="card-head">
        <div><h3>${esc(displayName)}</h3><p>логин Twitch: ${c.botLogin ? '@' + esc(c.botLogin) : 'аккаунт не выбран'} — логин не меняется</p></div>
        <span class="badge ${owner ? 'lime' : 'amber'}">${owner ? 'владелец: miseven15' : 'только владелец'}</span>
      </div>
      <form data-form="displayName">
        <div class="row">
          <div class="field" style="max-width:340px">
            <label>Отображаемое имя</label>
            <input class="input" name="displayName" maxlength="32" value="${esc(displayName)}" placeholder="Boombot" autocomplete="off"${canEditName ? '' : ' disabled'}>
            <span class="hint">${owner ? 'имя можно менять, логин Twitch остаётся прежним' : 'имя бота может менять только miseven15'}</span>
          </div>
          <button class="btn btn-primary" type="submit"${canEditName ? '' : ' disabled'}>Сохранить имя</button>
        </div>
      </form>
    </div>

    <div class="section-title"><h2>Замок аккаунта</h2><span class="hint">PIN хранится только в базе сайта</span></div>
    <div class="lock-card ${locked ? 'locked' : 'unlocked'}">
      <div class="lock-icon">
        ${locked
          ? '<svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 14v3"/></svg>'
          : '<svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.5-2"/><path d="M12 14v3"/></svg>'}
      </div>
      <div class="lock-body">
        <h3>${locked ? 'Смена аккаунта заблокирована' : 'Смена аккаунта разрешена'}</h3>
        <p>${locked
          ? (unlocked ? 'PIN введён — менять аккаунт можно в течение 5 минут.' : 'Красный замок: для смены аккаунта бота нужен PIN.')
          : 'Зелёный замок: владелец может менять аккаунты бота без PIN.'}</p>
        <span class="badge ${locked ? 'red' : 'lime'}">${locked ? (unlocked ? 'разрешено на 5 минут' : 'заблокировано') : 'разблокировано'}</span>
      </div>
      <div class="lock-actions">
        ${locked && !unlocked ? '<button class="btn btn-mini btn-primary" data-act="lock-unlock">Ввести PIN</button>' : ''}
        <button class="btn btn-mini ${locked ? 'btn-ghost' : 'btn-primary'}" data-act="lock-toggle">${locked ? 'Снять замок' : 'Поставить замок'}</button>
      </div>
    </div>

    <div class="section-title"><h2>Twitch-приложение</h2><span class="hint">создаётся один раз на dev.twitch.tv</span></div>
    <div class="card">
      <form data-form="config">
        ${canEditTwitch ? '' : `<div class="callout info" style="margin-bottom:14px"><span>🔒</span><div>Настройки Twitch-приложения меняет только <b>miseven15</b>.</div></div>`}
        <div class="split">
          <div class="field">
            <label>Client ID</label>
            <input class="input" name="clientId" placeholder="${c.clientIdSet ? 'уже сохранён · ' + esc(c.clientId) : 'вставь Client ID'}" autocomplete="off"${canEditTwitch ? '' : ' disabled'}>
            <span class="hint">пустое поле — оставить текущий</span>
          </div>
          <div class="field">
            <label>Client Secret</label>
            <input class="input" name="clientSecret" type="password" placeholder="${c.clientSecretSet ? 'уже сохранён' : 'вставь Client Secret'}" autocomplete="new-password"${canEditTwitch ? '' : ' disabled'}>
            <span class="hint">хранится только на этом компьютере</span>
          </div>
        </div>
        <div class="field">
          <label>Redirect URL</label>
          <div class="row-tight">
            <div class="code" style="flex:1 1 260px" id="redirect-url">${esc(c.effectiveRedirectUri || c.redirectUri)}</div>
            <button class="btn btn-mini" type="button" data-act="copy" data-copy="${esc(c.effectiveRedirectUri || c.redirectUri)}">Копировать</button>
          </div>
          <span class="hint">ровно этот адрес должен быть указан в настройках Twitch-приложения (OAuth Redirect URLs)</span>
        </div>
        <button class="btn btn-primary" type="submit"${canEditTwitch ? '' : ' disabled'}>Сохранить</button>
      </form>
    </div>

    <div class="section-title"><h2>Права доступа</h2></div>
    <div class="card">
      <div class="field">
        <label>Бот</label>
        <div class="scope-list">${(scopes.bot || '').split(' ').filter(Boolean).map(s => `<span class="chip">${esc(s)}</span>`).join('') || '<span class="dim">нет</span>'}</div>
      </div>
      <div class="field">
        <label>Стример</label>
        <div class="scope-list">${(scopes.broadcaster || '').split(' ').filter(Boolean).map(s => `<span class="chip">${esc(s)}</span>`).join('') || '<span class="dim">нет</span>'}</div>
      </div>
      <span class="hint">Twitch выдаёт права только на те действия, которые нужны боту. Пароль нигде не запрашивается.</span>
    </div>

    <div class="section-title"><h2>Система</h2><span class="hint">всё работает локально</span></div>
    <div class="card">
      <dl class="kv">
        <dt>Панель</dt><dd class="mono">${esc(c.panelUrl || location.origin)}</dd>
        <dt>База</dt><dd class="mono">data/db.json</dd>
        <dt>Аккаунты</dt><dd class="mono">data/accounts.json</dd>
        <dt>Токены</dt><dd class="mono">data/config.json</dd>
      </dl>
    </div>
  `;
}

/* ------------------------------ поддержка ----------------------------- */

const SUPPORT_META = {
  problem: { label: 'Сообщить о проблеме', icon: '⚠️', placeholder: 'Опишите проблему: что случилось и что вы делали перед этим. Чем подробнее, тем быстрее разберёмся.' },
  idea: { label: 'Сообщить о том, что можно добавить', icon: '💡', placeholder: 'Расскажите об идее для сайта или бота: какую функцию хотелось бы добавить и зачем она нужна.' },
  partner: { label: 'Сотрудничество', icon: '🤝', placeholder: 'Напишите, почему хотите сотрудничать или какое у вас предложение по рекламе.' }
};

async function renderSupport() {
  const me = viewer();
  if (!me) {
    view.innerHTML = `
      <div class="card support-login">
        <div class="support-login-icon">💬</div>
        <h3>Нужен вход через Twitch</h3>
        <p>Поддержка открыта для всех пользователей, которые вошли через свой Twitch. Так мы видим, кто написал, и можем ответить.</p>
        <a class="btn btn-primary" href="${panelUrl('/auth/start?type=user&next=support')}" target="_top">Войти через Twitch</a>
        ${isOwner() ? '<p class="hint" style="margin-top:12px">Вы вошли как владелец — аккаунт Twitch уже привязан к панели.</p>' : ''}
      </div>`;
    return;
  }
  const category = SUPPORT.category || '';
  const meta = SUPPORT_META[category];
  view.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div><h3>Напишите нам</h3><p>Выберите тему — обращение попадёт администраторам</p></div>
        <div class="support-from">${avatarHtml(me, 'avatar-img')}<div><b>${esc(me.displayName || me.login)}</b><span>@${esc(me.login)}</span></div></div>
      </div>
      <div class="support-cats">
        ${Object.entries(SUPPORT_META).map(([key, item]) => `
          <button class="support-cat${category === key ? ' active' : ''}" data-act="support-cat" data-cat="${key}">
            <span class="support-cat-icon">${item.icon}</span>
            <span>${esc(item.label)}</span>
          </button>`).join('')}
      </div>
      ${meta ? `
        <form data-form="support" style="margin-top:18px">
          <input type="hidden" name="category" value="${esc(category)}">
          <div class="field">
            <label>${esc(meta.label)}</label>
            <textarea class="textarea" name="text" rows="5" maxlength="2000" required placeholder="${esc(meta.placeholder)}"></textarea>
            <span class="hint">до 2000 символов · отправитель: @${esc(me.login)}</span>
          </div>
          <button class="btn btn-primary" type="submit">Отправить обращение</button>
        </form>` : '<p class="support-hint">Выберите одну из трёх тем выше, чтобы написать обращение.</p>'}
    </div>`;
}

/* --------------------------- проблемы и решения ----------------------- */

async function renderTickets() {
  if (!isAdmin()) {
    view.innerHTML = empty('Раздел доступен только администраторам панели.');
    return;
  }
  const r = await api('/api/support');
  SUPPORT.tickets = r.tickets || [];
  SUPPORT.newCount = Number(r.newCount) || 0;
  const section = SUPPORT.section || 'problem';
  const meta = SUPPORT_META[section];
  const list = SUPPORT.tickets.filter(t => t.category === section);
  const tabs = Object.entries(SUPPORT_META).map(([key, item]) => {
    const count = SUPPORT.tickets.filter(t => t.category === key && t.status !== 'resolved').length;
    return `<button class="support-cat${section === key ? ' active' : ''}" data-act="ticket-section" data-section="${key}">
      <span class="support-cat-icon">${item.icon}</span>
      <span>${key === 'problem' ? 'Проблемы' : (key === 'idea' ? 'Идеи' : 'Сотрудничество')}</span>
      ${count ? `<em class="cat-count">${count}</em>` : ''}
    </button>`;
  }).join('');

  const cards = list.length ? list.map(t => `
    <div class="ticket-card${t.status === 'resolved' ? ' resolved' : ''}">
      <div class="ticket-head">
        <span class="badge ${t.status === 'resolved' ? 'lime' : (section === 'problem' ? 'red' : (section === 'idea' ? 'cyan' : 'amber'))}">${t.status === 'resolved' ? 'решено' : (section === 'problem' ? 'проблема' : (section === 'idea' ? 'идея' : 'сотрудничество'))}</span>
        <span class="dim">${fmtTime(t.createdAt)}</span>
        ${t.status === 'resolved'
          ? '<span class="dim">· закрыто</span>'
          : `<button class="btn btn-mini btn-ghost" data-act="ticket-resolve" data-id="${esc(t.id)}">Отметить решённым</button>`}
      </div>
      <p class="ticket-text">${esc(t.text)}</p>
      <div class="ticket-who">
        <div class="ticket-who-text"><b>${esc(t.displayName || t.login)}</b><span>@${esc(t.login)}</span></div>
        ${avatarHtml(t, 'avatar-img')}
      </div>
    </div>`).join('') : empty(`Пока нет обращений в разделе «${meta.label}».`);

  view.innerHTML = `
    <div class="section-title"><h2>Обращения пользователей</h2><span class="hint">всего: ${SUPPORT.tickets.length} · новых: ${SUPPORT.newCount}</span></div>
    <div class="support-cats">${tabs}</div>
    <div class="ticket-list">${cards}</div>
  `;
}

/* -------------------------------- логи -------------------------------- */

const LOGS = { items: [], filter: 'all', loaded: false, at: 0 };
const LOG_KINDS = {
  command: { label: 'команда', cls: 'cyan' },
  mod: { label: 'нарушение', cls: 'amber' },
  system: { label: 'система', cls: '' }
};

async function loadLogs(force) {
  if (LOGS.loaded && !force) return;
  const r = await api('/api/logs?limit=300');
  LOGS.items = r.logs || [];
  LOGS.loaded = true;
  LOGS.at = Date.now();
}

async function renderLogs() {
  await loadLogs(true);
  const items = LOGS.items.filter(e => LOGS.filter === 'all' || e.kind === LOGS.filter);
  const filters = [
    ['all', 'Все'],
    ['command', 'Команды'],
    ['mod', 'Нарушения'],
    ['system', 'Система']
  ];
  view.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div>
          <h3>Последние действия</h3>
          <p>обновлено ${new Date(LOGS.at).toLocaleTimeString('ru-RU')} · хранятся последние 300 событий</p>
        </div>
        <div class="card-actions">
          <button class="btn" data-act="log-refresh">Обновить</button>
        </div>
      </div>
      <div class="row-tight" style="margin-bottom:12px">
        ${filters.map(([key, label]) => `<button class="btn btn-mini ${LOGS.filter === key ? 'btn-primary' : ''}" data-act="log-filter" data-filter="${key}">${label}</button>`).join('')}
      </div>
      ${items.length ? `
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Время</th><th>Тип</th><th>Пользователь</th><th>Действие</th></tr></thead>
            <tbody>
              ${items.map(e => {
                const k = LOG_KINDS[e.kind] || { label: e.kind || 'событие', cls: '' };
                let detail = e.text ? String(e.text) : (e.action || '—');
                if (e.kind === 'mod') {
                  const act = e.action === 'ban' ? 'бан' : e.action === 'timeout' ? 'таймаут' : 'удаление';
                  detail = `${e.text ? String(e.text) + ' · ' : ''}${act}${e.reason ? ' · причина: ' + e.reason : ''}`;
                }
                return `<tr>
                  <td class="muted nowrap">${e.at ? new Date(e.at).toLocaleTimeString('ru-RU') : '—'}</td>
                  <td><span class="badge ${k.cls}">${k.label}</span></td>
                  <td class="nowrap">${e.user ? '@' + esc(e.user) : '—'}</td>
                  <td><div class="truncate" title="${esc(detail)}"><span class="mono">${esc(detail)}</span></div></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>` : empty('Событий пока нет. Напишите команду в чат или нарушьте правило — запись появится здесь.')}
    </div>`;
}

/* --------------------------- умный помощник --------------------------- */

const AI_HELLO = 'Привет! Я умный помощник Boombot 🤖\nМогу подсказать, где находится функция, открыть нужный раздел прямо в панели и создать команду. Например: «Сделай команду !см с рандомным числом».';
const AI_CAPABILITIES = 'Что я умею:\n• отвечаю на вопросы о Boombot и его разделах;\n• показываю путь к функции и открываю вкладку прямо здесь, без новых окон;\n• создаю команды — например «создай команду !см с рандомным числом»;\n• подсказываю, как настроить модерацию, таймеры, баллы и паки команд.\n\nНе выхожу за пределы панели и не трогаю чужие каналы.';

const AI_TOPICS = {
  assistant: {
    tab: 'assistant',
    title: 'Умный помощник',
    path: 'Меню слева → «Умный помощник»',
    answer: 'Этот раздел. Здесь можно задать вопрос о боте, попросить открыть нужный раздел или создать команду. Лимит — 10 000 токенов в день (10 обычных запросов), длинный запрос на 100+ слов стоит половину лимита. Токены обновляются раз в сутки.'
  },
  commands: {
    tab: 'commands',
    title: 'Команды',
    path: 'Меню слева → «Команды» → «+ Новая команда»',
    answer: 'Команды создаются во вкладке «Команды». Нажмите «+ Новая команда», укажите триггер без «!», текст ответа и при необходимости кулдаун. В ответе работают переменные `$(user)`, `$(count)`, `$(points)`, `$(random 1-6)`.'
  },
  packs: {
    tab: 'commands',
    title: 'Паки команд',
    path: 'Команды → внизу блок «Паки команд»',
    answer: 'Паки команд находятся внизу вкладки «Команды». Там 6-значный ID канала, кнопка «Сохранить свой пак команд», поле для чужого ID и фильтр «Мои / Скачанные». Загрузка не заменяет команды, а добавляет новые без дублей.'
  },
  logs: {
    tab: 'logs',
    title: 'Логи',
    path: 'Меню слева → «Логи»',
    answer: 'Вкладка «Логи» показывает последние 300 событий: кто ввёл команду, нарушения, причину и применённое наказание. Сверху фильтры «Все / Команды / Нарушения / Система» и кнопка обновления.'
  },
  moderation: {
    tab: 'moderation',
    title: 'Модерация',
    path: 'Меню слева → «Модерация» → блок «Запрещённые слова»',
    answer: 'Модерация настраивается во вкладке «Модерация»: капс, ссылки, спам символами, повторы, эмодзи, упоминания и запрещённые слова. Для запрещённых слов доступны только таймаут и бан — удаление сообщений за слова отключено.'
  },
  timers: {
    tab: 'timers',
    title: 'Таймеры',
    path: 'Меню слева → «Таймеры» → «+ Новый таймер»',
    answer: 'Таймеры живут во вкладке «Таймеры». Задайте текст, интервал в минутах и минимальное число сообщений в чате. Бот пишет сам, когда активность достигает порога.'
  },
  points: {
    tab: 'points',
    title: 'Баллы',
    path: 'Меню слева → «Баллы»',
    answer: 'Вкладка «Баллы» показывает баланс зрителей, топ и настройки начисления. Там же можно вручную выдать или списать баллы и сбросить страйки.'
  },
  giveaway: {
    tab: 'giveaway',
    title: 'Розыгрыш',
    path: 'Меню слева → «Розыгрыш»',
    answer: 'Розыгрыш настраивается во вкладке «Розыгрыш»: кодовое слово, приз, число победителей, автостоп. Есть колесо фортуны и рулетка.'
  },
  poll: {
    tab: 'poll',
    title: 'Опросы',
    path: 'Меню слева → «Опросы»',
    answer: 'Опросы находятся во вкладке «Опросы»: вопрос, варианты и живые результаты. В чате зрители голосуют командой `!vote`.'
  },
  audience: {
    tab: 'audience',
    title: 'Отслеживание аудитории',
    path: 'Меню слева → «Отслеживание аудитории»',
    answer: 'Во вкладке «Отслеживание аудитории» включаются сообщения о новых фолловерах, уходах с канала, рейдах и подписках.'
  },
  connection: {
    tab: 'connection',
    title: 'Подключение',
    path: 'Меню слева → «Подключение»',
    answer: 'Вкладка «Подключение» привязывает аккаунты Twitch и каналы. Здесь же проверяется, что бот — модератор канала, и выполняется вход в чат.'
  },
  botsettings: {
    tab: 'botsettings',
    title: 'Настройка бота',
    path: 'Меню слева → «Настройка бота»',
    answer: 'Вкладка «Настройка бота» хранит имя бота, аккаунт бота, Client ID/Secret Twitch-приложения и замок с PIN.'
  },
  users: {
    tab: 'users',
    title: 'Пользователи',
    path: 'Меню слева → «Пользователи»',
    answer: 'Вкладка «Пользователи» показывает всех, кто входил через Twitch, их роли, ограничения и блокировки. Доступна только владельцу и администраторам.'
  },
  support: {
    tab: 'support',
    title: 'Поддержка',
    path: 'Меню слева → «Поддержка»',
    answer: 'Во вкладке «Поддержка» можно написать о проблеме, идее или сотрудничестве. Обращение увидят администраторы во вкладке «Проблемы и решения».'
  },
  overview: {
    tab: 'overview',
    title: 'Обзор',
    path: 'Меню слева → «Обзор»',
    answer: 'На «Обзоре» собрана статистика: сообщения, команды, удаления и таймауты. Сверху — ползунок включения бота с подписями «Бот выключен» / «Бот включён».'
  },
  about: {
    tab: 'about',
    title: 'О нас',
    path: 'Меню слева → «О нас»',
    answer: 'Во вкладке «О нас» собраны ссылки проекта MisevenBat: Twitch, YouTube, TikTok и другие сайты команды.'
  },
  creators: {
    tab: 'creators',
    title: 'Создатели',
    path: 'Меню слева → «Создатели»',
    answer: 'Boombot сделал miseven15 и команда MisevenBat. Ссылки на соцсети — во вкладке «Создатели».'
  }
};

/** Понимает, о каком разделе/функции идёт речь. */
function aiTopicFor(text) {
  const t = String(text || '').toLowerCase();
  if (/токен|лимит|сколько запрос|обновлен|подписк[ауы] на бота/.test(t)) return AI_TOPICS.assistant;
  const rules = [
    [/пак|скачанн|обмен команд|id команд|свои и чужие команд/, 'packs'],
    [/лог|журнал|истори|нарушен|кто писал|последние действи/, 'logs'],
    [/таймер|автосообщен/, 'timers'],
    [/модерац|капс|ссылк|спам|запрещ|бан|таймаут|страйк/, 'moderation'],
    [/балл|очк|топ|ставк|gamble/, 'points'],
    [/розыгр|giveaway|колес|рулет/, 'giveaway'],
    [/опрос|голосован|poll|vote/, 'poll'],
    [/аудитор|фолловер|уведомлен|рейд|подписк/, 'audience'],
    [/подключ|привяз|аккаунт канал|бот модератор|войти в чат/, 'connection'],
    [/настройк[аи] бота|имя бота|замок|pin|client id|client secret/, 'botsettings'],
    [/пользовател|роли|админ|блокиров|ограничен/, 'users'],
    [/поддержк|обращен|иде[яй]|сотруднич/, 'support'],
    [/о нас|проект|misevenbat|misevenhack|misevenfortuns/, 'about'],
    [/создател|кто сделал|автор/, 'creators'],
    [/обзор|статистик|главн|ползунок|выключить бота|включить бота/, 'overview'],
    [/команд|триггер|алиас|переменн|кулдаун/, 'commands']
  ];
  const hit = rules.find(([re]) => re.test(t));
  return hit ? AI_TOPICS[hit[1]] : null;
}

/** Вытаскивает триггер из просьбы создать команду. */
function aiCommandTrigger(text) {
  const bang = text.match(/!([\p{L}\p{N}_]{1,32})/u);
  if (bang) return bang[1].toLowerCase();
  const after = text.match(/команд[ауы]?\s+[«"']?([\p{L}\p{N}_]{1,32})/iu);
  if (!after) return '';
  const word = after[1].toLowerCase();
  const stop = new Set([
    'которая', 'который', 'которое', 'чтобы', 'с', 'со', 'на', 'для', 'и', 'по',
    'выдает', 'выдаёт', 'выдавать', 'делает', 'показывает', 'отвечает', 'рандом',
    'рандомное', 'случайное', 'число', 'ответ', 'текст', 'текстом'
  ]);
  return stop.has(word) ? '' : word;
}

/** Придумывает ответ команды по описанию. Имя зрителя не добавляем. */
function aiCommandResponse(text) {
  const quoted = text.match(/[«"“]([^»"”]{1,300})[»"”]/);
  if (quoted) return quoted[1].trim();
  const explicit = text.match(/(?:ответ|текст|сообщение|пиши|напиши)\s*[:—-]\s*(.+)$/i);
  if (explicit) return explicit[1].trim().slice(0, 480);

  const t = String(text || '').toLowerCase();
  const range = t.match(/(\d{1,4})\s*(?:-|–|—|до)\s*(\d{1,4})/);
  let min = 1;
  let max = 100;
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (Number.isFinite(a) && Number.isFinite(b) && a !== b) {
      min = Math.min(a, b);
      max = Math.max(a, b);
    }
  }

  if (/кубик|dice|кость|кости/.test(t)) return '🎲 Выпало: $(random 1-6)';
  if (/монет|орёл|орел|решка|coin/.test(t)) return '🪙 Орёл или решка: $(random 1-2)';
  if (/рандом|случайн|random|числ/.test(t)) return `🎲 Случайное число: $(random ${min}-${max})`;
  if (/время|который час/.test(t)) return 'Сейчас $(time)';
  if (/привет|здравств/.test(t)) return 'Привет! 👋';
  if (/балл|очк|points/.test(t)) return 'У вас $(points) баллов.';
  if (/счёт|счет|count/.test(t)) return 'Счётчик: $(count)';
  if (/топ|top/.test(t)) return 'Топ зрителей смотрите командой !top.';
  return '';
}

function aiCommandIntent(text) {
  const t = String(text || '').toLowerCase();
  if (!/(созда|сдела|добав|завед|сформир|make)/.test(t)) return null;
  if (!/команд/.test(t)) return null;
  if (/^(как|где|почему|можно ли|что|покажи как|научи)/.test(t.trim())) return null;
  const trigger = aiCommandTrigger(text);
  if (!trigger) return { needTrigger: true };
  const response = aiCommandResponse(text);
  if (!response) return { needTrigger: false, needResponse: true, trigger };
  return { trigger, response };
}

function aiNoTokensText(usage) {
  const when = usage && usage.resetAt
    ? new Date(usage.resetAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : 'в полночь';
  return `Токены на сегодня закончились. Они возобновятся ${when}.\n\nМожно подождать обновления или открыть «Подписку» и посмотреть, как докупить токены.`;
}

async function aiCreateCommand(intent) {
  if (!isAdmin()) {
    return {
      role: 'bot',
      text: 'Создавать команды может только владелец или администратор канала. Вы можете написать об этом в «Поддержку» — там обращение увидят администраторы.',
      actions: [{ label: 'Открыть поддержку', tab: 'support' }]
    };
  }
  if (intent.needTrigger) {
    return { role: 'bot', text: 'Как назвать команду? Напишите, например: «создай команду !см с рандомным числом».' };
  }
  if (intent.needResponse) {
    return { role: 'bot', text: `Команда !${intent.trigger} — что она должна отвечать? Можно написать текст в кавычках или попросить рандомное число.` };
  }
  try {
    await api('/api/commands', {
      method: 'POST',
      body: { trigger: intent.trigger, response: intent.response, cooldown: 5, level: 0, enabled: true }
    });
    CMD.loaded = false;
    return {
      role: 'bot',
      text: `Готово! Команда !${intent.trigger} создана.\nВ чате: !${intent.trigger} → ${intent.response}\n\nОна уже лежит во вкладке «Команды», можно изменить кулдаун или уровень доступа.`,
      actions: [{ label: 'Открыть «Команды»', tab: 'commands' }]
    };
  } catch (err) {
    if (/уже есть/i.test(err.message)) {
      return {
        role: 'bot',
        text: `Команда !${intent.trigger} уже существует. Откройте «Команды», чтобы изменить её ответ или кулдаун.`,
        actions: [{ label: 'Открыть «Команды»', tab: 'commands' }]
      };
    }
    return { role: 'bot', text: 'Не получилось создать команду: ' + err.message };
  }
}

async function aiAnswer(text) {
  const t = String(text || '').toLowerCase().trim();
  if (/^(привет|здравствуй|хай|hello|hi|добрый день|добрый вечер)\b/.test(t)) {
    return { role: 'bot', text: AI_HELLO, actions: [
      { label: 'Что ты умеешь?', say: 'Что ты умеешь?' },
      { label: 'Где логи?', say: 'Где логи?' }
    ] };
  }
  if (/(что ты умеешь|что умеешь|помощь|help|как тобой пользоваться|твои возможности)/.test(t)) {
    return { role: 'bot', text: AI_CAPABILITIES };
  }
  if (/(сколько токенов|токены|лимит|сколько запросов|когда обновятся)/.test(t) && !/команд/.test(t)) {
    const u = AI.usage;
    const body = u
      ? `Сегодня использовано ${fmt(u.used)} из ${fmt(u.limit)} токенов. Осталось запросов: ${u.requestsLeft}.\nОбычный запрос стоит ${fmt(u.cost)}, запрос длиннее 100 слов — ${fmt(u.longCost)}.\nОбновление — ${new Date(u.resetAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.`
      : AI_TOPICS.assistant.answer;
    return { role: 'bot', text: body };
  }
  const cmd = aiCommandIntent(text);
  if (cmd) return aiCreateCommand(cmd);

  const topic = aiTopicFor(text);
  if (topic) {
    const openNow = /^(открой|открыть|перейди|перейти|покажи|показать|зайди|найди)/.test(t) || /(открой|перейди|покажи) /.test(t);
    const message = `${topic.answer}\n\nПуть: ${topic.path}.`;
    if (openNow) {
      setTimeout(() => { if (META[topic.tab]) openTab(topic.tab); }, 350);
      return { role: 'bot', text: message + '\n\nОткрываю раздел…' };
    }
    return { role: 'bot', text: message, actions: [{ label: 'Открыть: ' + topic.title, tab: topic.tab }] };
  }
  return {
    role: 'bot',
    text: 'Не понял вопрос. Я отвечаю на вопросы о Boombot, открываю разделы и создаю команды.\nПопробуйте: «Где логи?», «Как настроить модерацию?» или «Создай команду !кубик».',
    actions: [
      { label: 'Что ты умеешь?', say: 'Что ты умеешь?' },
      { label: 'Где логи?', say: 'Где логи?' }
    ]
  };
}

function aiFormat(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\n/g, '<br>');
}

function aiMessageHtml(m, i) {
  const actions = (m.actions || []).map((a, j) => {
    const attr = a.tab ? `data-ai-tab="${esc(a.tab)}"` : `data-ai-say="${esc(a.say || '')}"`;
    return `<button class="btn btn-mini" data-ai-action="${i}:${j}" ${attr}>${esc(a.label)}</button>`;
  }).join('');
  return `
    <div class="ai-msg ${m.role}">
      ${m.role === 'bot' ? '<span class="ai-avatar" aria-hidden="true">AI</span>' : ''}
      <div class="ai-msg-body">
        <div class="ai-bubble">${aiFormat(m.text)}</div>
        ${actions ? `<div class="ai-msg-actions">${actions}</div>` : ''}
      </div>
    </div>`;
}

function aiRenderMessages(scroll) {
  const chat = $('#ai-chat');
  if (!chat) return;
  chat.innerHTML = AI.messages.map(aiMessageHtml).join('');
  if (scroll !== false) chat.scrollTop = chat.scrollHeight;
}

function aiPush(message) {
  AI.messages.push(message);
  if (AI.messages.length > 120) AI.messages.splice(0, AI.messages.length - 120);
}

async function aiSend(raw) {
  const text = String(raw || '').trim();
  if (!text || AI.busy) return;
  AI.busy = true;
  aiPush({ role: 'user', text });
  aiRenderMessages();
  try {
    const charge = await api('/api/assistant', { method: 'POST', body: { text } });
    if (charge.usage) {
      AI.usage = charge.usage;
      AI.loaded = true;
    }
    updateTokenChip();
    updateAssistantUsage();
    if (!charge.allowed) {
      aiPush({ role: 'bot', text: aiNoTokensText(charge.usage) });
      aiRenderMessages();
      return;
    }
    if (charge.long) toast(`Длинный запрос: списано ${fmt(charge.cost)} токенов`, 'ok');
    const reply = await aiAnswer(text);
    aiPush(reply);
    aiRenderMessages();
  } catch (err) {
    aiPush({ role: 'bot', text: 'Не получилось: ' + err.message });
    aiRenderMessages();
  } finally {
    AI.busy = false;
  }
}

async function renderAssistant() {
  if (!hasSub()) { view.classList.add('view-locked'); view.innerHTML = subLockOverlay('Умный помощник'); return; }
  view.classList.remove('view-locked');
  await loadAssistant();
  if (isAdmin()) await loadAssistantAdmin();
  if (!AI.messages.length) {
    aiPush({ role: 'bot', text: AI_HELLO, actions: [
      { label: 'Что ты умеешь?', say: 'Что ты умеешь?' },
      { label: 'Где логи?', say: 'Где логи?' },
      { label: 'Создай команду !кубик', say: 'Создай команду !кубик' }
    ] });
  }
  view.innerHTML = `
    <div class="ai-page">
      <div class="ai-topbar">
        <div class="ai-top-left">
          <span class="ai-tech">AI Технологии</span>
          <span class="ai-top-sub">Умный помощник Boombot</span>
        </div>
        <div class="ai-top-actions">
          <button class="btn btn-mini" data-act="ai-panel">Панель управления</button>
        </div>
      </div>

      <div id="ai-usage">${assistantUsageHtml()}</div>

      ${isAdmin() ? assistantAdminHtml() : ''}

      <div class="ai-chat" id="ai-chat">${AI.messages.map(aiMessageHtml).join('')}</div>

      <form class="ai-compose" id="ai-form">
        <input class="ai-input" id="ai-input" type="text" maxlength="1200" autocomplete="off" placeholder="Напишите что-нибудь…">
        <button class="btn btn-primary ai-send" type="submit">Отправить</button>
      </form>

      <div class="ai-foot">
        <b>Что умею:</b> отвечать на вопросы о боте, показывать путь к функции, открывать разделы прямо здесь — без новых окон — и создавать команды. <span class="ai-foot-dim">Токены обновляются раз в день.</span>
      </div>
    </div>`;
  const chat = $('#ai-chat');
  if (chat) chat.scrollTop = chat.scrollHeight;
  updateTokenChip();
}


/* --------------------------- умный ответчик --------------------------- */

function respSlider(key, label, value, disabled, note) {
  const v = Number(value) || 0;
  return `<div class="resp-row${disabled ? ' resp-off' : ''}" data-level="${key}">
    <div class="resp-row-top">
      <div class="resp-row-title${disabled ? ' struck' : ''}">${esc(label)}</div>
      <span class="resp-value" id="resp-${key}-value">${disabled ? '—' : v}</span>
    </div>
    ${disabled
      ? `<div class="resp-note">${esc(note)}</div>`
      : `<input class="slider" type="range" min="0" max="100" step="1" value="${v}" id="resp-${key}" data-resp-level="${key}">
         <div class="slider-scale resp-scale"><span>0/100</span></div>`}
  </div>`;
}

function readResponderForm() {
  const d = Object.assign({}, RESP.data || {});
  ['aggression', 'elegance', 'intelligence'].forEach(key => {
    const el = document.getElementById('resp-' + key);
    if (el && !el.disabled) d[key] = Number(el.value) || 0;
  });
  const byName = document.getElementById('resp-byname');
  if (byName && !byName.disabled) d.byName = byName.checked;
  const profanity = document.getElementById('resp-profanity');
  if (profanity && !profanity.disabled) d.profanity = profanity.checked;
  if (d.model !== 'rosy') d.profanity = false;
  // Факт принятия политики хранится даже после выключения галочки.
  const old = RESP.data || {};
  d.policyAccepted = d.policyAccepted === true || old.policyAccepted === true || Number(old.policyAcceptedAt) > 0;
  d.policyAcceptedAt = Number(d.policyAcceptedAt || old.policyAcceptedAt) || 0;
  const enabled = document.getElementById('resp-enabled');
  d.enabled = !!(enabled && enabled.checked);
  return d;
}

async function saveResponder(payload, okText) {
  return withBusy(null, async () => {
    const r = await api('/api/responder', { method: 'POST', body: payload });
    RESP.data = r.responder || payload;
    RESP.models = Array.isArray(r.models) ? r.models : RESP.models;
    RESP.nameLocked = r.nameLocked !== false;
    toast(okText || 'Сохранено', 'ok');
    await renderResponder();
  });
}

async function renderResponder() {
  if (!hasSub()) { view.classList.add('view-locked'); view.innerHTML = subLockOverlay('Умный ответчик'); return; }
  view.classList.remove('view-locked');
  if (!RESP.loaded) {
    try {
      const r = await api('/api/responder');
      RESP.data = r.responder || null;
      RESP.models = Array.isArray(r.models) ? r.models : [];
      RESP.nameLocked = r.nameLocked !== false;
      RESP.loaded = true;
    } catch (e) {
      return empty('Не удалось загрузить настройки ответчика: ' + esc(e.message));
    }
  }
  const d = RESP.data || {};
  const current = RESP.models.find(m => m.id === d.model) || null;
  const disabled = current && Array.isArray(current.disabled) ? current.disabled : [];
  const off = key => disabled.indexOf(key) !== -1;
  const note = current ? current.note : '';
  const cmd = current ? current.command : '';
  const profanityAllowed = d.model === 'rosy';
  const badges = current && Array.isArray(current.badges)
    ? current.badges.map(b => `<span class="resp-badge">${esc(b)}</span>`).join('') : '';

  view.innerHTML = `
    <div class="section-title"><h2>Нейросети</h2><span class="hint">выбери характер ответчика</span></div>
    <div class="resp-models${RESP.attention ? ' attention' : ''}" id="resp-models">
      ${RESP.models.map(m => `
        <div class="resp-model${d.model === m.id ? ' active' : ''}">
          <button type="button" class="resp-model-pick" data-act="resp-model" data-model="${esc(m.id)}">
            <span class="resp-model-name">${esc(m.label)}</span>
            ${m.alias ? `<span class="resp-model-alias">${esc(m.alias)}</span>` : ''}
            <span class="resp-model-tag">${esc(m.tagline)}</span>
            <span class="resp-model-badges">${(m.badges || []).map(b => `<span class="resp-badge">${esc(b)}</span>`).join('')}</span>
          </button>
          <span class="resp-model-source">источник: <a href="${esc(m.source)}" target="_blank" rel="noopener noreferrer">${esc(m.sourceLabel)}</a></span>
        </div>`).join('') || empty('Список моделей недоступен')}
    </div>

    <div class="section-title"><h2>Настройки</h2><span class="hint">применяются после сохранения</span></div>
    <form class="card resp-form" data-form="responder">
      <div class="resp-row resp-row-main">
        <div>
          <div class="resp-row-title">Ответчик</div>
          <div class="resp-row-hint">${d.enabled ? 'Включён — отвечает в чате' : 'Выключен — в чате не отвечает'}</div>
        </div>
        <label class="switch" title="Включить или выключить ответчик">
          <input type="checkbox" id="resp-enabled"${d.enabled ? ' checked' : ''} aria-label="Включить ответчик">
          <span class="switch-track"></span>
        </label>
      </div>

      <div class="resp-current">
        ${current
          ? `<b>${esc(current.label)}</b>${badges}<span class="resp-how">В чате: <code>${esc(cmd)} твой вопрос</code></span>`
          : `<span class="resp-nowarn">Нейросеть не выбрана. Включи ответчик — и я попрошу выбрать одну из трёх.</span>`}
      </div>

      ${respSlider('aggression', 'Уровень Агрессии', d.aggression, off('aggression'), note)}
      ${respSlider('elegance', 'Уровень Элегантности', d.elegance, off('elegance'), note)}
      ${respSlider('intelligence', 'Уровень интеллекта', d.intelligence, off('intelligence'), note)}

      <div class="resp-row${RESP.nameLocked ? ' resp-locked' : ''}">
        <div>
          <div class="resp-row-title">отзываться по имени</div>
          <div class="resp-row-hint">${RESP.nameLocked ? 'Изменить может только владелец' : 'Бот будет обращаться к зрителю по имени'}</div>
        </div>
        <label class="check"><input type="checkbox" id="resp-byname"${d.byName ? ' checked' : ''}${RESP.nameLocked ? ' disabled' : ''}> да</label>
      </div>

      <div class="resp-row resp-row-profanity${profanityAllowed ? '' : ' resp-off'}">
        <div>
          <div class="resp-row-title${profanityAllowed ? '' : ' struck'}">мат и нецензурная брань (Rosy)</div>
          <div class="resp-row-hint">${profanityAllowed
            ? (d.policyAccepted
              ? 'Политика Twitch принята · при включении ответы Rosy могут содержать мат'
              : 'При включении откроется окно с политикой Twitch')
            : 'Доступно только для Rosy Nano'}</div>
        </div>
        <label class="check"><input type="checkbox" id="resp-profanity"${d.profanity && profanityAllowed ? ' checked' : ''}${profanityAllowed ? '' : ' disabled'}> да</label>
      </div>

      <div class="resp-save-row">
        <span class="hint">${current
          ? (d.profanity ? 'Rosy: мат включён · Misa не грубит · Nina старая' : 'Rosy колючая, мат выключен · Misa не грубит · Nina старая')
          : 'Сначала выбери нейросеть выше'}</span>
        <button class="btn btn-primary" type="submit">Сохранить</button>
      </div>
    </form>
  `;

  view.querySelectorAll('[data-resp-level]').forEach(slider => {
    slider.addEventListener('input', () => {
      const out = document.getElementById('resp-' + slider.dataset.respLevel + '-value');
      if (out) out.textContent = slider.value;
    });
  });
}

/* -------------------------- быстрое действие --------------------------- */

async function renderQuick(force) {
  if (!QUICK.loaded || force) {
    try {
      QUICK.data = await api('/api/quick');
      QUICK.loaded = true;
    } catch (e) {
      return empty('Не удалось загрузить список фолловеров: ' + esc(e.message));
    }
  }
  const d = QUICK.data || {};
  const followers = Array.isArray(d.followers) ? d.followers : [];
  const commands = Array.isArray(d.commands) ? d.commands : [];
  const q = String(QUICK.q || '').trim().toLowerCase();
  const restricted = u => !!(u && (u.banned || u.muted));
  const restrictedCount = followers.filter(restricted).length;
  const shown = followers.filter(u => (!q
    || String(u.login).toLowerCase().indexOf(q) !== -1
    || String(u.display || '').toLowerCase().indexOf(q) !== -1)
    && (!QUICK.onlyRestricted || restricted(u)));
  const byLogin = new Map(followers.map(u => [u.login, u]));
  const selected = (QUICK.pick && byLogin.has(QUICK.pick))
    ? QUICK.pick
    : (shown[0] && shown[0].login) || (followers[0] && followers[0].login) || '';
  const current = byLogin.get(selected) || {};
  const denied = Array.isArray(current.commands) ? current.commands : [];
  const when = u => u.followedAt
    ? ' · с ' + String(u.followedAt).slice(0, 10).split('-').reverse().join('.')
    : '';

  view.innerHTML = `
    <div class="section-title"><h2>Фолловеры стримера</h2><span class="hint">${d.staff
      ? 'кнопки меняют состояние в реальном чате'
      : 'у зрителей действия локальные — чат не затрагивается'}</span></div>

    ${d.error ? `<div class="callout warn">Не удалось получить список из Twitch: ${esc(d.error)}. Показаны пользователи, известные боту.</div>` : ''}

    <div class="card quick-card">
      <div class="card-head">
        <div><h3>Список пользователей</h3><p>Выбери пользователя, затем нажми нужное действие</p></div>
        <div class="card-actions">
          <input class="input quick-search" id="quick-search" type="search" placeholder="Поиск по нику" value="${esc(QUICK.q)}" aria-label="Поиск пользователя">
          <button type="button" class="btn btn-mini${QUICK.onlyRestricted ? ' btn-primary' : ''}" data-act="quick-restricted" title="Показать только забаненных и пользователей в муте">Забаненные / в муте · ${restrictedCount}</button>
          <button type="button" class="btn btn-mini" data-act="quick-refresh">Обновить</button>
        </div>
      </div>
      <div class="quick-list" id="quick-list">
        ${shown.slice(0, 100).map(u => `
          <div class="quick-user${u.login === selected ? ' selected' : ''}" data-act="quick-pick" data-login="${esc(u.login)}">
            <div class="quick-user-main">
              <b>@${esc(u.display || u.login)}</b>
              <span class="muted">${esc(u.login)}${esc(when(u))}</span>
            </div>
            <div class="quick-user-flags">
              ${u.banned ? '<span class="badge red">бан</span>' : ''}
              ${u.muted ? '<span class="badge amber">мут</span>' : ''}
              ${(u.commands || []).length ? `<span class="badge">запретов: ${u.commands.length}</span>` : ''}
            </div>
            <div class="quick-user-buttons">
              <button type="button" class="btn btn-mini ${u.banned ? '' : 'btn-danger'}" data-act="quick-action" data-action="${u.banned ? 'unban' : 'ban'}" data-login="${esc(u.login)}">${u.banned ? 'Разбанить' : 'Забанить'}</button>
              <button type="button" class="btn btn-mini ${u.muted ? '' : 'btn-cyan'}" data-act="quick-action" data-action="${u.muted ? 'unmute' : 'mute'}" data-login="${esc(u.login)}">${u.muted ? 'Снять мут' : 'Мут'}</button>
            </div>
          </div>`).join('') || empty(QUICK.onlyRestricted
            ? 'Забаненных и пользователей в муте нет'
            : (q ? 'Пользователи не найдены' : 'Фолловеров пока нет'))}
      </div>
      <div class="quick-count">Показано ${Math.min(shown.length, 100)} из ${followers.length}${QUICK.onlyRestricted ? ` · только бан/мут (${restrictedCount})` : ''}${d.total ? ` · всего фолловеров ${d.total}` : ''}</div>
    </div>

    <div class="section-title"><h2>Запреты пользователям</h2><span class="hint">запрети пользователю пользоваться отдельными командами</span></div>
    <form class="card quick-form" data-form="quick">
      <div class="field">
        <label for="quick-restrict-user">Пользователь</label>
        <select class="select" name="login" id="quick-restrict-user">
          ${followers.slice(0, 100).map(u => `<option value="${esc(u.login)}"${u.login === selected ? ' selected' : ''}>@${esc(u.display || u.login)}</option>`).join('')}
        </select>
      </div>
      <div class="quick-commands">
        ${commands.map(cmd => `<label class="check"><input type="checkbox" name="cmd" value="${esc(cmd)}"${denied.indexOf(cmd) !== -1 ? ' checked' : ''}> !${esc(cmd)}</label>`).join('')
          || '<span class="muted">У бота пока нет своих команд</span>'}
      </div>
      <div class="quick-save-row">
        <span class="hint">${d.staff ? 'Ban и мут применяются сразу по кнопке · запреты сохраняются здесь' : 'Действия сохраняются только в твоём личном наборе'}</span>
        <button class="btn btn-primary" type="submit">Сохранить</button>
      </div>
    </form>`;

  const search = document.getElementById('quick-search');
  if (search) {
    search.addEventListener('input', () => {
      QUICK.q = search.value;
      const pos = search.selectionStart;
      renderQuick();
      const next = document.getElementById('quick-search');
      if (next) {
        next.focus();
        try { next.setSelectionRange(pos, pos); } catch (_) {}
      }
    });
  }
  const pick = document.getElementById('quick-restrict-user');
  if (pick) pick.addEventListener('change', () => { QUICK.pick = pick.value; renderQuick(); });
}

const RENDER = {
  overview: renderOverview,
  subscription: renderSubscription,
  settings: renderSettings,
  assistant: renderAssistant,
  responder: renderResponder,
  commands: renderCommands,
  timers: renderTimers,
  moderation: async () => renderModeration(),
  quick: async () => renderQuick(),
  logs: renderLogs,
  points: renderPoints,
  giveaway: renderGiveaway,
  poll: renderPoll,
  audience: async () => renderAudience(),
  connection: async () => renderConnection(),
  botsettings: renderBotSettings,
  users: renderUsers,
  support: renderSupport,
  tickets: renderTickets,
  about: renderAbout,
  creators: renderCreators
};

nav.addEventListener('click', e => {
  const btn = e.target.closest('.nav-item');
  if (btn) openTab(btn.dataset.tab);
});

view.addEventListener('submit', handleAppSubmit);
document.addEventListener('submit', (e) => { if (!view.contains(e.target)) handleAppSubmit(e); });

/* --------------------- события умного помощника ---------------------- */

view.addEventListener('click', async e => {
  const actionBtn = e.target.closest('[data-ai-action]');
  if (actionBtn) {
    const parts = String(actionBtn.dataset.aiAction || '').split(':').map(Number);
    const message = AI.messages[parts[0]];
    const action = message && message.actions && message.actions[parts[1]];
    if (!action) return;
    if (action.tab && META[action.tab]) return openTab(action.tab);
    return aiSend(action.say || '');
  }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  if (el.dataset.act === 'ai-panel') return openTab(isAdmin() ? 'overview' : 'support');
  if (el.dataset.act === 'ai-token-pick') {
    AI.admin.pick = el.dataset.login || '';
    paintAssistantAdmin();
    const input = document.querySelector('#ai-admin input[name="login"]');
    if (input) { input.focus(); input.select(); }
    return;
  }
  if (el.dataset.act === 'ai-token-refresh') {
    AI.admin.loaded = false;
    await loadAssistantAdmin(true);
    return paintAssistantAdmin();
  }
});

view.addEventListener('submit', async e => {
  const form = e.target.closest('#ai-form');
  if (!form) return;
  e.preventDefault();
  const input = $('#ai-input');
  const text = input ? input.value : '';
  if (input) input.value = '';
  await aiSend(text);
  if (input) input.focus();
});

const tokenEye = $('#token-eye');
if (tokenEye) {
  tokenEye.addEventListener('click', () => {
    setTokensHidden(!tokensHidden());
    updateTokenChip();
    updateAssistantUsage();
  });
}

setInterval(() => {
  updateTokenChip();
  const aiReset = $('#ai-reset-time');
  if (aiReset) aiReset.textContent = tokensHidden() ? '••:••:••' : tokenCountdown(AI.usage);
  // После полуночи дневной лимит обнуляется — подтягиваем свежие токены.
  const usage = AI.usage;
  if (usage && usage.resetAt && Date.now() >= usage.resetAt && tokenResetSeen !== usage.resetAt && isAuthed()) {
    tokenResetSeen = usage.resetAt;
    loadAssistant(true);
  }
}, 1000);

const userLogout = $('#user-box-logout');
if (userLogout) {
  userLogout.addEventListener('click', async () => {
    try { await api('/api/user-logout', { method: 'POST' }); } catch (_) {}
    try { state = await api('/api/state'); } catch (_) {}
    resetCaches();
    applyTheme(state && state.theme);
    tab = 'overview';
    toast('Вы вышли из аккаунта');
    await openTab('overview', false);
  });
}

const userConnect = $('#user-box-connect');
if (userConnect) {
  userConnect.addEventListener('click', async () => {
    try {
      const conn = (state && state.connection) || {};
      const inChat = (conn.joined || []).includes((state && state.activeChannel) || conn.channel);
      if (inChat) return openTab('connection');
      const cfg = (state && state.config) || {};
      const ready = cfg.botConnected && (cfg.broadcasterConnected || ((state && state.channels) || []).length);
      if (!ready) {
        await openTab('connection');
        return toast('Сначала привяжите аккаунт бота и канал', 'err');
      }
      await api('/api/connect', { method: 'POST' });
      state = await api('/api/state');
      applyChrome();
      toast('Бот подключён к чату', 'ok');
      if (tab === 'connection') await renderConnection();
    } catch (err) {
      toast(err.message, 'err');
      if (tab !== 'connection') openTab('connection');
    }
  });
}

const channelSelect = $('#channel-select');
if (channelSelect) {
  channelSelect.addEventListener('change', async e => {
    const next = e.target.value;
    if (!next) return;
    try {
      await api('/api/select-channel', { method: 'POST', body: { channel: next } });
      if (state) state.activeChannel = next;
      state = await api('/api/state');
      applyChrome();
      await openTab(tab, false);
      toast('Канал: ' + next, 'ok');
    } catch (err) {
      toast(err.message, 'err');
      applyChrome();
    }
  });
}

view.addEventListener('change', async e => {
  const profToggle = e.target.closest('#resp-profanity');
  if (profToggle) {
    await withBusy(profToggle, async () => {
      const want = profToggle.checked;
      if (want) {
        // Пока пользователь не примет политику, галочка остаётся снятой.
        profToggle.checked = false;
        const accepted = await askTwitchPolicy();
        if (!accepted) return;
        const at = Date.now();
        const payload = readResponderForm();
        payload.profanity = true;
        payload.policyAccepted = true;
        payload.policyAcceptedAt = at;
        Object.assign(RESP.data || {}, { profanity: true, policyAccepted: true, policyAcceptedAt: at });
        profToggle.checked = true;
        await saveResponder(payload, 'Мат для Rosy включён');
      } else {
        const payload = readResponderForm();
        payload.profanity = false;
        if (RESP.data) RESP.data.profanity = false;
        await saveResponder(payload, 'Мат для Rosy выключен');
      }
    });
    return;
  }
  const respToggle = e.target.closest('#resp-enabled');
  if (respToggle) {
    const want = respToggle.checked;
    const payload = readResponderForm();
    // Включение без модели — сразу просим выбрать нейросеть.
    if (want && !payload.model) {
      respToggle.checked = false;
      RESP.attention = true;
      const box = document.getElementById('resp-models');
      if (box) {
        box.classList.remove('attention');
        void box.offsetWidth;
        box.classList.add('attention');
      }
      toast('Сначала выбери нейросеть', 'err');
      return;
    }
    payload.enabled = want;
    try {
      await saveResponder(payload, want ? 'Ответчик включён' : 'Ответчик выключен');
    } catch (err) {
      respToggle.checked = !want;
      toast(err.message, 'err');
    }
    return;
  }
  const power = e.target.closest('#ov-bot-switch');
  if (power) {
    const want = power.checked;
    const label = document.getElementById('ov-power-state');
    const prev = label ? label.textContent : '';
    if (label) label.textContent = want ? 'Подключаю…' : 'Отключаю…';
    power.disabled = true;
    try {
      if (want) {
        const cfg = (state && state.config) || {};
        const chans = (state && state.channels) || [];
        const active = (state && state.activeChannel) || cfg.channel || '';
        const ready = !!(cfg.botConnected && (cfg.broadcasterConnected || chans.some(ch => ch.channel === active)));
        if (!ready) {
          power.checked = false;
          if (label) label.textContent = 'Бот выключен';
          power.disabled = false;
          toast('Сначала привяжите аккаунт бота', 'err');
          return openTab('connection');
        }
        await api('/api/connect', { method: 'POST' });
        if (label) label.textContent = 'Бот включён';
        toast('Бот включён', 'ok');
      } else {
        await api('/api/disconnect', { method: 'POST', body: { channel: (state && state.activeChannel) || '' } });
        if (label) label.textContent = 'Бот выключен';
        toast('Бот выключен');
      }
      state = await api('/api/state');
      applyChrome();
      if (tab === 'overview') {
        const headActions = view.querySelector('.card-head .card-actions');
        if (headActions) {
          const inChat = ((state.connection || {}).joined || []).includes((state.activeChannel) || (state.config && state.config.channel));
          const reconnect = headActions.querySelector('[data-act="chat-reconnect"]');
          if (inChat && !reconnect) headActions.insertAdjacentHTML('beforeend', '<button class="btn btn-mini" data-act="chat-reconnect">Переподключить</button>');
          if (!inChat && reconnect) reconnect.remove();
        }
        applyOverviewLive();
      } else if (tab === 'connection') {
        await renderConnection();
      }
    } catch (err) {
      power.checked = !want;
      if (label) label.textContent = want ? 'Бот выключен' : (prev || 'Бот включён');
      toast(err.message, 'err');
      try { state = await api('/api/state'); } catch (_) {}
      applyChrome();
      if (tab === 'overview') applyOverviewLive();
    } finally {
      power.disabled = false;
    }
    return;
  }
  const slider = e.target.closest('#bot-slider');
  if (!slider) return;
  const ids = String(slider.dataset.ids || '').split(',').filter(Boolean);
  const id = ids[Number(slider.value)];
  if (!id) return;
  try {
    await api('/api/select-bot', { method: 'POST', body: { id } });
    state = await api('/api/state');
    applyChrome();
    await renderConnection();
    toast('Активный бот: @' + id, 'ok');
  } catch (err) {
    toast(err.message, 'err');
    const cfg = (state && state.config) || {};
    const idx = (cfg.bots || []).findIndex(b => b.active);
    slider.value = String(Math.max(0, idx));
  }
});

view.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id;

  try {
    if (act === 'goto') return openTab(el.dataset.tab);

    if (act === 'resp-model') {
      if (!RESP.data) return;
      Object.assign(RESP.data, readResponderForm());
      RESP.data.model = el.dataset.model || '';
      if (RESP.data.model !== 'rosy') RESP.data.profanity = false;
      RESP.attention = false;
      return renderResponder();
    }

    if (act === 'quick-refresh') {
      await withBusy(el, async () => {
        await renderQuick(true);
        toast('Список фолловеров обновлён', 'ok');
      });
      return;
    }
    if (act === 'quick-restricted') {
      QUICK.onlyRestricted = !QUICK.onlyRestricted;
      QUICK.pick = '';
      return renderQuick();
    }
    if (act === 'quick-pick') {
      QUICK.pick = el.dataset.login;
      return renderQuick();
    }
    if (act === 'quick-action') {
      const login = el.dataset.login;
      const action = el.dataset.action;
      const label = el.textContent.trim();
      const all = (QUICK.data && QUICK.data.followers) || [];
      const found = all.find(u => u.login === login) || {};
      let minutes = 0;
      if (action === 'mute') {
        minutes = await askMuteDuration(login);
        if (minutes === null) return;
      } else {
        const yes = await askConfirm(
          label + '?',
          `Пользователь <b>@${esc(login)}</b>${QUICK.data && QUICK.data.staff ? '' : ' — только в твоём личном наборе'}.`,
          label
        );
        if (!yes) return;
      }
      await withBusy(el, async () => {
        const r = await api('/api/quick/action', {
          method: 'POST',
          body: { login, action, display: found.display || login, minutes }
        });
        QUICK.loaded = false;
        await renderQuick(true);
        const done = action === 'mute' ? `${label} на ${humanMinutes(minutes)}` : `${label}: @${login}`;
        toast(r.live ? done : `${done} (локально)`, 'ok');
      });
      return;
    }

    if (act === 'test-run') return runTest();
    if (act === 'reset-settings') {
      if (!confirm('Сбросить все настройки бота до начальных?\n\nМодерация и остальные функции будут включены, команды, таймеры, запрещённые слова, розыгрыш, опросы, баллы и токены помощника вернутся к стандартным значениям.')) return;
      if (!confirm('Точно сбросить? Отменить это действие нельзя.')) return;
      await withBusy(el, async () => {
        await api('/api/reset', { method: 'POST' });
        resetCaches();
        state = await api('/api/state');
        toast('Настройки сброшены до начальных', 'ok');
        await openTab('overview', false);
      });
      return;
    }
    if (act === 'bind-user') { top.location.href = panelUrl('/auth/start?type=broadcaster&next=connect'); return; }
    if (act === 'chat-connect') {
      await withBusy(el, async () => {
        try {
          await api('/api/connect', { method: 'POST' });
          toast('Бот подключён к чату', 'ok');
        } catch (err) {
          toast(err.message, 'err');
        }
        state = await api('/api/state');
        if (tab === 'connection') await renderConnection();
      });
      return applyChrome();
    }
    if (act === 'mod-check') {
      await withBusy(el, async () => {
        const r = await api('/api/mod-check');
        toast(
          r.moderator ? 'Бот модератор канала'
            : (r.code === 'NOT_MOD' ? 'Бот не модератор — таймауты и баны всё равно работают через API'
              : (r.error || 'Проверка не удалась')),
          r.moderator ? 'ok' : (r.code === 'NOT_MOD' ? 'ok' : 'err')
        );
        await renderConnection();
      });
      return;
    }
    if (act === 'chat-reconnect') { await withBusy(el, async () => { await api('/api/connect', { method: 'POST' }); toast('Переподключаюсь…', 'ok'); }); state = await api('/api/state'); return applyChrome(); }
    if (act === 'chat-disconnect') { await api('/api/disconnect', { method: 'POST', body: { channel: el.dataset.channel || state.activeChannel } }); toast('Бот вышел из чата канала'); state = await api('/api/state'); if (tab === 'connection') return renderConnection(); return applyChrome(); }

    /* график трансляции */
    if (el.dataset.stream) {
      const key = el.dataset.stream;
      STREAM.show[key] = !STREAM.show[key];
      renderStreamControls();
      renderStreamSummary();
      renderStreamChart();
      return;
    }
    if (el.dataset.period) {
      STREAM.period = el.dataset.period;
      renderStreamControls();
      const box = document.getElementById('stream-chart');
      if (box) box.innerHTML = '<div class="loading">Загружаю график…</div>';
      await loadStreamStats(STREAM.period, true);
      return;
    }
    if (act === 'channel-select') {
      await api('/api/select-channel', { method: 'POST', body: { channel: el.dataset.channel } });
      if (state) state.activeChannel = el.dataset.channel;
      state = await api('/api/state');
      applyChrome();
      toast('Канал: ' + el.dataset.channel, 'ok');
      return openTab('connection', false);
    }
    if (act === 'channel-connect') {
      await withBusy(el, async () => {
        try {
          await api('/api/connect?channel=' + encodeURIComponent(el.dataset.channel), { method: 'POST' });
          toast('Бот в чате #' + el.dataset.channel, 'ok');
        } catch (err) {
          toast(err.message, 'err');
        }
        state = await api('/api/state');
        await renderConnection();
        applyChrome();
      });
      return;
    }
    if (act === 'logout-channel') {
      if (!confirm('Отвязать канал ' + el.dataset.channel + '? Токен будет удалён, данные канала останутся.')) return;
      await api('/api/logout', { method: 'POST', body: { type: 'broadcaster', channel: el.dataset.channel } });
      state = await api('/api/state');
      toast('Канал отвязан');
      applyChrome();
      return renderConnection();
    }
    if (act === 'logout') {
      if (!confirm('Отвязать аккаунт бота? Токен будет удалён.')) return;
      await api('/api/logout', { method: 'POST', body: { type: el.dataset.type } });
      state = await api('/api/state');
      toast('Аккаунт отвязан');
      return renderConnection();
    }
    if (act === 'owner-logout') {
      await api('/api/owner-logout', { method: 'POST' });
      state = await api('/api/state');
      resetCaches();
      tab = 'overview';
      toast('Вход владельца закрыт');
      return openTab('overview', false);
    }
    if (act === 'copy') {
      const text = String(el.dataset.copy || '').trim();
      if (!text) { toast('ID пока недоступен', 'err'); return; }
      try { await navigator.clipboard.writeText(text); toast('Скопировано', 'ok'); }
      catch (_) { toast('Не удалось скопировать — выдели вручную', 'err'); }
      return;
    }
    if (act === 'toggle-id') {
      const targetId = el.dataset.target;
      const code = targetId ? document.getElementById(targetId) : el.closest('.sub-id-prominent')?.querySelector('code[data-id]');
      if (!code) return;
      const real = code.dataset.id || '';
      if (!real) { toast('ID пока недоступен', 'err'); return; }
      const shown = code.textContent === real;
      code.textContent = shown ? '•••••' : real;
      el.textContent = shown ? '👁 Показать' : '🙈 Скрыть';
      el.setAttribute('aria-label', shown ? 'Показать ID' : 'Скрыть ID');
      return;
    }
    if (act === 'audience-test') {
      await withBusy(el, async () => {
        try {
          await api('/api/audience/effect/test', { method: 'POST' });
          toast('Эффект показан в вашем OBS', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });
      return;
    }

    if (act === 'aud-lib-open') {
      _audLib.open = true;
      _audLib.kind = el.dataset.kind === 'audio' ? 'audio' : 'photo';
      return renderAudLibModal();
    }
    if (act === 'aud-lib-close') {
      if (el.classList.contains('aud-lib-backdrop') && e.target.closest('.aud-lib-modal')) return;
      _audLib.open = false;
      return renderAudLibModal();
    }
    if (act === 'aud-lib-tab') {
      _audLib.kind = el.dataset.kind === 'audio' ? 'audio' : 'photo';
      return renderAudLibModal();
    }
    if (act === 'aud-lib-pick') {
      const kind = el.dataset.kind === 'audio' ? 'audio' : 'photo';
      const url = String(el.dataset.url || '');
      const form = view.querySelector('form[data-form="audience"]');
      if (kind === 'photo') {
        if (form && form.elements['effect.photoUrl']) form.elements['effect.photoUrl'].value = url;
        const preview = $('#aud-photo-preview');
        if (preview) preview.innerHTML = url ? `<img src="${esc(url)}" alt="Фото для OBS">` : '<span class="hint">Фото пока не загружено</span>';
        const nameEl = $('#aud-photo-name');
        if (nameEl) nameEl.textContent = audMediaLabel(url, 'photo');
      } else {
        if (form && form.elements['effect.audioUrl']) form.elements['effect.audioUrl'].value = url;
        const preview = $('#aud-audio-preview');
        if (preview) preview.innerHTML = url ? `<audio controls preload="none" src="${esc(url)}"></audio>` : '<span class="hint">MP3 пока не загружен</span>';
        const audVol = document.getElementById('aud-audio-volume');
        const v = Math.min(100, Math.max(0, Math.round(Number(audVol?.value ?? 100))));
        preview?.querySelectorAll('audio').forEach(a => { a.volume = v / 100; });
        const nameEl = $('#aud-audio-name');
        if (nameEl) nameEl.textContent = audMediaLabel(url, 'audio');
      }
      _audLib.open = false;
      return renderAudLibModal();
    }

    /* аккаунт панели */
    if (act === 'open-tab') { return openTab(el.dataset.tab || 'overview'); }
    if (act === 'sub-open') { return openSubModal(); }
    if (act === 'sub-close') { return closeSubModal(); }
    if (act === 'gift-open') { maybeShowGiftModal(); return; }
    if (act === 'sub-review') {
      await withBusy(el, async () => {
        await api('/api/subscription/review', { method:'POST', body:{ id: el.dataset.id, action: el.dataset.action } });
        state = await api('/api/state');
        await renderSubscription();
        toast(el.dataset.action === 'approve' ? 'Оплата подтверждена' : 'Заявка отклонена', 'ok');
      });
      return;
    }
    if (act === 'sub-grant-user' || act === 'sub-revoke-user') {
      await withBusy(el, async () => {
        const login = el.dataset.login;
        const path = act === 'sub-grant-user' ? '/api/subscription/grant' : '/api/subscription/revoke';
        await api(path, { method:'POST', body:{ login } });
        state = await api('/api/state');
        await renderUsers();
        toast(act === 'sub-grant-user' ? 'Подписка выдана' : 'Подписка снята', 'ok');
      });
      return;
    }
    if (act === 'user-logout') {
      try { await api('/api/user-logout', { method: 'POST' }); } catch (_) {}
      try { state = await api('/api/state'); } catch (_) { state = state || { authed: false }; }
      resetCaches();
      applyTheme(state && state.theme);
      toast('Вы вышли из аккаунта');
      return openTab('overview', false);
    }
    if (act === 'login-twitch') {
      topGo('/auth/start?type=user');
      return;
    }

    /* пользователи */
    if (act === 'user-block') {
      const login = el.dataset.login;
      const minutes = await askBlockDuration(login);
      if (minutes === null) return;
      await api('/api/accounts/block', { method: 'POST', body: { login, minutes } });
      state = await api('/api/state');
      await renderUsers();
      return toast(minutes ? `@${login} отстранён на ${minutes} мин` : `@${login} отстранён навсегда`, 'ok');
    }
    if (act === 'user-unblock') {
      await api('/api/accounts/unblock', { method: 'POST', body: { login: el.dataset.login } });
      state = await api('/api/state');
      await renderUsers();
      return toast(`@${el.dataset.login} снова может пользоваться ботом`, 'ok');
    }
    if (act === 'user-remove') {
      const login = el.dataset.login;
      const ok = await askConfirm('Удалить аккаунт?', `Аккаунт <b>@${esc(login)}</b> будет удалён из базы, его обращения тоже. Пользователь сможет снова войти через Twitch.`, 'Удалить');
      if (!ok) return;
      await api('/api/accounts/remove', { method: 'POST', body: { login } });
      state = await api('/api/state');
      await renderUsers();
      return toast(`Аккаунт @${login} удалён`, 'ok');
    }
    if (act === 'user-role') {
      const login = el.dataset.login;
      const role = el.dataset.role === 'admin' ? 'admin' : 'user';
      const ok = role === 'admin'
        ? await askConfirm('Точно сделать администратором?', `<b>@${esc(login)}</b> получит все функции владельца, кроме смены аккаунта и имени бота.`, 'Да')
        : await askConfirm('Снять права администратора?', `<b>@${esc(login)}</b> снова станет обычным пользователем.`, 'Да');
      if (!ok) return;
      await api('/api/accounts/role', { method: 'POST', body: { login, role } });
      state = await api('/api/state');
      await renderUsers();
      return toast(role === 'admin' ? `@${login} теперь администратор` : `@${login} больше не администратор`, 'ok');
    }

    /* замок аккаунта бота */
    if (act === 'lock-toggle') {
      const locked = !!(state.botLock && state.botLock.enabled);
      if (locked) {
        const pin = await askPin('Снять замок', 'Введите текущий PIN, чтобы разрешить смену аккаунта бота без кода.');
        if (pin === null) return;
        await api('/api/botlock', { method: 'POST', body: { action: 'disable', pin } });
        state = await api('/api/state');
        await renderBotSettings();
        return toast('Замок снят — аккаунт бота можно менять', 'ok');
      }
      const pin = await askPin('Поставить замок', 'Придумайте PIN от 4 до 32 символов. Он сохранится в базе сайта.');
      if (pin === null) return;
      if (String(pin).length < 4) return toast('PIN должен быть от 4 символов', 'err');
      const again = await askPin('Повторите PIN', 'Введите тот же код ещё раз.');
      if (again === null) return;
      if (pin !== again) return toast('PIN-коды не совпали', 'err');
      await api('/api/botlock', { method: 'POST', body: { action: 'enable', pin } });
      state = await api('/api/state');
      await renderBotSettings();
      return toast('Замок поставлен: для смены аккаунта нужен PIN', 'ok');
    }
    if (act === 'lock-unlock') {
      const pin = await askPin('Ввести PIN', 'После верного кода аккаунт бота можно менять 5 минут.');
      if (pin === null) return;
      await api('/api/botlock/unlock', { method: 'POST', body: { pin } });
      state = await api('/api/state');
      await renderBotSettings();
      return toast('PIN верный — смена аккаунта разрешена на 5 минут', 'ok');
    }
    if (act === 'bot-link' || act === 'bot-add') {
      if (!isOwner()) return toast('Аккаунт бота привязывает только miseven15', 'err');
      const lock = state.botLock || {};
      if (lock.enabled && !lock.unlocked) {
        const pin = await askPin('Сначала PIN', 'Смена аккаунта бота закрыта замком. Введите PIN, чтобы продолжить.');
        if (pin === null) return;
        await api('/api/botlock/unlock', { method: 'POST', body: { pin } });
        state = await api('/api/state');
      }
      topGo('/auth/start?type=bot');
      return;
    }
    if (act === 'bot-remove') {
      const id = el.dataset.bot || '';
      const ok = await askConfirm('Отвязать аккаунт бота?', `Аккаунт <b>@${esc(id)}</b> больше не будет использоваться для чата.`, 'Отвязать');
      if (!ok) return;
      try {
        await api('/api/logout', { method: 'POST', body: { type: 'bot', botId: id } });
        state = await api('/api/state');
        applyChrome();
        await renderConnection();
        toast('Аккаунт бота отвязан');
      } catch (err) {
        toast(err.message, 'err');
      }
      return;
    }

    /* поддержка */
    if (act === 'support-cat') {
      SUPPORT.category = el.dataset.cat || '';
      return renderSupport();
    }
    if (act === 'ticket-section') {
      SUPPORT.section = el.dataset.section || 'problem';
      return renderTickets();
    }
    if (act === 'ticket-resolve') {
      await api('/api/support/resolve', { method: 'POST', body: { id: el.dataset.id } });
      state = await api('/api/state');
      applyChrome();
      return renderTickets();
    }

    /* команды */
    if (act === 'cmd-new') { CMD.creating = true; CMD.editing = null; return renderCommands(); }
    if (act === 'cmd-cancel') { CMD.creating = false; CMD.editing = null; return renderCommands(); }
    if (act === 'cmd-edit') { CMD.editing = id; CMD.creating = false; return renderCommands(); }
    if (act === 'cmd-del') {
      if (!confirm('Удалить команду?')) return;
      await api('/api/commands/' + encodeURIComponent(id), { method: 'DELETE' });
      await loadCommands(true);
      return renderCommands();
    }
    if (act === 'cmd-toggle') {
      await withBusy(null, () => api('/api/commands/' + encodeURIComponent(id), { method: 'PUT', body: { enabled: el.checked } }));
      CMD.loaded = false;
      return toast(el.checked ? 'Команда включена' : 'Команда выключена');
    }

    /* паки команд */
    if (act === 'pack-save-open') { CMD.saveOpen = true; return renderCommands(); }
    if (act === 'pack-save-cancel') { CMD.saveOpen = false; return renderCommands(); }
    if (act === 'pack-filter') {
      CMD.packsFilter = el.dataset.filter === 'downloaded' ? 'downloaded' : 'mine';
      return renderCommands();
    }
    if (act === 'pack-apply' || act === 'pack-load') {
      const input = $('#pack-id');
      const raw = act === 'pack-load' ? String(el.dataset.id || '') : String(input ? input.value : '');
      const packId = raw.replace(/\D/g, '').slice(0, 6);
      if (!/^\d{6}$/.test(packId)) return toast('Введите 6-значный ID пака', 'err');
      CMD.applyId = packId;
      CMD.confirmOpen = true;
      return renderCommands();
    }
    if (act === 'pack-confirm-no') { CMD.confirmOpen = false; return renderCommands(); }
    if (act === 'pack-confirm-yes') {
      const packId = CMD.applyId;
      CMD.confirmOpen = false;
      try {
        const r = await withBusy(el, () => api('/api/command-packs/apply', { method: 'POST', body: { id: packId } }));
        CMD.loaded = false;
        await loadCommands(true);
        state = await api('/api/state');
        toast(`Пак «${r.name || packId}»: добавлено ${r.added}, пропущено ${r.skipped}`, 'ok');
      } catch (e) {
        toast(e.message, 'err');
      }
      return renderCommands();
    }
    if (act === 'pack-del') {
      if (!confirm('Удалить этот пак команд?')) return;
      await api('/api/command-packs/' + encodeURIComponent(id), { method: 'DELETE' });
      CMD.loaded = false;
      await loadCommands(true);
      return renderCommands();
    }

    /* логи */
    if (act === 'log-refresh') { LOGS.loaded = false; return renderLogs(); }
    if (act === 'log-filter') { LOGS.filter = el.dataset.filter || 'all'; return renderLogs(); }

    /* таймеры */
    if (act === 'timer-new') { TIMER.creating = true; TIMER.editing = null; return renderTimers(); }
    if (act === 'timer-cancel') { TIMER.creating = false; TIMER.editing = null; return renderTimers(); }
    if (act === 'timer-edit') { TIMER.editing = id; TIMER.creating = false; return renderTimers(); }
    if (act === 'timer-del') {
      if (!confirm('Удалить таймер?')) return;
      await api('/api/timers/' + encodeURIComponent(id), { method: 'DELETE' });
      await loadTimers(true);
      return renderTimers();
    }
    if (act === 'timer-toggle') {
      await api('/api/timers/' + encodeURIComponent(id), { method: 'PUT', body: { enabled: el.checked } });
      TIMER.loaded = false;
      return toast(el.checked ? 'Таймер включён' : 'Таймер выключен');
    }
    if (act === 'timer-settings') {
      const enabled = $('#timers-enabled');
      const minLines = $('#timers-minlines');
      await api('/api/settings', { method: 'POST', body: { timers: { enabled: enabled.checked, minLines: Number(minLines.value) || 5 } } });
      state = await api('/api/state');
      return toast('Сохранено', 'ok');
    }

    /* запрещённые слова */
    if (act === 'word-toggle') {
      await api('/api/moderation/words/' + encodeURIComponent(id), { method: 'PUT', body: { enabled: el.checked } });
      state = await api('/api/state');
      return toast(el.checked ? 'Правило включено' : 'Правило выключено');
    }
    if (act === 'word-del') {
      if (!confirm('Удалить это правило?')) return;
      await api('/api/moderation/words/' + encodeURIComponent(id), { method: 'DELETE' });
      state = await api('/api/state');
      return renderModeration();
    }

    /* баллы */
    if (act === 'points-add') {
      await api('/api/users/' + encodeURIComponent(el.dataset.login), { method: 'POST', body: { delta: Number(el.dataset.delta) } });
      state = await api('/api/state');
      return renderPoints();
    }
    if (act === 'points-set') {
      const value = prompt(`Сколько баллов у ${el.dataset.login}?`, el.dataset.points || '0');
      if (value === null) return;
      await api('/api/users/' + encodeURIComponent(el.dataset.login), { method: 'POST', body: { points: Number(value) || 0 } });
      state = await api('/api/state');
      return renderPoints();
    }

    /* розыгрыш */
    if (act === 'gw-toggle-select') {
      const wrap = el.closest('.gw-select');
      if (!wrap) return;
      const open = wrap.classList.contains('open');
      view.querySelectorAll('.gw-select.open').forEach(x => x.classList.remove('open'));
      if (!open) wrap.classList.add('open');
      return;
    }
    if (act === 'gw-mode' || act === 'gw-speed') {
      const body = { action: 'settings' };
      if (act === 'gw-mode') body.mode = el.dataset.mode;
      if (act === 'gw-speed') body.speed = el.dataset.speed;
      try {
        const r = await api('/api/giveaway', { method: 'POST', body });
        state.giveaway = r.giveaway || Object.assign({}, state.giveaway, body);
        GW_UI.spun = false;
        return await renderGiveaway();
      } catch (err) {
        return toast(err.message, 'err');
      }
    }
    if (act === 'gw-view') {
      GW_UI.blockedView = el.dataset.view === 'blocked';
      const users = $('#gw-users');
      if (users) users.innerHTML = gwUsersHtml();
      const actions = $('#gw-block-actions');
      if (actions) actions.innerHTML = gwViewButtonsHtml();
      return;
    }
    if (act === 'gw-block' || act === 'gw-unblock') {
      try {
        const r = await api('/api/giveaway', {
          method: 'POST',
          body: {
            action: act === 'gw-block' ? 'block' : 'unblock',
            login: el.dataset.login,
            display: el.dataset.display
          }
        });
        state.giveaway = r.giveaway || state.giveaway;
        GW_LIVE = {
          chat: r.chat || GW_LIVE.chat,
          active: r.active || [],
          blocked: r.blocked || [],
          windowMinutes: r.windowMinutes || 10,
          rollWord: r.rollWord || GW_LIVE.rollWord,
          rollCandidates: r.rollCandidates || [],
          winnersHistory: r.winnersHistory || GW_LIVE.winnersHistory
        };
        gwPaintLive();
        toast(act === 'gw-block' ? 'Участие запрещено' : 'Пользователь возвращён', 'ok');
      } catch (err) {
        toast(err.message, 'err');
      }
      return;
    }
    if (act === 'gw-spin') return spinGiveaway();
    if (act === 'gw-stop') {
      await api('/api/giveaway', { method: 'POST', body: { action: 'stop' } });
      toast('Приём участников закрыт');
      state = await api('/api/state');
      return renderGiveaway();
    }
    if (act === 'gw-draw') {
      await withBusy(el, async () => {
        const r = await api('/api/giveaway', { method: 'POST', body: { action: 'draw' } });
        toast('Победители: ' + (r.winners || []).join(', '), 'ok');
      });
      state = await api('/api/state');
      return renderGiveaway();
    }
    if (act === 'gw-reset') {
      if (!confirm('Сбросить розыгрыш и список участников? Запрещённые пользователи останутся.')) return;
      await api('/api/giveaway', { method: 'POST', body: { action: 'reset' } });
      GW_UI.spun = false;
      state = await api('/api/state');
      return renderGiveaway();
    }

    /* опросы */
    if (act === 'poll-stop') {
      await withBusy(el, async () => {
        const r = await api('/api/poll', { method: 'POST', body: { action: 'stop' } });
        toast(r.result || 'Опрос завершён', 'ok');
      });
      return renderPoll();
    }
    if (act === 'poll-reset') {
      if (!confirm('Сбросить опрос и голоса?')) return;
      await api('/api/poll', { method: 'POST', body: { action: 'reset' } });
      toast('Опрос сброшен');
      return renderPoll();
    }
  } catch (err) {
    toast(err.message, 'err');
  }
});

async function handleAppSubmit(e) {
  const settingsForm = e.target.closest('#settings-form');
  if (settingsForm) {
    e.preventDefault();
    if (!isAuthed()) return toast('Сначала войдите через Twitch', 'err');
    const btn = settingsForm.querySelector('button[type="submit"]');
    const theme = readSettingsThemeForm();
    await withBusy(btn, async () => {
      try {
        const r = await api('/api/account/theme', { method: 'POST', body: theme });
        state.theme = (r && r.theme) || theme;
        applyTheme(state.theme);
        toast('Настройки сохранены', 'ok');
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    return;
  }
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.form;
  const data = Object.fromEntries(new FormData(form).entries());
  const btn = form.querySelector('button[type="submit"]');

  try {
    await withBusy(btn, async () => {
      if (kind === 'support') {
        const category = String(data.category || '');
        const text = String(data.text || '').trim();
        if (!SUPPORT_META[category]) throw new Error('выберите тему обращения');
        if (text.length < 3) throw new Error('опишите обращение хотя бы парой слов');
        await api('/api/support', { method: 'POST', body: { category, text } });
        SUPPORT.category = '';
        state = await api('/api/state');
        await renderSupport();
        return toast('Обращение отправлено администраторам', 'ok');
      }

      if (kind === 'ai-tokens') {
        if (!isAdmin()) throw new Error('только владелец и администраторы');
        const login = String(data.login || '').trim();
        if (!login) throw new Error('укажите ник');
        const action = String(data.action || 'set');
        const amount = Math.round(Number(data.amount));
        if (action !== 'reset' && !Number.isFinite(amount)) throw new Error('укажите количество токенов');
        const body = { login, action };
        if (action === 'add') body.delta = amount;
        else if (action === 'set') body.limit = amount;
        const r = await api('/api/assistant/tokens', { method: 'POST', body });
        if (r.users) AI.admin.users = r.users;
        AI.admin.loaded = true;
        AI.admin.pick = String(r.login || login);
        if (r.self && r.usage && String(r.login) === String(r.self)) {
          AI.usage = r.usage;
          updateAssistantUsage();
          updateTokenChip();
        }
        paintAssistantAdmin();
        return toast(action === 'reset' ? 'Расход токенов обнулён' : 'Токены обновлены: @' + (r.login || login), 'ok');
      }

      if (kind === 'say') {
        const text = String(data.text || '').trim();
        if (!text) throw new Error('пустое сообщение');
        await api('/api/say', { method: 'POST', body: { text } });
        form.reset();
        return toast('Отправлено в чат', 'ok');
      }

      if (kind === 'responder') {
        const payload = readResponderForm();
        if (payload.enabled && !payload.model) {
          RESP.attention = true;
          const box = document.getElementById('resp-models');
          if (box) { box.classList.remove('attention'); void box.offsetWidth; box.classList.add('attention'); }
          throw new Error('Сначала выбери нейросеть');
        }
        await saveResponder(payload, 'Настройки ответчика сохранены');
        return;
      }

      if (kind === 'command') {
        const payload = {
          trigger: String(data.trigger || '').trim(),
          response: String(data.response || '').trim(),
          level: Number(data.level) || 0,
          cooldown: Number(data.cooldown) || 0,
          aliases: String(data.aliases || '').split(',').map(x => x.trim()).filter(Boolean),
          enabled: form.elements.enabled ? form.elements.enabled.checked : true
        };
        if (!payload.trigger || !payload.response) throw new Error('заполни триггер и ответ');
        if (form.dataset.id) await api('/api/commands/' + encodeURIComponent(form.dataset.id), { method: 'PUT', body: payload });
        else await api('/api/commands', { method: 'POST', body: payload });
        CMD.creating = false;
        CMD.editing = null;
        state = await api('/api/state');
        await loadCommands(true);
        await renderCommands();
        return toast('Команда сохранена', 'ok');
      }

      if (kind === 'pack-save') {
        const name = String(data.name || '').trim();
        if (!name) throw new Error('введите название пака');
        const r = await api('/api/command-packs', { method: 'POST', body: { name } });
        CMD.saveOpen = false;
        CMD.loaded = false;
        await loadCommands(true);
        await renderCommands();
        return toast(`Пак сохранён · ID ${r.pack.id}`, 'ok');
      }

      if (kind === 'timer') {
        const payload = {
          text: String(data.text || '').trim(),
          intervalMin: Number(data.intervalMin) || 15,
          minLines: Number(data.minLines) || 0,
          enabled: form.elements.enabled ? form.elements.enabled.checked : true
        };
        if (!payload.text) throw new Error('нужен текст');
        if (form.dataset.id) await api('/api/timers/' + encodeURIComponent(form.dataset.id), { method: 'PUT', body: payload });
        else await api('/api/timers', { method: 'POST', body: payload });
        TIMER.creating = false;
        TIMER.editing = null;
        state = await api('/api/state');
        await loadTimers(true);
        await renderTimers();
        return toast('Таймер сохранён', 'ok');
      }

      if (kind === 'word') {
        const payload = {
          word: String(data.word || '').trim(),
          scope: data.scope === 'user' ? 'user' : 'all',
          user: String(data.user || '').trim(),
          response: String(data.response || '').trim(),
          action: data.action === 'ban' ? 'ban' : 'timeout',
          durationMin: Number(data.durationMin) || 5
        };
        if (!payload.word) throw new Error('нужно слово');
        if (payload.scope === 'user' && !payload.user) throw new Error('укажи ник зрителя');
        await api('/api/moderation/words', { method: 'POST', body: payload });
        state = await api('/api/state');
        await renderModeration();
        return toast('Слово добавлено', 'ok');
      }

      if (kind === 'quick') {
        const login = String(data.login || '').trim();
        if (!login) throw new Error('выбери пользователя из списка');
        const commands = [...form.querySelectorAll('input[name="cmd"]:checked')].map(x => x.value);
        const found = ((QUICK.data && QUICK.data.followers) || []).find(u => u.login === login) || {};
        await api('/api/quick', {
          method: 'POST',
          body: { users: [{ login, display: found.display || login, commands }] }
        });
        QUICK.loaded = false;
        await renderQuick(true);
        return toast(commands.length
          ? `Запреты для @${login} сохранены`
          : `Все запреты для @${login} сняты`, 'ok');
      }

      if (kind === 'moderation') {
        const m = state.settings.moderation;
        m.enabled = form.elements['moderation.enabled'].checked;
        m.caps.enabled = form.elements['caps.enabled'].checked;
        m.caps.percent = Number(data['caps.percent']) || 70;
        m.caps.minLength = Number(data['caps.minLength']) || 12;
        m.links.enabled = form.elements['links.enabled'].checked;
        m.links.whitelist = String(data['links.whitelist'] || '').split('\n').map(x => x.trim()).filter(Boolean);
        m.symbols.enabled = form.elements['symbols.enabled'].checked;
        m.symbols.percent = Number(data['symbols.percent']) || 55;
        m.symbols.minLength = Number(data['symbols.minLength']) || 15;
        m.repetition.enabled = form.elements['repetition.enabled'].checked;
        m.repetition.maxRepeat = Number(data['repetition.maxRepeat']) || 4;
        m.emotes.enabled = form.elements['emotes.enabled'].checked;
        m.emotes.max = Number(data['emotes.max']) || 8;
        m.mentions.enabled = form.elements['mentions.enabled'].checked;
        m.mentions.max = Number(data['mentions.max']) || 4;
        m.strikes.timeout = Math.max(60, (Number(data['strikes.timeoutMin']) || 15) * 60);
        m.strikes.banAfter = Number(data['strikes.banAfter']) || 3;

        await api('/api/settings', {
          method: 'POST',
          body: {
            prefix: String(data.prefix || '!').slice(0, 3),
            botName: data.botName !== undefined ? String(data.botName) : state.settings.botName,
            announceSubs: form.elements.announceSubs.checked,
            announceRaids: form.elements.announceRaids.checked,
            moderation: m
          }
        });
        state = await api('/api/state');
        await renderModeration();
        return toast('Настройки сохранены', 'ok');
      }

      if (kind === 'audience') {
        const prevFx = (((state || {}).settings || {}).audience || {}).effect || {};
        const a = {
          enabled: form.elements.enabled.checked,
          join: {
            enabled: form.elements['join.enabled'].checked,
            message: String(data['join.message'] || '').trim(),
            delay: Number(data['join.delay']) || 1
          },
          leave: {
            enabled: form.elements['leave.enabled'].checked,
            message: String(data['leave.message'] || '').trim()
          },
          effect: {
            enabled: form.elements['effect.enabled'].checked,
            photoUrl: String(data['effect.photoUrl'] || ''),
            audioUrl: String(data['effect.audioUrl'] || ''),
            caption: String(data['effect.caption'] == null ? 'приветствую на моем канале !' : data['effect.caption']).trim(),
            captionColor: String(data['effect.captionColor'] || '#ffffff').trim(),
            playSec: Number(data['effect.playSec']) || 5,
            fadeSec: Number(data['effect.fadeSec']) || 2,
            volume: Math.min(100, Math.max(0, Math.round(Number(data['effect.volume'] ?? 100)))),
            photoLibrary: Array.isArray(prevFx.photoLibrary) ? prevFx.photoLibrary : [],
            audioLibrary: Array.isArray(prevFx.audioLibrary) ? prevFx.audioLibrary : []
          }
        };
        if (!a.join.message) throw new Error('напишите сообщение о новом пользователе');
        if (!a.leave.message) throw new Error('напишите сообщение об уходе с канала');
        const r = await api('/api/settings', { method: 'POST', body: { audience: a } });
        if (r && r.settings && r.settings.audience) state.settings.audience = r.settings.audience;
        else state = await api('/api/state');
        await renderAudience();
        return toast('Отслеживание аудитории сохранено', 'ok');
      }

      if (kind === 'points') {
        await api('/api/settings', {
          method: 'POST',
          body: { pointsName: String(data.pointsName || 'баллы').slice(0, 24), pointsPerMinute: Number(data.pointsPerMinute) || 0 }
        });
        state = await api('/api/state');
        return toast('Сохранено', 'ok');
      }

      if (kind === 'giveaway-roll') {
        const keyword = String(data.keyword || '').trim() || 'ролл';
        await api('/api/giveaway', {
          method: 'POST',
          body: { action: 'settings', mode: 'roll', keyword, title: String(data.title || '').trim() }
        });
        GW_UI.spun = false;
        state = await api('/api/state');
        await renderGiveaway();
        return toast('Настройки ролла сохранены', 'ok');
      }

      if (kind === 'giveaway') {
        const settings = gwSettings(state.giveaway || {});
        const randomMode = settings.mode === 'randomizer';
        const payload = {
          action: 'start',
          keyword: randomMode ? 'участвую' : String(data.keyword || '').trim(),
          title: String(data.title || 'Розыгрыш').trim(),
          winners: Number(data.winners) || 1,
          minutes: Number(data.minutes) || 0,
          subOnly: !!(form.elements.subOnly && form.elements.subOnly.checked),
          mode: settings.mode,
          rollAction: settings.mode === 'roll' ? 'word' : 'random'
        };
        if (!randomMode && !payload.keyword) throw new Error('нужно кодовое слово');
        await api('/api/giveaway', { method: 'POST', body: payload });
        GW_UI.spun = false;
        state = await api('/api/state');
        await renderGiveaway();
        return toast(randomMode ? 'Рандомайзер настроен' : 'Розыгрыш запущен', 'ok');
      }

      if (kind === 'poll') {
        const options = String(data.options || '').split('\n').map(x => x.trim()).filter(Boolean);
        if (!String(data.question || '').trim()) throw new Error('нужен вопрос');
        if (options.length < 2) throw new Error('нужно минимум два варианта');
        await api('/api/poll', {
          method: 'POST',
          body: {
            action: 'start',
            question: String(data.question).trim(),
            options,
            minutes: Number(data.minutes) || 0
          }
        });
        state = await api('/api/state');
        await renderPoll();
        return toast('Опрос запущен', 'ok');
      }

      if (kind === 'sub-request') {
        const payload = {
          target: String(data.target || 'self'),
          toUserId: String(data.toUserId || '').trim(),
          comment: String(data.comment || '').trim()
        };
        if (!payload.comment) throw new Error('Укажите комментарий к оплате');
        if (payload.target === 'gift' && !payload.toUserId) throw new Error('Укажите ID получателя подарка');
        await withBusy(form.querySelector('button[type="submit"]'), async () => {
          const r = await api('/api/subscription/request', { method: 'POST', body: payload });
          state = await api('/api/state');
          const sm2=document.getElementById('sub-modal'); if(sm2 && !sm2.hidden) await renderSubscription(document.getElementById('sub-modal-body')); else await renderSubscription();
          toast(r.pending ? 'Заявка уже ожидает проверки' : 'Заявка отправлена владельцу', 'ok');
        });
        return;
      }

      if (kind === 'sub-grant') {
        const login = String(data.login || '').trim();
        if (!login) throw new Error('Укажите ник или ID пользователя');
        await withBusy(form.querySelector('button[type="submit"]'), async () => {
          await api('/api/subscription/grant', { method: 'POST', body: { login } });
          state = await api('/api/state');
          await renderUsers();
          const sm=document.getElementById('sub-modal'); if(sm && !sm.hidden) await renderSubscription(document.getElementById('sub-modal-body')); else await renderSubscription();
          toast('Подписка выдана', 'ok');
        });
        return;
      }

      if (kind === 'displayName') {
        const name = String(data.displayName || '').trim();
        if (!name) throw new Error('имя не может быть пустым');
        await api('/api/config', { method: 'POST', body: { displayName: name } });
        state = await api('/api/state');
        if (tab === 'botsettings') await renderBotSettings();
        else await renderConnection();
        return toast('Отображаемое имя сохранено', 'ok');
      }

      if (kind === 'config') {
        const payload = {};
        for (const key of ['clientId', 'clientSecret', 'redirectUri', 'panelUrl']) {
          const v = String(data[key] || '').trim();
          if (v) payload[key] = v;
        }
        if (!Object.keys(payload).length) throw new Error('нечего сохранять');
        await api('/api/config', { method: 'POST', body: payload });
        state = await api('/api/state');
        if (tab === 'botsettings') await renderBotSettings();
        else await renderConnection();
        return toast('Сохранено. Теперь подключи каналы.', 'ok');
      }
    });
  } catch (err) {
    toast(err.message, 'err');
  }
}

/* ------------------------------- запуск ------------------------------- */

async function boot() {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      state = await api('/api/state');
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise(r => setTimeout(r, 1200));
    }
  }
  if (lastErr || !state) {
    const msg = 'Панель не отвечает: ' + (lastErr ? lastErr.message : 'нет данных') +
      '. Проверьте, что сервис Boombot запущен и задеплоен обновлённый код.';
    view.innerHTML = empty(msg);
    if (typeof window.showBootError === 'function') window.showBootError(msg);
    return;
  }
  try {
    applyTheme(state && state.theme);
    if (needsLogin()) {
      tab = 'login';
      applyChrome();
      return renderLoginGate();
    }
    if (isAuthed() && hasSub()) loadAssistant(true); maybeShowGiftModal();
    const setup = new URLSearchParams(location.search).get('setup') === '1';
    if (setup) history.replaceState(null, '', location.pathname + (location.hash || ''));
    const initial = (location.hash || '').replace(/^#/, '');
    const startTab = setup ? 'botsettings' : (META[initial] ? initial : (isViewerOnly() ? 'assistant' : 'overview'));
    await openTab(startTab, false);
    if (setup) toast('Сначала один раз заполните Client ID и Client Secret', 'err');
    startPresenceTracking();
  } catch (e) {
    const msg = 'Ошибка отрисовки панели: ' + (e && e.message ? e.message : String(e));
    if (typeof window.showBootError === 'function') window.showBootError(msg);
    else view.innerHTML = empty(msg);
  }
}

window.addEventListener('hashchange', () => {
  const next = (location.hash || '').replace(/^#/, '');
  if (META[next] && next !== tab) openTab(next, false);
});

let statePolling = false;

async function pollState() {
  if (statePolling) return;
  statePolling = true;
  const wasOwner = isOwner();
  const wasAdmin = isAdmin();
  const wasBlocked = !!(state && state.blocked);
  const wasAuthed = isAuthed();
  const wasViewer = viewer() ? viewer().login : (wasOwner ? 'owner' : '');
  try {
    state = await api('/api/state');
    stateFailCount = 0;
    stateWarned = false;
    const viewerNow = viewer() ? viewer().login : (isOwner() ? 'owner' : '');
    // Выход из аккаунта или смена пользователя — чистим чужие данные.
    if (wasAuthed !== isAuthed() || wasViewer !== viewerNow) {
      resetCaches();
      applyTheme(state && state.theme);
      startPresenceTracking();
    } else {
      applyTheme(state && state.theme);
    }
    applyChrome();
    if (isAuthed() && hasSub() && !AI.loaded) loadAssistant(true);
    maybeShowGiftModal();
    if (needsLogin()) {
      if (tab !== 'login') return openTab('login', false);
      return;
    }
    if (tab === 'login') return openTab(isViewerOnly() ? 'assistant' : 'overview', false);
    maybeShowGiftModal();
    applyOverviewLive();
    // Вход владельца мог произойти в соседней вкладке — обновляем экран.
    if (tab === 'connection' && wasOwner !== isOwner()) await renderConnection();
    if (state.blocked && !wasBlocked) return renderBlocked();
    if (!state.blocked && wasBlocked) return openTab(isViewerOnly() ? 'assistant' : 'overview', false);
    if (isViewerOnly() && !VIEWER_TABS.has(tab)) return openTab('assistant', false);
    if (OWNER_TABS.has(tab) && !isOwner() && !(tab === 'botsettings' && canOpenBotSettings())) return openTab('overview', false);
    if (ADMIN_TABS.has(tab) && !isAdmin()) return openTab('overview', false);
    if (isOwner() && !wasOwner && tab === 'connection') return renderConnection();
  } catch (_) {
    stateFailCount++;
    if (stateFailCount >= 3 && !stateWarned) {
      stateWarned = true;
      toast('Панель временно недоступна, пробую снова…', 'err');
    }
  }
  finally {
    statePolling = false;
  }
  maybeShowGiftModal();
    if (tab === 'giveaway') refreshGiveaway();
  if (tab === 'poll') {
    const poll = state && state.poll ? state.poll : {};
    const sig = JSON.stringify([poll.active, poll.question, (poll.options || []).length, poll.votes, poll.endsAt, poll.result]);
    if (sig !== lastPollSig) {
      const form = view.querySelector('form[data-form="poll"]');
      if (form && form.contains(document.activeElement)) {
        lastPollSig = sig;
      } else {
        lastPollSig = sig;
        renderPoll();
      }
    }
  }
  if (tab === 'settings') updateSettingsStatus();
  if (isViewerOnly()) applyViewerReadonly();
}

setInterval(() => {
  // Свёрнутая вкладка не должна постоянно дёргать сервер.
  if (document.hidden) return;
  pollState();
}, 5000);

boot();
