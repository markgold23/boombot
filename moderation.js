'use strict';
/**
 * Фильтры чата: капс, ссылки, символы, повторы, эмодзи-спам, упоминания,
 * чёрный список слов. Нарушения копятся в страйки: предупреждение →
 * таймаут → бан.
 */

const LINK_RE = /(?:https?:\/\/|www\.)[^\s]+/gi;
const BARE_DOMAIN_RE = /\b[a-z0-9][a-z0-9-]{0,62}\.(?:com|ru|net|org|tv|io|me|gg|xyz|site|app|dev|co|sh|link|be|to|uk|de|store|shop|online|fun|club|pro)\b/gi;
const MENTION_RE = /@[a-z0-9_]{2,}/gi;
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;

function lettersRatioCaps(text) {
  const letters = text.replace(/[^\p{L}]/gu, '');
  if (!letters) return 0;
  const upper = letters.replace(/[^\p{Lu}]/gu, '');
  return Math.round((upper.length / letters.length) * 100);
}

function symbolsRatio(text) {
  const compact = text.replace(/\s+/g, '');
  if (!compact) return 0;
  const bad = compact.replace(/[\p{L}\p{N}]/gu, '');
  return Math.round((bad.length / compact.length) * 100);
}

function maxCharRepeat(text) {
  let best = 0;
  const re = /(.)\1+/gu;
  let m;
  while ((m = re.exec(text))) best = Math.max(best, m[0].length);
  return best;
}

function maxWordRepeat(text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const seen = new Map();
  let best = 0;
  for (const w of words) {
    const c = (seen.get(w) || 0) + 1;
    seen.set(w, c);
    best = Math.max(best, c);
  }
  return best;
}

function countEmotes(msg, tags) {
  const raw = (tags && tags.emotes) || '';
  if (raw) {
    return raw.split('/').filter(Boolean).reduce((n, group) => n + group.split(',').filter(Boolean).length, 0);
  }
  const unicode = (msg.match(EMOJI_RE) || []).length;
  return unicode;
}

function hostAllowed(url, whitelist) {
  let host = '';
  try {
    host = new URL(url.startsWith('http') ? url : 'https://' + url).hostname.toLowerCase();
  } catch (_) {
    return false;
  }
  host = host.replace(/^www\./, '');
  return (whitelist || []).some(w => {
    const clean = String(w).toLowerCase().replace(/^www\./, '').trim();
    return clean && (host === clean || host.endsWith('.' + clean));
  });
}

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Ищет первое подходящее правило запрещённого слова. */
function matchWordRule(text, login, rules) {
  if (!Array.isArray(rules) || !rules.length) return null;
  const who = String(login || '').toLowerCase().replace(/^@/, '');
  for (const rule of rules) {
    if (!rule || rule.enabled === false) continue;
    const word = String(rule.word || '').trim();
    if (!word) continue;
    if (rule.scope === 'user') {
      const target = String(rule.user || '').toLowerCase().replace(/^@/, '');
      if (!target || target !== who) continue;
    }
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(word)}([^\\p{L}\\p{N}]|$)`, 'iu');
    if (re.test(text)) return { rule, word };
  }
  return null;
}

function wordReply(rule, word, login) {
  const custom = String(rule.response || '').trim();
  if (custom) return custom.replace(/\{user\}/gi, login).replace(/\{word\}/gi, word).slice(0, 460);
  return rule.scope === 'user'
    ? `@${login}, тебе запрещено писать слово «${word}».`
    : `@${login}, слово «${word}» запрещено в чате.`;
}

function check(message, tags, user, settings, opts) {
  const mod = settings.moderation;
  if (!mod.enabled) return { action: null };
  if (opts && opts.isBroadcaster) return { action: null };
  if (opts && opts.isMod && mod.caps.permitMods !== false) return { action: null };

  const text = String(message || '');
  const login = String((opts && opts.login) || '').toLowerCase();

  // Запрещённые слова проверяем первыми: наказание настраивается в правиле.
  // Страйк не начисляется — применяется выбранное действие напрямую.
  const hit = matchWordRule(text, login, mod.words);
  if (hit) {
    const action = hit.rule.action === 'ban' ? 'ban' : 'timeout';
    const verdict = {
      action,
      reason: 'запрещённое слово',
      word: hit.word,
      reply: wordReply(hit.rule, hit.word, login || 'зритель')
    };
    if (action === 'timeout') {
      verdict.duration = Math.min(86400, Math.max(30, Number(hit.rule.duration) || 300));
    }
    return verdict;
  }

  const reasons = [];

  if (mod.caps.enabled && text.length >= mod.caps.minLength) {
    const pct = lettersRatioCaps(text);
    if (pct >= mod.caps.percent) reasons.push(`капс ${pct}%`);
  }

  if (mod.links.enabled && !(opts && opts.permitLinks)) {
    const urls = [...(text.match(LINK_RE) || []), ...(text.match(BARE_DOMAIN_RE) || [])];
    const bad = urls.filter(u => !hostAllowed(u, mod.links.whitelist));
    if (bad.length) reasons.push('ссылка');
  }

  if (mod.symbols.enabled && text.length >= mod.symbols.minLength) {
    const pct = symbolsRatio(text);
    if (pct >= mod.symbols.percent) reasons.push(`символы ${pct}%`);
  }

  if (mod.repetition.enabled) {
    if (maxCharRepeat(text) > mod.repetition.maxRepeat + 1) reasons.push('повтор символов');
    else if (maxWordRepeat(text) >= mod.repetition.maxRepeat + 2) reasons.push('повтор слов');
  }

  if (mod.emotes.enabled) {
    const n = countEmotes(text, tags);
    if (n > mod.emotes.max) reasons.push(`эмодзи ${n}`);
  }

  if (mod.mentions.enabled) {
    const n = (text.match(MENTION_RE) || []).length;
    if (n > mod.mentions.max) reasons.push(`упоминания ${n}`);
  }

  if (!reasons.length) return { action: null };

  const strikes = (user && user.strikes) || 0;
  const nextStrike = strikes + 1;
  if (user) user.strikes = nextStrike;

  const banAfter = Math.max(1, mod.strikes.banAfter || 4);
  const baseTimeout = Math.max(60, mod.strikes.timeout || 900);

  if (nextStrike >= banAfter) {
    return { action: 'ban', reason: reasons.join(', '), strikes: nextStrike };
  }
  return {
    action: 'timeout',
    reason: reasons.join(', '),
    duration: Math.min(baseTimeout * Math.min(nextStrike, 3), 86400),
    strikes: nextStrike
  };
}

module.exports = { check, matchWordRule, wordReply, hostAllowed, lettersRatioCaps, symbolsRatio, maxCharRepeat, maxWordRepeat, countEmotes };
