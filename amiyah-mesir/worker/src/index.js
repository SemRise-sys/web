/* Jembatan AI untuk situs Belajar Amiyah Mesir.
   - POST /translate  {q}            -> terjemahan Amiyah Mesir (JSON)
   - POST /examples   {a,l,i}        -> contoh kalimat (JSON)
   - POST /photo      {image,mime}   -> kenali foto (JSON)
   - GET  /tts?t=...                 -> suara WAV, disimpan di KV supaya tiap teks hanya dibuat sekali
   - GET  /health                    -> status
   Kunci Gemini disimpan sebagai secret GEMINI_API_KEY, tidak pernah dikirim ke browser. */

import TEXTS from './texts.json';
const G = 'https://generativelanguage.googleapis.com/v1beta/models/';
const FR = 'Tulisan latin memakai gaya Franco Mesir: 2 = hamzah (termasuk ق yang dibaca hamzah), 3 = ع, 7 = ح, kh = خ, gh = غ, sh = ش, g = ج, vokal panjang ditulis ganda (aa, ee, ii, oo, uu), vokal pendek e dan o seperti ucapan Kairo. Hamzah di awal kata tidak ditulis (ana, akl, eeh), ق yang dibaca hamzah ditulis 2 (2ahwa, 2awi). Contoh benar: أنا جعان قوي = ana ga3aan 2awi; عايز أروح = 3aayez aroo7; إزيك = ezzayyak; حاجة = 7aaga; فيه أكل إيه = fiih akl eeh. Periksa setiap huruf: ع selalu 3, ح selalu 7, خ selalu kh.';

const PROMPT = {
  translate: q => `Kamu guru bahasa Arab Amiyah Mesir (dialek Kairo) untuk penutur Bahasa Indonesia.
Masukan dari murid: """${q}"""
Jika masukan berbahasa Indonesia (kata atau kalimat), terjemahkan ke Amiyah Mesir sehari-hari yang alami, BUKAN Fusha. Jika masukan berupa bahasa Arab atau tulisan latin Arab, jelaskan artinya dalam Bahasa Indonesia dan beri bentuk Amiyah-nya.
${FR}
Jika bentuknya berbeda untuk lawan bicara laki-laki dan perempuan, tulis keduanya dipisah " / ".
Balas JSON dengan kunci persis: {"arab":"tulisan Arab Amiyah","latin":"tulisan latin","indo":"arti dalam Bahasa Indonesia","emoji":"satu emoji yang menggambarkan, atau kosong","catatan":"catatan singkat Bahasa Indonesia: bentuk laki-laki/perempuan/jamak, beda dengan Fusha, kapan dipakai","contoh":[{"arab":"...","latin":"...","indo":"..."},{"arab":"...","latin":"...","indo":"..."}]}`,
  examples: (a, l, i) => `Kamu guru Amiyah Mesir (dialek Kairo) untuk orang Indonesia. Buat 3 contoh kalimat sehari-hari yang alami (bukan Fusha) memakai kata "${a}" (${l}) yang berarti "${i}". ${FR}
Balas JSON dengan kunci persis: {"contoh":[{"arab":"...","latin":"...","indo":"..."}],"tips":"satu tips singkat Bahasa Indonesia tentang pemakaian kata ini"}`,
  photo: () => `Kamu guru bahasa Arab Amiyah Mesir (dialek Kairo) untuk penutur Bahasa Indonesia. Lihat foto ini.
1) Sebutkan benda atau hal utama yang terlihat (maksimal 6, yang paling menonjol dulu). Untuk masing-masing beri nama dalam Amiyah Mesir sehari-hari, BUKAN Fusha.
2) Jika ada tulisan Arab di foto (papan, menu, kemasan), salin dan terjemahkan. Jika tidak ada, kosongkan daftar "teks".
3) Buat satu kalimat sederhana Amiyah tentang foto ini.
${FR}
Balas JSON dengan kunci persis: {"ringkas":"satu kalimat Bahasa Indonesia tentang isi foto","benda":[{"indo":"nama Indonesia","arab":"tulisan Arab Amiyah","latin":"tulisan latin","emoji":"satu emoji atau kosong","catatan":"jamak / bentuk lain, singkat"}],"teks":[{"asli":"tulisan Arab di foto","latin":"cara baca","indo":"arti"}],"kalimat":{"arab":"...","latin":"...","indo":"..."}}`
};

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const okOrigin = allowed.includes(origin);
    const cors = okOrigin ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {};
    const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors, ...extra } });

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: okOrigin ? 204 : 403, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
    }
    if (url.pathname === '/health') return json({ ok: true, ai: !!env.GEMINI_API_KEY, ready: (env.AUDIO && await env.AUDIO.get('ready', 'json')) || [] }, 200, { 'Cache-Control': 'public, max-age=300' });
    if (!okOrigin) return json({ code: 'origin', message: 'Origin tidak diizinkan' }, 403);
    if (!env.GEMINI_API_KEY) return json({ code: 'setup', message: 'Kunci Gemini belum dipasang' }, 503);

    const ip = req.headers.get('CF-Connecting-IP') || 'anon';
    try {
      if (url.pathname === '/tts' && req.method === 'GET') {
        const t = (url.searchParams.get('t') || '').trim().slice(0, 300);
        if (!t) return json({ code: 'bad', message: 'Teks kosong' }, 400);
        const id = await audioId(t, env);
        const got = env.AUDIO && await env.AUDIO.get(id, 'arrayBuffer');
        const head = { 'Content-Type': 'audio/wav', 'Cache-Control': 'public, max-age=31536000, immutable', ...cors };
        if (got) return new Response(got, { headers: { ...head, 'X-Cache': 'kv' } });
        if (env.TTS_LIVE !== '1') return json({ code: 'not_ready', message: 'Suara belum direkam' }, 404);
        if (env.TTS_LIMIT) { const { success } = await env.TTS_LIMIT.limit({ key: ip }); if (!success) return json({ code: 'rate_limited' }, 429); }
        const bytes = await makeAudio(t, env);
        ctx.waitUntil(env.AUDIO.put(id, bytes).catch(() => {}));
        return new Response(bytes, { headers: { ...head, 'X-Cache': 'new' } });
      }
      if (url.pathname === '/fill' && env.DEBUG === '1') return json(await fill(env, Number(url.searchParams.get('n')) || 1));
      if (url.pathname === '/voices' && req.method === 'GET' && env.DEBUG === '1') {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/voices?pageSize=200&' + new URLSearchParams({ language_code: url.searchParams.get('lang') || 'ar' }), { headers: { 'x-goog-api-key': env.GEMINI_API_KEY } });
        return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json', ...cors } });
      }
      if (req.method !== 'POST') return json({ code: 'bad', message: 'Metode tidak dikenal' }, 405);
      if (env.AI_LIMIT) { const { success } = await env.AI_LIMIT.limit({ key: ip }); if (!success) return json({ code: 'rate_limited', message: 'Terlalu banyak permintaan' }, 429); }
      const body = await req.json().catch(() => ({}));

      if (url.pathname === '/translate') {
        const q = String(body.q || '').trim().slice(0, 300);
        if (!q) return json({ code: 'bad', message: 'Masukan kosong' }, 400);
        const key = 't:' + await sha(q.toLowerCase());
        const hit = env.AUDIO && await env.AUDIO.get(key, 'json');
        if (hit) return json(hit);
        if (env.DEBUG === '1' && body._model) return json(await gen(env, [{ text: PROMPT.translate(q) }], body._model));
        const v = await gen(env, [{ text: PROMPT.translate(q) }]);
        if (env.AUDIO) ctx.waitUntil(env.AUDIO.put(key, JSON.stringify(v), { expirationTtl: 2592000 }).catch(() => {}));
        return json(v);
      }
      if (url.pathname === '/examples') {
        const a = String(body.a || '').slice(0, 120), l = String(body.l || '').slice(0, 120), i = String(body.i || '').slice(0, 120);
        if (!a) return json({ code: 'bad', message: 'Kata kosong' }, 400);
        return json(await gen(env, [{ text: PROMPT.examples(a, l, i) }]));
      }
      if (url.pathname === '/photo') {
        const image = String(body.image || ''), mime = /^image\/(jpeg|png|webp)$/.test(body.mime) ? body.mime : 'image/jpeg';
        if (!image || image.length > 2_800_000) return json({ code: 'bad', message: 'Foto kosong atau terlalu besar' }, 400);
        if (env.DEBUG === '1' && body._model) return json(await gen(env, [{ inline_data: { mime_type: mime, data: image } }, { text: PROMPT.photo() }], body._model));
        return json(await gen(env, [{ inline_data: { mime_type: mime, data: image } }, { text: PROMPT.photo() }]));
      }
      return json({ code: 'bad', message: 'Alamat tidak dikenal' }, 404);
    } catch (e) {
      const code = e.code || 'api';
      return json({ code, message: e.message || 'Gagal', quota: e.quota }, code === 'quota' || code === 'busy' ? 429 : 502);
    }
  },
  /* Jadwal: rekam suara kata/frasa bawaan sedikit demi sedikit sesuai kuota harian gratis. */
  async scheduled(event, env, ctx) {
    ctx.waitUntil(fill(env, Number(env.FILL_PER_RUN) || 2).catch(() => {}));
  }
};

async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

/* Panggil model teks berurutan; kalau kuota satu model habis, pindah ke model berikutnya. */
async function gen(env, parts, only) {
  const models = only ? [only] : (env.TEXT_MODELS || 'gemini-3.8-flash').split(',').map(s => s.trim()).filter(Boolean);
  let last = null, quota = 0;
  for (const m of models) {
    const cfg = { responseMimeType: 'application/json', temperature: 0.4 };
    if (env.THINKING) cfg.thinkingConfig = { thinkingLevel: env.THINKING };
    const call = c => fetch(G + m + ':generateContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: c }),
      signal: AbortSignal.timeout(Number(env.MODEL_TIMEOUT_MS) || 30000)
    }).catch(() => ({ ok: false, status: 504, text: async () => 'waktu habis' }));
    let r = await call(cfg);
    if (r.status === 400 && cfg.thinkingConfig) { const { thinkingConfig, ...rest } = cfg; r = await call(rest); }
    if (r.status === 429) { quota++; last = 'quota ' + m; continue; }
    if (!r.ok) { last = m + ' ' + r.status + ' ' + (await r.text()).slice(0, 200); continue; }
    const d = await r.json();
    const text = (d.candidates?.[0]?.content?.parts || []).filter(p => !p.thought && p.text).map(p => p.text).join('');
    const v = parseJSON(text);
    if (v) { v._m = m; return v; }
    last = m + ' jawaban bukan JSON';
  }
  const err = new Error(quota === models.length ? 'Kuota AI gratis habis' : 'AI gagal: ' + last);
  err.code = quota === models.length ? 'quota' : 'api';
  throw err;
}
function parseJSON(t) {
  try { return JSON.parse(t); } catch (e) {}
  const m = String(t).match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (e) {} }
  return null;
}

/* Suara */
const audioId = (text, env) => sha([env.TTS_MODEL || 'gemini-3.8-flash-lite-tts', env.TTS_VOICE || 'Kore', env.TTS_STYLE || '', text].join('|'));

async function makeAudio(text, env) {
  const voice = env.TTS_VOICE || 'Kore';
  const models = (env.TTS_MODELS || env.TTS_MODEL || 'gemini-3.8-flash-lite-tts').split(',').map(x => x.trim()).filter(Boolean);
  const part = { text };
  if (env.TTS_STYLE) part.speech_metadata = { style: env.TTS_STYLE };
  const body = JSON.stringify({ contents: [{ role: 'user', parts: [part] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { voice } } } });
  let last = { code: 'api', message: 'Tidak ada model suara' };
  for (const m of models) {
    const r = await fetch(G + m + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY }, body, signal: AbortSignal.timeout(45000) })
      .catch(() => ({ ok: false, status: 504, json: async () => ({}) }));
    if (r.status === 429) {
      const e = await r.json().catch(() => ({}));
      const q = ((e.error?.details || []).find(d => /QuotaFailure/.test(d['@type'])) || {}).violations?.[0] || {};
      last = { code: /PerDay/i.test(q.quotaId || '') ? 'quota' : 'busy', message: 'Kuota suara ' + m, quota: (q.quotaId || '') + ' ' + (q.quotaValue || '') };
      continue;
    }
    if (!r.ok) { last = { code: 'api', message: m + ' ' + r.status }; continue; }
    const d = await r.json();
    const p = (d.candidates?.[0]?.content?.parts || []).find(x => x.inlineData || x.inline_data);
    const inl = p && (p.inlineData || p.inline_data);
    if (!inl) { last = { code: 'api', message: m + ' tanpa audio' }; continue; }
    let bytes = Uint8Array.from(atob(inl.data), c => c.charCodeAt(0));
    const mt = String(inl.mimeType || inl.mime_type || '');
    if (!/wav/i.test(mt) && !(bytes[0] === 0x52 && bytes[1] === 0x49)) bytes = wav(bytes, Number((mt.match(/rate=(\d+)/) || [])[1]) || 24000);
    return bytes;
  }
  throw Object.assign(new Error(last.message), last);
}

/* Lanjutkan rekaman dari posisi terakhir; berhenti saat kuota habis. */
async function fill(env, n) {
  if (!env.AUDIO || !env.GEMINI_API_KEY) return { skip: true };
  const st = (await env.AUDIO.get('fill', 'json')) || { i: 0 };
  const ready = (await env.AUDIO.get('ready', 'json')) || [];
  const have = new Set(ready);
  let made = 0, checked = 0, stop = null;
  while (st.i < TEXTS.length && made < n && checked < 60) {
    const t = TEXTS[st.i];
    if (have.has(t)) { st.i++; continue; }
    const id = await audioId(t, env);
    checked++;
    if (await env.AUDIO.get(id, 'arrayBuffer')) { ready.push(t); have.add(t); st.i++; continue; }
    try { await env.AUDIO.put(id, await makeAudio(t, env)); ready.push(t); have.add(t); st.i++; made++; }
    catch (e) { stop = e.code + ' ' + (e.quota || e.message); break; }
  }
  st.at = new Date().toISOString(); st.stop = stop;
  await env.AUDIO.put('fill', JSON.stringify(st));
  await env.AUDIO.put('ready', JSON.stringify(ready));
  return { i: st.i, total: TEXTS.length, ready: ready.length, made, stop };
}

function wav(pcm, rate) {
  const h = new ArrayBuffer(44), v = new DataView(h), w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + pcm.length, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length); out.set(new Uint8Array(h), 0); out.set(pcm, 44); return out;
}
