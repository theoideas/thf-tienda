// SEO v6: ningún título supera 60 caracteres ni ninguna descripción 156, en BD ni en el HTML servido.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeEnv } from '../dev/server.mjs';
import { DB } from '../src/lib/db.js';
import { digitalSeoDesc, fitDesc, fitTitle, productSeoDesc, productSeoTitle } from '../src/lib/seo.js';
import * as INT from '../src/lib/integrations.js';

const worker = (await import('../src/index.js')).default;
const env = await makeEnv();
const O = 'http://localhost';
const call = (path, init = {}) => worker.fetch(new Request(O + path, init), env, { waitUntil() {} });
const form = (path, data, cookie) => call(path, { method: 'POST', body: new URLSearchParams(data), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: O, ...(cookie ? { Cookie: cookie } : {}) } });
const db = new DB(env.DB);
await form('/setup', { token: env.SETUP_TOKEN, name: 'Ana Admin', email: 'ana@thf.test', password: 'una-clave-muy-larga-1', password2: 'una-clave-muy-larga-1' });

const metaOf = (html) => ({
  title: (html.match(/<title>([^<]*)<\/title>/) || [])[1] || '',
  desc: (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '',
});
const page = async (path) => {
  const r = await call(path);
  assert.equal(r.status, 200, `${path} respondió ${r.status}`);
  return metaOf(await r.text());
};

test('los generadores respetan los límites incluso con nombres larguísimos', () => {
  const p = { name: 'Pulsera para combinar · Ecos de Pampatar', type: 'Pulsera para capas', detail: 'Pulsera para combinar con el set Ecos de Pampatar', story: 'Pulsera que acompaña al set Ecos de Pampatar en el look para combinar del catálogo.' };
  assert.ok(productSeoTitle(p).length <= 60, productSeoTitle(p));
  assert.ok(productSeoTitle(p).length >= 20);
  const d = productSeoDesc(p);
  assert.ok(d.length <= 156 && d.length >= 100, `${d.length}: ${d}`);
  assert.ok(fitTitle('x '.repeat(60)).length <= 60);
  assert.ok(fitDesc('una frase '.repeat(40)).length <= 156);
  const g = digitalSeoDesc({ subtitle: 'Guía breve', description: 'Una descripción bastante larga para probar el recorte por frases completas y palabras, sin cortar a la mitad. Segunda frase de prueba para que el texto tenga contenido suficiente y se pueda componer.' });
  assert.ok(g.length <= 156 && g.length >= 70, `${g.length}: ${g}`);
});

test('la base queda con titles/descs dentro de límite y sin títulos de pieza duplicados', async () => {
  const checks = [
    ['products', 'SELECT COUNT(*) n FROM products WHERE length(seo_title)>60 OR length(seo_desc)>156 OR length(seo_title)=0 OR length(seo_desc)=0'],
    ['digital_products', 'SELECT COUNT(*) n FROM digital_products WHERE length(seo_title)>60 OR length(seo_desc)>156 OR length(seo_title)=0 OR length(seo_desc)=0'],
    ['collections (visibles con seo)', "SELECT COUNT(*) n FROM collections WHERE visible=1 AND seo_title<>'' AND (length(seo_title)>60 OR length(seo_desc)>156)"],
    ['pages', "SELECT COUNT(*) n FROM pages WHERE seo_title<>'' AND (length(seo_title)>60 OR length(seo_desc)>156)"],
  ];
  for (const [tbl, sql] of checks) assert.equal(await db.n(sql), 0, tbl);
  assert.equal(await db.n('SELECT COUNT(*) n FROM (SELECT seo_title FROM products GROUP BY seo_title HAVING COUNT(*)>1)'), 0, 'títulos de pieza duplicados');
});

test('el sitemap no trae lastmod (tampoco changefreq ni priority)', async () => {
  const r = await call('/sitemap.xml');
  assert.equal(r.status, 200);
  const xml = await r.text();
  assert.ok(!xml.includes('<lastmod'), 'el sitemap trae <lastmod>');
  assert.ok(!xml.includes('<changefreq') && !xml.includes('<priority'));
  assert.ok((xml.match(/<loc>/g) || []).length >= 89, 'faltan URLs en el sitemap');
});

test('URLs alternativas de fuera van 301 a la limpia (GSC: inválida, tilde y parámetros basura)', async () => {
  const cases = [
    ['/cat%C3%A1logo', '/catalogo'],
    ['/catalogo%3Fq%3D', '/catalogo'],
    ['/?srsltid=AfmBO_test', '/'],
    ['/?&param=step=1', '/'],
    ['/?srsltid=x&ref=ROS17', '/?ref=ROS17'],
  ];
  for (const [path, loc] of cases) {
    const r = await call(path, { redirect: 'manual' });
    assert.equal(r.status, 301, `${path} respondió ${r.status}`);
    assert.equal(r.headers.get('location'), loc, `${path} → ${r.headers.get('location')}`);
  }
  // Lo legítimo no se redirige: la búsqueda del catálogo y la atribución de embajadora
  for (const path of ['/catalogo?q=ocaso', '/?ref=ROS17', '/pieza/ocaso']) {
    const r = await call(path, { redirect: 'manual' });
    assert.equal(r.status, 200, `${path} respondió ${r.status}`);
  }
});

test('GTM: el ID se valida, llega al navegador y la CSP abre su dominio', async () => {
  assert.equal(INT.cleanId('gtm', 'gtm-wlsx8l84'), 'GTM-WLSX8L84');
  assert.throws(() => INT.cleanId('gtm', 'GTM-'), /formato/);
  assert.deepEqual(INT.publicTags({ 'integrations.gtm_id': 'GTM-WLSX8L84', 'integrations.ga4_id': '' }), { gtm: 'GTM-WLSX8L84' });
  const x = INT.cspExtra({ gtm: 'GTM-WLSX8L84' });
  assert.ok(x.script.includes('https://www.googletagmanager.com'));
  assert.ok(x.frame.includes('https://www.googletagmanager.com'));
  await db.setSetting('integrations.gtm_id', 'GTM-WLSX8L84', null, 'prueba gtm');
  const r = await call('/catalogo');
  assert.equal(r.status, 200);
  assert.ok((r.headers.get('content-security-policy') || '').includes('https://www.googletagmanager.com'));
  const h = await r.text();
  assert.ok(h.includes('"gtm":"GTM-WLSX8L84"'), 'el ID no llegó en thf-data');
  assert.ok(h.includes('https://www.googletagmanager.com/ns.html?id=GTM-WLSX8L84'), 'falta el noscript de GTM tras <body>');
});

test('el HTML servido respeta los límites en los tipos de página críticos', async () => {
  for (const path of ['/', '/catalogo', '/programas', '/joyeria-personalizada', '/coleccion/alisios-de-margarita', '/coleccion/venezuela-sigue-latiendo', '/pieza/ocaso', '/pieza/ecos-de-pampatar-pulsera-para-combinar', '/guias', '/guias/guia-de-piedras', '/guias/como-revender-la-caja']) {
    const m = await page(path);
    assert.ok(m.title.length > 0 && m.title.length <= 60, `${path} título (${m.title.length}): ${m.title}`);
    assert.ok(m.desc.length >= 70 && m.desc.length <= 156, `${path} descripción (${m.desc.length}): ${m.desc}`);
  }
});
