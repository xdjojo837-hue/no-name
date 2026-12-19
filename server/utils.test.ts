import test from 'node:test';
import assert from 'node:assert/strict';
import { getJwtExpMs, parseModelJson, resolveEffectiveDocMime } from './utils';

test('resolveEffectiveDocMime accepts valid MIME and safe extension fallback only', () => {
  assert.equal(resolveEffectiveDocMime('notes.pdf', 'application/pdf'), 'application/pdf');
  assert.equal(resolveEffectiveDocMime('notes.pdf', 'application/pdf; charset=utf-8'), 'application/pdf');
  assert.equal(
    resolveEffectiveDocMime('syllabus.docx', ''),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  assert.equal(
    resolveEffectiveDocMime('worksheet.xlsx', 'application/octet-stream'),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  assert.equal(resolveEffectiveDocMime('summary.TXT', 'application/octet-stream'), 'text/plain');
  assert.equal(resolveEffectiveDocMime('malware.exe', 'application/octet-stream'), null);
  assert.equal(resolveEffectiveDocMime('script.html', 'text/html'), null);
  assert.equal(resolveEffectiveDocMime('fake.pdf', 'application/x-msdownload'), null);
});

test('parseModelJson strips optional markdown code fences and never throws', () => {
  assert.deepEqual(parseModelJson<{ a: number }>('{"a": 1}'), { ok: true, value: { a: 1 } });
  assert.deepEqual(parseModelJson<Array<{ speaker: string }>>('```json\n[{"speaker":"Alex"}]\n```'), {
    ok: true,
    value: [{ speaker: 'Alex' }],
  });
  assert.deepEqual(parseModelJson('```\n{"ok":true}\n```'), { ok: true, value: { ok: true } });
  assert.deepEqual(parseModelJson(''), { ok: false });
  assert.deepEqual(parseModelJson('not valid json {'), { ok: false });
  assert.deepEqual(parseModelJson(null), { ok: false });
});

test('getJwtExpMs extracts exp claim in milliseconds for cache capping', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ exp: 1_800_000_000 })).toString('base64url');
  assert.equal(getJwtExpMs(`${header}.${payload}.sig`), 1_800_000_000_000);

  const noExpPayload = Buffer.from(JSON.stringify({ sub: 'abc' })).toString('base64url');
  assert.equal(getJwtExpMs(`${header}.${noExpPayload}.sig`), null);
  assert.equal(getJwtExpMs('not-a-jwt'), null);
  assert.equal(getJwtExpMs('a.!!!.c'), null);
});
