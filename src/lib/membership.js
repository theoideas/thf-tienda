// Pertenencia múltiple (versión 5): una pieza puede estar en varias colecciones, categorías y lugares de la Bitácora.
// La columna de products (collection_id, category_id, place_id) guarda el valor PRINCIPAL: el que da la etiqueta de la tarjeta y las migas de pan.
// Siempre se mantiene sincronizada: si la principal deja de estar en la lista, pasa a ser la primera que quede (o ninguna).
import { nowIso } from './db.js';

export const REL = {
  col: { table: 'product_collections', key: 'collection_id', main: 'collection_id', ref: 'collections' },
  cat: { table: 'product_categories', key: 'category_id', main: 'category_id', ref: 'categories' },
  place: { table: 'product_places', key: 'place_id', main: 'place_id', ref: 'places' },
};

const uniqIds = (ids) => [...new Set([].concat(ids ?? []).map((x) => Number.parseInt(x, 10)).filter((x) => Number.isInteger(x) && x > 0))];

// Todas las pertenencias de una vez: Map(product_id → [ids]) por relación
export async function loadAll(db) {
  const out = {};
  for (const [k, r] of Object.entries(REL)) {
    const m = new Map();
    for (const row of await db.all(`SELECT product_id, ${r.key} id FROM ${r.table} ORDER BY sort, ${r.key}`)) {
      if (!m.has(row.product_id)) m.set(row.product_id, []);
      m.get(row.product_id).push(row.id);
    }
    out[k] = m;
  }
  return out;
}

// Ids de una pieza para una relación, con la principal primero (y aunque falte la fila en la tabla puente)
export function idsOf(map, p, rel) {
  const main = p[REL[rel].main];
  const list = map?.get(p.id) || [];
  return uniqIds([main, ...list]);
}

export async function forProduct(db, productId) {
  const out = {};
  for (const [k, r] of Object.entries(REL)) out[k] = (await db.all(`SELECT ${r.key} id FROM ${r.table} WHERE product_id=? ORDER BY sort, ${r.key}`, [productId])).map((x) => x.id);
  return out;
}

// Reemplaza la lista completa de una pieza (desde su ficha). Devuelve el id principal resultante.
export function setStatements(productId, rel, ids, currentMain) {
  const r = REL[rel];
  const list = uniqIds(ids);
  const main = list.includes(currentMain) ? currentMain : list[0] ?? null;
  const stmts = [[`DELETE FROM ${r.table} WHERE product_id=?`, [productId]]];
  list.forEach((id, i) => stmts.push([`INSERT INTO ${r.table}(product_id,${r.key},sort) VALUES (?,?,?)`, [productId, id, i]]));
  stmts.push([`UPDATE products SET ${r.main}=?, updated_at=? WHERE id=?`, [main, nowIso(), productId]]);
  return { stmts, main, list };
}

// Agrega varias piezas a un grupo (desde la colección, la categoría o el lugar)
export async function addTo(db, rel, groupId, productIds) {
  const r = REL[rel];
  const ids = uniqIds(productIds);
  if (!ids.length) return 0;
  const have = new Set((await db.all(`SELECT product_id FROM ${r.table} WHERE ${r.key}=?`, [groupId])).map((x) => x.product_id));
  const stmts = [];
  for (const pid of ids) {
    if (!have.has(pid)) stmts.push([`INSERT INTO ${r.table}(product_id,${r.key},sort) VALUES (?,?,?)`, [pid, groupId, 50]]);
    // Si la pieza no tenía principal, esta pasa a serlo
    stmts.push([`UPDATE products SET ${r.main}=?, updated_at=? WHERE id=? AND ${r.main} IS NULL`, [groupId, nowIso(), pid]]);
  }
  await db.batch(stmts);
  return ids.filter((x) => !have.has(x)).length;
}

// Quita piezas de un grupo. Si era su principal, la principal pasa a la siguiente que tenga (o queda vacía).
export async function removeFrom(db, rel, groupId, productIds) {
  const r = REL[rel];
  const ids = uniqIds(productIds);
  for (const pid of ids) {
    await db.run(`DELETE FROM ${r.table} WHERE product_id=? AND ${r.key}=?`, [pid, groupId]);
    const p = await db.first(`SELECT ${r.main} m FROM products WHERE id=?`, [pid]);
    if (p && p.m === groupId) {
      const next = await db.first(`SELECT ${r.key} id FROM ${r.table} WHERE product_id=? ORDER BY sort, ${r.key} LIMIT 1`, [pid]);
      await db.run(`UPDATE products SET ${r.main}=?, updated_at=? WHERE id=?`, [next ? next.id : null, nowIso(), pid]);
    }
  }
  return ids.length;
}

// Antes de borrar una colección, categoría o lugar: las piezas que la tenían como principal pasan a otra de las suyas
export async function detachGroup(db, rel, groupId) {
  const r = REL[rel];
  const pids = (await db.all(`SELECT id FROM products WHERE ${r.main}=?`, [groupId])).map((x) => x.id);
  await db.run(`DELETE FROM ${r.table} WHERE ${r.key}=?`, [groupId]);
  for (const pid of pids) {
    const next = await db.first(`SELECT ${r.key} id FROM ${r.table} WHERE product_id=? ORDER BY sort, ${r.key} LIMIT 1`, [pid]);
    await db.run(`UPDATE products SET ${r.main}=? WHERE id=?`, [next ? next.id : null, pid]);
  }
  if (rel === 'col') await db.run('UPDATE looks SET collection_id=NULL WHERE collection_id=?', [groupId]);
  if (rel === 'place') await db.run('UPDATE looks SET place_id=NULL WHERE place_id=?', [groupId]);
}

// Ids de colección de varias filas de products (para temporadas y cupones por colección en el servidor)
export async function attachCols(db, rows) {
  const list = rows.filter(Boolean);
  if (!list.length) return rows;
  const ids = [...new Set(list.map((p) => p.id))];
  const found = await db.all(`SELECT product_id, collection_id FROM product_collections WHERE product_id IN (${ids.map(() => '?').join(',')})`, ids);
  for (const p of list) p._cols = uniqIds([p.collection_id, ...found.filter((x) => x.product_id === p.id).map((x) => x.collection_id)]);
  return rows;
}

// Copia las columnas principales a las tablas puente (instalaciones existentes; idempotente)
export async function backfill(db) {
  for (const r of Object.values(REL)) {
    await db.run(`INSERT INTO ${r.table}(product_id,${r.key},sort) SELECT p.id, p.${r.main}, 0 FROM products p
      WHERE p.${r.main} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${r.table} x WHERE x.product_id=p.id AND x.${r.key}=p.${r.main})`);
  }
}
