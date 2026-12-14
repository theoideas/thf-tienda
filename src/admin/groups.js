// Colecciones, categorías y lugares de la Bitácora: ver sus piezas, agregar y quitar varias a la vez, sin límite.
import { html } from '../lib/html.js';
import { nowIso } from '../lib/db.js';
import { addTo, removeFrom, REL } from '../lib/membership.js';
import { audit } from '../lib/security.js';
import { redirect } from '../http.js';
import { afterWrite } from './common.js';
import { badge, csrf } from './ui.js';

const STATUS = { published: 'Publicada', draft: 'Borrador', archived: 'Archivada' };
const NEW_Q = { col: 'col', cat: 'cat', place: 'lugar' };

async function piecesOf(db, rel, groupId) {
  const r = REL[rel];
  return db.all(`SELECT p.id, p.name, p.sku, p.status, p.in_catalog, p.in_bitacora,
      (SELECT m.path FROM product_media pm JOIN media m ON m.id=pm.media_id WHERE pm.product_id=p.id ORDER BY (pm.role='main') DESC, pm.sort LIMIT 1) img,
      (CASE WHEN p.${r.main}=? OR EXISTS (SELECT 1 FROM ${r.table} x WHERE x.product_id=p.id AND x.${r.key}=?) THEN 1 ELSE 0 END) inside
      FROM products p WHERE p.status<>'archived' ORDER BY p.sort, p.id`, [groupId, groupId]);
}

export async function membersBox(c, rel, groupId, key) {
  const all = await piecesOf(c.db, rel, groupId);
  const inside = all.filter((p) => p.inside), outside = all.filter((p) => !p.inside);
  const item = (p, checked) => html`<label class="ai${p.status !== 'published' || !p.in_catalog ? ' dim' : ''}" data-txt="${p.name} ${p.sku}"><input type="checkbox" name="ids" value="${p.id}"${checked ? ' checked' : ''}>
    ${p.img ? html`<img src="/media/${p.img}" alt="" loading="lazy">` : html`<span class="pimg"></span>`}
    <span><b>${p.name}</b><small>${STATUS[p.status] || p.status}${p.status === 'published' && !p.in_catalog ? ' · solo en looks' : ''}${rel === 'place' && !p.in_bitacora ? ' · oculta en la Bitácora' : ''} · <a href="/admin/piezas/${p.id}">editar</a></small></span></label>`;
  const what = { col: 'esta colección', cat: 'esta categoría', place: 'este lugar' }[rel];
  return html`<section class="card" id="piezas"><h2>Piezas de ${what} <small class="muted">(${inside.length})</small></h2>
<p class="help">Una pieza puede estar en varias colecciones, categorías y lugares a la vez. Las publicadas se ven en la tienda; las de borrador no. ${rel === 'place' ? 'Aquí también puedes ocultar o mostrar piezas en la Bitácora del inicio sin quitarlas del lugar.' : ''}</p>
${inside.length ? html`<form method="post" action="/admin/${key}/${groupId}#piezas">${csrf(c)}
  <div class="assign">${inside.map((p) => item(p, false))}</div>
  <div class="assign-tools"><button class="btn sm ghost bad" name="_action" value="members_rm">Quitar las marcadas</button>
  ${rel === 'place' ? html`<button class="btn sm ghost" name="_action" value="members_bita_off">Ocultar las marcadas de la Bitácora</button><button class="btn sm ghost" name="_action" value="members_bita_on">Mostrar las marcadas en la Bitácora</button>` : ''}
  <button class="btn sm ghost" name="_action" value="members_publish">Publicar las marcadas</button></div></form>` : html`<p class="flash warn">Todavía no tiene piezas. Agrégalas abajo.</p>`}
<h3 style="margin-top:22px">Agregar piezas</h3>
<form method="post" action="/admin/${key}/${groupId}#piezas">${csrf(c)}
  <div class="assign-tools"><input type="search" placeholder="Buscar pieza por nombre o SKU" data-filter-list="addlist-${key}" aria-label="Buscar pieza">
  <button class="btn sm" name="_action" value="members_add">Agregar las marcadas</button><a class="btn sm ghost" href="/admin/piezas/nuevo?${NEW_Q[rel]}=${groupId}">+ Crear una pieza nueva aquí</a></div>
  ${outside.length ? html`<div class="assign" id="addlist-${key}">${outside.map((p) => item(p, false))}</div>` : html`<p class="help">Todas las piezas ya están aquí.</p>`}
</form></section>`;
}

export async function membersAction(c, rel, groupId, key, f) {
  const { db } = c;
  const ids = [...new Set([].concat(f.ids ?? []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  const back = (msg, bad) => redirect(`/admin/${key}/${groupId}?${bad ? 'err' : 'msg'}=${encodeURIComponent(msg)}#piezas`, 303);
  if (!ids.length) return back('Marca al menos una pieza.', true);
  const a = f._action;
  let msg = '';
  if (a === 'members_add') { const n = await addTo(db, rel, groupId, ids); msg = `${n || ids.length} pieza(s) agregada(s).`; }
  else if (a === 'members_rm') { await removeFrom(db, rel, groupId, ids); msg = `${ids.length} pieza(s) quitada(s). Siguen en sus otras colecciones y en el catálogo.`; }
  else {
    const set = { members_bita_on: 'in_bitacora=1', members_bita_off: 'in_bitacora=0', members_publish: "status='published', in_catalog=1" }[a];
    if (!set) return back('Acción no válida.', true);
    await db.run(`UPDATE products SET ${set}, updated_at=? WHERE id IN (${ids.map(() => '?').join(',')})`, [nowIso(), ...ids]);
    msg = `${ids.length} pieza(s) actualizada(s).`;
  }
  await audit(db, c, a, REL[rel].ref, groupId, { ids });
  await afterWrite(c);
  return back(msg);
}

export { badge };
