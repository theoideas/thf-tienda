// Panel → Sitio → Banners y páginas. Cada banner y cada sección de las páginas con sus textos, botones, fotos y videos,
// en el mismo orden en que se ven en la tienda. Las piezas, colecciones y lugares se editan en sus propias secciones.
import { html, raw } from '../lib/html.js';
import { nowIso } from '../lib/db.js';
import { audit } from '../lib/security.js';
import { readForm, redirect } from '../http.js';
import { afterWrite } from './common.js';
import { csrf, layout } from './ui.js';
import { PAGES, allSections, invalidateContent, loadContent } from '../lib/content.js';

const NAMES = {
  'home_hero.0': 'Portada: el banner principal del inicio', 'home_hero.1': 'Nuestra esencia', 'home_bita.0': 'La Bitácora: título y texto',
  'home_colls.0': 'Colecciones: título y texto', 'home_feat.0': 'Piezas destacadas: títulos y botones', 'home_looks.0': 'Compra el look: título y botón',
  'home_invite.0': 'Banner de los programas (Embajadoras y Emprendedoras)', 'home_invite.1': 'Otras formas de comprar (Caja y Personalizada)',
  'home_after.0': 'Franja "Venezuela sigue latiendo"', 'home_after.1': 'Hecho a mano: nuestro taller', 'home_after.2': 'Franja de Guías y ebooks',
  'caja.0': 'Banner de la Caja de joyería', 'personalizada.0': 'Banner de Joyería personalizada', 'programas.0': 'Banner de Programas (portada /programas)', 'programas.2': 'Página de Embajadoras (/embajadoras)', 'programas.3': 'Página de Emprendedoras (/emprendedoras)', 'programas.6': 'Confianza y preguntas (se ve en las tres páginas)',
};
const TABS = [['banners', 'Banners'], ...PAGES.map((p) => [p.id, p.name])];
const SAFE_LINK = /^(\/[\w\-./#?=&%]*|#[\w-]+|https:\/\/[^\s"'<>]+)$/;

export async function page(c) {
  const { db } = c;
  const tab = TABS.some(([id]) => id === c.url.searchParams.get('p')) ? c.url.searchParams.get('p') : 'banners';
  const secs = allSections();
  if (c.req.method === 'POST') {
    const f = await readForm(c.req);
    const sec = secs.find((s) => s.key === f._sec);
    if (!sec) return redirect(`/admin/tienda?p=${tab}&err=${encodeURIComponent('Esa sección ya no existe.')}`, 303);
    const back = (q) => redirect(`/admin/tienda?p=${tab}&${q}#s-${sec.key.replace('.', '-')}`, 303);
    const stmts = [];
    if (f._action === 'restore') {
      for (const fl of sec.fields) stmts.push(['DELETE FROM site_content WHERE key=?', [fl.key]]);
      stmts.push(['DELETE FROM site_content WHERE key=?', [`sec:${sec.key}`]]);
    } else {
      const put = (k, v) => stmts.push([`INSERT INTO site_content(key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`, [k, v, nowIso()]]);
      const del = (k) => stmts.push(['DELETE FROM site_content WHERE key=?', [k]]);
      const media = new Map((await db.all('SELECT id, path FROM media')).map((m) => [String(m.id), `/media/${m.path}`]));
      for (const fl of sec.fields) {
        const raw0 = f[`f_${fl.key}`];
        if (raw0 == null) continue;
        let v;
        if (fl.type === 'image' || fl.type === 'video') v = raw0 === '' ? fl.def : media.get(String(raw0)) || fl.def;
        else {
          v = String(raw0).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 2000);
          if (fl.type === 'link' && v && !SAFE_LINK.test(v)) return back(`err=${encodeURIComponent(`"${v}" no es un enlace válido. Usa una página de la tienda (/catalogo) o un enlace que empiece con https://`)}`);
          if (fl.type === 'link' && !v) v = fl.def;
        }
        if (v === fl.def) del(fl.key); else put(fl.key, v);
      }
      if (f.show) del(`sec:${sec.key}`); else put(`sec:${sec.key}`, 'hide');
    }
    await db.batch(stmts);
    invalidateContent();
    await audit(db, c, f._action === 'restore' ? 'contenido_restaurar' : 'contenido', 'site_content', sec.key, null);
    await afterWrite(c);
    return back(`msg=${encodeURIComponent(f._action === 'restore' ? 'Volvió al diseño original.' : 'Guardado. Ya se ve en la tienda.')}`);
  }
  invalidateContent();
  const C = await loadContent(db);
  const mediaRows = await db.all('SELECT id, kind, path FROM media');
  const idByUrl = new Map(mediaRows.map((m) => [`/media/${m.path}`, m.id]));
  const list = tab === 'banners' ? secs.filter((s) => s.banner) : secs.filter((s) => s.page.id === tab);
  const cur = (fl) => (C.has(fl.key) ? C.get(fl.key) : fl.def);
  const changed = (s) => s.fields.some((fl) => C.has(fl.key)) || C.has(`sec:${s.key}`);
  const fieldHtml = (fl) => {
    const v = cur(fl), name = `f_${fl.key}`;
    if (fl.type === 'image' || fl.type === 'video') {
      return html`<div class="cfld media"><span class="lbl">${fl.label}</span><div class="mpick" data-mpick data-orig="${fl.def}"${fl.type === 'video' ? raw(' data-kind="video"') : ''}><input type="hidden" name="${name}" value="${idByUrl.get(v) || ''}">
        <span class="mprev">${fl.type === 'video' ? html`<video src="${v}" muted preload="metadata"></video>` : html`<img src="${v}" alt="">`}</span>
        <button type="button" class="btn sm ghost" data-pick>Cambiar ${fl.type === 'video' ? 'video' : 'foto'}</button><button type="button" class="btn sm ghost" data-unpick${C.has(fl.key) ? '' : raw(' hidden')}>Volver a la original</button></div></div>`;
    }
    const big = /^(Título|Subtítulo)/.test(fl.label);
    return html`<label class="cfld${big ? ' big' : ''}${fl.type === 'link' ? ' is-link' : ''}"><span class="lbl">${fl.label}</span>${fl.type === 'textarea' ? html`<textarea name="${name}" rows="3">${v}</textarea>` : html`<input name="${name}" value="${v}" maxlength="2000"${fl.type === 'link' ? raw(' placeholder="/catalogo o https://…"') : ''}>`}</label>`;
  };
  const body = html`<nav class="tabs ctabs">${TABS.map(([id, name]) => html`<a href="/admin/tienda?p=${id}"${id === tab ? raw(' aria-current="page"') : ''}>${name}</a>`)}<a href="/admin/ajustes#tienda">Colores y barra de aviso</a></nav>
<p class="intro">${tab === 'banners' ? 'Los banners grandes de la tienda. Cambia textos, botones, fotos o videos y toca Guardar en ese banner.' : 'Las secciones de esta página, en el mismo orden en que se ven.'} Si borras un texto, ese texto no se muestra. Desmarca <b>Mostrar esta sección</b> para esconderla completa. <b>Volver al diseño original</b> deshace los cambios de esa sección. Las piezas, colecciones y lugares se editan en Catálogo.</p>
${list.map((s) => html`<section class="card csec" id="s-${s.key.replace('.', '-')}">
<form method="post">${csrf(c)}<input type="hidden" name="_sec" value="${s.key}">
<header class="csec-h"><div><h2>${NAMES[s.key] || s.name}</h2><small class="muted">${s.page.name}${changed(s) ? ' · con cambios' : ''}</small></div>
  <div class="csec-acts"><label class="chk"><input type="checkbox" name="show" value="1"${C.get(`sec:${s.key}`) === 'hide' ? '' : raw(' checked')}> Mostrar esta sección</label><a class="btn sm ghost" href="${s.anchor.startsWith('/') ? s.anchor : s.page.url + s.anchor}" target="_blank" rel="noopener">Ver en la tienda ↗</a></div></header>
<div class="cfields">${s.fields.map(fieldHtml)}</div>
<div class="bar"><button class="btn">Guardar</button>${changed(s) ? html`<button class="btn ghost sm" name="_action" value="restore" data-confirm-btn="¿Volver al diseño original de esta sección? Se pierden los cambios que hiciste aquí.">Volver al diseño original</button>` : ''}</div>
</form></section>`)}`;
  return layout(c, { title: 'Banners y páginas', active: 'store', body });
}
