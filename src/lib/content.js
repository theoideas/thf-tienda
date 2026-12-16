// Contenido editable de la tienda (Panel → Tienda → Banners y páginas).
// Las plantillas aprobadas (src/views/fragments.js y las partes fijas del inicio) se leen una vez y se marcan sección por sección:
// cada título, texto, botón, foto y video queda como un campo con su etiqueta ("Título", "Botón", "Foto"…), en el orden en que se ve.
// Lo que la marca cambia se guarda en site_content (clave → valor). Sin cambios, la tienda se ve exactamente como el diseño aprobado.
import { FRAG } from '../views/fragments.js';
import { esc } from './html.js';

// Partes fijas del inicio que no estaban en fragmentos (se arman igual que antes, con sus datos: {{n}} lugares, {{cols}} colecciones…)
export const HOME_PARTS = {
  home_bita: '<section aria-label="La Bitácora"><h2>La Bitácora <span class="script">de los cuatro vientos</span></h2><p>Sigue la brújula por {{n}} lugares de la isla, de oeste a sur. Cada lugar tiene sus propias piezas.</p></section>',
  home_colls: '<section aria-label="Nuestras colecciones"><p class="eyebrow">{{cols}} colecciones</p><h2>Nuestras <span class="script">colecciones</span></h2><p>Una casa, cuatro historias. Todas hechas a mano en Margarita, con cadenas con baño de oro 18k.</p></section>',
  home_feat: '<section aria-label="Piezas destacadas"><h2>Alisios <span class="script">de</span> Margarita</h2><p>Una selección de la colección cápsula, hecha a mano bajo pedido. Pasa el cursor para ver cada pieza de cerca.</p><a class="textlink" href="/coleccion/alisios-de-margarita">Ver toda la colección</a><h3>piezas en el catálogo</h3><p>Busca por colección, piedra, lugar o precio.</p><a class="btn btn-solid" href="/catalogo">Ver el catálogo completo</a></section>',
  home_looks: '<section aria-label="Compra el look"><p class="eyebrow">Sets para combinar</p><h2>Compra <span class="script">el look</span></h2><p>Varios sets que quedan bien juntos. Llévate el look completo con descuento o elige solo las piezas que quieras.</p><a class="btn btn-ghost" href="/compra-el-look">Ver los {{n}} looks</a></section>',
};

// Páginas del editor, en el orden del menú. Cada página lista sus plantillas en el orden en que aparecen en la tienda.
export const PAGES = [
  { id: 'inicio', name: 'Inicio', url: '/', parts: ['home_hero', 'home_bita', 'home_colls', 'home_feat', 'home_looks', 'home_invite', 'home_after'] },
  { id: 'caja', name: 'Caja de joyería', url: '/caja-de-joyeria', parts: ['caja'] },
  { id: 'personalizada', name: 'Joyería personalizada', url: '/joyeria-personalizada', parts: ['personalizada'] },
  { id: 'programas', name: 'Programas', url: '/programas', parts: ['programas'] },
];
// Secciones que son banners (se muestran juntas en la pestaña Banners)
const BANNERS = new Set(['home_hero.0', 'home_invite.0', 'home_invite.1', 'home_after.0', 'home_after.2', 'caja.0', 'personalizada.0', 'programas.0']);
// Anclas para el botón "Ver en la tienda"
const ANCHOR = { 'home_hero.1': '#esencia', 'home_bita.0': '#bitacora', 'home_colls.0': '#colecciones', 'home_feat.0': '#coleccion', 'home_invite.0': '#invite', 'home_invite.1': '#comprar-directo', 'home_after.1': '#taller', 'programas.1': '#test', 'programas.2': '/embajadoras', 'programas.3': '/emprendedoras' };

const SKIP = new Set(['script', 'style', 'svg', 'output', 'textarea', 'select', 'option', 'input', 'noscript']);
const VOID = new Set(['img', 'br', 'hr', 'input', 'meta', 'link', 'source', 'use', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'col', 'wbr']);
const attr = (tag, a) => { const m = tag.match(new RegExp(`\\s${a}="([^"]*)"`)); return m ? m[1] : null; };
const cls = (t) => ` ${t.cls} `;

function labelFor(stack) {
  const has = (name, c) => stack.some((t) => t.name === name && (!c || cls(t).includes(` ${c} `)));
  const top = stack[stack.length - 1] || { name: '', cls: '' };
  const inHead = stack.find((t) => /^h[1-4]$/.test(t.name));
  if (inHead) {
    const base = /^h[12]$/.test(inHead.name) ? 'Título' : 'Subtítulo';
    return top !== inHead && (cls(top).includes(' script ') || top.name === 'em') ? `${base} · parte en letra cursiva` : base;
  }
  if (has('summary') || has('dt')) return 'Pregunta';
  if (has('details') || has('dd')) return 'Respuesta';
  if (stack.some((t) => (t.name === 'a' || t.name === 'button' || t.name === 'span') && cls(t).includes(' btn '))) return 'Botón';
  if (has('a')) return 'Enlace';
  if (has('button')) return 'Opción';
  if (has('figcaption')) return 'Pie de foto';
  if (stack.some((t) => cls(t).includes(' eyebrow '))) return 'Texto pequeño (encima del título)';
  if (has('th')) return 'Tabla · encabezado';
  if (has('td')) return 'Tabla · celda';
  if (has('label')) return 'Formulario · etiqueta';
  if (has('li')) return 'Punto de la lista';
  if (top.name === 'b' || top.name === 'strong') return 'Texto en negrita';
  if (top.name === 'small') return 'Nota pequeña';
  if (has('p')) return 'Texto';
  return 'Etiqueta';
}

// Lee una plantilla y la convierte en: secciones con campos + plantilla con marcas {{@clave}}
function compile(id, src) {
  const sections = [];
  let out = '', sec = null, n = 0, lastComment = '';
  const stack = [];
  const re = /<!--([\s\S]*?)-->|<\/?([a-zA-Z][\w-]*)\b[^>]*>|[^<]+/g;
  let m;
  const add = (f, later) => { f.key = `${id}.${sec.i}.${n++}`; if (later) later.push(f); else sec.fields.push(f); return `{{@${f.key}}}`; };
  const pend = []; // el enlace de un botón se muestra después de su texto
  while ((m = re.exec(src))) {
    const tok = m[0];
    if (m[1] != null) { lastComment = m[1].replace(/[=]+/g, '').trim(); out += tok; continue; }
    if (m[2]) {
      const name = m[2].toLowerCase(), closing = tok[1] === '/';
      if (closing) {
        while (stack.length && stack[stack.length - 1].name !== name) stack.pop();
        const closed = stack.pop();
        if (closed?.links?.length && sec) sec.fields.push(...closed.links);
        out += tok;
        if (name === 'section' && sec && !stack.some((t) => t.name === 'section')) { out += `{{/sec:${id}.${sec.i}}}`; sec = null; }
        continue;
      }
      let t = tok;
      if (name === 'section' && !sec) {
        sec = { i: sections.length, key: `${id}.${sections.length}`, name: attr(tok, 'aria-label') || lastComment || `Sección ${sections.length + 1}`, fields: [] };
        sections.push(sec); n = 0; out += `{{#sec:${sec.key}}}`;
      }
      if (sec && !stack.some((x) => SKIP.has(x.name))) {
        const src0 = attr(tok, 'src'), poster = attr(tok, 'poster'), href = attr(tok, 'href');
        if ((name === 'img' || name === 'video') && src0 && src0.startsWith('/media/')) {
          t = t.replace(`src="${src0}"`, `src="${add({ type: name === 'video' ? 'video' : 'image', label: name === 'video' ? 'Video' : 'Foto', def: src0 })}"`);
        }
        if (name === 'video' && poster && poster.startsWith('/media/')) t = t.replace(`poster="${poster}"`, `poster="${add({ type: 'image', label: 'Foto de portada del video', def: poster })}"`);
        if (name === 'a' && href && !href.startsWith('#') && /\b(btn|textlink)\b/.test(attr(tok, 'class') || '')) { pend.length = 0; t = t.replace(`href="${href}"`, `href="${add({ type: 'link', label: '↳ a dónde lleva ese botón', def: href }, pend)}"`); }
      }
      out += t;
      if (!VOID.has(name) && !tok.endsWith('/>')) stack.push({ name, cls: attr(tok, 'class') || '', links: name === 'a' && pend.length ? pend.splice(0) : null });
      continue;
    }
    // texto
    if (sec && !stack.some((x) => SKIP.has(x.name)) && /[A-Za-zÁÉÍÓÚÑáéíóúñ¿¡]/.test(tok.replace(/\{\{\w+\}\}/g, '')) && tok.trim().length > 1) {
      const lead = tok.match(/^\s*/)[0], trail = tok.match(/\s*$/)[0];
      const def = tok.trim().replace(/\s+/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
      const label = labelFor(stack);
      out += lead + add({ type: def.length > 90 ? 'textarea' : 'text', label, def }) + trail;
      continue;
    }
    out += tok;
  }
  return { id, sections, tpl: out };
}

const COMPILED = {};
const srcOf = (id) => HOME_PARTS[id] ?? FRAG[id];
export function compiled(id) {
  if (!COMPILED[id]) COMPILED[id] = compile(id, srcOf(id));
  return COMPILED[id];
}
export function allSections() {
  const out = [];
  for (const pg of PAGES) for (const id of pg.parts) for (const s of compiled(id).sections) out.push({ ...s, page: pg, banner: BANNERS.has(s.key), anchor: ANCHOR[s.key] || '' });
  return out;
}
export const FIELD_BY_KEY = () => { const m = new Map(); for (const s of allSections()) for (const f of s.fields) m.set(f.key, f); return m; };

// Llena una plantilla con lo que la marca cambió (C = Map clave → valor). Devuelve HTML de confianza (texto siempre escapado).
// only: índices de las secciones que se muestran (una página puede usar solo una parte de la plantilla)
export function renderPart(id, C, only = null) {
  const { tpl, sections } = compiled(id);
  let s = tpl;
  for (const [i, sec] of sections.entries()) {
    if (C?.get(`sec:${sec.key}`) === 'hide' || (only && !only.includes(i))) s = s.replace(new RegExp(`\\{\\{#sec:${sec.key.replace('.', '\\.')}\\}\\}[\\s\\S]*?\\{\\{/sec:${sec.key.replace('.', '\\.')}\\}\\}`), '');
  }
  s = s.replace(/\{\{[#/]sec:[\w.]+\}\}/g, '');
  const fields = new Map(sections.flatMap((x) => x.fields.map((f) => [f.key, f])));
  return s.replace(/\{\{@([\w.]+)\}\}/g, (_, k) => {
    const f = fields.get(k);
    const v = C?.has(k) ? C.get(k) : f?.def ?? '';
    return esc(v);
  });
}
export const isHidden = (C, key) => C?.get(`sec:${key}`) === 'hide';
// Valores actuales de una parte, en orden (para las partes del inicio que se arman en pages.js). {{x}} se llena con vars.
export function vals(id, C, vars = {}) {
  const fields = compiled(id).sections.flatMap((x) => x.fields);
  return fields.map((f) => String(C?.has(f.key) ? C.get(f.key) : f.def).replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? String(vars[k]) : m)));
}

let cache = null;
export const invalidateContent = () => { cache = null; };
export async function loadContent(db) {
  if (cache && Date.now() - cache.at < 20000) return cache.map;
  let rows = [];
  try { rows = await db.all('SELECT key, value FROM site_content'); } catch { rows = []; }
  const map = new Map(rows.map((r) => [r.key, r.value]));
  cache = { at: Date.now(), map };
  return map;
}
