import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEntry, pushLog, filterLogs, formatLogs, LOGS_MAX } from '../src/lib/logs.js';

test('journal : entrées bornées, liste plafonnée', () => {
  const e = makeEntry({ level: 'nope', cat: '__proto__', msg: 'x'.repeat(900), details: ['a', 'b'], platform: 'whatsapp', ts: 5 });
  assert.equal(e.level, 'info');
  assert.equal(e.cat, 'system');
  assert.equal(e.msg.length, 500);
  assert.equal(e.details, 'a\nb');
  assert.equal(makeEntry({ details: { a: 1 } }).details, '{"a":1}');
  let list = [];
  for (let i = 0; i < LOGS_MAX + 5; i++) list = pushLog(list, makeEntry({ msg: String(i) }));
  assert.equal(list.length, LOGS_MAX);
  assert.equal(list[0].msg, '5');
});

test('journal : filtres et texte exporté', () => {
  const list = [
    makeEntry({ level: 'info', cat: 'post', msg: 'ok', platform: 'x', ts: 0 }),
    makeEntry({ level: 'error', cat: 'post', msg: 'ko', platform: 'whatsapp', details: '1 s  étape', ts: 0 }),
    makeEntry({ level: 'warn', cat: 'schedule', msg: 'pause', ts: 0 }),
  ];
  assert.deepEqual(filterLogs(list, 'errors').map((e) => e.msg), ['ko', 'pause']);
  assert.deepEqual(filterLogs(list, 'post').map((e) => e.msg), ['ok', 'ko']);
  assert.deepEqual(filterLogs(list, 'all', 'x').map((e) => e.msg), ['ok']);
  const txt = formatLogs(list, () => 'T');
  assert.equal(txt.split('\n')[1], 'T  ERROR  post/whatsapp  ko');
  assert.equal(txt.split('\n')[2], '    1 s  étape');
});
