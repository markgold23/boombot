'use strict';
/**
 * Подстановка переменных в ответах команд.
 * $(user) $(touser) $(channel) $(count) $(points) $(rank) $(uptime)
 * $(followers) $(game) $(title) $(random 1-6) $(random да|нет) $(time) $(date)
 * $(args) $(1)..$(9)
 */

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function randInt(a, b) {
  a = Math.trunc(a); b = Math.trunc(b);
  if (a > b) [a, b] = [b, a];
  return a + Math.floor(Math.random() * (b - a + 1));
}

function uptimeText(ms) {
  if (!ms || ms < 0) return 'стрим не запущен';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h > 0) return `${h} ч ${m} мин`;
  if (m > 0) return `${m} мин`;
  return `${total} сек`;
}

function ageText(ms) {
  if (!ms || ms <= 0) return 'только что';
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  if (d > 0) return `${d} дн ${h} ч`;
  if (h > 0) return `${h} ч ${m} мин`;
  return `${Math.max(1, m)} мин`;
}

function applyVars(text, ctx) {
  if (!text) return '';
  const s = ctx.store;
  return String(text).replace(/\$\(([^)]+)\)/g, (whole, expr) => {
    const raw = String(expr).trim();
    const [nameRaw, ...rest] = raw.split(/\s+/);
    const name = nameRaw.toLowerCase();
    const arg = rest.join(' ');

    switch (name) {
      case 'user': return ctx.display || ctx.user || '';
      case 'touser': return ctx.args[0] ? ctx.args[0].replace(/^@/, '') : (ctx.display || '');
      case 'channel': return ctx.channel || '';
      case 'bot': return s.settings.botName || 'Boombot';
      case 'args': return ctx.args.join(' ');
      case 'count': return String(ctx.command ? ctx.command.count || 0 : 0);
      case 'time': return new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      case 'date': return new Date().toLocaleDateString('ru-RU');
      case 'uptime': return uptimeText(ctx.stream && ctx.stream.startedAt ? Date.now() - ctx.stream.startedAt : 0);
      case 'followers': return ctx.channelInfo && ctx.channelInfo.followers != null ? String(ctx.channelInfo.followers) : '—';
      case 'game': return (ctx.stream && ctx.stream.game) || '—';
      case 'title': return (ctx.stream && ctx.stream.title) || '—';
      case 'points': {
        const u = ctx.store.user(ctx.user);
        return String(u ? u.points : 0);
      }
      case 'rank': {
        const list = s.topUsers(1000).map(x => x.login);
        const idx = list.indexOf(String(ctx.user || '').toLowerCase());
        return idx === -1 ? '—' : String(idx + 1);
      }
      case 'random': {
        if (!arg) return String(randInt(1, 100));
        if (arg.includes('|')) {
          const parts = arg.split('|').map(x => x.trim()).filter(Boolean);
          return parts.length ? pick(parts) : '';
        }
        const m = arg.match(/^(-?\d+)\s*(?:-|\.\.|,|\s)\s*(-?\d+)$/);
        if (m) return String(randInt(parseInt(m[1], 10), parseInt(m[2], 10)));
        return pick(arg.split(/\s+/));
      }
      default: {
        const m = name.match(/^([1-9])$/);
        if (m) return ctx.args[parseInt(m[1], 10) - 1] || '';
        return whole;
      }
    }
  });
}

module.exports = { applyVars, uptimeText, ageText, randInt, pick };
