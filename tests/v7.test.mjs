// Pruebas de la versión 7: los datos de contacto oficiales (@thfaccesorios / info@thfaccesorios.com)
// llegan al pie de página y al SEO sin pisar valores cambiados a mano en el panel.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeEnv } from '../dev/server.mjs';
import { DB, nowIso } from '../src/lib/db.js';
import { MIGRATIONS, MIGRATIONS_PG, SCHEMA, SCHEMA_PG, LATEST } from '../src/lib/schema.js';
import { ensureMigrated, resetMigrationCache } from '../src/lib/migrate.js';

// Una instalación que quedó en la versión 6, con los datos de contacto dados.
async function dbV6(ig, email) {
  const env = await makeEnv();
  const db = new DB(env.DB);
  await db.batch((db.pg ? SCHEMA_PG : SCHEMA).map((s) => [s, []]));
  await db.run('INSERT INTO schema_version(version, applied_at) VALUES (1,?)', [nowIso()]);
  for (const m of (db.pg ? MIGRATIONS_PG : MIGRATIONS).filter((x) => x.version <= 6 && x.version >= 2)) {
    await db.batch([...m.sql.map((s) => [s, []]), ['INSERT INTO schema_version(version, applied_at) VALUES (?,?)', [m.version, nowIso()]]]);
  }
  await db.setSetting('contact.instagram', ig, null, 'test');
  await db.setSetting('contact.email', email, null, 'test');
  resetMigrationCache();
  return db;
}

test('migración desde la versión 6: el footer pasa a @thfaccesorios y info@thfaccesorios.com', async () => {
  const db = await dbV6('@thfjoyeria', 'thfjoyeria@gmail.com');
  await ensureMigrated(db);
  assert.equal(await db.n('SELECT MAX(version) n FROM schema_version'), LATEST);
  assert.equal(await db.setting('contact.instagram'), '@thfaccesorios');
  assert.equal(await db.setting('contact.email'), 'info@thfaccesorios.com');
  resetMigrationCache();
});

test('migración desde la versión 6: no toca un contacto cambiado a mano en el panel', async () => {
  const db = await dbV6('@otra-cuenta', 'hola@ejemplo.com');
  await ensureMigrated(db);
  assert.equal(await db.setting('contact.instagram'), '@otra-cuenta');
  assert.equal(await db.setting('contact.email'), 'hola@ejemplo.com');
  resetMigrationCache();
});
