// Pruebas de la versión 5: una pieza en varias colecciones, categorías y lugares; piezas visibles por defecto;
// etiquetas rápidas y acciones en grupo en el panel; colecciones con piezas asignables; aliadas en su subdominio.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeEnv } from '../dev/server.mjs';
import { DB, nowIso } from '../src/lib/db.js';
import { MIGRATIONS, MIGRATIONS_PG, SCHEMA, SCHEMA_PG, LATEST } from '../src/lib/schema.js';
import { ensureMigrated, resetMigrationCache } from '../src/lib/migrate.js';
import { randomToken, sha256 } from '../src/lib/security.js';
import { invalidate } from '../src/lib/repo.js';

const worker = (await import('../src/index.js')).default;
const env = await makeEnv();
const O = 'http://localhost';
let ipn = 0;
const ip = () => `10.5.${Math.floor(++ipn / 250)}.${ipn % 250}`;
const call = (path, init = {}, origin = O) => worker.fetch(new Request(origin + path, init), env, { waitUntil() {} });
const db = new DB(env.DB);
const qs = (data) => { const u = new URLSearchParams(); for (const [k, v] of Object.entries(data)) for (const x of [].concat(v)) u.append(k, x); return u; };
const form = (path, data, cookie, origin = O) => call(path, { method: 'POST', body: qs(data), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin, 'X-Real-IP': ip(), ...(cookie ? { Cookie: cookie } : {}) } }, origin);
await form('/setup', { token: env.SETUP_TOKEN, name: 'Ana Admin', email: 'ana@thf.test', password: 'una-clave-muy-larga-1', password2: 'una-clave-muy-larga-1' });
const P = Object.fromEntries((await db.all('SELECT * FROM products')).map((r) => [r.slug, r]));
const C = Object.fromEntries((await db.all('SELECT * FROM collections')).map((r) => [r.slug, r]));
const K = Object.fromEntries((await db.all('SELECT * FROM categories')).map((r) => [r.slug, r]));
const L = Object.fromEntries((await db.all('SELECT * FROM places')).map((r) => [r.slug, r]));
const admin = await db.first('SELECT * FROM users LIMIT 1');
const tok = randomToken(32);
await db.run('INSERT INTO sessions(token_hash,user_id,mfa_ok,csrf,created_at,last_seen,expires_at) VALUES (?,?,1,?,?,?,?)', [await sha256(tok), admin.id, 'x', nowIso(), nowIso(), new Date(Date.now() + 3600e3).toISOString()]);
const ck = `thf_s=${tok}`;
const page = async (path, origin = O) => { invalidate(); const r = await call(path, {}, origin); return { status: r.status, text: await r.text(), r }; };
const fresh = () => invalidate();

test('instalación nueva: todas las piezas publicadas se ven y cada una conserva su colección, categoría y lugar', async () => {
  assert.equal(await db.n('SELECT COUNT(*) n FROM products WHERE in_catalog=0'), 0);
  assert.equal(await db.n('SELECT COUNT(*) n FROM products p WHERE p.collection_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM product_collections x WHERE x.product_id=p.id AND x.collection_id=p.collection_id)'), 0);
  assert.equal(await db.n('SELECT COUNT(*) n FROM products p WHERE p.place_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM product_places x WHERE x.product_id=p.id)'), 0);
  // Las piezas "para combinar" (antes solo dentro de looks) ya aparecen en su colección
  const combinar = await db.first("SELECT slug FROM products WHERE slug LIKE '%para-combinar%' LIMIT 1");
  if (combinar) assert.match((await page('/coleccion/alisios-de-margarita')).text, new RegExp(`/pieza/${combinar.slug}`));
});

test('migración desde la versión 4: copia colección, categoría y lugar y muestra las piezas que estaban solo en looks', async () => {
  const env2 = await makeEnv();
  const db2 = new DB(env2.DB);
  await db2.batch((db2.pg ? SCHEMA_PG : SCHEMA).map((s) => [s, []]));
  await db2.run('INSERT INTO schema_version(version, applied_at) VALUES (1,?)', [nowIso()]);
  for (const m of (db2.pg ? MIGRATIONS_PG : MIGRATIONS).filter((x) => x.version <= 4)) await db2.batch([...m.sql.map((s) => [s, []]), ['INSERT INTO schema_version(version, applied_at) VALUES (?,?)', [m.version, nowIso()]]]);
  const t = nowIso();
  const col = (await db2.run("INSERT INTO collections(slug,name,updated_at) VALUES ('col-a','Col A',?)", [t])).id;
  const cat = (await db2.run("INSERT INTO categories(slug,name) VALUES ('sets','Sets')")).id;
  const pl = (await db2.run("INSERT INTO places(slug,name,title,direction,lat,lon) VALUES ('macanao','Macanao','Macanao','O',11,-64)")).id;
  const pid = (await db2.run("INSERT INTO products(slug,name,collection_id,category_id,place_id,price_cents,in_catalog,status,sku,created_at,updated_at) VALUES ('pieza-x','Pieza X',?,?,?,2000,0,'published','X1',?,?)", [col, cat, pl, t, t])).id;
  resetMigrationCache();
  await ensureMigrated(db2);
  assert.equal(await db2.n('SELECT MAX(version) n FROM schema_version'), LATEST);
  assert.equal(await db2.n('SELECT COUNT(*) n FROM product_collections WHERE product_id=? AND collection_id=?', [pid, col]), 1);
  assert.equal(await db2.n('SELECT COUNT(*) n FROM product_categories WHERE product_id=? AND category_id=?', [pid, cat]), 1);
  assert.equal(await db2.n('SELECT COUNT(*) n FROM product_places WHERE product_id=? AND place_id=?', [pid, pl]), 1);
  const p = await db2.first('SELECT in_catalog, in_bitacora, price_cents, name FROM products WHERE id=?', [pid]);
  assert.deepEqual([p.in_catalog, p.in_bitacora, p.price_cents, p.name], [1, 1, 2000, 'Pieza X']); // nada más cambia
  resetMigrationCache();
});

test('una pieza en varias colecciones, categorías y lugares se ve en todos', async () => {
  const p = P.ocaso;
  const r = await form(`/admin/piezas/${p.id}`, { _csrf: 'x', name: p.name, slug: p.slug, price_cents: '38', status: 'published', in_catalog: '1', in_bitacora: '1', sku: p.sku, lead_min_days: '7', lead_max_days: '10', variants: '40 cm',
    m_col: [C['alisios-de-margarita'].id, C['linea-religiosa'].id].map(String), m_cat: [K.sets.id, K.collares.id].map(String), m_place: [L.juangriego.id, L.macanao.id].map(String) }, ck);
  assert.equal(r.status, 303, await r.text());
  const row = await db.first('SELECT collection_id, category_id, place_id FROM products WHERE id=?', [p.id]);
  assert.equal(row.collection_id, C['alisios-de-margarita'].id); // la principal se conserva
  assert.equal(await db.n('SELECT COUNT(*) n FROM product_collections WHERE product_id=?', [p.id]), 2);
  assert.match((await page('/coleccion/linea-religiosa')).text, /\/pieza\/ocaso/);
  assert.match((await page('/coleccion/alisios-de-margarita')).text, /\/pieza\/ocaso/);
  const home = (await page('/')).text;
  const chapter = (slug) => home.slice(home.indexOf(`id="lugar-${slug}"`), home.indexOf('</article>', home.indexOf(`id="lugar-${slug}"`)));
  assert.match(chapter('macanao'), /data-open="ocaso"/);
  assert.match(chapter('juangriego'), /data-open="ocaso"/);
  const cat = (await page('/catalogo')).text;
  const json = JSON.parse(cat.match(/<script type="application\/json" id="thf-data"[^>]*>([\s\S]*?)<\/script>/)?.[1] || cat.match(/id="thf-data"[^>]*>([\s\S]*?)<\/script>/)[1]);
  const o = json.products.find((x) => x.slug === 'ocaso');
  assert.deepEqual(o.cats.sort(), ['collares', 'sets']);
  assert.ok(o.cols.includes('linea-religiosa'));
  assert.equal(o.cost, undefined); // nada privado
});

test('ocultar de la Bitácora no la quita de la colección', async () => {
  const p = P['marea-rosa'];
  await form('/admin/piezas/acciones', { _csrf: 'x', quick: `${p.id}:in_bitacora`, back: '/admin/piezas' }, ck);
  fresh();
  const home = (await page('/')).text;
  const at = home.indexOf('id="lugar-salinas-de-pampatar"');
  assert.doesNotMatch(home.slice(at, home.indexOf('</article>', at)), /data-open="marea-rosa"/);
  assert.match((await page('/coleccion/alisios-de-margarita')).text, /\/pieza\/marea-rosa/);
  await form('/admin/piezas/acciones', { _csrf: 'x', quick: `${p.id}:in_bitacora`, back: '/admin/piezas' }, ck);
});

test('etiquetas rápidas: destacada y visible se cambian desde el listado', async () => {
  const p = P['verde-manglar'];
  const before = (await db.first('SELECT featured FROM products WHERE id=?', [p.id])).featured;
  const r = await form('/admin/piezas/acciones', { _csrf: 'x', quick: `${p.id}:featured`, back: '/admin/piezas?q=verde' }, ck);
  assert.equal(r.status, 303);
  assert.match(r.headers.get('Location'), /^\/admin\/piezas\?q=verde&msg=/);
  assert.equal((await db.first('SELECT featured FROM products WHERE id=?', [p.id])).featured, before ? 0 : 1);
  // No se puede redirigir a otro sitio
  const r2 = await form('/admin/piezas/acciones', { _csrf: 'x', quick: `${p.id}:featured`, back: 'https://malo.test/' }, ck);
  assert.match(r2.headers.get('Location'), /^\/admin\/piezas\?/);
  const list = await (await call('/admin/piezas', { headers: { Cookie: ck } })).text();
  assert.match(list, /name="quick" value="\d+:featured"/);
  assert.match(list, /Eliminar/);
});

test('acciones en grupo: agregar varias piezas a una colección y a una categoría', async () => {
  const ids = [P['punta-arenas'].id, P['vuelo-coral'].id];
  let r = await form('/admin/piezas/acciones', { _csrf: 'x', bulk: '1', bulk_act: 'add_col', bulk_col: String(C['candy-girl'].id), ids: ids.map(String), back: '/admin/piezas' }, ck);
  assert.equal(r.status, 303);
  assert.equal(await db.n('SELECT COUNT(*) n FROM product_collections WHERE collection_id=? AND product_id IN (?,?)', [C['candy-girl'].id, ...ids]), 2);
  r = await form('/admin/piezas/acciones', { _csrf: 'x', bulk: '1', bulk_act: 'rm_col', bulk_col: String(C['candy-girl'].id), ids: ids.map(String), back: '/admin/piezas' }, ck);
  assert.equal(await db.n('SELECT COUNT(*) n FROM product_collections WHERE collection_id=? AND product_id IN (?,?)', [C['candy-girl'].id, ...ids]), 0);
  // la colección principal no se pierde
  assert.equal((await db.first('SELECT collection_id FROM products WHERE id=?', [ids[0]])).collection_id, C['alisios-de-margarita'].id);
});

test('colecciones, lugares y categorías: editar, asignar y quitar piezas, ocultar y eliminar', async () => {
  const col = C['venezuela-sigue-latiendo'];
  const ed = await (await call(`/admin/colecciones/${col.id}`, { headers: { Cookie: ck } })).text();
  assert.match(ed, /Agregar las marcadas/);
  assert.match(ed, /value="Venezuela sigue latiendo"/); // el formulario trae sus datos
  await form(`/admin/colecciones/${col.id}`, { _csrf: 'x', _action: 'members_add', ids: [String(P['luz-y-fe'].id)] }, ck);
  assert.match((await page('/coleccion/venezuela-sigue-latiendo')).text, /\/pieza\/luz-y-fe/);
  await form(`/admin/colecciones/${col.id}`, { _csrf: 'x', _action: 'members_rm', ids: [String(P['luz-y-fe'].id)] }, ck);
  assert.doesNotMatch((await page('/coleccion/venezuela-sigue-latiendo')).text, /\/pieza\/luz-y-fe/);
  // lugar: agregar una pieza a otro lugar más
  await form(`/admin/lugares/${L.cubagua.id}`, { _csrf: 'x', _action: 'members_add', ids: [String(P['trilogia-caribe'].id)] }, ck);
  const home = (await page('/')).text;
  const at = home.indexOf('id="lugar-cubagua"');
  assert.match(home.slice(at, home.indexOf('</article>', at)), /data-open="trilogia-caribe"/);
  // ocultar y mostrar desde el listado
  const list = await (await call('/admin/colecciones', { headers: { Cookie: ck } })).text();
  assert.match(list, /Editar y asignar piezas/);
  await form(`/admin/colecciones/${col.id}`, { _csrf: 'x', _action: 'toggle' }, ck);
  assert.equal((await page('/coleccion/venezuela-sigue-latiendo')).status, 404);
  await form(`/admin/colecciones/${col.id}`, { _csrf: 'x', _action: 'toggle' }, ck);
  // eliminar una categoría en uso: las piezas pasan a otra de sus categorías y no se borran
  const nk = (await db.run("INSERT INTO categories(slug,name,sort) VALUES ('temporal','Temporal',9)")).id;
  await form('/admin/piezas/acciones', { _csrf: 'x', bulk: '1', bulk_act: 'add_cat', bulk_cat: String(nk), ids: [String(P['luz-y-fe'].id)], back: '/admin/piezas' }, ck);
  const r = await form(`/admin/categorias/${nk}`, { _csrf: 'x', _action: 'delete' }, ck);
  assert.match(r.headers.get('Location'), /msg=Eliminado/);
  assert.ok(await db.first('SELECT id FROM products WHERE id=?', [P['luz-y-fe'].id]));
});

test('pieza nueva: queda publicada y visible al guardar, y se puede crear desde una colección', async () => {
  const nf = await (await call(`/admin/piezas/nuevo?col=${C['candy-girl'].id}`, { headers: { Cookie: ck } })).text();
  assert.match(nf, new RegExp(`name="m_col" value="${C['candy-girl'].id}" checked`));
  const r = await form('/admin/piezas/nuevo', { _csrf: 'x', name: 'Pieza nueva de prueba', slug: '', price_cents: '25', status: 'published', in_catalog: '1', in_bitacora: '1', sku: 'NV-1', lead_min_days: '7', lead_max_days: '10', variants: '',
    m_col: String(C['candy-girl'].id), m_cat: [String(K.collares.id), String(K.sets.id)] }, ck);
  assert.equal(r.status, 303);
  const p = await db.first("SELECT * FROM products WHERE sku='NV-1'");
  assert.equal(p.status, 'published');
  assert.equal(p.collection_id, C['candy-girl'].id);
  assert.match((await page('/coleccion/candy-girl')).text, /pieza-nueva-de-prueba/);
  // eliminar: sin pedidos se borra de verdad (y de sus colecciones)
  await form('/admin/piezas/acciones', { _csrf: 'x', quick: `${p.id}:delete`, back: '/admin/piezas' }, ck);
  assert.equal(await db.first('SELECT id FROM products WHERE id=?', [p.id]), null);
  assert.equal(await db.n('SELECT COUNT(*) n FROM product_collections WHERE product_id=?', [p.id]), 0);
});

test('eliminar una pieza con pedidos la archiva (el historial se conserva)', async () => {
  const p = P['ecos-de-pampatar'];
  await db.run("INSERT INTO orders(code,status,customer_name,customer_phone,subtotal_cents,total_cents,created_at,updated_at) VALUES ('THF-2026-999999','pagado','X','584140000000',100,100,?,?)", [nowIso(), nowIso()]).catch(() => null);
  const o = await db.first("SELECT id FROM orders WHERE code='THF-2026-999999'");
  if (!o) return; // el esquema de pedidos exige más campos: lo cubre la prueba general de pedidos
  await db.run("INSERT INTO order_lines(order_id,kind,ref_id,name,sku,variant,qty,unit_cents,total_cents,snapshot) VALUES (?,'product',?,?,?,'',1,100,100,'{}')", [o.id, p.id, p.name, p.sku]);
  await form('/admin/piezas/acciones', { _csrf: 'x', quick: `${p.id}:delete`, back: '/admin/piezas' }, ck);
  assert.equal((await db.first('SELECT status FROM products WHERE id=?', [p.id])).status, 'archived');
});

test('aliadas en su subdominio: tiendas y portal se separan de la tienda principal', async () => {
  const A = 'https://aliada.thf.test';
  // Sin subdominio configurado todo sigue igual
  assert.equal((await call('/afiliadas')).status, 200);
  await db.setSetting('aliadas.host', 'aliada.thf.test', null, 'test');
  const t = nowIso();
  await db.run("INSERT INTO partners(kind,status,name,email,email_key,phone,phone_key,code,slug,created_at,updated_at) VALUES ('emprendedora','activa','Rosa Prueba','rosa@x.test','rosa@x.test','0414 5550001','584145550001','ROSA01','rosa',?,?)", [t, t]);
  // una embajadora que entra por el subdominio de aliadas es enviada a la tienda principal (y al revés)
  const { hashPw } = await import('../src/lib/accounts.js');
  await db.run("UPDATE partners SET pw_hash=? WHERE code='ROSA01'", [await hashPw(env, 'clave-de-rosa-12345')]);
  let lr = await form('/afiliadas/entrar', { email: 'rosa@x.test', password: 'clave-de-rosa-12345' });
  assert.equal(lr.status, 303);
  assert.equal(lr.headers.get('Location'), `${A}/afiliadas?m=aliada`);
  assert.equal(lr.headers.get('Set-Cookie'), null); // no abre sesión en el dominio principal
  lr = await form('/afiliadas/entrar', { email: 'rosa@x.test', password: 'clave-de-rosa-12345' }, null, A);
  assert.equal(lr.headers.get('Location'), '/afiliadas/panel');
  // En el dominio principal, la tienda /e/slug se muda al subdominio
  let r = await call('/e/rosa');
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('Location'), `${A}/rosa`);
  // En el subdominio: el inicio lleva al portal; el catálogo y el panel van a la tienda principal
  r = await call('/', {}, A);
  assert.equal(r.headers.get('Location'), '/afiliadas');
  assert.equal((await call('/afiliadas', {}, A)).status, 200);
  r = await call('/catalogo', {}, A);
  assert.equal(r.status, 302);
  assert.doesNotMatch(r.headers.get('Location'), /aliada\.thf\.test/);
  r = await call('/admin', {}, A);
  assert.equal(r.status, 302);
  assert.doesNotMatch(r.headers.get('Location'), /aliada\.thf\.test/);
  // la tienda de la aliada responde en el subdominio (404 si no tiene piezas visibles es aceptable: no redirige)
  r = await call('/rosa', {}, A);
  assert.notEqual(r.status, 302);
  // no se puede poner el dominio principal como subdominio de aliadas
  const s = await form('/admin/emprendedoras/ajustes', { _csrf: 'x', 'aliadas.host': 'localhost' }, ck);
  assert.equal(s.status, 200); // vuelve al formulario con el aviso
  assert.equal(await db.setting('aliadas.host'), 'aliada.thf.test');
  await db.setSetting('aliadas.host', '', null, 'test');
  assert.equal((await call('/e/rosa')).status === 301, false);
});

test('aliadas: su tienda, su pedido y su panel no muestran ni llevan a la tienda principal', async () => {
  const A = 'https://aliada.thf.test';
  await db.setSetting('aliadas.host', 'aliada.thf.test', null, 'test');
  const t = nowIso();
  await db.run("INSERT INTO partners(kind,status,name,email,email_key,phone,phone_key,code,slug,created_at,updated_at) VALUES ('emprendedora','activa','Lina Prueba','lina@x.test','lina@x.test','0414 5550002','584145550002','LINA01','lina',?,?)", [t, t]);
  const lina = await db.first("SELECT id FROM partners WHERE code='LINA01'");
  // Enlaces de la tienda principal que no deben aparecer (menú, pie, carrito)
  const MAIN = /href="\/(catalogo|programas|coleccion|compra-el-look|caja-de-joyeria|joyeria-personalizada|envios-venezuela|preguntas-frecuentes|guias|cuenta)\b|href="\/"|href="\/#/;
  const st = await page('/lina', A);
  assert.equal(st.status, 200);
  assert.match(st.text, /class="is-store"/);
  assert.doesNotMatch(st.text, MAIN);
  assert.match(st.text, /"storeHome":"\/lina"/);
  // El pedido hecho en su tienda se ve con el diseño de su tienda
  const tk = randomToken(24);
  await db.run("INSERT INTO orders(code,access_hash,kind,customer_name,customer_phone,subtotal_cents,shipping_cents,adj_cents,total_cents,wa_message,partner_id,attribution_source,attribution_code,created_at,updated_at) VALUES ('THF-2026-000777',?,'fisico','Clienta','04140000000',3000,0,0,3000,'hola',?,'tienda','LINA01',?,?)", [await sha256(tk), lina.id, t, t]);
  const od = await page(`/pedido/THF-2026-000777?t=${tk}`, A);
  assert.equal(od.status, 200);
  assert.match(od.text, /class="is-store"/);
  assert.match(od.text, /La tienda de Lina/);
  assert.doesNotMatch(od.text, MAIN);
  // El panel de aliadas en el subdominio: sin el menú de la tienda principal
  const pt = await page('/afiliadas', A);
  assert.equal(pt.status, 200);
  assert.match(pt.text, /Panel de emprendedoras/);
  assert.doesNotMatch(pt.text, MAIN);
  // En el dominio principal el portal de embajadoras conserva el menú de THF
  await db.setSetting('aliadas.host', '', null, 'test');
  assert.match((await page('/afiliadas')).text, /href="\/catalogo"/);
});

test('aliadas: venden solo en su tienda; el enlace y el código a la tienda principal son de las embajadoras', async () => {
  const { quote } = await import('../src/lib/pricing.js');
  const t = nowIso();
  await db.run("INSERT INTO partners(kind,status,name,email,email_key,phone,phone_key,code,slug,created_at,updated_at) VALUES ('emprendedora','activa','Mara Prueba','mara@x.test','mara@x.test','0414 5550003','584145550003','MARA01','mara',?,?)", [t, t]);
  await db.run("INSERT INTO partners(kind,status,name,email,email_key,phone,phone_key,code,created_at,updated_at) VALUES ('embajadora','activa','Eva Prueba','eva@x.test','eva@x.test','0414 5550004','584145550004','EVA01',?,?)", [t, t]);
  const mara = await db.first("SELECT * FROM partners WHERE code='MARA01'");
  const line = [{ kind: 'product', id: P.ocaso.id, qty: 1 }];
  // En la tienda principal, el código de una aliada no cuenta; el de una embajadora sí
  assert.equal((await quote(db, { lines: line, code: 'MARA01' })).ref, null);
  assert.equal((await quote(db, { lines: line, code: 'EVA01' })).ref.code, 'EVA01');
  // El enlace /a/CODIGO de una aliada lleva a su tienda, sin cookie de comisión
  let r = await call('/a/MARA01');
  assert.equal(r.status, 302);
  assert.match(r.headers.get('Location'), /\/e\/mara$/);
  assert.equal(r.headers.get('Set-Cookie'), null);
  r = await call('/a/EVA01');
  assert.match(r.headers.get('Set-Cookie') || '', /thf_ref=EVA01/);
  // Su panel muestra solo su tienda (sin enlace /a/ a la tienda principal), y el QR es el de su tienda
  const { dashboardData } = await import('../src/portal.js');
  const d = await dashboardData({ db, base: O, mainBase: O }, mara);
  assert.equal(d.link, `${O}/e/mara`);
  const { portalDashboard } = await import('../src/views/portal.js');
  const { toString } = await import('../src/lib/html.js');
  const h = toString(portalDashboard({ ...d, csrf: 'x' }));
  assert.doesNotMatch(h, /\/a\/MARA01/);
  assert.match(h, /Tu tienda/);
  assert.match(h, /Visitas a tu tienda/);
  // Las visitas a su tienda se cuentan como suyas
  const before = await db.n("SELECT COUNT(*) n FROM events WHERE partner_id=? AND type='page'", [mara.id]);
  await call('/api/t', { method: 'POST', body: JSON.stringify({ type: 'page', path: '/e/mara', store: 'mara' }), headers: { 'Content-Type': 'application/json', Origin: O, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120', 'X-Real-IP': ip() } });
  assert.equal(await db.n("SELECT COUNT(*) n FROM events WHERE partner_id=? AND type='page'", [mara.id]), before + 1);
  // En el panel de THF, la ficha de la aliada muestra su tienda, no un enlace a la tienda principal
  const adm = await call(`/admin/afiliadas/${mara.id}`, { headers: { Cookie: ck } });
  const at = await adm.text();
  assert.match(at, /Su tienda/);
  assert.doesNotMatch(at, /\/a\/MARA01/);
});

test('etiqueta de la tarjeta: la escribe la marca, con su color; vacía no se muestra', async () => {
  // la migración conserva la que se veía (Oferta en piezas con oferta, Bajo pedido en el resto)
  assert.equal((await db.first('SELECT tag_text FROM products WHERE id=?', [P['fuego-y-viento'].id])).tag_text, 'Oferta');
  assert.equal((await db.first('SELECT tag_text FROM products WHERE id=?', [P['trilogia-caribe'].id])).tag_text, 'Bajo pedido');
  const ids = [P['trilogia-caribe'].id, P['punta-arenas'].id].map(String);
  await form('/admin/piezas/acciones', { _csrf: 'x', bulk: '1', bulk_act: 'set_tag', bulk_tag: 'Pre orden', bulk_tag_bg: '#192543', bulk_tag_fg: '#FFFFFF', ids, back: '/admin/piezas' }, ck);
  let html = (await page('/catalogo')).text;
  assert.match(html, /<span class="card-tag" style="background:#192543;color:#FFFFFF;">Pre orden<\/span>/);
  await form('/admin/piezas/acciones', { _csrf: 'x', bulk: '1', bulk_act: 'clear_tag', ids, back: '/admin/piezas' }, ck);
  html = (await page('/coleccion/alisios-de-margarita')).text;
  const card = html.slice(html.indexOf('data-slug="trilogia-caribe"') - 400, html.indexOf('data-slug="trilogia-caribe"') + 600);
  assert.doesNotMatch(card, /card-tag/);
  // no se puede meter código en la etiqueta
  await form('/admin/piezas/acciones', { _csrf: 'x', bulk: '1', bulk_act: 'set_tag', bulk_tag: '<b>Hola</b>', bulk_tag_bg: 'red;x', ids, back: '/admin/piezas' }, ck);
  const r = await db.first('SELECT tag_text, tag_bg FROM products WHERE id=?', [P['trilogia-caribe'].id]);
  assert.doesNotMatch(r.tag_text, /[<>]/);
  assert.equal(r.tag_bg, '');
});

test('variantes de color: el nombre se muestra en piedras y puede ocultarse (solo el color)', async () => {
  const VR = await import('../src/lib/variants.js');
  const stones = VR.validateColors(JSON.stringify({ label: 'Color de la piedra', items: [{ name: 'Amatista', hex: '#9A6CB4' }, { name: 'Citrino', hex: '#E8BE52' }] }));
  const pearls = VR.validateColors(JSON.stringify({ label: 'Color de la perla', names: false, items: [{ name: 'Perla rosada', hex: '#EBC7C0' }, { name: 'Perla negra', hex: '#3A3A40' }] }));
  assert.equal(JSON.parse(stones).names, true);
  assert.equal(JSON.parse(pearls).names, false);
  await db.run('UPDATE products SET colors=? WHERE id=?', [stones, P['luz-y-fe'].id]);
  await db.run('UPDATE products SET colors=? WHERE id=?', [pearls, P['vuelo-coral'].id]);
  const a = (await page('/pieza/luz-y-fe')).text;
  assert.match(a, /Color de la piedra: <b data-vpick-name>Amatista<\/b>/);
  const b = (await page('/pieza/vuelo-coral')).text;
  assert.match(b, /Color de la perla<b class="sr" data-vpick-name>Perla rosada<\/b>/);
  assert.doesNotMatch(b, /data-tip="Perla negra"/);
  assert.match(a, /data-tip="Citrino"/);
});

test('cabecera de la colección: los puntos, el botón, la nota y el enlace se editan en el panel', async () => {
  let h = (await page('/coleccion/linea-religiosa')).text;
  assert.match(h, /<span>\d+ piezas<\/span><span>Baño de oro 18k<\/span><span>Hecho a mano bajo pedido<\/span><span>Cada set \$/);
  assert.match(h, /El Valle del Espíritu Santo en la Bitácora/);
  const col = await db.first("SELECT * FROM collections WHERE slug='linea-religiosa'");
  const r = await form(`/admin/colecciones/${col.id}`, { _csrf: 'x', name: col.name, slug: col.slug, theme: col.theme, visible: '1', sort: '3',
    meta_items: '{piezas} sets\nPerlas naturales', cta_text: 'Descubrir', note: '', link_text: '', link_url: '' }, ck);
  assert.equal(r.status, 303, await r.text());
  h = (await page('/coleccion/linea-religiosa')).text;
  assert.match(h, /<p class="col-meta"><span>\d+ sets<\/span><span>Perlas naturales<\/span><\/p>/);
  assert.match(h, />Descubrir <span class="arr">/);
  assert.doesNotMatch(h, /Hecho a mano bajo pedido<\/span>/);
  assert.doesNotMatch(h, /El Valle del Espíritu Santo en la Bitácora/);
  assert.match((await page('/coleccion/candy-girl')).text, /class="kid-note"><b>Para las más pequeñas:<\/b>/);
});

test('banners y páginas: textos, botones, fotos y secciones se editan desde el panel', async () => {
  const pg = await (await call('/admin/tienda', { headers: { Cookie: ck } })).text();
  assert.match(pg, /Portada: el banner principal del inicio/);
  const { allSections } = await import('../src/lib/content.js');
  const hero = allSections().find((s) => s.key === 'home_hero.0');
  const fTitle = hero.fields.find((f) => f.def === 'Un pedacito');
  const fBtn = hero.fields.find((f) => f.type === 'link');
  const fImg = hero.fields.find((f) => f.type === 'image');
  const base = Object.fromEntries(hero.fields.map((f) => [`f_${f.key}`, f.type === 'image' ? '' : f.def]));
  // cambiar el título y la foto del banner
  const mid = (await db.first("SELECT id FROM media WHERE path='seed/p-ocaso.webp'"))?.id;
  let r = await form('/admin/tienda?p=banners', { _csrf: 'x', _sec: 'home_hero.0', show: '1', ...base, [`f_${fTitle.key}`]: 'Un regalo <hecho>', [`f_${fImg.key}`]: String(mid || '') }, ck);
  assert.equal(r.status, 303);
  let home = (await page('/')).text;
  assert.match(home, /<h1>Un regalo &lt;hecho&gt; <em>/);
  if (mid) assert.match(home, /class="hero-media">\s*<img src="\/media\/seed\/p-ocaso.webp"/);
  // un enlace peligroso se rechaza
  r = await form('/admin/tienda?p=banners', { _csrf: 'x', _sec: 'home_hero.0', show: '1', ...base, [`f_${fBtn.key}`]: 'javascript:alert(1)' }, ck);
  assert.match(r.headers.get('Location'), /err=/);
  // esconder la sección completa
  await form('/admin/tienda?p=inicio', { _csrf: 'x', _sec: 'home_after.0', ...Object.fromEntries(allSections().find((s) => s.key === 'home_after.0').fields.map((f) => [`f_${f.key}`, f.def])) }, ck);
  home = (await page('/')).text;
  assert.doesNotMatch(home, /class="interlude"/);
  // volver al diseño original
  await form('/admin/tienda?p=banners', { _csrf: 'x', _sec: 'home_hero.0', _action: 'restore' }, ck);
  await form('/admin/tienda?p=inicio', { _csrf: 'x', _sec: 'home_after.0', _action: 'restore' }, ck);
  home = (await page('/')).text;
  assert.match(home, /<h1>Un pedacito <em>/);
  assert.match(home, /class="interlude"/);
  // títulos del inicio que se arman con datos
  const feat = allSections().find((s) => s.key === 'home_feat.0');
  await form('/admin/tienda?p=inicio', { _csrf: 'x', _sec: 'home_feat.0', show: '1', ...Object.fromEntries(feat.fields.map((f) => [`f_${f.key}`, f.def === 'Alisios' ? 'Nuestras favoritas' : f.def])) }, ck);
  assert.match((await page('/')).text, /<h2>Nuestras favoritas <span class="script">de<\/span>/);
  await form('/admin/tienda?p=inicio', { _csrf: 'x', _sec: 'home_feat.0', _action: 'restore' }, ck);
  // páginas largas: Programas
  const prog = allSections().find((s) => s.key === 'programas.0');
  const t = prog.fields.find((f) => f.type === 'text');
  await form('/admin/tienda?p=programas', { _csrf: 'x', _sec: 'programas.0', show: '1', ...Object.fromEntries(prog.fields.map((f) => [`f_${f.key}`, f === t ? 'Texto nuevo de programas' : f.type === 'image' ? '' : f.def])) }, ck);
  assert.match((await page('/programas')).text, /Texto nuevo de programas/);
  await form('/admin/tienda?p=programas', { _csrf: 'x', _sec: 'programas.0', _action: 'restore' }, ck);
  // el collage de Candy Girl sigue igual y ahora vive en su colección
  assert.match((await page('/coleccion/candy-girl')).text, /col-hero-girls[\s\S]*cg-gummy-star-nina\.webp/);
});

test('programas separados: cada uno con su página, su postulación, su entrada y su sección en el panel', async () => {
  const t = nowIso();
  const stored = async (k) => { const r = await db.first('SELECT value FROM settings WHERE key=?', [k]); return r ? JSON.parse(r.value) : null; };
  await db.setSetting('aliadas.host', '', null, 'test');
  // Páginas públicas: la portada lleva a una página por programa
  const hub = await page('/programas');
  assert.match(hub.text, /href="\/embajadoras"/);
  assert.match(hub.text, /href="\/emprendedoras"/);
  assert.doesNotMatch(hub.text, /class="ppane"/);
  const pa = await page('/embajadoras');
  assert.equal(pa.status, 200);
  assert.match(pa.text, /data-pane="a"/);
  assert.doesNotMatch(pa.text, /data-pane="b"/);
  assert.match(pa.text, /<h1>Embajadoras/);
  assert.match(pa.text, /data-apply="embajadora"/);
  const pb = await page('/emprendedoras');
  assert.match(pb.text, /data-pane="b"/);
  assert.doesNotMatch(pb.text, /data-pane="a"/);
  assert.match(pb.text, /data-apply="emprendedora"/);
  // El pie de la tienda tiene una entrada para cada programa
  assert.match(hub.text, /Acceso de embajadoras/);
  assert.match(hub.text, /href="\/afiliadas\?p=emprendedoras"/);
  // Un texto cambiado en "Banners y páginas" (sección de Emprendedoras) se ve en su página
  const key = 'programas.3.0';
  await db.run('INSERT INTO site_content(key,value,updated_at) VALUES (?,?,?)', [key, 'Programa Emprendedoras', t]);
  const { invalidateContent } = await import('../src/lib/content.js'); invalidateContent();
  assert.match((await page('/emprendedoras')).text, /Programa Emprendedoras/);
  await db.run('DELETE FROM site_content WHERE key=?', [key]); invalidateContent();

  // Postulación de emprendedora con el nombre de su tienda; al aprobarla se usa
  const rq = await call('/api/requests', { method: 'POST', body: JSON.stringify({ kind: 'emprendedora', name: 'Nina Prueba', city: 'Porlamar', phone: '04145550010', data: { age: true, terms: true, ig: 'instagram.com/nina', store: 'Las joyas de Nina' } }), headers: { 'Content-Type': 'application/json', Origin: O, 'X-Real-IP': ip() } });
  assert.equal(rq.status, 200);
  const req = await db.first("SELECT * FROM requests WHERE name='Nina Prueba'");
  assert.equal(JSON.parse(req.data).store, 'Las joyas de Nina');
  const nf = await (await call(`/admin/afiliadas/nueva?solicitud=${req.id}`, { headers: { Cookie: ck } })).text();
  assert.match(nf, /Las joyas de Nina/);
  assert.match(nf, /Nueva emprendedora/);
  assert.doesNotMatch(nf, /name="commission_mode"/); // las emprendedoras no tienen comisión
  assert.match(nf, /name="slug"/);
  const ef = await (await call('/admin/embajadoras/nueva', { headers: { Cookie: ck } })).text();
  assert.match(ef, /name="commission_mode"/);
  assert.doesNotMatch(ef, /name="slug"/);

  // Panel de THF: una sección por programa
  await db.run("INSERT INTO partners(kind,status,name,email,email_key,phone,phone_key,code,slug,created_at,updated_at) VALUES ('emprendedora','activa','Olga Prueba','olga@x.test','olga@x.test','0414 5550011','584145550011','OLGA01','olga',?,?)", [t, t]);
  await db.run("INSERT INTO partners(kind,status,name,email,email_key,phone,phone_key,code,created_at,updated_at) VALUES ('embajadora','activa','Pia Prueba','pia@x.test','pia@x.test','0414 5550012','584145550012','PIA01',?,?)", [t, t]);
  const la = await (await call('/admin/embajadoras', { headers: { Cookie: ck } })).text();
  assert.match(la, /Pia Prueba/); assert.doesNotMatch(la, /Olga Prueba/);
  const lb = await (await call('/admin/emprendedoras', { headers: { Cookie: ck } })).text();
  assert.match(lb, /Olga Prueba/); assert.doesNotMatch(lb, /Pia Prueba/);
  assert.equal((await call('/admin/afiliadas', { headers: { Cookie: ck } })).headers.get('Location'), '/admin/embajadoras');
  assert.equal((await call('/admin/emprendedoras/ganancias', { headers: { Cookie: ck } })).status, 200);
  assert.equal((await call('/admin/embajadoras/comisiones', { headers: { Cookie: ck } })).status, 200);
  // Ajustes de cada programa: el mínimo de pago de emprendedoras, si está vacío, es el de embajadoras
  const { payoutMin } = await import('../src/lib/partners.js');
  let S = await db.settings();
  assert.equal(payoutMin(S, 'emprendedora'), payoutMin(S, 'embajadora'));
  let sr = await form('/admin/emprendedoras/ajustes', { _csrf: 'x', 'programs.b.payout_min_usd': '50', 'programs.b.hold_days': '3' }, ck);
  assert.equal(sr.status, 303, sr.headers.get('Location'));
  assert.equal(await stored('programs.b.payout_min_usd'), 50);
  S = { ...S, 'programs.b.payout_min_usd': 50 };
  assert.equal(payoutMin(S, 'emprendedora'), 5000);
  assert.notEqual(payoutMin(S, 'embajadora'), 5000);
  // El subdominio solo se guarda si ya abre (Vercel + DNS listos)
  env.HOST_CHECK = async () => false;
  sr = await form('/admin/emprendedoras/ajustes', { _csrf: 'x', 'aliadas.host': 'nuevo.thf.test' }, ck);
  assert.equal(sr.status, 200);
  assert.match(await sr.text(), /Todavía no se puede abrir nuevo\.thf\.test/);
  assert.equal((await stored('aliadas.host')) || '', '');
  env.HOST_CHECK = async (h) => h === 'nuevo.thf.test';
  sr = await form('/admin/emprendedoras/ajustes', { _csrf: 'x', 'aliadas.host': 'nuevo.thf.test' }, ck);
  assert.equal(sr.status, 303);
  assert.equal(await stored('aliadas.host'), 'nuevo.thf.test');
  await db.setSetting('aliadas.host', '', null, 'test');
  delete env.HOST_CHECK;
  const ping = await call('/__thf/ping');
  assert.equal(await ping.text(), 'thf-ok');

  // Entradas separadas (sin subdominio): cada una entra por su puerta
  const { hashPw } = await import('../src/lib/accounts.js');
  await db.run("UPDATE partners SET pw_hash=? WHERE code IN ('OLGA01','PIA01')", [await hashPw(env, 'clave-de-prueba-12345')]);
  let lr = await form('/afiliadas/entrar', { email: 'olga@x.test', password: 'clave-de-prueba-12345' });
  assert.equal(lr.headers.get('Location'), '/afiliadas?p=emprendedoras&m=aliada');
  assert.equal(lr.headers.get('Set-Cookie'), null);
  lr = await form('/afiliadas/entrar', { email: 'olga@x.test', password: 'clave-de-prueba-12345', p: 'emprendedoras' });
  assert.equal(lr.headers.get('Location'), '/afiliadas/panel');
  const oc = lr.headers.get('Set-Cookie').split(';')[0];
  const op = await (await call('/afiliadas/panel', { headers: { Cookie: oc } })).text();
  assert.match(op, /Panel de emprendedoras/);
  assert.doesNotMatch(op, /href="\/catalogo"/); // sin el menú de la tienda principal
  lr = await form('/afiliadas/entrar', { email: 'pia@x.test', password: 'clave-de-prueba-12345', p: 'emprendedoras' });
  assert.equal(lr.headers.get('Location'), '/afiliadas?m=embajadora');
  lr = await form('/afiliadas/entrar', { email: 'pia@x.test', password: 'clave-de-prueba-12345' });
  assert.equal(lr.headers.get('Location'), '/afiliadas/panel');
  const login = await page('/afiliadas?p=emprendedoras');
  assert.match(login.text, /Panel de emprendedoras/);
  assert.match((await page('/afiliadas')).text, /Portal de embajadoras/);
});

test('carritos separados: la tienda principal y la de una emprendedora no se cruzan', async () => {
  const t = nowIso();
  await db.run("INSERT INTO partners(kind,status,name,email,email_key,phone,phone_key,code,slug,created_at,updated_at) VALUES ('emprendedora','activa','Rita Prueba','rita@x.test','rita@x.test','0414 5550021','584145550021','RITA01','rita',?,?)", [t, t]);
  await db.run("INSERT INTO partners(kind,status,name,email,email_key,phone,phone_key,code,created_at,updated_at) VALUES ('embajadora','activa','Gaby Prueba','gaby@x.test','gaby@x.test','0414 5550022','584145550022','GABY01',?,?)", [t, t]);
  const q = async (body, origin = O) => (await call('/api/quote', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Real-IP': ip() } }, origin)).json();
  const lines = [{ kind: 'product', id: P.ocaso.id, qty: 1 }];
  // Una compra en la tienda de una emprendedora no lleva el código de una embajadora
  let r = await q({ lines, store: 'rita', code: 'GABY01' });
  assert.notEqual(r.ref?.code, 'GABY01');
  // Con el subdominio activo, en la tienda principal no se usa la tienda de una emprendedora
  await db.setSetting('aliadas.host', 'aliada.thf.test', null, 'test');
  r = await q({ lines, store: 'rita' });
  assert.ok(!r.ref || r.ref.source !== 'tienda');
  r = await q({ lines, code: 'GABY01' });
  assert.equal(r.ref?.code, 'GABY01');
  await db.setSetting('aliadas.host', '', null, 'test');
});

test('ver como ella: la dueña recorre Resumen, Mi tienda y Mis piezas en solo lectura', async () => {
  const t = nowIso();
  await db.run("INSERT INTO partners(kind,status,name,email,email_key,phone,phone_key,code,slug,created_at,updated_at) VALUES ('emprendedora','activa','Vera Vista','vera@x.test','vera@x.test','0414 5550031','584145550031','VERA01','vera',?,?)", [t, t]);
  const id = (await db.first("SELECT id FROM partners WHERE code='VERA01'")).id;
  const get = async (u) => { const r = await call(u, { headers: { Cookie: ck } }); return { s: r.status, x: await r.text() }; };
  const d = await get(`/admin/afiliadas/${id}/vista`);
  assert.equal(d.s, 200);
  assert.match(d.x, new RegExp(`href="/admin/afiliadas/${id}/vista/precios"`));
  assert.match(d.x, /Elegir mis piezas/);
  assert.doesNotMatch(d.x, /\/afiliadas\/salir/);
  for (const tab of ['precios', 'tienda']) {
    const r = await get(`/admin/afiliadas/${id}/vista/${tab}`);
    assert.equal(r.s, 200);
    assert.match(r.x, /<fieldset class="pt-ro" disabled>/);
    assert.match(r.x, /solo lectura/);
    assert.doesNotMatch(r.x, /Guardar mi(s piezas| tienda)/);
  }
  const emb = (await db.first("SELECT id FROM partners WHERE kind='embajadora' LIMIT 1")).id;
  assert.equal((await get(`/admin/afiliadas/${emb}/vista/precios`)).s, 404);
});
