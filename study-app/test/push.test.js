import test from 'node:test';
import assert from 'node:assert/strict';
import { authorization, validEndpoint, describe } from '../src/push.js';

test('the push signature verifies and names the right service', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const h = await authorization({ pub, jwk: await crypto.subtle.exportKey('jwk', pair.privateKey) }, 'https://fcm.googleapis.com/fcm/send/x', 'https://app.example', 1e12);
  const [, a, b, c, k] = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  assert.equal(k, pub);
  assert.deepEqual(JSON.parse(Buffer.from(b, 'base64url')), { aud: 'https://fcm.googleapis.com', exp: 1e9 + 43200, sub: 'https://app.example' });
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, Buffer.from(c, 'base64url'), Buffer.from(a + '.' + b)));
});
test('only real push services are accepted', () => {
  assert.ok(validEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  for (const u of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com:8443/x', 'nope']) assert.ok(!validEndpoint(u), u);
});
test('who hears about what', () => {
  const mom = { role: 'parent', name: 'ماما' }, girl = { role: 'student', name: 'نور' };
  assert.equal(describe('task', { subject: 'العلوم' }, mom, 1).text, 'مهمة جديدة: العلوم');
  assert.equal(describe('page', { subject: 'العلوم' }, girl, 1).text, 'نور لخصت صفحة تذاكروها مع بعض: العلوم');
  assert.equal(describe('attempt', { kind: 'practice' }, girl, 1), null);
  assert.equal(describe('attempt', { kind: 'exam', title: 'ا' }, girl, 1).tab, 'exams');
  assert.equal(describe('settings', {}, mom, 1), null);
  assert.equal(describe('done', {}, girl, 1), null);
});
