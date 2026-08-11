/**
 * Чистая логика расширения: поиск токенов в хранилище страницы,
 * сопоставление их с сетевыми запросами и проверка правил.
 *
 * Модуль намеренно не зависит от chrome.* и DOM — его можно гонять
 * в node (`node --test lib/classify.test.mjs`).
 */

export const TOKEN_MIN_LENGTH = 24;

const TOKEN_CHARS = /^[A-Za-z0-9._~+/=:-]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_HINT_RE = /token|jwt|auth|bearer|session|access|secret|credential/i;
const AUTH_HEADER_RE = /token|auth/i;
const BEARER_PREFIX_RE = /^(bearer|token|jwt)\s+/i;

/** Заголовки, в которых сервер ВЫДАЁТ новый токен, а не использует старый. */
const ISSUED_HEADER_RE = /^(x-subject-token|x-auth-token-issued|set-authorization)$/i;

/** Правила автоматической разметки: по какому куску ключа какой ярлык вешаем. */
export const DEFAULT_LABEL_RULES = [
  { re: /refresh/i, label: 'REFRESH' },
  { re: /account/i, label: 'ACCOUNT' },
  { re: /project|scoped/i, label: 'PROJECT' },
  { re: /user[_.\-]?token|identity/i, label: 'USER' },
];

const LABEL_COLORS = {
  ACCOUNT: '#3b82f6',
  PROJECT: '#22c55e',
  REFRESH: '#a855f7',
  USER: '#f59e0b',
};

// ---------------------------------------------------------------------------
// Распознавание токенов
// ---------------------------------------------------------------------------

export function looksLikeToken(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  if (v.length < TOKEN_MIN_LENGTH || v.length > 8192) return false;
  if (!TOKEN_CHARS.test(v)) return false;
  if (/^\d+$/.test(v)) return false; // timestamp/id
  if (/^https?:/i.test(v)) return false;
  return true;
}

export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export function keyHintsToken(path) {
  return KEY_HINT_RE.test(path);
}

/** Достаём хвост-идентификатор из ключа, чтобы различать токены разных проектов. */
function idSuffix(path) {
  const uuid = path.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (uuid) return uuid[0].slice(0, 6);
  const tail = path.match(/([0-9a-z]{6,})$/i);
  if (tail && !KEY_HINT_RE.test(tail[1])) return tail[1].slice(-6);
  return '';
}

export function labelFor(path, rules = DEFAULT_LABEL_RULES) {
  for (const rule of rules) {
    if (rule.re.test(path)) {
      const suffix = rule.label === 'PROJECT' ? idSuffix(path) : '';
      return suffix ? `${rule.label}·${suffix}` : rule.label;
    }
  }
  const short = path.split(/[.[\]]/).filter(Boolean).pop() || path;
  return short.slice(0, 24).toUpperCase();
}

export function colorFor(label) {
  const base = String(label).split('·')[0];
  if (LABEL_COLORS[base]) return LABEL_COLORS[base];
  let hash = 0;
  for (let i = 0; i < base.length; i++) hash = (hash * 31 + base.charCodeAt(i)) >>> 0;
  return `hsl(${hash % 360} 65% 55%)`;
}

export function maskToken(value, reveal = false) {
  if (reveal) return value;
  if (typeof value !== 'string') return '';
  if (value.length <= 16) return `${value.slice(0, 3)}…`;
  return `${value.slice(0, 8)}…${value.slice(-4)}`;
}

export function parseJwt(value) {
  const parts = String(value).split('.');
  if (parts.length !== 3) return null;
  try {
    const json = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(
      typeof atob === 'function'
        ? decodeURIComponent(
            atob(json)
              .split('')
              .map((c) => `%${`00${c.charCodeAt(0).toString(16)}`.slice(-2)}`)
              .join(''),
          )
        : Buffer.from(json, 'base64').toString('utf8'),
    );
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

/** Рекурсивно вытаскивает строковые листья из распарсенного JSON. */
function walk(value, path, out, depth = 0) {
  if (depth > 6) return;
  if (typeof value === 'string') {
    out.push({ path, value });
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => walk(item, `${path}[${i}]`, out, depth + 1));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`, out, depth + 1);
  }
}

/**
 * @param {{area: string, key: string, value: string}[]} entries дамп хранилища
 * @returns {{id, area, key, path, value, label, color, aliases, jwt}[]}
 */
export function extractTokens(entries, { labelRules = DEFAULT_LABEL_RULES } = {}) {
  const leaves = [];
  for (const entry of entries || []) {
    if (typeof entry?.value !== 'string') continue;
    const trimmed = entry.value.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        parsed = null;
      }
      if (parsed !== null && typeof parsed === 'object') {
        const nested = [];
        walk(parsed, entry.key, nested);
        for (const leaf of nested) leaves.push({ area: entry.area, key: entry.key, ...leaf });
        continue;
      }
    }
    leaves.push({ area: entry.area, key: entry.key, path: entry.key, value: entry.value });
  }

  const byValue = new Map();
  for (const leaf of leaves) {
    const value = leaf.value.trim();
    const interesting = keyHintsToken(leaf.path) || (looksLikeToken(value) && !isUuid(value));
    if (!interesting || !looksLikeToken(value)) continue;

    const existing = byValue.get(value);
    if (existing) {
      existing.aliases.push(`${leaf.area}:${leaf.path}`);
      continue;
    }
    byValue.set(value, {
      id: `${leaf.area}:${leaf.path}`,
      area: leaf.area,
      key: leaf.key,
      path: leaf.path,
      value,
      label: labelFor(leaf.path, labelRules),
      color: colorFor(labelFor(leaf.path, labelRules)),
      aliases: [],
      jwt: parseJwt(value),
    });
  }

  // Длинные первыми — чтобы при вложенных значениях побеждало точное совпадение.
  return [...byValue.values()].sort((a, b) => b.value.length - a.value.length);
}

// ---------------------------------------------------------------------------
// Разбор запроса
// ---------------------------------------------------------------------------

/** Плоский список мест, где в запросе может лежать токен. */
export function collectPlaces(record) {
  const places = [];
  for (const h of record.requestHeaders || []) {
    if (/^cookie$/i.test(h.name)) {
      for (const pair of String(h.value).split(';')) {
        const i = pair.indexOf('=');
        if (i > 0) places.push({ kind: 'cookie', name: pair.slice(0, i).trim(), value: pair.slice(i + 1).trim() });
      }
      continue;
    }
    places.push({ kind: 'header', name: h.name, value: String(h.value ?? '') });
  }
  for (const q of record.queryString || []) {
    places.push({ kind: 'query', name: q.name, value: String(q.value ?? '') });
  }
  if (record.postData) {
    places.push({ kind: 'body', name: 'body', value: String(record.postData) });
  }
  return places;
}

function stripPrefix(value) {
  return String(value).replace(BEARER_PREFIX_RE, '').trim();
}

/**
 * Сопоставляет запрос с известными токенами.
 * @returns {{matches, unknown, issued, labels}}
 */
export function analyzeRequest(record, tokens) {
  const matches = [];
  const unknown = [];
  const issued = [];

  for (const place of collectPlaces(record)) {
    const raw = stripPrefix(place.value);
    if (!raw) continue;

    const hits = tokens.filter((t) => raw === t.value || raw.includes(t.value));
    // Убираем токены, значения которых вложены в другое, более длинное совпадение.
    const best = hits.filter((t) => !hits.some((o) => o !== t && o.value.includes(t.value)));

    if (best.length) {
      for (const token of best) {
        matches.push({ tokenId: token.id, label: token.label, color: token.color, where: place.kind, name: place.name });
      }
      continue;
    }

    const authish = (place.kind === 'header' || place.kind === 'query') && AUTH_HEADER_RE.test(place.name);
    if (authish && looksLikeToken(raw)) {
      unknown.push({ where: place.kind, name: place.name, value: raw });
    }
  }

  for (const h of record.responseHeaders || []) {
    if (!ISSUED_HEADER_RE.test(h.name)) continue;
    const raw = stripPrefix(h.value);
    if (!raw) continue;
    const known = tokens.find((t) => t.value === raw);
    issued.push({ name: h.name, value: raw, tokenId: known?.id ?? null, label: known?.label ?? null });
  }

  const labels = [...new Set(matches.map((m) => m.label))];
  return { matches, unknown, issued, labels };
}

// ---------------------------------------------------------------------------
// Правила «какой токен ожидаем»
// ---------------------------------------------------------------------------

export const EXPECT_ANY = '__ANY__';
export const EXPECT_NONE = '__NONE__';

function urlMatches(pattern, url) {
  if (!pattern) return true;
  if (pattern.length > 2 && pattern.startsWith('/') && pattern.lastIndexOf('/') > 0 && /\/[gimsuy]*$/.test(pattern)) {
    const end = pattern.lastIndexOf('/');
    try {
      return new RegExp(pattern.slice(1, end), pattern.slice(end + 1)).test(url);
    } catch {
      return false;
    }
  }
  return url.toLowerCase().includes(pattern.toLowerCase());
}

/**
 * Первое подходящее включённое правило решает исход.
 * @returns {{status: 'pass'|'fail'|null, rule: object|null, message: string}}
 */
export function evaluateRules(record, analysis, rules) {
  for (const rule of rules || []) {
    if (rule.enabled === false) continue;
    if (rule.method && rule.method !== 'ANY' && rule.method !== record.method) continue;
    if (!urlMatches(rule.url, record.url)) continue;

    const found = analysis.labels;
    if (rule.expect === EXPECT_NONE) {
      return found.length
        ? { status: 'fail', rule, message: `Токена быть не должно, а отправлен ${found.join(', ')}` }
        : { status: 'pass', rule, message: 'Токен не отправлен — как и ожидалось' };
    }
    if (rule.expect === EXPECT_ANY) {
      return found.length
        ? { status: 'pass', rule, message: `Отправлен ${found.join(', ')}` }
        : { status: 'fail', rule, message: 'Ожидался любой токен, но ни один не найден' };
    }
    const ok = found.some((l) => l === rule.expect || l.split('·')[0] === rule.expect);
    return ok
      ? { status: 'pass', rule, message: `Отправлен ${rule.expect}` }
      : {
          status: 'fail',
          rule,
          message: found.length
            ? `Ожидался ${rule.expect}, отправлен ${found.join(', ')}`
            : `Ожидался ${rule.expect}, токен не найден`,
        };
  }
  return { status: null, rule: null, message: '' };
}

/** Заготовка правила из конкретного запроса — для кнопки «создать правило». */
export function ruleFromRecord(record, expect) {
  let url = record.url;
  try {
    const parsed = new URL(record.url);
    url = parsed.pathname
      .split('/')
      .filter(Boolean)
      .slice(0, 3)
      .map((s) => `/${s}`)
      .join('');
  } catch {
    /* оставляем как есть */
  }
  return {
    id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    enabled: true,
    method: 'ANY',
    url: url || record.url,
    expect: expect || EXPECT_ANY,
  };
}

export function shortUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.pathname + (parsed.search.length > 40 ? `${parsed.search.slice(0, 40)}…` : parsed.search);
  } catch {
    return url;
  }
}
