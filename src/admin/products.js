// Piezas: listado con filtros, ficha completa con precios, fotos (con su rol), cuadro pequeño opcional y SEO.
// El costo de aliada y los rangos de precio solo los ve y edita Administración (seguridad por campo).
import { html, raw } from '../lib/html.js';
import { nowIso } from '../lib/db.js';
import { money } from '../lib/pricing.js';
import { audit } from '../lib/security.js';
import { HttpError, readForm, redirect } from '../http.js';
import { afterWrite, mediaMap } from './common.js';
import { hoverPrompt, stonePrompt } from '../lib/prompts.js';
import { REL, addTo, forProduct, removeFrom, setStatements } from '../lib/membership.js';
import { invalidate } from '../lib/repo.js';

// ¿La foto es de la pieza? (las semillas del lugar o del look no cuentan; lo que sube la marca, sí)
export const isPiecePhoto = (path) => /^u\//.test(path || '') || /^seed\/(p-|cg-|rel-|caja-)/.test(path || '');
const promptBox = (title, text, note) => html`<details class="prompt"><summary>${title}</summary><p class="help">${note}</p>
  <textarea rows="7" class="prompt-text" aria-label="${title}">${text}</textarea><button type="button" class="btn sm ghost" data-copy-text>Copiar prompt</button></details>`;
import { FormError, badge, csrf, empty, field, layout, parseField, slugify } from './ui.js';

const ROLES = [['main', 'Principal'], ['hover', 'Al pasar el cursor'], ['inset', 'Cuadro pequeño'], ['model', 'Puesta / modelo'], ['gallery', 'Galería']];

const BASIC = [
  { k: 'name', label: 'Nombre', req: true, max: 120 }, { k: 'slug', label: 'Dirección web', type: 'slug', req: true, help: '/pieza/esta-direccion' },
  { k: 'provisional_name', label: 'Nombre provisional (pendiente de confirmar)', type: 'bool' },
  { k: 'type', label: 'Tipo', ph: 'Set collar + pulsera' }, { k: 'stone', label: 'Piedra o detalle principal', ph: 'Amatista' },
  { k: 'material', label: 'Material', ph: 'Cadena con baño de oro 18k' }, { k: 'detail', label: 'Detalle breve', wide: true, max: 200 },
  { k: 'story', label: 'Historia (un párrafo por línea)', type: 'textarea', rows: 5, wide: true },
  { k: 'care', label: 'Cuidados', type: 'textarea', rows: 3, wide: true }, { k: 'audience', label: 'Público', ph: 'Niñas de 4 a 10 años' },
  { k: 'sku', label: 'SKU', max: 40 },
  { k: 'lead_min_days', label: 'Elaboración: mínimo de días', type: 'int', min: 0, maxv: 120 }, { k: 'lead_max_days', label: 'Elaboración: máximo de días', type: 'int', min: 0, maxv: 120 },
];
const PRICES = [
  { k: 'price_cents', label: 'Precio detal', type: 'money', req: true }, { k: 'offer_cents', label: 'Precio de oferta', type: 'money', help: 'Vacío = sin oferta' },
  { k: 'wholesale_cents', label: 'Precio al mayor', type: 'money', help: 'Se aplica desde el mínimo de piezas de Ajustes' },
  { k: 'is_demo_price', label: 'Precio de ejemplo (pendiente del precio real)', type: 'bool', wide: true },
];
const PRIVATE = [
  { k: 'cost_cents', label: 'Costo para emprendedoras (privado)', type: 'money' }, { k: 'suggested_cents', label: 'Precio sugerido de reventa', type: 'money' },
  { k: 'min_cents', label: 'Mínimo de reventa', type: 'money' }, { k: 'max_cents', label: 'Máximo de reventa', type: 'money' },
];
const BOX = [{ k: 'is_bundle', label: 'Es una caja o paquete (precio único, no suma al mayor)', type: 'bool', wide: true }, { k: 'bundle_pieces', label: 'Piezas en la caja', type: 'int', min: 1, maxv: 500 }];
const INSET = [
  { k: 'inset_enabled', label: 'Mostrar el cuadro pequeño en la tarjeta', type: 'bool', wide: true, help: 'Usa la foto con rol "Cuadro pequeño".' },
  { k: 'inset_title', label: 'Título breve', ph: 'Amatista', max: 40 }, { k: 'inset_note', label: 'Nota breve', ph: 'Cuarzo violeta · Brasil y Uruguay', max: 70, help: 'Aparece al pasar el cursor o al tocar el cuadro. Muy corta.' },
];
const PUB = [
  { k: 'status', label: 'Estado', type: 'select', options: [['published', 'Publicada'], ['draft', 'Borrador'], ['archived', 'Archivada']] },
  { k: 'in_catalog', label: 'Visible en la tienda (catálogo, "Todas", sus colecciones y categorías)', type: 'bool', wide: true, help: 'Desmárcala solo si quieres que la pieza se vea únicamente dentro de su look. Para esconderla del todo usa Borrador o Archivada.' },
  { k: 'featured', label: 'Destacada', type: 'bool', help: 'Sale en la sección "Destacadas" del inicio y primero en el catálogo.' }, { k: 'sort', label: 'Orden', type: 'int', help: 'Menor número = sale antes.' },
  { k: 'seo_title', label: 'Título para Google', max: 70, wide: true, help: 'Vacío = se genera solo' }, { k: 'seo_desc', label: 'Descripción para Google', type: 'textarea', rows: 2, max: 200, wide: true },
];

const VARIANTS = [
  { k: 'colors', label: 'Variantes con color', type: 'colors', wide: true },
  { k: 'variants', label: 'Largos o tallas', type: 'list', wide: true, help: 'Separadas por coma. Ej.: 40 cm, 45 cm, 50 cm. Vacío = sin opciones de largo.' },
];
// Dónde aparece: sin límite. La primera marcada (o la que ya era principal) da la etiqueta de la tarjeta y las migas de pan.
const WHERE = [
  { k: 'm_col', label: 'Colecciones', type: 'multi', help: 'Marca todas las colecciones donde debe verse. Sin límite.', addHref: '/admin/colecciones/nuevo', addLabel: '+ Nueva colección' },
  { k: 'm_cat', label: 'Categorías', type: 'multi', help: 'Ej.: un set puede estar en "Sets y conjuntos", "Collares" y "Pulseras" a la vez. También aparece en "Todas".', addHref: '/admin/categorias/nuevo', addLabel: '+ Nueva categoría' },
  { k: 'm_place', label: 'Lugares de la Bitácora', type: 'multi', help: 'La pieza se ve en cada lugar marcado (en la Bitácora del inicio y en la colección agrupada por lugar).', addHref: '/admin/lugares/nuevo', addLabel: '+ Nuevo lugar' },
  { k: 'in_bitacora', label: 'Mostrar en la Bitácora del inicio', type: 'bool', wide: true, help: 'Si la desmarcas, sigue en sus colecciones y en el catálogo, pero no en los capítulos de la Bitácora.' },
];
const MEM = { m_col: 'col', m_cat: 'cat', m_place: 'place' };
// Etiqueta de la tarjeta: la escribe la marca. Vacía = no se muestra.
export const TAG_SUGGEST = ['Bajo pedido', 'Pre orden', 'Oferta', 'Exclusivo', 'Semi exclusivo', 'Nuevo', 'Edición limitada', 'Últimas piezas', 'Más vendido'];
const TAG = [
  { k: 'tag_text', label: 'Texto de la etiqueta', max: 30, ph: 'Bajo pedido', suggest: TAG_SUGGEST, help: 'Escribe la que quieras o elige una sugerida. Vacío = la tarjeta no lleva etiqueta.' },
  { k: 'tag_bg', label: 'Color de fondo', type: 'color', def: '#FFFFFF', help: 'Vacío = blanco.' },
  { k: 'tag_fg', label: 'Color del texto', type: 'color', def: '#1D1815', help: 'Vacío = se elige solo para que se lea.' },
];
const fieldsFor = (role) => [...BASIC, ...TAG, ...VARIANTS, ...PRICES, ...(role === 'ADMIN' ? PRIVATE : []), ...BOX, ...INSET, ...PUB];

async function refs(db) {
  const [cols, cats, pls] = await Promise.all([db.all('SELECT id, name FROM collections ORDER BY sort'), db.all('SELECT id, name FROM categories ORDER BY sort'),
    db.all('SELECT id, name, direction FROM places ORDER BY sort')]);
  return { m_col: cols.map((r) => [r.id, r.name]), m_cat: cats.map((r) => [r.id, r.name]), m_place: pls.map((r) => [r.id, `${r.direction} · ${r.name}`]) };
}

export async function list(c) {
  const q = (c.url.searchParams.get('q') || '').trim().slice(0, 60);
  const col = c.url.searchParams.get('col') || '';
  const cat = c.url.searchParams.get('cat') || '';
  const st = c.url.searchParams.get('estado') || '';
  const where = [], args = [];
  if (q) { where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.stone LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (col === 'sin') where.push('NOT EXISTS (SELECT 1 FROM product_collections x WHERE x.product_id=p.id) AND p.collection_id IS NULL');
  else if (col) { where.push('(EXISTS (SELECT 1 FROM product_collections x JOIN collections cc ON cc.id=x.collection_id WHERE x.product_id=p.id AND cc.slug=?) OR c.slug=?)'); args.push(col, col); }
  if (cat) { where.push('(EXISTS (SELECT 1 FROM product_categories x JOIN categories kk ON kk.id=x.category_id WHERE x.product_id=p.id AND kk.slug=?) OR k.slug=?)'); args.push(cat, cat); }
  if (st === 'demo') where.push('p.is_demo_price=1');
  else if (st === 'provisional') where.push('p.provisional_name=1');
  else if (st === 'oculta') where.push("p.in_catalog=0 AND p.status='published'");
  else if (st === 'destacada') where.push('p.featured=1');
  else if (st === 'sinhover') where.push("NOT EXISTS (SELECT 1 FROM product_media m WHERE m.product_id=p.id AND m.role='hover')");
  else if (st) { where.push('p.status=?'); args.push(st); }
  const rows = await c.db.all(`SELECT p.id, p.slug, p.name, p.sku, p.price_cents, p.offer_cents, p.status, p.is_demo_price, p.provisional_name, p.in_catalog, p.in_bitacora, p.featured, p.inset_enabled, p.tag_text, p.tag_bg, p.tag_fg,
      c.name col, (SELECT m.path FROM product_media pm JOIN media m ON m.id=pm.media_id WHERE pm.product_id=p.id ORDER BY (pm.role='main') DESC, pm.sort LIMIT 1) img
      FROM products p LEFT JOIN collections c ON c.id=p.collection_id LEFT JOIN categories k ON k.id=p.category_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.sort, p.sort, p.id LIMIT 500`, args);
  const [cols, cats, pls, pc, pk, pp] = await Promise.all([c.db.all('SELECT id, slug, name FROM collections ORDER BY sort, id'), c.db.all('SELECT id, slug, name FROM categories ORDER BY sort, id'),
    c.db.all('SELECT id, name FROM places ORDER BY sort, id'),
    c.db.all('SELECT product_id, collection_id id FROM product_collections'), c.db.all('SELECT product_id, category_id id FROM product_categories'), c.db.all('SELECT product_id, place_id id FROM product_places')]);
  const names = (list, refs) => { const by = new Map(refs.map((r) => [r.id, r.name])); const m = new Map(); for (const r of list) { if (!m.has(r.product_id)) m.set(r.product_id, []); if (by.has(r.id)) m.get(r.product_id).push(by.get(r.id)); } return m; };
  const colN = names(pc, cols), catN = names(pk, cats), plN = names(pp, pls);
  const STATUS = { published: 'Publicada', draft: 'Borrador', archived: 'Archivada' };
  const pill = (r, k, on, label, title) => html`<button class="qpill${on ? ' on' : ''}" name="quick" value="${r.id}:${k}" title="${title}" aria-pressed="${on ? 'true' : 'false'}">${on ? '✓ ' : ''}${label}</button>`;
  const opt = (list, cur) => list.map((x) => html`<option value="${x.slug}"${x.slug === cur ? raw(' selected') : ''}>${x.name}</option>`);
  const body = html`<form class="filters" method="get">
  <input name="q" value="${q}" placeholder="Buscar por nombre, SKU o piedra" type="search">
  <select name="col"><option value="">Todas las colecciones</option>${opt(cols, col)}<option value="sin"${col === 'sin' ? raw(' selected') : ''}>Sin colección</option></select>
  <select name="cat"><option value="">Todas las categorías</option>${opt(cats, cat)}</select>
  <select name="estado"><option value="">Cualquier estado</option>${[['published', 'Publicadas'], ['draft', 'Borradores'], ['archived', 'Archivadas'], ['oculta', 'Ocultas del catálogo (solo en looks)'], ['destacada', 'Destacadas'], ['demo', 'Con precio de ejemplo'], ['provisional', 'Con nombre provisional'], ['sinhover', 'Sin foto al pasar el cursor']].map(([v, n]) => html`<option value="${v}"${v === st ? raw(' selected') : ''}>${n}</option>`)}</select>
  <button class="btn ghost">Filtrar</button></form>
<p class="help">Toca las etiquetas de cada pieza para activarlas o quitarlas al instante: <b>Visible</b> (se ve en la tienda, en "Todas" y en sus colecciones y categorías), <b>Destacada</b> (sale en "Destacadas" del inicio y primero en el catálogo) y <b>Bitácora</b> (se ve en el capítulo de su lugar). Marca varias piezas para hacer cambios en grupo.</p>
${rows.length ? html`<form method="post" action="/admin/piezas/acciones" class="bulkform" data-bulk>${csrf(c)}<input type="hidden" name="back" value="${c.url.pathname + c.url.search}">
<div class="bulkbar"><label class="chk"><input type="checkbox" data-check-all> Todas (${rows.length})</label><span class="bsel" data-bulk-count>0 marcadas</span>
  <select name="bulk_act" aria-label="Acción para las piezas marcadas"><option value="">Acción para las marcadas…</option>
    <optgroup label="Dónde aparece"><option value="add_col">Agregar a la colección…</option><option value="rm_col">Quitar de la colección…</option><option value="add_cat">Agregar a la categoría…</option><option value="rm_cat">Quitar de la categoría…</option><option value="add_place">Agregar al lugar de la Bitácora…</option><option value="rm_place">Quitar del lugar de la Bitácora…</option></optgroup>
    <optgroup label="Visibilidad"><option value="publish">Publicar (visible al público)</option><option value="draft">Pasar a borrador</option><option value="archive">Archivar</option><option value="show">Visible en la tienda</option><option value="hide">Ocultar del catálogo (solo en looks)</option><option value="feat_on">Marcar como destacadas</option><option value="feat_off">Quitar de destacadas</option><option value="bita_on">Mostrar en la Bitácora</option><option value="bita_off">Ocultar de la Bitácora</option></optgroup>
    <optgroup label="Etiqueta de la tarjeta"><option value="set_tag">Poner etiqueta…</option><option value="clear_tag">Quitar la etiqueta</option></optgroup>
    <optgroup label="Otras"><option value="delete">Eliminar</option></optgroup></select>
  <select name="bulk_col" aria-label="Colección" data-bulk-for="add_col rm_col" hidden><option value="">Elige la colección…</option>${cols.map((x) => html`<option value="${x.id}">${x.name}</option>`)}</select>
  <select name="bulk_cat" aria-label="Categoría" data-bulk-for="add_cat rm_cat" hidden><option value="">Elige la categoría…</option>${cats.map((x) => html`<option value="${x.id}">${x.name}</option>`)}</select>
  <select name="bulk_place" aria-label="Lugar" data-bulk-for="add_place rm_place" hidden><option value="">Elige el lugar…</option>${pls.map((x) => html`<option value="${x.id}">${x.name}</option>`)}</select>
  <span data-bulk-for="set_tag" hidden class="bulk-tag"><input name="bulk_tag" maxlength="30" placeholder="Ej.: Pre orden" list="dl_bulk_tag" aria-label="Texto de la etiqueta"><datalist id="dl_bulk_tag">${TAG_SUGGEST.map((x) => html`<option value="${x}">`)}</datalist>
    <label class="mini">Fondo <input type="color" name="bulk_tag_bg" value="#FFFFFF"></label><label class="mini">Texto <input type="color" name="bulk_tag_fg" value="#1D1815"></label></span>
  <button class="btn sm" name="bulk" value="1">Aplicar</button></div>
<div class="plist">${rows.map((r) => html`<div class="pitem prow${r.status !== 'published' ? ' off' : ''}">
  <label class="pck"><input type="checkbox" name="ids" value="${r.id}" aria-label="Marcar ${r.name}"></label>
  <a class="pimg" href="/admin/piezas/${r.id}">${r.img ? html`<img src="/media/${r.img}" alt="" loading="lazy">` : ''}</a>
  <span class="ptxt"><a href="/admin/piezas/${r.id}"><b>${r.name}</b></a><small>${(colN.get(r.id) || [r.col].filter(Boolean)).join(' · ') || 'Sin colección'}${catN.get(r.id)?.length ? ` — ${catN.get(r.id).join(', ')}` : ''}${plN.get(r.id)?.length ? ` — ${plN.get(r.id).join(', ')}` : ''} · ${r.sku}</small>
  <span class="tags">${badge(STATUS[r.status] || r.status, r.status === 'published' ? 'ok' : 'muted')}${pill(r, 'in_catalog', r.in_catalog, 'Visible', 'Se ve en la tienda, en "Todas" y en sus colecciones')}${pill(r, 'featured', r.featured, 'Destacada', 'Sale en "Destacadas" del inicio')}${pill(r, 'in_bitacora', r.in_bitacora, 'Bitácora', 'Se ve en el capítulo de su lugar en la Bitácora')}${r.tag_text ? html`<span class="ptag"${r.tag_bg || r.tag_fg ? html` style="${r.tag_bg ? `background:${r.tag_bg};` : ''}${r.tag_fg ? `color:${r.tag_fg};` : ''}"` : ''} title="Etiqueta de la tarjeta">${r.tag_text}</span>` : ''}${r.is_demo_price ? badge('Precio de ejemplo', 'warn') : ''}${r.provisional_name ? pill(r, 'provisional_name', 1, 'Nombre provisional', 'Toca para confirmar el nombre') : ''}${r.inset_enabled ? badge('Cuadro', 'muted') : ''}</span></span>
  <span class="pprice">${r.offer_cents != null ? html`<s>${money(r.price_cents)}</s> ` : ''}${money(r.offer_cents ?? r.price_cents)}</span>
  <span class="pacts"><a class="btn sm ghost" href="/admin/piezas/${r.id}">Editar</a>${r.status === 'published' ? html`<a class="btn sm ghost" href="/pieza/${r.slug}" target="_blank" rel="noopener">Ver ↗</a>` : html`<button class="btn sm ghost" name="quick" value="${r.id}:publish">Publicar</button>`}<button class="btn sm ghost bad" name="quick" value="${r.id}:delete" data-confirm-btn="¿Eliminar «${r.name}»? Si ya tiene pedidos, se archivará en su lugar.">Eliminar</button></span>
</div>`)}</div></form>` : empty('No hay piezas con esos filtros.')}`;
  return layout(c, { title: 'Piezas', active: 'products', body, actions: html`<a class="btn" href="/admin/piezas/nuevo">+ Agregar pieza</a>` });
}

// Cambios rápidos (una etiqueta de una pieza) y en grupo (varias piezas marcadas) desde el listado
const TOGGLES = ['in_catalog', 'featured', 'in_bitacora', 'provisional_name'];
export async function actions(c) {
  const { db } = c;
  const f = await readForm(c.req);
  const back0 = String(f.back || '/admin/piezas');
  const back = /^\/admin\/piezas(\?[\w%=&.+-]*)?$/.test(back0) ? back0 : '/admin/piezas';
  const go = (msg, bad = false) => redirect(`${back}${back.includes('?') ? '&' : '?'}${bad ? 'err' : 'msg'}=${encodeURIComponent(msg)}`, 303);
  const done = async (action, ids, data) => { await audit(db, c, action, 'products', ids.join(','), data); await afterWrite(c); invalidate(); };
  if (f.quick) {
    const [idS, k] = String(f.quick).split(':');
    const id = Number(idS);
    const p = Number.isInteger(id) ? await db.first('SELECT id, name, in_catalog, featured, in_bitacora, provisional_name FROM products WHERE id=?', [id]) : null;
    if (!p) return go('Esa pieza ya no existe.', true);
    if (TOGGLES.includes(k)) {
      const v = p[k] ? 0 : 1;
      await db.run(`UPDATE products SET ${k}=?, updated_at=? WHERE id=?`, [v, nowIso(), id]);
      await done('pieza_rapido', [id], { [k]: v });
      const label = { in_catalog: v ? 'ahora se ve en la tienda' : 'quedó oculta del catálogo (solo en looks)', featured: v ? 'ahora es destacada' : 'ya no es destacada', in_bitacora: v ? 'ahora se ve en la Bitácora' : 'ya no se ve en la Bitácora', provisional_name: v ? 'marcada con nombre provisional' : 'nombre confirmado' }[k];
      return go(`«${p.name}» ${label}.`);
    }
    if (k === 'publish') { await db.run("UPDATE products SET status='published', updated_at=? WHERE id=?", [nowIso(), id]); await done('publicar', [id]); return go(`«${p.name}» publicada.`); }
    if (k === 'delete') return removeProducts(c, [id], back);
    throw new HttpError(400);
  }
  const ids = [...new Set([].concat(f.ids ?? []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) return go('Marca al menos una pieza.', true);
  const act = String(f.bulk_act || '');
  const ph = ids.map(() => '?').join(',');
  const t = nowIso();
  const SIMPLE = { publish: ["status='published'"], draft: ["status='draft'"], archive: ["status='archived'", 'featured=0'], show: ['in_catalog=1'], hide: ['in_catalog=0'],
    feat_on: ['featured=1'], feat_off: ['featured=0'], bita_on: ['in_bitacora=1'], bita_off: ['in_bitacora=0'] };
  if (SIMPLE[act]) {
    await db.run(`UPDATE products SET ${SIMPLE[act].join(', ')}, updated_at=? WHERE id IN (${ph})`, [t, ...ids]);
    await done(`piezas_${act}`, ids);
    return go(`Listo: ${ids.length} pieza(s) actualizada(s).`);
  }
  const m = act.match(/^(add|rm)_(col|cat|place)$/);
  if (m) {
    const gid = Number(f[`bulk_${m[2]}`]);
    if (!Number.isInteger(gid) || gid < 1 || !(await db.first(`SELECT id FROM ${REL[m[2]].ref} WHERE id=?`, [gid]))) return go('Elige a dónde agregar o de dónde quitar las piezas.', true);
    if (m[1] === 'add') await addTo(db, m[2], gid, ids); else await removeFrom(db, m[2], gid, ids);
    await done(`piezas_${act}`, ids, { group: gid });
    return go(`Listo: ${ids.length} pieza(s) ${m[1] === 'add' ? 'agregada(s)' : 'quitada(s)'}.`);
  }
  if (act === 'set_tag' || act === 'clear_tag') {
    const hex = (x) => (/^#[0-9a-fA-F]{6}$/.test(String(x || '')) ? String(x) : '');
    const text = act === 'clear_tag' ? '' : String(f.bulk_tag || '').replace(/[\x00-\x1f\x7f<>]/g, '').trim().slice(0, 30);
    if (act === 'set_tag' && !text) return go('Escribe el texto de la etiqueta.', true);
    const bg = act === 'clear_tag' ? '' : hex(f.bulk_tag_bg).toUpperCase() === '#FFFFFF' ? '' : hex(f.bulk_tag_bg);
    const fg = act === 'clear_tag' ? '' : hex(f.bulk_tag_fg).toUpperCase() === '#1D1815' && !bg ? '' : hex(f.bulk_tag_fg);
    await db.run(`UPDATE products SET tag_text=?, tag_bg=?, tag_fg=?, updated_at=? WHERE id IN (${ph})`, [text, bg, fg, t, ...ids]);
    await done(`piezas_${act}`, ids, { text, bg, fg });
    return go(act === 'clear_tag' ? `Etiqueta quitada de ${ids.length} pieza(s).` : `Etiqueta «${text}» puesta en ${ids.length} pieza(s).`);
  }
  if (act === 'delete') return removeProducts(c, ids, back);
  return go('Elige una acción.', true);
}

// Elimina piezas. Las que ya están en pedidos no se borran (el historial las necesita): se archivan.
export async function removeProducts(c, ids, back = '/admin/piezas') {
  const { db } = c;
  let deleted = 0, archived = 0;
  for (const id of ids) {
    const p = await db.first('SELECT id, name FROM products WHERE id=?', [id]);
    if (!p) continue;
    const used = await db.n("SELECT COUNT(*) n FROM order_lines WHERE (kind='product' AND ref_id=?) OR (kind='look' AND snapshot LIKE ?)", [id, `%"id":${id},%`]);
    if (used) {
      await db.run("UPDATE products SET status='archived', featured=0, updated_at=? WHERE id=?", [nowIso(), id]);
      archived++;
      continue;
    }
    try {
      await db.batch([['DELETE FROM look_items WHERE product_id=?', [id]], ['DELETE FROM products WHERE id=?', [id]]]);
      deleted++;
    } catch (e) {
      if (!/FOREIGN KEY|constraint/i.test(String(e?.message))) throw e;
      await db.run("UPDATE products SET status='archived', featured=0, updated_at=? WHERE id=?", [nowIso(), id]);
      archived++;
    }
  }
  await audit(db, c, 'eliminar_piezas', 'products', ids.join(','), { deleted, archived });
  await afterWrite(c);
  invalidate();
  const msg = [deleted ? `${deleted} pieza(s) eliminada(s)` : '', archived ? `${archived} archivada(s) porque ya tienen pedidos` : ''].filter(Boolean).join(' y ') || 'No había nada que eliminar.';
  const to = back.startsWith('/admin/piezas/') ? '/admin/piezas' : back;
  return redirect(`${to}${to.includes('?') ? '&' : '?'}msg=${encodeURIComponent(msg + '.')}`, 303);
}

function validate(v) {
  if (v.offer_cents != null && v.offer_cents >= v.price_cents) throw new FormError('La oferta debe ser menor que el precio detal.');
  if (v.wholesale_cents != null && v.wholesale_cents > v.price_cents) throw new FormError('El precio al mayor no puede ser mayor que el precio detal.');
  // Si la oferta queda por debajo del precio al mayor, en el carrito se cobra el menor de los dos (nunca más caro por comprar más).
  if (v.lead_min_days > v.lead_max_days) throw new FormError('Los días mínimos de elaboración no pueden superar los máximos.');
  if (v.is_bundle && !v.bundle_pieces) throw new FormError('Indica cuántas piezas trae la caja.');
  if ('min_cents' in v && v.min_cents != null && v.max_cents != null && v.min_cents > v.max_cents) throw new FormError('El mínimo de reventa no puede superar el máximo.');
  if ('suggested_cents' in v && v.suggested_cents != null && ((v.min_cents != null && v.suggested_cents < v.min_cents) || (v.max_cents != null && v.suggested_cents > v.max_cents)))
    throw new FormError('El precio sugerido debe estar entre el mínimo y el máximo.');
  if (v.inset_title.length > 40 || v.inset_note.length > 70) throw new FormError('El título y la nota del cuadro pequeño deben ser muy breves.');
}

export async function edit(c, id) {
  const { db, user } = c;
  const isNew = id === 'nuevo';
  const FIELDS = fieldsFor(user.role);
  let row = isNew ? { status: 'published', in_catalog: 1, in_bitacora: 1, variants: '["40 cm","45 cm","50 cm"]', material: 'Cadena con baño de oro 18k', lead_min_days: 7, lead_max_days: 10, sort: 50, is_demo_price: 0, price_cents: 0 }
    : await db.first('SELECT * FROM products WHERE id=?', [id]);
  if (!row) throw new HttpError(404);
  if (isNew) {
    // Atajo desde una colección, categoría o lugar: la pieza nueva ya viene marcada ahí
    for (const [k, q] of [['m_col', 'col'], ['m_cat', 'cat'], ['m_place', 'lugar']]) { const x = Number(c.url.searchParams.get(q)); row[k] = x ? [x] : []; }
  } else {
    const mem = await forProduct(db, row.id);
    const withMain = (list, main) => [...new Set([main, ...list].filter((x) => x != null))];
    row.m_col = withMain(mem.col, row.collection_id); row.m_cat = withMain(mem.cat, row.category_id); row.m_place = withMain(mem.place, row.place_id);
  }
  let err = '';
  if (c.req.method === 'POST') {
    const f = await readForm(c.req);
    const a = f._action || 'save';
    if (!isNew && a !== 'save') return mediaAction(c, row, a, f);
    try {
      if (!f.slug && f.name) f.slug = slugify(f.name);
      const v = {};
      for (const fl of FIELDS) v[fl.k] = parseField(fl, f[fl.k]);
      if (v.sort == null) v.sort = row.sort ?? 50;
      if (v.lead_min_days == null) v.lead_min_days = row.lead_min_days ?? 7;
      if (v.lead_max_days == null) v.lead_max_days = row.lead_max_days ?? 10;
      validate(v);
      const mem = {};
      for (const fl of WHERE) if (MEM[fl.k]) mem[MEM[fl.k]] = parseField(fl, f[fl.k]);
      v.in_bitacora = parseField(WHERE[3], f.in_bitacora);
      // Principal: se conserva si sigue marcada; si no, la primera marcada
      for (const [rel, ids] of Object.entries(mem)) { const col = REL[rel].main; v[col] = ids.includes(row[col]) ? row[col] : ids[0] ?? null; }
      v.updated_at = nowIso();
      const ks = Object.keys(v);
      let nid = row.id;
      if (isNew) {
        ks.push('created_at');
        v.created_at = v.updated_at;
        nid = (await db.run(`INSERT INTO products(${ks.join(',')}) VALUES (${ks.map(() => '?').join(',')})`, ks.map((k) => v[k]))).id;
      } else await db.run(`UPDATE products SET ${ks.map((k) => `${k}=?`).join(',')} WHERE id=?`, [...ks.map((k) => v[k]), row.id]);
      await db.batch(Object.entries(mem).flatMap(([rel, ids]) => setStatements(nid, rel, ids, v[REL[rel].main]).stmts));
      const changed = isNew ? { name: v.name } : Object.fromEntries(ks.filter((k) => k !== 'updated_at' && String(row[k] ?? '') !== String(v[k] ?? '')).map((k) => [k, [row[k], v[k]]]));
      await audit(db, c, isNew ? 'crear' : 'editar', 'products', nid, changed);
      await afterWrite(c);
      return redirect(`/admin/piezas/${nid}?msg=${encodeURIComponent(isNew ? 'Pieza creada. Ahora agrega sus fotos.' : 'Guardado.')}${isNew ? '#fotos' : ''}`, 303);
    } catch (e) {
      if (e instanceof FormError) err = e.message;
      else if (/UNIQUE/i.test(String(e?.message))) err = 'Ya existe una pieza con esa dirección web. Usa otra.';
      else throw e;
      row = { ...row };
      for (const fl of FIELDS) {
        const r = f[fl.k];
        row[fl.k] = fl.type === 'money' ? (r ? Math.round(Number(String(r).replace(',', '.')) * 100) || null : null) : fl.type === 'bool' ? (r ? 1 : 0) : fl.type === 'list' ? JSON.stringify(String(r || '').split(',').map((s) => s.trim()).filter(Boolean)) : r;
      }
      for (const fl of WHERE) row[fl.k] = parseField(fl, f[fl.k]);
    }
  }
  const R = await refs(db);
  const pm = isNew ? [] : await db.all(`SELECT pm.id, pm.role, pm.sort, m.id mid, m.path, m.kind, m.alt FROM product_media pm JOIN media m ON m.id=pm.media_id WHERE pm.product_id=? ORDER BY pm.sort, pm.id`, [row.id]);
  const looks = isNew ? [] : await db.all('SELECT l.id, l.name FROM look_items i JOIN looks l ON l.id=i.look_id WHERE i.product_id=?', [row.id]);
  const sec = (t, fields, note = '') => html`<fieldset class="card"><legend>${t}</legend>${note ? html`<p class="help">${note}</p>` : ''}<div class="grid">${fields.map((fl) => field(fl, row[fl.k], { refs: R }))}</div></fieldset>`;
  const hoverM = pm.find((x) => x.role === 'hover'), hasHover = !!hoverM, hasInset = pm.some((x) => x.role === 'inset');
  const S = await db.settings();
  const needsHoverPhoto = !isNew && (!hoverM || !isPiecePhoto(hoverM.path));
  const body = html`${err ? html`<p class="flash bad" role="alert">${err}</p>` : ''}
${!isNew ? html`<section class="card" id="fotos"><h2>Fotos</h2>
  <p class="help">La <b>principal</b> se ve en la tarjeta; la de <b>"al pasar el cursor"</b> aparece al pasar el mouse (idealmente otra foto de la misma pieza). La del <b>cuadro pequeño</b> es opcional: se activa abajo.</p>
  ${needsHoverPhoto ? html`<p class="flash warn">${hasHover ? 'Al pasar el cursor se ve la foto del lugar o del look, porque el catálogo no trae una segunda foto de esta pieza. Se queda así hasta que subas la nueva.' : 'Falta la foto "al pasar el cursor".'}</p>
  ${promptBox('Prompt para crear la segunda foto con IA', hoverPrompt(row, S['media.prompt_style']), 'Cópialo en tu herramienta de IA junto con la foto principal como referencia. Revisa que la pieza salga igual antes de subirla con el rol "Al pasar el cursor".')}` : ''}
  <form method="post" class="mgrid">${csrf(c)}<input type="hidden" name="_action" value="media_save">
    ${pm.map((m, i) => html`<div class="mcell"><img src="/media/${m.path}" alt="" loading="lazy">
      <select name="role_${m.id}" aria-label="Rol de la foto">${ROLES.map(([v, n]) => html`<option value="${v}"${m.role === v ? raw(' selected') : ''}>${n}</option>`)}</select>
      <input name="sort_${m.id}" value="${i}" inputmode="numeric" aria-label="Orden" class="sm">
      <button class="link bad" name="_remove" value="${m.id}" formnovalidate>Quitar</button></div>`)}
    ${pm.length ? html`<div class="bar wide"><button class="btn sm">Guardar fotos</button></div>` : ''}
  </form>
  <form method="post" class="addmedia" data-mpick-form>${csrf(c)}<input type="hidden" name="_action" value="media_add"><input type="hidden" name="media_id" value="">
    <select name="role" aria-label="Rol de la nueva foto">${ROLES.map(([v, n]) => html`<option value="${v}"${(!pm.length && v === 'main') || (pm.length && !hasHover && v === 'hover') ? raw(' selected') : ''}>${n}</option>`)}</select>
    <button type="button" class="btn sm" data-pick-add>Agregar foto (elegir o subir)</button></form>
</section>` : html`<p class="flash">Guarda la pieza para poder agregar fotos.</p>`}
<form method="post" class="form" data-dirty>${csrf(c)}
  ${sec('Datos de la pieza', BASIC)}
  ${sec('Dónde aparece', WHERE, 'La pieza se ve solo en las colecciones, categorías y lugares que marques (y en "Todas" del catálogo). Lo que no marques, no la muestra.')}
  ${sec('Etiqueta de la tarjeta', TAG, 'La que se ve sobre la foto: Bajo pedido, Pre orden, Oferta, Exclusivo… La decides tú en cada pieza, con el color que quieras.')}
  <div class="tagprev" data-tagprev aria-hidden="true"><span></span><small>Así se verá en la tarjeta</small></div>
  ${sec('Variantes', VARIANTS, 'Por ejemplo, los colores de cuarzo disponibles. En la tienda se ven como pequeñas muestras al pasar el cursor sobre la pieza, y la clienta elige una al pedir.')}
  ${sec('Precios', PRICES, 'Montos en USD. El servidor recalcula todo en cada pedido; los pedidos ya creados conservan su precio.')}
  ${user.role === 'ADMIN' ? sec('Programa Emprendedoras (privado)', PRIVATE, 'Nunca se muestran en la tienda ni en el código de la página.') : ''}
  ${user.role === 'ADMIN' && !isNew ? html`<section class="card"><h2>Costo de producción</h2><p>${row.prod_cost_cents != null ? html`Costo actual: <b>${money(row.prod_cost_cents)}</b> (materiales + mano de obra). ` : 'Todavía no tiene receta de materiales. '}<a class="btn sm ghost" href="/admin/costos/${row.id}">Abrir la estructura de costos</a></p></section>` : ''}
  ${sec('Caja o paquete', BOX)}
  ${sec('Cuadro pequeño (opcional)', INSET, hasInset ? 'Si es una piedra, escribe su nombre y de dónde proviene: aparece al pasar el cursor o al tocar el cuadro. Si es otra foto, deja el título vacío.' : 'Primero agrega una foto con el rol "Cuadro pequeño".')}
  ${!isNew && row.inset_title ? promptBox(`Prompt para la foto de la piedra (${row.inset_title})`, stonePrompt(row.inset_title, S['media.prompt_stone_style']), 'Para crear o reemplazar la foto del cuadro pequeño. Súbela con el rol "Cuadro pequeño".') : ''}
  ${sec('Publicación y SEO', PUB)}
  <div class="bar sticky"><button class="btn">Guardar</button>${!isNew ? html`<a class="link" href="/pieza/${row.slug}" target="_blank" rel="noopener">Ver en la tienda ↗</a>` : ''}</div>
</form>
${looks.length ? html`<p class="help">Aparece en los looks: ${looks.map((l, i) => html`${i ? ', ' : ''}<a href="/admin/looks/${l.id}">${l.name}</a>`)}</p>` : ''}
${!isNew ? html`<div class="row-actions"><form method="post">${csrf(c)}<input type="hidden" name="_action" value="duplicate"><button class="btn ghost sm">Duplicar pieza</button></form>
<form method="post" data-confirm="¿Archivar esta pieza? Dejará de verse en la tienda, pero los pedidos anteriores la conservan.">${csrf(c)}<input type="hidden" name="_action" value="archive"><button class="btn ghost sm">Archivar</button></form>
<form method="post" data-confirm="¿Eliminar esta pieza para siempre? Se borra de la tienda, de sus colecciones y de sus looks. Si ya tiene pedidos, se archivará en su lugar.">${csrf(c)}<input type="hidden" name="_action" value="delete"><button class="btn ghost sm bad">Eliminar</button></form></div>` : ''}`;
  return layout(c, { title: isNew ? 'Nueva pieza' : row.name, active: 'products', body, actions: html`<a class="btn ghost" href="/admin/piezas">← Piezas</a>` });
}

async function mediaAction(c, row, a, f) {
  const { db } = c;
  const back = (msg, err) => redirect(`/admin/piezas/${row.id}?${err ? 'err' : 'msg'}=${encodeURIComponent(msg)}#fotos`, 303);
  if (a === 'media_add') {
    const mid = Number(f.media_id);
    const role = ROLES.some(([r]) => r === f.role) ? f.role : 'gallery';
    if (!mid || !(await db.first('SELECT id FROM media WHERE id=?', [mid]))) return back('Elige una foto.', true);
    const n = await db.n('SELECT COUNT(*) n FROM product_media WHERE product_id=?', [row.id]);
    const stmts = [];
    if (role !== 'gallery') stmts.push(["UPDATE product_media SET role='gallery' WHERE product_id=? AND role=?", [row.id, role]]);
    stmts.push(['INSERT INTO product_media(product_id,media_id,role,sort) VALUES (?,?,?,?)', [row.id, mid, role, n]]);
    await db.batch(stmts);
    await audit(db, c, 'foto_agregada', 'products', row.id, { media: mid, role });
    await afterWrite(c);
    return back('Foto agregada.');
  }
  if (a === 'media_save') {
    const pm = await db.all('SELECT id FROM product_media WHERE product_id=?', [row.id]);
    if (f._remove) {
      await db.run('DELETE FROM product_media WHERE id=? AND product_id=?', [Number(f._remove), row.id]);
      await afterWrite(c);
      return back('Foto quitada de la pieza (sigue en la biblioteca de fotos).');
    }
    const seen = new Set();
    const stmts = [];
    for (const { id } of pm) {
      let role = ROLES.some(([r]) => r === f[`role_${id}`]) ? f[`role_${id}`] : 'gallery';
      if (role !== 'gallery' && seen.has(role)) role = 'gallery';
      seen.add(role);
      stmts.push(['UPDATE product_media SET role=?, sort=? WHERE id=? AND product_id=?', [role, Number.parseInt(f[`sort_${id}`], 10) || 0, id, row.id]]);
    }
    if (stmts.length) await db.batch(stmts);
    await afterWrite(c);
    return back('Fotos guardadas.');
  }
  if (a === 'duplicate') {
    const cols = Object.keys(row).filter((k) => !['id', 'slug', 'name', 'sku', 'status', 'created_at', 'updated_at', 'featured'].includes(k));
    let slug = `${row.slug}-copia`;
    for (let i = 2; await db.first('SELECT 1 x FROM products WHERE slug=?', [slug]); i++) slug = `${row.slug}-copia-${i}`;
    const t = nowIso();
    const nid = (await db.run(`INSERT INTO products(${cols.join(',')},slug,name,sku,status,featured,created_at,updated_at) VALUES (${cols.map(() => '?').join(',')},?,?,?,'draft',0,?,?)`,
      [...cols.map((k) => row[k]), slug, `${row.name} (copia)`, `${row.sku}-C`, t, t])).id;
    await db.run('INSERT INTO product_media(product_id,media_id,role,sort) SELECT ?, media_id, role, sort FROM product_media WHERE product_id=?', [nid, row.id]);
    for (const r of Object.values(REL)) await db.run(`INSERT INTO ${r.table}(product_id,${r.key},sort) SELECT ?, ${r.key}, sort FROM ${r.table} WHERE product_id=?`, [nid, row.id]);
    await audit(db, c, 'duplicar', 'products', nid, { from: row.id });
    return redirect(`/admin/piezas/${nid}?msg=${encodeURIComponent('Copia creada como borrador.')}`, 303);
  }
  if (a === 'delete') return removeProducts(c, [row.id], '/admin/piezas');
  if (a === 'archive') {
    await db.run("UPDATE products SET status='archived', featured=0, updated_at=? WHERE id=?", [nowIso(), row.id]);
    await audit(db, c, 'archivar', 'products', row.id);
    await afterWrite(c);
    return redirect(`/admin/piezas?msg=${encodeURIComponent('Pieza archivada.')}`, 303);
  }
  throw new HttpError(400);
}

export { mediaMap };
