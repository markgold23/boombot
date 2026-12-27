'use strict';
/**
 * Boombot — точка входа.
 * Запускает панель на localhost, подключает чат, обновляет данные канала
 * и мягко завершается по Ctrl+C.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const { Config } = require('./config');
const { Store } = require('./store');
const { TwitchAPI, IrcClient } = require('./twitch');
const { Core } = require('./core');
const { Accounts } = require('./accounts');
const { Server } = require('./server');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.BOOMBOT_DATA
  ? path.resolve(process.env.BOOMBOT_DATA)
  : path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');

function ensureDirs() {
  for (const dir of [DATA_DIR, PUBLIC_DIR]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

/* ------------------------- журнал панели в файл ------------------------ */

const LOG_FILE = path.join(DATA_DIR, 'panel.log');
const LOG_MAX = 2 * 1024 * 1024;
let logWrites = 0;

function rotateLog() {
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > LOG_MAX) {
      try { fs.renameSync(LOG_FILE, LOG_FILE + '.old'); } catch (_) {}
    }
  } catch (_) {}
}

function fileLog(level, args) {
  try {
    const text = args.map(a => {
      if (a instanceof Error) return a.stack || a.message;
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a); } catch (_) { return String(a); }
    }).join(' ');
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${level} ${text}\n`);
    // Журнал не должен расти бесконечно: раз в 500 записей проверяем размер.
    if (++logWrites % 500 === 0) rotateLog();
  } catch (_) { /* журнал не должен ронять бота */ }
}

/** Дублирует вывод консоли в data/panel.log, чтобы видеть причину падения. */
function installFileLogger() {
  rotateLog();
  for (const [name, level] of [['log', 'INFO'], ['warn', 'WARN'], ['error', 'ERROR']]) {
    const original = console[name].bind(console);
    console[name] = (...args) => {
      original(...args);
      fileLog(level, args);
    };
  }
}

function stamp() {
  const d = new Date();
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function log(...args) {
  console.log(`[${stamp()}]`, ...args);
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (_) { /* браузер не обязателен */ }
}

function main() {
  ensureDirs();
  installFileLogger();
  log(`=== Boombot запуск === pid=${process.pid} node=${process.version} cwd=${process.cwd()}`);
  log(`данные: ${DATA_DIR}`);
  log(`журнал: ${LOG_FILE}`);

  const config = new Config(path.join(DATA_DIR, 'config.json'));
  const store = new Store(path.join(DATA_DIR, 'db.json'), config.get().channel);
  const accounts = new Accounts(path.join(DATA_DIR, 'accounts.json'));
  const irc = new IrcClient();
  // Второе IRC-подключение аккаунтом канала: удаление сообщений и резерв модерации.
  const modIrc = new IrcClient();

  const api = new TwitchAPI(
    () => config.get(),
    () => config.save()
  );

  const core = new Core({ store, config, irc, api, modIrc, accounts });

  const server = new Server({
    config,
    store,
    core,
    api,
    irc,
    publicDir: PUBLIC_DIR
  });

  core.attach();

  core.on('log', entry => {
    if (entry.kind === 'system') log('чат:', entry.text);
  });
  core.on('error', err => log('ошибка:', err.message));

  // Если Twitch не принял токен бота (истёк), обновляем его и переподключаемся.
  let lastBotRefresh = 0;
  let lastCredentialError = 0;
  const recoverBotToken = async () => {
    // Если секрет Twitch неверный, повтор каждые 30 секунд только заливает логи.
    if (Date.now() - lastCredentialError < 300000) return;
    if (Date.now() - lastBotRefresh < 30000) return;
    lastBotRefresh = Date.now();
    const bot = config.get().bot;
    if (!bot || !bot.refresh) return;
    try {
      const fresh = await api.refreshAccount(bot);
      if (!fresh || !fresh.access_token) return;
      bot.token = fresh.access_token;
      if (fresh.refresh_token) bot.refresh = fresh.refresh_token;
      config.save();
      log('токен бота обновлён — переподключаюсь…');
      await server.connectAll();
    } catch (e) {
      if (/invalid client|unauthorized client|invalid_client/i.test(String(e.message))) {
        lastCredentialError = Date.now();
        log('ОШИБКА TWITCH: неверный Client ID или Client Secret. Откройте панель → «Настройки» и вставьте актуальный Client Secret из консоли разработчика Twitch (либо обновите TWITCH_CLIENT_ID/TWITCH_CLIENT_SECRET в Railway Variables), затем нажмите «Подключить».');
      } else {
        log('не удалось обновить токен бота:', e.message);
      }
    }
  };
  core.on('auth-error', msg => {
    log('авторизация:', msg);
    if (/invalid client|unauthorized client|invalid_client/i.test(String(msg))) {
      lastCredentialError = Date.now();
      log('ОШИБКА TWITCH: неверный Client Secret — бот не сможет модерировать, пока секрет не обновлён.');
    }
    if (/токен бота/i.test(String(msg))) recoverBotToken();
  });
  core.on('status', st => {
    const list = (st.joined || []).map(ch => '#' + ch).join(', ');
    log(st.connected ? `бот в чате ${list || '(каналы не выбраны)'}` : 'бот не в чате');
  });

  server.start();

  const hosted = !!(
    process.env.RAILWAY_PUBLIC_DOMAIN ||
    process.env.BOOMBOT_HOSTED ||
    (process.env.PORT && process.env.NODE_ENV === 'production')
  );
  const port = Number(hosted && process.env.PORT ? process.env.PORT : config.get().port) || 8530;
  const url = config.panelBase() || `http://localhost:${port}`;

  // Если порт занят, панель уже запущена в другом окне. Не плодим второй бот:
  // показываем понятную причину и завершаемся, чтобы супервизор не крутил цикл.
  if (server.server) {
    server.server.on('error', err => {
      if (err && err.code === 'EADDRINUSE') {
        log(`порт ${port} уже занят — панель уже запущена: ${url}`);
        if (!hosted && !process.argv.includes('--no-open')) {
          setTimeout(() => openBrowser(url), 250);
        }
        setTimeout(() => process.exit(3), 800);
      } else {
        log('ошибка панели:', err && err.message ? err.message : err);
      }
    });
  }

  // Первичное подключение, если аккаунты уже привязаны.
  // Заходим в чат только после проверки, что бот — модератор канала.
  const cfg = config.get();
  if (cfg.bot.token && config.listChannels().length) {
    setTimeout(() => {
      server.connectAll()
        .then(n => log(`подключено каналов: ${n}`))
        .catch(e => log('подключение:', e.message));
    }, 600);
  } else {
    log('аккаунты ещё не подключены — откроется вкладка «Подключение»');
  }

  // Данные каналов: название, игра, фолловеры, аптайм — у каждого свои.
  const refresh = () => {
    for (const item of config.listChannels()) {
      const entry = config.getChannel(item.channel);
      if (!entry || !entry.userId) continue;
      api.refreshChannelInfo(entry.userId, item.channel)
        .then(info => core.setChannelInfo(info, item.channel))
        .catch(() => {});
    }
  };
  setTimeout(refresh, 800);
  const refreshTimer = setInterval(refresh, 60000);
  if (refreshTimer.unref) refreshTimer.unref();

  if (!hosted && !process.argv.includes('--no-open')) {
    setTimeout(() => openBrowser(url), 700);
  }

  log('Boombot запущен');
  log(`панель: ${url}`);
  log(hosted ? 'публичный режим: данные в ' + DATA_DIR : 'закрыть: Ctrl+C (или закрой это окно)');

  let closing = false;
  const shutdown = signal => {
    if (closing) return;
    closing = true;
    log(`останавливаюсь (${signal})…`);
    try { core.disconnect(); } catch (_) {}
    try { modIrc.disconnect(); } catch (_) {}
    try { store.saveNow(); } catch (_) {}
    try { server.stop(); } catch (_) {}
    setTimeout(() => process.exit(0), 250);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('uncaughtException', err => {
    log('непойманная ошибка:', err && err.stack ? err.stack : err);
    try { store.saveNow(); } catch (_) {}
  });
  process.on('unhandledRejection', err => {
    log('необработанный промис:', err && err.message ? err.message : err);
  });
  process.on('exit', code => {
    try {
      fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] EXIT код=${code}\n`);
    } catch (_) {}
  });
}

main();
