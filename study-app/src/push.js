// Web Push without a payload: the push service only learns that something is new.
// The phone then asks this server for the text, so no message content passes through anyone else.
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const text = s => b64u(new TextEncoder().encode(s));
const EC = { name: 'ECDSA', namedCurve: 'P-256' };
const HOSTS = /^(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com|[a-z0-9.-]+\.push\.apple\.com)$/;

export function validEndpoint(url, testOrigin) {
  try {
    const u = new URL(url);
    return url.length < 1000 && ((u.protocol === 'https:' && !u.port && HOSTS.test(u.hostname)) || (!!testOrigin && u.origin === testOrigin));
  } catch { return false; }
}

// The server's signing key is made once and kept in the database, so there is nothing to set up.
export async function keys(db) {
  const read = () => db.prepare(`SELECT value FROM config WHERE key = 'push'`).first();
  let row = await read();
  if (!row) {
    const pair = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']);
    const value = JSON.stringify({ pub: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)), jwk: await crypto.subtle.exportKey('jwk', pair.privateKey) });
    await db.prepare(`INSERT INTO config VALUES ('push', ?) ON CONFLICT(key) DO NOTHING`).bind(value).run();
    row = await read();
  }
  return JSON.parse(row.value);
}

export async function authorization({ pub, jwk }, endpoint, subject, now = Date.now()) {
  const key = await crypto.subtle.importKey('jwk', jwk, EC, false, ['sign']);
  const body = text('{"typ":"JWT","alg":"ES256"}') + '.' + text(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }));
  return `vapid t=${body}.${b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(body)))}, k=${pub}`;
}

// where: {role} for everyone with that role, or {device} for one phone.
export async function notify(db, origin, where, notes) {
  if (!notes.length) return 0;
  const col = where.role ? 'd.role' : 'd.id';
  const { results } = await db.prepare(`SELECT s.endpoint, s.device FROM subs s JOIN devices d ON d.id = s.device WHERE ${col} = ?`).bind(where.role || where.device).all();
  if (!results.length) return 0;
  const devices = [...new Set(results.map(r => r.device))];
  await db.batch(devices.flatMap(d => notes.map(n => db.prepare(`INSERT INTO notices (device, text, tab, created) VALUES (?, ?, ?, ?)`).bind(d, n.text, n.tab, Date.now()))));
  const k = await keys(db);
  const sent = await Promise.all(results.map(async r => {
    try {
      const res = await fetch(r.endpoint, { method: 'POST', headers: { authorization: await authorization(k, r.endpoint, origin), ttl: '86400', urgency: 'high', 'content-length': '0' } });
      if (res.status === 404 || res.status === 410) await db.prepare(`DELETE FROM subs WHERE endpoint = ?`).bind(r.endpoint).run();
      if (!res.ok) console.error('push', res.status);
      return res.ok;
    } catch (e) { console.error('push', e?.message); return false; }
  }));
  return sent.filter(Boolean).length;
}

// What a newly saved item means to the other side; null when it is not worth a buzz.
export function describe(kind, d, me, count) {
  const s = d.subject ? ': ' + d.subject : '';
  if (me.role === 'parent') return {
    task: { text: count > 1 ? 'مهام جديدة في خطتك' : 'مهمة جديدة' + s, tab: 'today' },
    quiz: { text: 'امتحان جديد' + s, tab: 'today' },
    post: { text: `سؤال ليكي من ${me.name}${s}`, tab: 'talk' },
    reply: { text: d.mark === 'ok' ? `${me.name}: الحل صح` : `رد جديد من ${me.name}`, tab: 'talk' },
    grade: { text: 'امتحانك اتصحح', tab: 'talk' },
  }[kind] || null;
  if (kind === 'post') return { text: d.type === 'work' ? `حل واجب من ${me.name}${s}` : `${me.name} محتاجة مساعدة${s}`, tab: 'today' };
  if (kind === 'reply') return { text: `رد من ${me.name}`, tab: 'today' };
  if (kind === 'page') return { text: `${me.name} لخصت صفحة تذاكروها مع بعض${s}`, tab: 'today' };
  if (kind === 'attempt' && d.kind === 'exam') return { text: `${me.name} سلمت الامتحان: ${String(d.title || '').slice(0, 60)}`, tab: 'exams' };
  return null;
}
