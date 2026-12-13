const actions = new Set(['create', 'pair', 'publish', 'read', 'revoke']);
const codePattern = /^[a-f0-9]{24}$/;
const tokenPattern = /^[a-f0-9]{64}$/;
const codeLifetime = 10 * 60 * 1000;
const maxPayload = 48000;

function reply(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  });
}

function validSnapshot(data) {
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return data && typeof data.label === 'string' && data.label.length <= 40 &&
    Number.isInteger(data.year) && data.year >= 1 && data.year <= 6 &&
    date(data.today) && count(data.quizzesRequired) &&
    count(data.monthlyPlayed) && count(data.monthlyTotal) &&
    Number.isSafeInteger(data.capturedAt) &&
    Array.isArray(data.days) && data.days.length <= 366 &&
    data.days.every(day => Array.isArray(day) && day.length === 5 &&
      date(day[0]) && count(day[1]) && count(day[2]) && count(day[3]) && typeof day[4] === 'boolean');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/paut/')) return env.ASSETS.fetch(request);
    const action = url.pathname.slice('/api/paut/'.length);
    if (!actions.has(action)) return reply({ error: 'Laluan tidak dijumpai.' }, 404);
    if (request.method !== 'POST') return reply({ error: 'Kaedah tidak disokong.' }, 405);
    if (request.headers.get('Origin') !== url.origin ||
        !request.headers.get('Content-Type')?.startsWith('application/json')) {
      return reply({ error: 'Permintaan tidak dibenarkan.' }, 403);
    }
    const reader = request.body?.getReader();
    if (!reader) return reply({ error: 'Tiada data dihantar.' }, 400);
    const decoder = new TextDecoder();
    let size = 0;
    let raw = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxPayload) {
        await reader.cancel();
        return reply({ error: 'Data terlalu besar.' }, 413);
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    let data;
    try { data = JSON.parse(raw); } catch { return reply({ error: 'Data tidak sah.' }, 400); }
    if (typeof data?.code !== 'string' || !codePattern.test(data.code) ||
        typeof data.token !== 'string' || !tokenPattern.test(data.token)) {
      return reply({ error: 'Kod pautan tidak sah.' }, 400);
    }
    const { token, snapshot } = data;
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))),
      byte => byte.toString(16).padStart(2, '0')).join('');
    let summary;
    if (action === 'create' || action === 'publish') {
      if (!validSnapshot(snapshot)) return reply({ error: 'Ringkasan aktiviti tidak sah.' }, 400);
      const { label, year, today, quizzesRequired, monthlyPlayed, monthlyTotal, capturedAt, days } = snapshot;
      summary = { label, year, today, quizzesRequired, monthlyPlayed, monthlyTotal, capturedAt, days };
    }
    return env.PAUTAN.get(env.PAUTAN.idFromName(data.code)).fetch('https://pair.internal/', {
      method: 'POST',
      body: JSON.stringify({ action, hash, summary })
    });
  }
};

export class FamilyPair {
  constructor(ctx) {
    this.storage = ctx.storage;
  }

  async fetch(request) {
    const { action, hash, summary } = await request.json();
    const now = Date.now();
    return this.storage.transaction(async storage => {
      const record = await storage.get('pair');
      if (action === 'create' && !record) {
        const expires = now + codeLifetime;
        await storage.put('pair', { owner: hash, parent: null, expires, summary, updated: now });
        await storage.setAlarm(expires);
        return reply({ expires });
      }
      if (!record || record.revoked) return reply({ error: 'Pautan tiada atau sudah diputuskan.' }, 404);

      if (action === 'pair') {
        if (record.parent === hash) return reply({ paired: true });
        if (record.parent || record.expires <= now || record.owner === hash) {
          return reply({ error: 'Kod sudah digunakan atau tamat tempoh.' }, 409);
        }
        record.parent = hash;
        await storage.put('pair', record);
        await storage.deleteAlarm();
        return reply({ paired: true });
      }

      if (action === 'read') {
        if (record.parent !== hash) return reply({ error: 'Akses tidak dibenarkan.' }, 403);
        return reply({ snapshot: record.summary, updated: record.updated });
      }

      if (record.owner !== hash) return reply({ error: 'Akses tidak dibenarkan.' }, 403);
      if (action === 'revoke') {
        await storage.put('pair', { revoked: true });
        await storage.setAlarm(now + codeLifetime);
        return reply({ revoked: true });
      }
      if (action === 'create') return reply({ expires: record.expires, paired: !!record.parent });
      if (!record.parent && record.expires <= now) return reply({ error: 'Kod sudah tamat tempoh.' }, 410);
      if (record.summary.capturedAt <= summary.capturedAt) {
        record.summary = summary;
        record.updated = now;
        await storage.put('pair', record);
      }
      return reply({ paired: !!record.parent, updated: record.updated });
    });
  }

  async alarm() {
    await this.storage.transaction(async storage => {
      const record = await storage.get('pair');
      if (record && (record.revoked || (!record.parent && record.expires <= Date.now()))) {
        await storage.delete('pair');
      }
    });
  }
}
