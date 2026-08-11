import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EXPECT_ANY,
  EXPECT_NONE,
  analyzeRequest,
  evaluateRules,
  extractTokens,
  isUuid,
  labelFor,
  looksLikeToken,
  maskToken,
  ruleFromRecord,
  shortUrl,
} from './classify.mjs';

const ACCOUNT = 'gAAAAABmAccountTokenValue0123456789abcdef';
const PROJECT = 'gAAAAABmProjectTokenValue0123456789abcdef';
const UUID = '1a2b3c4d-1111-2222-3333-444455556666';

const storage = [
  { area: 'localStorage', key: 'accountToken', value: ACCOUNT },
  { area: 'localStorage', key: `project_token_${UUID}`, value: PROJECT },
  { area: 'localStorage', key: 'currentProjectId', value: UUID },
  { area: 'localStorage', key: 'lastVisit', value: '1723372800000' },
  { area: 'localStorage', key: 'theme', value: 'dark' },
];

test('looksLikeToken отсекает мусор', () => {
  assert.ok(looksLikeToken(ACCOUNT));
  assert.ok(!looksLikeToken('dark'));
  assert.ok(!looksLikeToken('1723372800000000000000000000'));
  assert.ok(!looksLikeToken('https://selectel.ru/very/long/path/to/somewhere'));
  assert.ok(!looksLikeToken(null));
  assert.ok(isUuid(UUID));
});

test('labelFor различает аккаунт и проект, добавляет id проекта', () => {
  assert.equal(labelFor('accountToken'), 'ACCOUNT');
  assert.equal(labelFor(`project_token_${UUID}`), 'PROJECT·1a2b3c');
  assert.equal(labelFor('refresh_token'), 'REFRESH');
});

test('extractTokens берёт токены и игнорирует id/настройки', () => {
  const tokens = extractTokens(storage);
  const labels = tokens.map((t) => t.label).sort();
  assert.deepEqual(labels, ['ACCOUNT', 'PROJECT·1a2b3c']);
  assert.ok(!tokens.some((t) => t.value === UUID));
});

test('extractTokens разворачивает JSON внутри значения', () => {
  const tokens = extractTokens([
    {
      area: 'localStorage',
      key: 'auth',
      value: JSON.stringify({ account: { token: ACCOUNT }, project: { token: PROJECT } }),
    },
  ]);
  assert.deepEqual(
    tokens.map((t) => t.path).sort(),
    ['auth.account.token', 'auth.project.token'],
  );
  assert.deepEqual(tokens.map((t) => t.label).sort(), ['ACCOUNT', 'PROJECT']);
});

test('одинаковое значение под двумя ключами схлопывается в один токен', () => {
  const tokens = extractTokens([
    { area: 'localStorage', key: 'accountToken', value: ACCOUNT },
    { area: 'sessionStorage', key: 'account_token_copy', value: ACCOUNT },
  ]);
  assert.equal(tokens.length, 1);
  assert.deepEqual(tokens[0].aliases, ['sessionStorage:account_token_copy']);
});

function record(overrides = {}) {
  return {
    method: 'GET',
    url: 'https://api.selectel.ru/v1/cloud/projects',
    requestHeaders: [],
    queryString: [],
    postData: '',
    responseHeaders: [],
    ...overrides,
  };
}

test('токен найден в заголовке и правильно назван', () => {
  const tokens = extractTokens(storage);
  const analysis = analyzeRequest(
    record({ requestHeaders: [{ name: 'X-Auth-Token', value: PROJECT }] }),
    tokens,
  );
  assert.deepEqual(analysis.labels, ['PROJECT·1a2b3c']);
  assert.equal(analysis.matches[0].where, 'header');
  assert.equal(analysis.matches[0].name, 'X-Auth-Token');
  assert.equal(analysis.unknown.length, 0);
});

test('префикс Bearer не мешает совпадению', () => {
  const tokens = extractTokens(storage);
  const analysis = analyzeRequest(
    record({ requestHeaders: [{ name: 'Authorization', value: `Bearer ${ACCOUNT}` }] }),
    tokens,
  );
  assert.deepEqual(analysis.labels, ['ACCOUNT']);
});

test('токен найден в query, теле запроса и cookie', () => {
  const tokens = extractTokens(storage);
  const inQuery = analyzeRequest(record({ queryString: [{ name: 'token', value: ACCOUNT }] }), tokens);
  assert.equal(inQuery.matches[0].where, 'query');

  const inBody = analyzeRequest(
    record({ method: 'POST', postData: JSON.stringify({ auth: { token: PROJECT } }) }),
    tokens,
  );
  assert.equal(inBody.matches[0].where, 'body');

  const inCookie = analyzeRequest(
    record({ requestHeaders: [{ name: 'Cookie', value: `sid=1; auth=${ACCOUNT}` }] }),
    tokens,
  );
  assert.equal(inCookie.matches[0].where, 'cookie');
  assert.equal(inCookie.matches[0].name, 'auth');
});

test('чужой токен помечается как неизвестный', () => {
  const tokens = extractTokens(storage);
  const analysis = analyzeRequest(
    record({ requestHeaders: [{ name: 'X-Auth-Token', value: 'gAAAAABmStaleTokenFromClosure00000000' }] }),
    tokens,
  );
  assert.equal(analysis.matches.length, 0);
  assert.equal(analysis.unknown.length, 1);
  assert.equal(analysis.unknown[0].name, 'X-Auth-Token');
});

test('обычные заголовки не считаются неизвестными токенами', () => {
  const analysis = analyzeRequest(
    record({ requestHeaders: [{ name: 'User-Agent', value: 'Mozilla/5.0 (X11; Linux x86_64) Chrome' }] }),
    extractTokens(storage),
  );
  assert.equal(analysis.unknown.length, 0);
});

test('выданный сервером токен виден отдельно', () => {
  const tokens = extractTokens(storage);
  const analysis = analyzeRequest(
    record({ responseHeaders: [{ name: 'X-Subject-Token', value: PROJECT }] }),
    tokens,
  );
  assert.equal(analysis.issued.length, 1);
  assert.equal(analysis.issued[0].label, 'PROJECT·1a2b3c');
  assert.equal(analysis.matches.length, 0);
});

test('вложенное значение не даёт двойного совпадения', () => {
  const short = 'abcdefghijklmnopqrstuvwxyz012345';
  const long = `${short}TAIL9876543210`;
  const tokens = extractTokens([
    { area: 'localStorage', key: 'account_token', value: short },
    { area: 'localStorage', key: 'project_token', value: long },
  ]);
  const analysis = analyzeRequest(record({ requestHeaders: [{ name: 'X-Auth-Token', value: long }] }), tokens);
  assert.deepEqual(analysis.labels, ['PROJECT']);
});

test('правила: ожидание конкретного ярлыка', () => {
  const tokens = extractTokens(storage);
  const rules = [{ enabled: true, method: 'ANY', url: '/v1/cloud/projects', expect: 'PROJECT' }];

  const good = record({ requestHeaders: [{ name: 'X-Auth-Token', value: PROJECT }] });
  assert.equal(evaluateRules(good, analyzeRequest(good, tokens), rules).status, 'pass');

  const bad = record({ requestHeaders: [{ name: 'X-Auth-Token', value: ACCOUNT }] });
  const verdict = evaluateRules(bad, analyzeRequest(bad, tokens), rules);
  assert.equal(verdict.status, 'fail');
  assert.match(verdict.message, /Ожидался PROJECT/);
});

test('правила: ANY, NONE и regex в URL', () => {
  const tokens = extractTokens(storage);
  const empty = record({ url: 'https://selectel.ru/static/logo.svg' });
  const emptyAnalysis = analyzeRequest(empty, tokens);

  assert.equal(evaluateRules(empty, emptyAnalysis, [{ enabled: true, url: '/static/', expect: EXPECT_NONE }]).status, 'pass');
  assert.equal(evaluateRules(empty, emptyAnalysis, [{ enabled: true, url: '/static/', expect: EXPECT_ANY }]).status, 'fail');

  const withToken = record({ requestHeaders: [{ name: 'X-Auth-Token', value: ACCOUNT }] });
  const rules = [{ enabled: true, url: '/\\/v\\d+\\/cloud/i', expect: EXPECT_ANY }];
  assert.equal(evaluateRules(withToken, analyzeRequest(withToken, tokens), rules).status, 'pass');
});

test('правила: выключенное и неподходящее по методу пропускается', () => {
  const tokens = extractTokens(storage);
  const req = record({ requestHeaders: [{ name: 'X-Auth-Token', value: ACCOUNT }] });
  const analysis = analyzeRequest(req, tokens);
  assert.equal(evaluateRules(req, analysis, [{ enabled: false, url: '', expect: EXPECT_NONE }]).status, null);
  assert.equal(evaluateRules(req, analysis, [{ enabled: true, method: 'POST', url: '', expect: EXPECT_NONE }]).status, null);
});

test('маскирование и заготовка правила', () => {
  assert.equal(maskToken(ACCOUNT), 'gAAAAABm…cdef');
  assert.equal(maskToken(ACCOUNT, true), ACCOUNT);
  const rule = ruleFromRecord(record(), 'PROJECT');
  assert.equal(rule.url, '/v1/cloud/projects');
  assert.equal(rule.expect, 'PROJECT');
  assert.equal(shortUrl('https://api.selectel.ru/v1/cloud/projects?a=1'), '/v1/cloud/projects?a=1');
});
