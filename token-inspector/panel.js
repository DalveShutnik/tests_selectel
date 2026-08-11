import {
  EXPECT_ANY,
  EXPECT_NONE,
  analyzeRequest,
  colorFor,
  evaluateRules,
  extractTokens,
  maskToken,
  ruleFromRecord,
  shortUrl,
} from './lib/classify.mjs';

const MAX_RECORDS = 2000;
const MAX_VISIBLE_ROWS = 500;
const STORAGE_KEY = 'tokenInspector';

/** Дамп хранилищ страницы. Выполняется в контексте инспектируемой вкладки. */
const DUMP_EXPR = `(function () {
  var out = [];
  function push(area, store) {
    try {
      for (var i = 0; i < store.length; i++) {
        var k = store.key(i);
        out.push({ area: area, key: k, value: store.getItem(k) });
      }
    } catch (e) { /* хранилище недоступно (например, about:blank) */ }
  }
  push('localStorage', localStorage);
  push('sessionStorage', sessionStorage);
  try {
    document.cookie.split(';').forEach(function (pair) {
      var i = pair.indexOf('=');
      if (i <= 0) return;
      var value = pair.slice(i + 1).trim();
      try { value = decodeURIComponent(value); } catch (e) { /* оставляем как есть */ }
      out.push({ area: 'cookie', key: pair.slice(0, i).trim(), value: value });
    });
  } catch (e) { /* нет доступа к cookie */ }
  return { origin: location.origin, entries: out };
})()`;

const state = {
  origin: '',
  autoTokens: [],
  manualTokens: [],
  tokens: [],
  records: [],
  rules: [],
  labelOverrides: {},
  recording: true,
  reveal: false,
  onlyWithToken: false,
  onlyFail: false,
  filterText: '',
  selectedId: null,
  seq: 0,
  storageError: '',
};

const $ = (sel) => document.querySelector(sel);
const el = (tag, props = {}, children = []) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of [].concat(children)) {
    if (child != null) node.append(child);
  }
  return node;
};

// ---------------------------------------------------------------------------
// Настройки
// ---------------------------------------------------------------------------

async function loadSettings() {
  const saved = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] || {};
  state.rules = Array.isArray(saved.rules) ? saved.rules : [];
  state.labelOverrides = saved.labelOverrides || {};
  state.manualTokens = Array.isArray(saved.manualTokens) ? saved.manualTokens : [];
  state.reveal = Boolean(saved.reveal);
  state.onlyWithToken = Boolean(saved.onlyWithToken);
  state.onlyFail = Boolean(saved.onlyFail);
}

let saveTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    chrome.storage.local.set({
      [STORAGE_KEY]: {
        rules: state.rules,
        labelOverrides: state.labelOverrides,
        manualTokens: state.manualTokens,
        reveal: state.reveal,
        onlyWithToken: state.onlyWithToken,
        onlyFail: state.onlyFail,
      },
    });
  }, 200);
}

// ---------------------------------------------------------------------------
// Токены
// ---------------------------------------------------------------------------

function overrideKey(token) {
  return `${state.origin}|${token.id}`;
}

function applyOverrides(tokens) {
  return tokens.map((token) => {
    const label = state.labelOverrides[overrideKey(token)];
    return label ? { ...token, label, color: colorFor(label) } : token;
  });
}

function rebuildTokens() {
  const manual = state.manualTokens.map((t, i) => ({
    id: `manual:${i}`,
    area: 'manual',
    key: t.label,
    path: t.label,
    value: t.value,
    label: t.label,
    color: colorFor(t.label),
    aliases: [],
    jwt: null,
  }));
  state.tokens = [...applyOverrides(state.autoTokens), ...manual].sort(
    (a, b) => b.value.length - a.value.length,
  );
}

function refreshTokens() {
  chrome.devtools.inspectedWindow.eval(DUMP_EXPR, (result, exception) => {
    if (exception || !result) {
      state.storageError = exception?.value || exception?.description || 'Не удалось прочитать хранилище страницы';
      state.autoTokens = [];
    } else {
      state.storageError = '';
      state.origin = result.origin || '';
      state.autoTokens = extractTokens(result.entries || []);
    }
    rebuildTokens();
    reanalyzeAll();
    render();
  });
}

// ---------------------------------------------------------------------------
// Приём запросов
// ---------------------------------------------------------------------------

function toRecord(har) {
  const req = har.request || {};
  const res = har.response || {};
  return {
    id: ++state.seq,
    ts: har.startedDateTime ? new Date(har.startedDateTime) : new Date(),
    method: req.method || '',
    url: req.url || '',
    status: res.status ?? 0,
    type: har._resourceType || '',
    time: Math.round(har.time || 0),
    requestHeaders: req.headers || [],
    queryString: req.queryString || [],
    postData: req.postData?.text || '',
    responseHeaders: res.headers || [],
  };
}

function analyze(record) {
  record.analysis = analyzeRequest(record, state.tokens);
  record.verdict = evaluateRules(record, record.analysis, state.rules);
}

function reanalyzeAll() {
  for (const record of state.records) analyze(record);
}

let renderTimer = null;
function scheduleRender() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    render();
  }, 80);
}

let lastAutoRefresh = 0;
function ingest(har) {
  if (!state.recording) return;
  const record = toRecord(har);
  analyze(record);
  state.records.push(record);
  if (state.records.length > MAX_RECORDS) state.records.splice(0, state.records.length - MAX_RECORDS);

  // Незнакомый auth-заголовок обычно означает, что токен только что выдали —
  // перечитываем хранилище (не чаще раза в 3 секунды).
  const now = Date.now();
  if (record.analysis.unknown.length && now - lastAutoRefresh > 3000) {
    lastAutoRefresh = now;
    setTimeout(refreshTokens, 400);
  }
  scheduleRender();
}

window.__tiDrain = function drain() {
  const queue = window.__tiQueue || [];
  while (queue.length) {
    const item = queue.shift();
    if (item.type === 'request') ingest(item.har);
    else if (item.type === 'navigated') setTimeout(refreshTokens, 300);
  }
};

window.__tiShown = function shown() {
  refreshTokens();
};

// ---------------------------------------------------------------------------
// Фильтрация и отрисовка
// ---------------------------------------------------------------------------

function visibleRecords() {
  const needle = state.filterText.trim().toLowerCase();
  return state.records.filter((r) => {
    if (needle && !r.url.toLowerCase().includes(needle)) return false;
    if (state.onlyWithToken && !r.analysis.matches.length && !r.analysis.unknown.length) return false;
    if (state.onlyFail && r.verdict.status !== 'fail') return false;
    return true;
  });
}

function tokenBadges(record) {
  const wrap = el('span');
  const seen = new Set();
  for (const match of record.analysis.matches) {
    if (seen.has(match.label)) continue;
    seen.add(match.label);
    const badge = el('span', { className: 'badge', textContent: match.label, title: match.label });
    badge.style.background = match.color;
    wrap.append(badge, ' ');
  }
  for (const unknown of record.analysis.unknown) {
    wrap.append(
      el('span', {
        className: 'badge badge-unknown',
        textContent: 'НЕИЗВЕСТНЫЙ',
        title: `${unknown.name}: значение не найдено в хранилище страницы`,
      }),
    );
    wrap.append(' ');
    break;
  }
  if (!wrap.childNodes.length) wrap.append(el('span', { className: 'badge badge-none', textContent: '—' }));
  return wrap;
}

function whereText(record) {
  const parts = record.analysis.matches.map((m) => (m.where === 'body' ? 'тело запроса' : m.name));
  for (const unknown of record.analysis.unknown) parts.push(unknown.name);
  return [...new Set(parts)].join(', ');
}

function renderRows() {
  const tbody = $('#rows');
  tbody.textContent = '';
  const records = visibleRecords();
  const slice = records.slice(-MAX_VISIBLE_ROWS);

  for (const record of slice) {
    const tr = el('tr');
    if (record.verdict.status === 'fail') tr.classList.add('is-fail');
    if (record.id === state.selectedId) tr.classList.add('is-selected');

    tr.append(
      el('td', { className: 'dim mono', textContent: record.ts.toLocaleTimeString('ru-RU') }),
      el('td', { className: 'dim', textContent: record.method }),
      el('td', {
        className: record.status >= 400 || record.status === 0 ? 'status-err mono' : 'dim mono',
        textContent: String(record.status || '—'),
      }),
      el('td', { className: 'url', title: record.url, textContent: shortUrl(record.url) }),
      el('td', {}, tokenBadges(record)),
      el('td', { className: 'dim mono', textContent: whereText(record) }),
      el('td', {
        className: record.verdict.status === 'fail' ? 'verdict-fail' : record.verdict.status === 'pass' ? 'verdict-pass' : 'dim',
        textContent: record.verdict.status === 'fail' ? `✗ ${record.verdict.message}` : record.verdict.status === 'pass' ? `✓ ${record.verdict.message}` : '',
        title: record.verdict.message,
      }),
    );

    tr.addEventListener('click', () => {
      state.selectedId = record.id;
      render();
    });
    tbody.append(tr);
  }

  $('#empty').hidden = records.length > 0;
  const withToken = state.records.filter((r) => r.analysis.matches.length).length;
  const fails = state.records.filter((r) => r.verdict.status === 'fail').length;
  $('#counters').textContent = `запросов: ${state.records.length} · с токеном: ${withToken} · несоответствий: ${fails}`;
}

function renderTokens() {
  const box = $('#tokens');
  box.textContent = '';
  $('#tokens-error').hidden = !state.storageError;
  $('#tokens-error').textContent = state.storageError;

  if (!state.tokens.length) {
    box.append(
      el('p', {
        className: 'hint',
        textContent:
          'Токены не найдены. Открой страницу приложения, авторизуйся и нажми «Перечитать хранилище». Если токен лежит в httpOnly-cookie — добавь его вручную.',
      }),
    );
    return;
  }

  for (const token of state.tokens) {
    const usedBy = state.records.filter((r) => r.analysis.matches.some((m) => m.tokenId === token.id)).length;

    const labelInput = el('input', { className: 'token-label', type: 'text', value: token.label });
    labelInput.addEventListener('change', () => {
      const value = labelInput.value.trim();
      if (token.area === 'manual') {
        const index = Number(token.id.split(':')[1]);
        if (state.manualTokens[index]) state.manualTokens[index].label = value || 'MANUAL';
      } else if (value) {
        state.labelOverrides[overrideKey(token)] = value;
      } else {
        delete state.labelOverrides[overrideKey(token)];
      }
      saveSettings();
      rebuildTokens();
      reanalyzeAll();
      render();
    });

    const copyBtn = el('button', { className: 'btn btn-sm', textContent: '📋', title: 'Скопировать значение' });
    copyBtn.addEventListener('click', () => copyText(token.value));

    const card = el('div', { className: 'token' });
    card.style.setProperty('--tc', token.color);
    card.append(
      el('div', { className: 'token-head' }, [labelInput, el('span', { className: 'dim', textContent: `${usedBy}×` }), copyBtn]),
      el('div', { className: 'token-meta', textContent: `${token.area} · ${token.path}` }),
      el('div', { className: 'token-value', textContent: maskToken(token.value, state.reveal) }),
    );

    if (token.aliases.length) {
      card.append(el('div', { className: 'token-meta', textContent: `то же значение: ${token.aliases.join(', ')}` }));
    }
    if (token.jwt?.exp) {
      const exp = new Date(token.jwt.exp * 1000);
      const expired = exp.getTime() < Date.now();
      card.append(
        el('div', {
          className: 'token-meta',
          textContent: `JWT exp: ${exp.toLocaleString('ru-RU')}${expired ? ' — ПРОСРОЧЕН' : ''}`,
        }),
      );
    }
    if (token.area === 'manual') {
      const del = el('button', { className: 'btn btn-sm', textContent: 'Удалить' });
      del.addEventListener('click', () => {
        state.manualTokens.splice(Number(token.id.split(':')[1]), 1);
        saveSettings();
        rebuildTokens();
        reanalyzeAll();
        render();
      });
      card.append(del);
    }
    box.append(card);
  }
}

function labelOptions() {
  const labels = [...new Set(state.tokens.map((t) => t.label))];
  const bases = [...new Set(labels.map((l) => l.split('·')[0]))];
  return [...new Set([...bases, ...labels])];
}

function renderRules() {
  const box = $('#rules');
  box.textContent = '';

  if (!state.rules.length) {
    box.append(
      el('p', {
        className: 'hint',
        textContent: 'Правил нет. Добавь правило кнопкой выше или из карточки запроса — тогда в таблице появится колонка ✓/✗.',
      }),
    );
    return;
  }

  state.rules.forEach((rule, index) => {
    const row = el('div', { className: 'rule' });

    const enabled = el('input', { type: 'checkbox', checked: rule.enabled !== false });
    enabled.addEventListener('change', () => {
      rule.enabled = enabled.checked;
      commitRules();
    });

    const method = el('select');
    for (const m of ['ANY', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      method.append(el('option', { value: m, textContent: m === 'ANY' ? 'любой' : m, selected: rule.method === m }));
    }
    method.addEventListener('change', () => {
      rule.method = method.value;
      commitRules();
    });

    const url = el('input', { type: 'text', value: rule.url || '', placeholder: 'часть URL или /regex/' });
    url.addEventListener('change', () => {
      rule.url = url.value;
      commitRules();
    });

    const remove = el('button', { className: 'btn btn-sm', textContent: '✕', title: 'Удалить правило' });
    remove.addEventListener('click', () => {
      state.rules.splice(index, 1);
      commitRules();
    });

    const expect = el('select', { className: 'rule-expect' });
    expect.append(el('option', { value: EXPECT_ANY, textContent: 'ожидаю: любой токен', selected: rule.expect === EXPECT_ANY }));
    expect.append(el('option', { value: EXPECT_NONE, textContent: 'ожидаю: без токена', selected: rule.expect === EXPECT_NONE }));
    for (const label of labelOptions()) {
      expect.append(el('option', { value: label, textContent: `ожидаю: ${label}`, selected: rule.expect === label }));
    }
    if (rule.expect && ![EXPECT_ANY, EXPECT_NONE].includes(rule.expect) && !labelOptions().includes(rule.expect)) {
      expect.append(el('option', { value: rule.expect, textContent: `ожидаю: ${rule.expect}`, selected: true }));
    }
    expect.addEventListener('change', () => {
      rule.expect = expect.value;
      commitRules();
    });

    row.append(enabled, method, url, remove, expect);
    box.append(row);
  });
}

function commitRules() {
  saveSettings();
  reanalyzeAll();
  render();
}

function renderDetail() {
  const box = $('#detail');
  const record = state.records.find((r) => r.id === state.selectedId);
  if (!record) {
    box.hidden = true;
    box.textContent = '';
    return;
  }
  box.hidden = false;
  box.textContent = '';

  const close = el('button', { className: 'btn btn-sm detail-close', textContent: '✕' });
  close.addEventListener('click', () => {
    state.selectedId = null;
    render();
  });

  const dl = el('dl');
  const add = (term, value) => dl.append(el('dt', { textContent: term }), el('dd', {}, value));

  add('URL', el('span', { className: 'mono', textContent: record.url }));
  add('Метод / код / время', `${record.method} · ${record.status} · ${record.time} мс`);

  if (record.analysis.matches.length) {
    for (const match of record.analysis.matches) {
      const token = state.tokens.find((t) => t.id === match.tokenId);
      const badge = el('span', { className: 'badge', textContent: match.label });
      badge.style.background = match.color;
      add(
        match.where === 'body' ? 'В теле запроса' : match.where === 'query' ? `Параметр ${match.name}` : match.where === 'cookie' ? `Cookie ${match.name}` : `Заголовок ${match.name}`,
        el('span', {}, [badge, ' ', el('span', { className: 'mono', textContent: maskToken(token?.value || '', state.reveal) }), ' ', el('span', { className: 'dim', textContent: token ? `← ${token.area}:${token.path}` : '' })]),
      );
    }
  } else {
    add('Токен', el('span', { className: 'dim', textContent: 'известных токенов в запросе не найдено' }));
  }

  for (const unknown of record.analysis.unknown) {
    add(
      `Неизвестный токен (${unknown.name})`,
      el('span', { className: 'mono', textContent: maskToken(unknown.value, state.reveal) }),
    );
  }
  for (const issue of record.analysis.issued) {
    add(
      `Сервер выдал токен (${issue.name})`,
      el('span', { className: 'mono', textContent: `${maskToken(issue.value, state.reveal)}${issue.label ? ` — уже в хранилище как ${issue.label}` : ' — в хранилище пока нет'}` }),
    );
  }
  if (record.verdict.status) {
    add(
      'Проверка правила',
      el('span', {
        className: record.verdict.status === 'fail' ? 'verdict-fail' : 'verdict-pass',
        textContent: `${record.verdict.status === 'fail' ? '✗' : '✓'} ${record.verdict.message} (${record.verdict.rule.url || 'все URL'})`,
      }),
    );
  }

  const actions = el('div', { className: 'row-actions' });
  // Ожидание пишем базовым ярлыком (PROJECT, а не PROJECT·1a2b3c),
  // чтобы правило продолжало работать после смены проекта.
  const expectations = [...new Set(record.analysis.matches.map((m) => m.label.split('·')[0]))];
  for (const label of expectations.length ? expectations : [EXPECT_ANY]) {
    const btn = el('button', {
      className: 'btn btn-sm',
      textContent: label === EXPECT_ANY ? '+ правило: ожидать любой токен' : `+ правило: здесь всегда ${label}`,
    });
    btn.addEventListener('click', () => {
      state.rules.push(ruleFromRecord(record, label));
      switchTab('rules');
      commitRules();
    });
    actions.append(btn);
  }
  const noneBtn = el('button', { className: 'btn btn-sm', textContent: '+ правило: здесь токена быть не должно' });
  noneBtn.addEventListener('click', () => {
    state.rules.push(ruleFromRecord(record, EXPECT_NONE));
    switchTab('rules');
    commitRules();
  });
  actions.append(noneBtn);

  box.append(close, el('h3', { textContent: 'Разбор запроса' }), dl, actions);
}

function render() {
  renderRows();
  renderTokens();
  renderRules();
  renderDetail();
}

// ---------------------------------------------------------------------------
// Вспомогательное
// ---------------------------------------------------------------------------

function copyText(text) {
  const area = el('textarea', { value: text });
  document.body.append(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}

function buildReport() {
  const rows = visibleRecords().map((r) => {
    const labels = r.analysis.matches.map((m) => m.label).join(', ') || (r.analysis.unknown.length ? 'НЕИЗВЕСТНЫЙ' : '—');
    const verdict = r.verdict.status === 'fail' ? `✗ ${r.verdict.message}` : r.verdict.status === 'pass' ? '✓' : '';
    return `| ${r.ts.toLocaleTimeString('ru-RU')} | ${r.method} | ${r.status} | ${shortUrl(r.url)} | ${labels} | ${whereText(r)} | ${verdict} |`;
  });
  return [
    `Origin: ${state.origin || '—'}`,
    '',
    '| Время | Метод | Код | URL | Токен | Где | Проверка |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}

function switchTab(name) {
  for (const tab of document.querySelectorAll('.tab')) tab.classList.toggle('is-active', tab.dataset.tab === name);
  for (const body of document.querySelectorAll('.tab-body')) body.hidden = body.dataset.panel !== name;
}

// ---------------------------------------------------------------------------
// Инициализация
// ---------------------------------------------------------------------------

function wireUi() {
  const recordBtn = $('#btn-record');
  recordBtn.addEventListener('click', () => {
    state.recording = !state.recording;
    recordBtn.textContent = state.recording ? '⏺ Запись' : '⏸ Пауза';
    recordBtn.classList.toggle('is-off', !state.recording);
  });

  $('#btn-clear').addEventListener('click', () => {
    state.records = [];
    state.selectedId = null;
    render();
  });

  $('#btn-refresh').addEventListener('click', refreshTokens);

  $('#btn-add-token').addEventListener('click', () => {
    const form = $('#manual-form');
    form.hidden = !form.hidden;
    if (!form.hidden) $('#manual-value').focus();
  });

  $('#manual-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const value = $('#manual-value').value.trim();
    if (!value) return;
    state.manualTokens.push({ label: $('#manual-label').value.trim() || 'MANUAL', value });
    $('#manual-value').value = '';
    $('#manual-label').value = '';
    $('#manual-form').hidden = true;
    saveSettings();
    rebuildTokens();
    reanalyzeAll();
    render();
  });

  $('#btn-add-rule').addEventListener('click', () => {
    state.rules.push({
      id: `r${Date.now().toString(36)}`,
      enabled: true,
      method: 'ANY',
      url: '',
      expect: EXPECT_ANY,
    });
    commitRules();
  });

  $('#btn-copy').addEventListener('click', () => copyText(buildReport()));

  $('#filter').addEventListener('input', (e) => {
    state.filterText = e.target.value;
    renderRows();
  });

  const bindFlag = (selector, key, rerenderAll = false) => {
    const input = $(selector);
    input.checked = state[key];
    input.addEventListener('change', () => {
      state[key] = input.checked;
      saveSettings();
      if (rerenderAll) render();
      else renderRows();
    });
  };
  bindFlag('#only-token', 'onlyWithToken');
  bindFlag('#only-fail', 'onlyFail');
  bindFlag('#reveal', 'reveal', true);

  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  }
}

(async function init() {
  await loadSettings();
  wireUi();
  refreshTokens();
  window.__tiDrain();
  render();
})();
