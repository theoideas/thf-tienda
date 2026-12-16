// Portal de embajadoras y panel de emprendedoras (cada programa con su entrada): /afiliadas (entrar; ?p=emprendedoras o el subdominio = emprendedoras), /afiliadas/acceso?t= (crear contraseña), /afiliadas/panel, /afiliadas/precios, /afiliadas/qr.svg, /afiliadas/salir
import { acctCookie, checkLogin, endSession, hashPw, loadAccount, startSession } from './lib/accounts.js';
import { nowIso } from './lib/db.js';
import { aliadaHost, balance, commissionRule, emprendedorasEntry, partnerLink, storeLink } from './lib/partners.js';
import { clampStore } from './lib/pricing.js';
import { qrSvg } from './lib/qr.js';
import { clientIp, rateLimited, safeEqual, sha256 } from './lib/security.js';
import * as V from './lib/validate.js';
import { HttpError, readForm, redirect, sameOrigin } from './http.js';
import { render } from './public.js';
import * as PV from './views/portal.js';
import * as AL from './lib/aliadas.js';

export async function dashboardData(c, p) {
  const { db } = c;
  const S = await db.settings();
  const [clicks, orders, sales, bal, ledger, list] = await Promise.all([
    db.n(`SELECT COUNT(*) n FROM events WHERE partner_id=? AND type='${p.kind === 'emprendedora' ? 'page' : 'ref_click'}'`, [p.id]),
    db.n("SELECT COUNT(*) n FROM orders WHERE partner_id=? AND status NOT IN ('expirado')", [p.id]),
    db.n("SELECT COALESCE(SUM(subtotal_cents-discount_cents),0) n FROM orders WHERE partner_id=? AND status IN ('pagado','en_produccion','listo','listo_retiro','enviado','entregado')", [p.id]),
    balance(db, p.id),
    db.all('SELECT * FROM ledger_entries WHERE partner_id=? ORDER BY id DESC LIMIT 100', [p.id]),
    db.all(`SELECT o.code, o.created_at, o.status, o.subtotal_cents, o.discount_cents, (SELECT SUM(amount_cents) FROM ledger_entries l WHERE l.order_id=o.id AND l.partner_id=o.partner_id) earned
      FROM orders o WHERE o.partner_id=? ORDER BY o.id DESC LIMIT 100`, [p.id]),
  ]);
  const store = storeLink(c.mainBase || c.base, p, S);
  // Las aliadas venden solo en su tienda: su enlace y su QR son los de su tienda. Las embajadoras comparten su enlace a la tienda principal.
  const link = p.kind === 'emprendedora' ? store : partnerLink(c.mainBase || c.base, p);
  return { p, S, stats: { clicks, orders, sales }, bal, ledger, orders: list, link, store, qr: link ? qrSvg(link) : '', rule: commissionRule(p, S) };
}

// c.sideB: página de las emprendedoras (su subdominio, su acceso o una emprendedora ya dentro): diseño propio, sin el menú de la tienda
const page = async (c, title, body, status = 200, headers = {}) => {
  const b = !!(c.onAliada || c.sideB);
  const r = await render(c, { page: 'socias', title: `${title} · ${b ? 'Panel de emprendedoras' : 'Portal de embajadoras'}`, desc: '', noindex: true, body, status, panel: b });
  r.headers.set('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) r.headers.set(k, v);
  return r;
};

export async function portal(c) {
  const { db, req, url, env } = c;
  const path = url.pathname.replace(/\/$/, '') || '/afiliadas';
  const method = req.method;
  if (method === 'POST' && !sameOrigin(req, url)) throw new HttpError(403, 'Origen no permitido.');
  const ip = clientIp(req);
  // Aliadas en su subdominio y embajadoras en el dominio principal (si el subdominio está configurado)
  const S = await db.settings();
  const aH = aliadaHost(S);
  const wrongHost = (kind) => (!aH ? '' : kind === 'emprendedora' && !c.onAliada ? `https://${aH}` : kind !== 'emprendedora' && c.onAliada ? c.mainBase : '');
  // Cada programa entra por su lado: las emprendedoras por su subdominio (o /afiliadas?p=emprendedoras si aún no está activo)
  const askB = (f = null) => (f?.p ?? url.searchParams.get('p')) === 'emprendedoras';
  c.sideB = !!(c.onAliada || (!aH && askB()));
  const entryOf = (kind) => (kind === 'emprendedora' ? (aH ? `https://${aH}/afiliadas` : '/afiliadas?p=emprendedoras') : c.onAliada ? `${c.mainBase}/afiliadas` : '/afiliadas');
  const withNote = (u, kind) => `${u}${u.includes('?') ? '&' : '?'}m=${kind === 'emprendedora' ? 'aliada' : 'embajadora'}`;
  const NOTE = { aliada: 'Las emprendedoras tienen su propio acceso. Entra aquí con tu correo y tu contraseña.', embajadora: 'Las embajadoras entran por su portal en la tienda principal. Entra aquí con tu correo y tu contraseña.' };

  if (path === '/afiliadas/entrar' && method === 'POST') {
    const f = await readForm(req);
    c.sideB = !!(c.onAliada || (!aH && askB(f)));
    if (await rateLimited(db, `plogin:${ip}`, 10, 900)) return page(c, 'Entrar', PV.portalLogin({ aliada: c.sideB, e: 'Demasiados intentos. Espera 15 minutos.' }), 429);
    let email = '';
    try { email = V.emailKey(f.email); } catch {}
    const row = email ? await db.first("SELECT * FROM partners WHERE email_key=? AND status<>'baja'", [email]) : null;
    const r = await checkLogin(db, env, 'socia', row, f.password);
    if (r.error) return page(c, 'Entrar', PV.portalLogin({ aliada: c.sideB, e: r.error }), 401);
    // Entró por la puerta del otro programa: se le lleva a la suya (sin abrir sesión aquí)
    if ((row.kind === 'emprendedora') !== c.sideB) return redirect(withNote(entryOf(row.kind), row.kind), 303);
    const token = await startSession(db, 'socia', row.id, req);
    return redirect('/afiliadas/panel', 303, { 'Set-Cookie': acctCookie('socia', token, c.secure, null) });
  }
  if (path === '/afiliadas/acceso') {
    const t = String((method === 'POST' ? (await req.clone().formData()).get('t') : url.searchParams.get('t')) || '').replace(/[^\w-]/g, '').slice(0, 80);
    const row = t ? await db.first('SELECT * FROM partners WHERE access_token_hash=?', [await sha256(t)]) : null;
    if (!row || !row.access_expires || Date.parse(row.access_expires) < Date.now() || row.status === 'baja')
      return page(c, 'Enlace vencido', PV.portalLogin({ aliada: c.sideB, e: 'Este enlace de acceso venció o ya se usó. Pide uno nuevo por WhatsApp.' }), 410);
    const other = wrongHost(row.kind);
    if (other && method === 'GET') return redirect(`${other}/afiliadas/acceso?t=${encodeURIComponent(t)}`, 302);
    if (row.kind === 'emprendedora') c.sideB = true;
    if (method === 'POST') {
      const f = await readForm(req);
      try {
        const pw = V.password(f.password);
        if (pw !== f.password2) throw new V.ValidationError('Las contraseñas no coinciden.');
        await db.batch([['UPDATE partners SET pw_hash=?, access_token_hash=NULL, access_expires=NULL, failed_count=0, locked_until=NULL, updated_at=? WHERE id=?', [await hashPw(env, pw), nowIso(), row.id]],
          ['DELETE FROM partner_sessions WHERE partner_id=?', [row.id]]]);
      } catch (e) {
        if (!(e instanceof V.ValidationError)) throw e;
        return page(c, 'Crea tu contraseña', PV.portalSetPassword({ t, e: e.message, name: row.name.split(' ')[0] }), 400);
      }
      const token = await startSession(db, 'socia', row.id, req);
      return redirect('/afiliadas/panel', 303, { 'Set-Cookie': acctCookie('socia', token, c.secure, null) });
    }
    return page(c, 'Crea tu contraseña', PV.portalSetPassword({ t, name: row.name.split(' ')[0] }));
  }
  const a = await loadAccount(db, 'socia', req);
  if (!a) return path === '/afiliadas' || method === 'GET' ? page(c, 'Entrar', PV.portalLogin({ aliada: c.sideB, msg: NOTE[url.searchParams.get('m')] || '' })) : redirect('/afiliadas', 303);
  const p = a.who;
  c.sideB = p.kind === 'emprendedora';
  { const other = wrongHost(p.kind); if (other && method === 'GET') return redirect(`${other}/afiliadas?m=${p.kind === 'emprendedora' ? 'aliada' : 'embajadora'}`, 302); }
  if (method === 'POST') {
    const f = await readForm(req);
    if (!safeEqual(String(f._csrf || ''), a.sess.csrf)) throw new HttpError(403, 'La sesión del formulario venció. Recarga la página.');
    if (path === '/afiliadas/salir') { await endSession(db, 'socia', req); return redirect(p.kind === 'emprendedora' && !c.onAliada ? emprendedorasEntry(S) : '/afiliadas', 303, { 'Set-Cookie': acctCookie('socia', '', c.secure, 0) }); }
    if (path === '/afiliadas/precios' && p.kind === 'emprendedora') {
      if (await rateLimited(db, `pprice:${p.id}`, 30, 600)) throw new HttpError(429, 'Demasiados cambios seguidos. Espera unos minutos.');
      const prods = await db.all("SELECT id, price_cents, min_cents, max_cents FROM products WHERE status='published' AND in_catalog=1 AND is_bundle=0");
      const opts = await AL.assetOptions(db);
      const t = nowIso();
      const stmts = [];
      for (const r of prods) {
        if (f[`p_${r.id}`] == null) continue;
        let cents;
        try { cents = V.amountCents(f[`p_${r.id}`]); } catch { continue; }
        // Solo se puede mostrar una pieza que tenga fotos para aliadas, y solo con una de esas fotos
        const list = opts.byProduct.get(r.id) || [];
        const asked = Number(f[`a_${r.id}`]);
        const asset = list.find((o) => o.id === asked)?.id ?? list[0]?.id ?? null;
        const visible = f[`v_${r.id}`] && list.length ? 1 : 0;
        stmts.push([`INSERT INTO partner_prices(partner_id,product_id,price_cents,visible,asset_id,updated_at) VALUES (?,?,?,?,?,?)
          ON CONFLICT(partner_id,product_id) DO UPDATE SET price_cents=excluded.price_cents, visible=excluded.visible, asset_id=excluded.asset_id, updated_at=excluded.updated_at`, [p.id, r.id, clampStore(cents, r), visible, asset, t]]);
      }
      if (stmts.length) await db.batch(stmts);
      return redirect('/afiliadas/precios?msg=' + encodeURIComponent('Piezas guardadas. Los precios fuera del rango se ajustaron al límite.'), 303);
    }
    if (path === '/afiliadas/tienda' && p.kind === 'emprendedora') {
      if (await rateLimited(db, `pstore:${p.id}`, 30, 600)) throw new HttpError(429, 'Demasiados cambios seguidos. Espera unos minutos.');
      try {
        const v = await AL.validateStore(db, { ...f, bg: f.bg || f.bg_p, fg: f.fg || f.fg_p });
        await db.run('UPDATE partners SET store_title=?, store_subtitle=?, store_bio=?, store_bg=?, store_fg=?, store_banner_id=?, updated_at=? WHERE id=?',
          [v.title, v.subtitle, v.bio, v.bg, v.fg, v.banner, nowIso(), p.id]);
      } catch (e) {
        if (!(e instanceof V.ValidationError)) throw e;
        return page(c, 'Mi tienda', PV.portalStore({ p: { ...p, store_title: f.title, store_subtitle: f.subtitle, store_bio: f.bio }, opts: await AL.assetOptions(db), presets: PRESETS, csrf: a.sess.csrf, e: e.message, store: storeLink(c.mainBase || c.base, p, await db.settings()), brand: await db.setting('brand.name', 'THF') }), 400);
      }
      return redirect('/afiliadas/tienda?msg=' + encodeURIComponent('Tu tienda quedó guardada.'), 303);
    }
    throw new HttpError(404);
  }
  if (path === '/afiliadas' || path === '/afiliadas/panel') return page(c, 'Mi portal', PV.portalDashboard({ ...(await dashboardData(c, p)), csrf: a.sess.csrf }));
  if (path === '/afiliadas/qr.svg') {
    const qrLink = p.kind === 'emprendedora' ? storeLink(c.mainBase || c.base, p, await db.settings()) : partnerLink(c.mainBase || c.base, p);
    if (!qrLink) throw new HttpError(404);
    return new Response(qrSvg(qrLink), { headers: { 'Content-Type': 'image/svg+xml', 'Content-Disposition': `attachment; filename="qr-${p.code}.svg"`, 'Cache-Control': 'no-store' } });
  }
  if (path === '/afiliadas/precios' && p.kind === 'emprendedora') {
    const rows = await priceRows(db, p.id);
    return page(c, 'Mis piezas', PV.portalPrices({ p, rows, csrf: a.sess.csrf, msg: url.searchParams.get('msg') }));
  }
  if (path === '/afiliadas/tienda' && p.kind === 'emprendedora') {
    return page(c, 'Mi tienda', PV.portalStore({ p, opts: await AL.assetOptions(db), presets: PRESETS, csrf: a.sess.csrf, msg: url.searchParams.get('msg'), store: storeLink(c.mainBase || c.base, p, await db.settings()), brand: await db.setting('brand.name', 'THF') }));
  }
  throw new HttpError(404);
}

const PRESETS = { bg: AL.BG_PRESETS, fg: AL.FG_PRESETS, defBg: AL.DEFAULT_BG, defFg: AL.DEFAULT_FG };

export async function priceRows(db, partnerId) {
  const opts = await AL.assetOptions(db);
  const prods = await db.all("SELECT id, name, price_cents, offer_cents, cost_cents, suggested_cents, min_cents, max_cents FROM products WHERE status='published' AND in_catalog=1 AND is_bundle=0 ORDER BY sort, id");
  const mine = new Map((await db.all('SELECT * FROM partner_prices WHERE partner_id=?', [partnerId])).map((r) => [r.product_id, r]));
  return prods.map((r) => {
    const min = r.min_cents ?? r.price_cents, max = r.max_cents ?? r.price_cents * 2;
    const own = mine.get(r.id);
    return { id: r.id, name: r.name, cost: r.cost_cents, min, max, price: own ? own.price_cents : clampStore(r.suggested_cents ?? r.price_cents, r), visible: own ? !!own.visible : false,
      asset: own?.asset_id ?? null, options: opts.byProduct.get(r.id) || [] };
  });
}
