// Susun daftar teks bawaan (kata, frasa, dialog, tata bahasa) yang direkam suaranya oleh Worker.
// Jalankan ulang setelah data.js atau index.html berubah: node scripts/build-texts.mjs
import fs from 'node:fs';
import vm from 'node:vm';
const ROOT = new URL('../../', import.meta.url).pathname;
const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(ROOT + 'data.js', 'utf8'), ctx);
const D = ctx.window.AMIYAH;
const sayText = a => String(a).replace(/\s*\/\s*/g, '، ').replace(/\.\.\./g, '').replace(/[←]/g, '، ');
const html = fs.readFileSync(ROOT + 'index.html', 'utf8');
const strip = h => h.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').trim();
const cat = id => (D.cats.find(c => c.id === id) || { w: [] }).w.map(w => w[1]);
const first = ['sapaan', 'angka', 'ganti', 'tanya'];
const list = [
  ...cat('sapaan'),
  ...D.frasa.flatMap(f => f.p.map(p => p[0])),
  ...first.slice(1).flatMap(cat),
  ...D.dialog.flatMap(d => d.l.map(l => l[1])),
  ...D.cats.filter(c => !first.includes(c.id)).flatMap(c => c.w.map(w => w[1])),
  ...[...html.matchAll(/<(td|span) class="ar"[^>]*>([\s\S]*?)<\/\1>/g)].map(m => strip(m[2]))
];
const texts = [...new Set(list.map(sayText).map(s => s.trim().slice(0, 300)).filter(Boolean))];
fs.writeFileSync(new URL('../src/texts.json', import.meta.url), JSON.stringify(texts));
console.log('texts.json:', texts.length, 'teks');
