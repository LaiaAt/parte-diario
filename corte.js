/* Corte semanal (Fase 1): lee el LandXML que exporta Civil 3D y lo compara con el Avance del Dashboard.
   No guarda nada: solo muestra lo que encontró. Se usa desde la pestaña «Corte semanal» del Avance (O. Ejecutada).
   Todo va en plano de Bogotá: E = este, N = norte, Z = cota. */
(function (G) {
  'use strict';
  var TOL = { coincide: 0.02, igual: 0.10 };               // m: cota que coincide / cota que se considera igual
  var UM_SECTOR = 15, VOTOS = 0.8, K_VEC = 8, MIN_VEC = 3;  // sector por cercanía: radio (m), parte de votos, vecinos
  var PIEZA_MIN = 25, ASTILLA = 5, RESP_FECHA = 5;          // pedazo mínimo (m²), astilla que se ignora (m²), distancia de respaldo de fecha (m)
  var SEC_DECIDIR = 'POR DECIDIR';

  /* ---------- 1. Lectura del LandXML ---------- */
  function decXml(s) { return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }
  function attr(s, n) { var m = new RegExp('(?:^|\\s)' + n + '="([^"]*)"').exec(s); return m ? decXml(m[1]) : null; }
  function leerLandXML(txt) {
    var r = { version: '', metrico: true, superficies: [], avisos: [] };
    var mv = /<LandXML\b[^>]*?\sversion="([^"]+)"/.exec(txt); r.version = mv ? mv[1] : '';
    if (!/<LandXML\b/.test(txt)) { r.avisos.push('El archivo no es un LandXML.'); return r; }
    if (/<Imperial\b/.test(txt)) { r.metrico = false; r.avisos.push('El archivo está en unidades imperiales. Se necesita métrico.'); }
    var re = /<Surface\b([^>]*)>([\s\S]*?)<\/Surface>/g, m;
    while ((m = re.exec(txt))) r.superficies.push(leerSup(attr(m[1], 'name') || 'SIN NOMBRE', m[2]));
    if (!r.superficies.length) r.avisos.push('El archivo no trae superficies. Al exportar hay que marcar «Surfaces».');
    return r;
  }
  function leerSup(nom, cuerpo) {
    var d = /<Definition\b([^>]*)>/.exec(cuerpo), da = d ? d[1] : '';
    var ip = cuerpo.indexOf('<Pnts>'), fp = cuerpo.indexOf('<Faces>');
    var pn = ip >= 0 ? cuerpo.slice(ip, cuerpo.indexOf('</Pnts>', ip)) : '', fc = fp >= 0 ? cuerpo.slice(fp, cuerpo.indexOf('</Faces>', fp)) : '';
    var idx = new Map(), P = [], m, reP = /<P\b([^>]*)>([^<]*)<\/P>/g;
    while ((m = reP.exec(pn))) { var v = m[2].trim().split(/\s+/); if (v.length < 3) continue; idx.set(attr(m[1], 'id'), P.length / 3); P.push(parseFloat(v[1]), parseFloat(v[0]), parseFloat(v[2])); } // el archivo trae NORTE ESTE COTA
    var T = [], inv = 0, reF = /<F\b([^>]*)>([^<]*)<\/F>/g;
    while ((m = reF.exec(fc))) {
      if (attr(m[1], 'i') === '1') { inv++; continue; } // cara invisible: queda fuera del borde de la superficie
      var q = m[2].trim().split(/\s+/); if (q.length !== 3) continue;
      var a = idx.get(q[0]), b = idx.get(q[1]), c = idx.get(q[2]); if (a === undefined || b === undefined || c === undefined) continue; T.push(a, b, c);
    }
    var s = { nom: nom, tipo: attr(da, 'surfType') || '', P: Float64Array.from(P), T: Int32Array.from(T), nP: P.length / 3, nT: T.length / 3, nInv: inv,
      decl2: attr(da, 'area2DSurf') != null ? parseFloat(attr(da, 'area2DSurf')) : null, decl3: attr(da, 'area3DSurf') != null ? parseFloat(attr(da, 'area3DSurf')) : null, a2: 0, a3: 0, zmin: 0, zmax: 0, bb: [0, 0, 0, 0] };
    var x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18, z0 = 1e18, z1 = -1e18, i;
    for (i = 0; i < s.nP; i++) { var x = s.P[3 * i], y = s.P[3 * i + 1], z = s.P[3 * i + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    if (s.nP) { s.bb = [x0, y0, x1, y1]; s.zmin = z0; s.zmax = z1; }
    for (i = 0; i < s.nT; i++) { var t = areaTri(s, i); s.a2 += t[0]; s.a3 += t[1]; }
    return s;
  }
  function areaTri(s, i) {
    var P = s.P, a = 3 * s.T[3 * i], b = 3 * s.T[3 * i + 1], c = 3 * s.T[3 * i + 2];
    var ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    var cz = ux * vy - uy * vx, cx = uy * vz - uz * vy, cy = uz * vx - ux * vz;
    return [Math.abs(cz) / 2, Math.sqrt(cx * cx + cy * cy + cz * cz) / 2];
  }
  // Estado de cada superficie para la pantalla de verificación. ref: { bb } del Dashboard (opcional).
  function verificar(s, ref) {
    var av = [], est = 'ok';
    if (!s.nT) { est = 'vacia'; av.push('No trae triángulos. En Civil 3D hay que reconstruir la superficie (la que tiene «!» amarillo) y exportar de nuevo.'); }
    else if (s.bb[0] < 50000 || s.bb[2] > 200000 || s.bb[1] < 50000 || s.bb[3] > 200000) { est = 'fuera'; av.push('Las coordenadas no son del plano de Bogotá.'); }
    else if (ref && ref.bb && (s.bb[2] < ref.bb[0] - 3000 || s.bb[0] > ref.bb[2] + 3000 || s.bb[3] < ref.bb[1] - 3000 || s.bb[1] > ref.bb[3] + 3000)) { est = 'fuera'; av.push('Está lejos de los levantamientos del Dashboard.'); }
    if (est === 'ok' && s.decl2 != null && Math.abs(s.a2 - s.decl2) > Math.max(1, 0.005 * s.decl2)) { est = 'area'; av.push('El área calculada (' + Math.round(s.a2) + ' m²) no coincide con la que declara el archivo (' + Math.round(s.decl2) + ' m²).'); }
    return { estado: est, avisos: av, ignorar: /DATUM|^TOP_|MDT|TERRENO|EXISTENTE|DISE[ÑN]O|REFERENCIA/i.test(s.nom) };
  }

  /* ---------- 2. Contornos y rejillas ---------- */
  // Borde de un conjunto de triángulos → anillos [[x,y],...] (par-impar: un anillo dentro de otro es un hueco)
  function anillosDeTriangulos(P, T) {
    var nt = T.length / 3, sig = new Map(), i, k;
    var lado = function (a, b) { return a * 4194304 + b; };
    var E = new Map();
    for (i = 0; i < nt; i++) {
      var a = T[3 * i], b = T[3 * i + 1], c = T[3 * i + 2];
      var cr = (P[3 * b] - P[3 * a]) * (P[3 * c + 1] - P[3 * a + 1]) - (P[3 * b + 1] - P[3 * a + 1]) * (P[3 * c] - P[3 * a]);
      if (cr < 0) { var t = b; b = c; c = t; }
      [[a, b], [b, c], [c, a]].forEach(function (e) { E.set(lado(e[0], e[1]), e); });
    }
    var B = [];
    E.forEach(function (e, key) { if (!E.has(lado(e[1], e[0]))) B.push(e); });
    B.forEach(function (e) { (sig.get(e[0]) || sig.set(e[0], []).get(e[0])).push(e); });
    var rings = [];
    B.forEach(function (e0) {
      if (e0.usado) return; var ring = [], e = e0;
      while (e && !e.usado) { e.usado = true; ring.push([P[3 * e[0]], P[3 * e[0] + 1]]); var s = sig.get(e[1]) || []; e = null; for (k = 0; k < s.length; k++) if (!s[k].usado) { e = s[k]; break; } }
      if (ring.length >= 3) rings.push(ring);
    });
    return rings;
  }
  function Rej(bb, r) { this.x0 = bb[0] - 2; this.y0 = bb[1] - 2; this.r = r; this.nx = Math.ceil((bb[2] - bb[0] + 4) / r); this.ny = Math.ceil((bb[3] - bb[1] + 4) / r); }
  function rejillaPara(bb) { var r = 0.5, w = bb[2] - bb[0] + 4, hh = bb[3] - bb[1] + 4; while ((w / r) * (hh / r) > 1.6e7) r *= 1.5; return new Rej(bb, r); }
  // Recorre las celdas cuyo centro cae dentro del triángulo; si ninguna, la del centroide.
  function celdasTri(g, ax, ay, bx, by, cx, cy, fn) {
    var r = g.r, minx = Math.min(ax, bx, cx), maxx = Math.max(ax, bx, cx), miny = Math.min(ay, by, cy), maxy = Math.max(ay, by, cy);
    var i0 = Math.max(0, Math.ceil((minx - g.x0) / r - 0.5)), i1 = Math.min(g.nx - 1, Math.floor((maxx - g.x0) / r - 0.5));
    var j0 = Math.max(0, Math.ceil((miny - g.y0) / r - 0.5)), j1 = Math.min(g.ny - 1, Math.floor((maxy - g.y0) / r - 0.5));
    var den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy), n = 0; if (Math.abs(den) < 1e-12) return 0;
    for (var j = j0; j <= j1; j++) { var y = g.y0 + (j + 0.5) * r; for (var i = i0; i <= i1; i++) { var x = g.x0 + (i + 0.5) * r;
      var l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den;
      if (l1 >= 0 && l2 >= 0 && l1 + l2 <= 1) { fn(j * g.nx + i); n++; } } }
    if (!n) { var ci = Math.floor(((ax + bx + cx) / 3 - g.x0) / r), cj = Math.floor(((ay + by + cy) / 3 - g.y0) / r); if (ci >= 0 && ci < g.nx && cj >= 0 && cj < g.ny) { fn(cj * g.nx + ci); n = 1; } }
    return n;
  }
  // Rellena (par-impar) los anillos en la rejilla con el valor val.
  function llenarAnillos(g, rings, arr, val) {
    var filas = new Array(g.ny), r = g.r;
    rings.forEach(function (ring) {
      for (var q = 0, w = ring.length - 1; q < ring.length; w = q++) {
        var a = ring[w], b = ring[q]; if (a[1] === b[1]) continue;
        var ya = Math.min(a[1], b[1]), yb = Math.max(a[1], b[1]);
        var j0 = Math.max(0, Math.ceil((ya - g.y0) / r - 0.5)), j1 = Math.min(g.ny - 1, Math.ceil((yb - g.y0) / r - 0.5) - 1);
        for (var j = j0; j <= j1; j++) { var y = g.y0 + (j + 0.5) * r, x = a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]); (filas[j] = filas[j] || []).push(x); }
      }
    });
    for (var j = 0; j < g.ny; j++) { var xs = filas[j]; if (!xs) continue; xs.sort(function (p, q) { return p - q; });
      for (var k = 0; k + 1 < xs.length; k += 2) { var i0 = Math.max(0, Math.ceil((xs[k] - g.x0) / r - 0.5)), i1 = Math.min(g.nx - 1, Math.floor((xs[k + 1] - g.x0) / r - 0.5)); for (var i = i0; i <= i1; i++) arr[j * g.nx + i] = val; } }
  }

  /* ---------- 3. Índices de puntos ---------- */
  function Hash(c) { this.c = c; this.m = new Map(); }
  Hash.prototype.k = function (ix, iy) { return ix * 131072 + iy; };
  Hash.prototype.add = function (x, y, id) { var k = this.k(Math.floor(x / this.c), Math.floor(y / this.c)), l = this.m.get(k); if (!l) this.m.set(k, l = []); l.push(id); };
  Hash.prototype.cerca = function (x, y, rad, fn) { var c = this.c, i0 = Math.floor((x - rad) / c), i1 = Math.floor((x + rad) / c), j0 = Math.floor((y - rad) / c), j1 = Math.floor((y + rad) / c);
    for (var i = i0; i <= i1; i++) for (var j = j0; j <= j1; j++) { var l = this.m.get(this.k(i, j)); if (l) for (var q = 0; q < l.length; q++) fn(l[q]); } };
  // Todos los puntos del Avance (todas las actividades y sectores)
  function indexarPuntos(dash) {
    var X = [], Y = [], Z = [], A = [], S = [], F = [], acts = [], secs = [], fechas = [], ia = {}, is = {}, ifh = {}, H = new Hash(10);
    dash.forEach(function (s) {
      if (!s.pts || !s.pts.length || s.tipoSup === 'Puntos' || s.tipo !== 'pol') return;
      var a = ia[s.act]; if (a === undefined) { a = ia[s.act] = acts.length; acts.push(s.act); }
      var c = is[s.sec]; if (c === undefined) { c = is[s.sec] = secs.length; secs.push(s.sec); }
      s.pts.forEach(function (p) { var f = s.fl && s.fl[p[4]] ? s.fl[p[4]].fecha : ''; var q = ifh[f]; if (q === undefined) { q = ifh[f] = fechas.length; fechas.push(f); }
        H.add(p[0], p[1], X.length); X.push(p[0]); Y.push(p[1]); Z.push(p[2]); A.push(a); S.push(c); F.push(q); });
    });
    return { X: X, Y: Y, Z: Z, A: A, S: S, F: F, acts: acts, secs: secs, fechas: fechas, ia: ia, H: H };
  }
  // Los k vecinos más cercanos (de la actividad ia, o de cualquiera si ia < 0) dentro del radio
  function vecinos(DP, x, y, rad, k, ia) {
    var L = []; DP.H.cerca(x, y, rad, function (id) { if (ia >= 0 && DP.A[id] !== ia) return; var dx = DP.X[id] - x, dy = DP.Y[id] - y, d = dx * dx + dy * dy; if (d <= rad * rad) L.push([d, id]); });
    L.sort(function (p, q) { return p[0] - q[0]; }); return L.slice(0, k);
  }

  /* ---------- 4. Comparación por actividad ---------- */
  function ceder0() { return Promise.resolve(); }
  function mediana(a) { if (!a.length) return 0; var b = a.slice().sort(function (p, q) { return p - q; }); return b[b.length >> 1]; }
  function rangoAbs(o, pts) { if (!o.abscisa || !pts.length) return null; var lo = 1e18, hi = -1e18, paso = Math.max(1, Math.floor(pts.length / 60)); for (var i = 0; i < pts.length; i += paso) { var v = o.abscisa(pts[i][0], pts[i][1]); if (v == null) continue; if (v < lo) lo = v; if (v > hi) hi = v; } return lo > hi ? null : [lo, hi]; }

  async function compAct(act, surfs, dash, DP, o) {
    var R = { act: act, superficies: surfs.map(function (s) { return s.nom; }), nota: '', filas: [], decidir: [], soloDash: [], cotas: null, fechas: [], mapa: null, civ: 0, dashTotal: 0 };
    var dsups = dash.filter(function (s) { return s.act === act && s.tipo === 'pol' && s._R && s._R.length; });
    var dPuntos = dash.some(function (s) { return s.act === act && s.tipoSup === 'Puntos'; });
    if (dPuntos && !dsups.length) { R.nota = 'En el Dashboard esta actividad se dibuja como puntos: no se compara.'; return R; }
    if (!dsups.length) R.nota = 'Esta actividad no está en el Avance del Dashboard: todo lo de Civil 3D es nuevo.';
    // triángulos (todas las superficies de esta actividad)
    var nt = 0; surfs.forEach(function (s) { nt += s.nT; });
    var TR = new Float64Array(9 * nt), TS = new Int32Array(nt), TA = new Float64Array(nt), q = 0, bb = [1e18, 1e18, -1e18, -1e18];
    surfs.forEach(function (s, si) { for (var i = 0; i < s.nT; i++, q++) { for (var v = 0; v < 3; v++) { var p = 3 * s.T[3 * i + v]; TR[9 * q + 3 * v] = s.P[p]; TR[9 * q + 3 * v + 1] = s.P[p + 1]; TR[9 * q + 3 * v + 2] = s.P[p + 2]; } TS[q] = si; TA[q] = areaTri(s, i)[0]; } if (s.bb[0] < bb[0]) bb[0] = s.bb[0]; if (s.bb[1] < bb[1]) bb[1] = s.bb[1]; if (s.bb[2] > bb[2]) bb[2] = s.bb[2]; if (s.bb[3] > bb[3]) bb[3] = s.bb[3]; });
    dsups.forEach(function (s) { s._R.forEach(function (r) { r.forEach(function (p) { if (p[0] < bb[0]) bb[0] = p[0]; if (p[0] > bb[2]) bb[2] = p[0]; if (p[1] < bb[1]) bb[1] = p[1]; if (p[1] > bb[3]) bb[3] = p[1]; }); }); });
    var g = rejillaPara(bb), cel = g.r * g.r, gD = new Uint8Array(g.nx * g.ny), gJ = new Uint8Array(g.nx * g.ny);
    dsups.forEach(function (s, i) { llenarAnillos(g, s._R, gD, Math.min(255, i + 1)); });
    await o.ceder();
    for (q = 0; q < nt; q++) celdasTri(g, TR[9 * q], TR[9 * q + 1], TR[9 * q + 3], TR[9 * q + 4], TR[9 * q + 6], TR[9 * q + 7], function (c) { gJ[c] = 1; });
    // por triángulo: cuánto cae sobre lo que ya tiene el Dashboard, y en qué sector
    var ia = DP.ia[act] === undefined ? -1 : DP.ia[act], frac = new Float32Array(nt), secT = new Array(nt), estT = new Uint8Array(nt), votos = new Array(nt), tdom = new Int32Array(nt);
    var cx = new Float64Array(nt), cy = new Float64Array(nt);
    for (q = 0; q < nt; q++) {
      if (q % 2000 === 0) await o.ceder();
      var tot = 0, enD = 0, cuenta = {}; cx[q] = (TR[9 * q] + TR[9 * q + 3] + TR[9 * q + 6]) / 3; cy[q] = (TR[9 * q + 1] + TR[9 * q + 4] + TR[9 * q + 7]) / 3;
      celdasTri(g, TR[9 * q], TR[9 * q + 1], TR[9 * q + 3], TR[9 * q + 4], TR[9 * q + 6], TR[9 * q + 7], function (c) { tot++; var d = gD[c]; if (d) { enD++; cuenta[d] = (cuenta[d] || 0) + 1; } });
      frac[q] = tot ? enD / tot : 0; var best = 0, bn = 0; for (var kk in cuenta) if (cuenta[kk] > bn) { bn = cuenta[kk]; best = +kk; } tdom[q] = best;
      // sector: si cae sobre una superficie del Dashboard, el de esa; si no, por cercanía (votos de los TXT cargados)
      if (frac[q] >= 0.5 && best) { secT[q] = dsups[best - 1].sec; estT[q] = 0; continue; }
      var v = vecinos(DP, cx[q], cy[q], UM_SECTOR, K_VEC, ia), debil = false;
      if (v.length < MIN_VEC) { v = vecinos(DP, cx[q], cy[q], UM_SECTOR, K_VEC, -1); debil = true; }
      if (v.length < MIN_VEC) { secT[q] = null; estT[q] = 2; votos[q] = null; continue; }
      var vt = {}; v.forEach(function (e) { var sname = DP.secs[DP.S[e[1]]]; vt[sname] = (vt[sname] || 0) + 1; });
      var ord = Object.keys(vt).sort(function (a, b) { return vt[b] - vt[a]; }); votos[q] = vt;
      if (vt[ord[0]] / v.length >= VOTOS) { secT[q] = ord[0]; estT[q] = debil ? 3 : 1; } else { secT[q] = null; estT[q] = 2; }
    }
    // pedazos «para decidir»: conjuntos de triángulos vecinos sin sector claro; si son chicos y hay mayoría clara se asignan
    // adyacencia: triángulos que comparten arista dentro de la misma superficie
    var vecT = new Array(nt), off = 0;
    surfs.forEach(function (s) { var porArista = new Map(); for (var i = 0; i < s.nT; i++) { var t = [s.T[3 * i], s.T[3 * i + 1], s.T[3 * i + 2]]; for (var e = 0; e < 3; e++) { var a = t[e], b = t[(e + 1) % 3], key = Math.min(a, b) * 4194304 + Math.max(a, b), l = porArista.get(key); if (!l) porArista.set(key, l = []); l.push(off + i); } }
      porArista.forEach(function (l) { if (l.length === 2) { (vecT[l[0]] = vecT[l[0]] || []).push(l[1]); (vecT[l[1]] = vecT[l[1]] || []).push(l[0]); } }); off += s.nT; });
    var comp = new Int32Array(nt).fill(-1), nc = 0, piezas = [];
    for (q = 0; q < nt; q++) { if (estT[q] !== 2 || comp[q] >= 0) continue; var pila = [q], lista = []; comp[q] = nc;
      while (pila.length) { var t0 = pila.pop(); lista.push(t0); (vecT[t0] || []).forEach(function (u) { if (estT[u] === 2 && comp[u] < 0) { comp[u] = nc; pila.push(u); } }); }
      piezas.push(lista); nc++; }
    var piezasDec = [];
    piezas.forEach(function (lista) {
      var area = 0, vt = {}, nv = 0; lista.forEach(function (t) { area += TA[t] * (1 - frac[t]); if (votos[t]) for (var s in votos[t]) { vt[s] = (vt[s] || 0) + votos[t][s]; nv += votos[t][s]; } });
      var ord = Object.keys(vt).sort(function (a, b) { return vt[b] - vt[a]; });
      if (area < PIEZA_MIN && nv && vt[ord[0]] / nv >= 0.6) { lista.forEach(function (t) { secT[t] = ord[0]; estT[t] = 1; }); return; }
      var pts = lista.map(function (t) { return [cx[t], cy[t]]; }), bx = [1e18, 1e18, -1e18, -1e18]; pts.forEach(function (p) { if (p[0] < bx[0]) bx[0] = p[0]; if (p[0] > bx[2]) bx[2] = p[0]; if (p[1] < bx[1]) bx[1] = p[1]; if (p[1] > bx[3]) bx[3] = p[1]; });
      piezasDec.push({ area: area, n: lista.length, bb: bx, abs: rangoAbs(o, pts), opciones: ord.map(function (s) { return { sec: s, p: Math.round(100 * vt[s] / nv) }; }), eje: o.sectorEje ? o.sectorEje((bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2) : null, tris: lista });
    });
    piezasDec.sort(function (a, b) { return b.area - a.area; });
    // filas por sector (lado Civil 3D)
    var filas = {}, fila = function (sec) { return filas[sec] || (filas[sec] = { sec: sec, civ: 0, dash: 0, ambos: 0, soloCiv: 0, soloDash: 0, txt: 0, corte: 0, debil: 0 }); };
    var fechasM = {}, hF = new Hash(10), i2;
    for (q = 0; q < nt; q++) {
      var sname = secT[q] || SEC_DECIDIR, f = fila(sname), a = TA[q], fr = frac[q];
      f.civ += a; f.ambos += a * fr; f.soloCiv += a * (1 - fr); if (estT[q] === 3) f.debil += a;
      // fecha: la del TXT más cercano de esta actividad (hasta RESP_FECHA m), si no la del corte
      var vv = vecinos(DP, cx[q], cy[q], RESP_FECHA, 1, ia), fe = vv.length ? DP.fechas[DP.F[vv[0][1]]] : o.corte;
      if (vv.length) f.txt += a; else f.corte += a; fechasM[fe] = (fechasM[fe] || 0) + a;
    }
    R.civ = TA.reduce(function (s, x) { return s + x; }, 0);
    // lo que solo tiene el Dashboard: celdas con Dashboard y sin Civil 3D, en pedazos
    var nxy = g.nx * g.ny, solo = new Uint8Array(nxy), c0;
    for (c0 = 0; c0 < nxy; c0++) if (gD[c0] && !gJ[c0]) solo[c0] = 1;
    var cc = new Int32Array(nxy), pila2 = new Int32Array(nxy), nlab = 0, compsD = [];
    for (c0 = 0; c0 < nxy; c0++) { if (!solo[c0] || cc[c0]) continue; nlab++; var top = 0, n = 0, lab = gD[c0], mx = [1e18, 1e18, -1e18, -1e18], muestra = [], cs = [];
      pila2[top++] = c0; cc[c0] = nlab;
      while (top) { var c = pila2[--top]; n++; var ci = c % g.nx, cj = (c - ci) / g.nx; cs.push(c);
        if (ci < mx[0]) mx[0] = ci; if (ci > mx[2]) mx[2] = ci; if (cj < mx[1]) mx[1] = cj; if (cj > mx[3]) mx[3] = cj;
        var nb = [ci > 0 ? c - 1 : -1, ci < g.nx - 1 ? c + 1 : -1, cj > 0 ? c - g.nx : -1, cj < g.ny - 1 ? c + g.nx : -1];
        for (var z = 0; z < 4; z++) { var u = nb[z]; if (u >= 0 && solo[u] && !cc[u]) { cc[u] = nlab; pila2[top++] = u; } } }
      var ar = n * cel, sec = dsups[lab - 1] ? dsups[lab - 1].sec : '';
      fila(sec).soloDash += ar;
      if (ar >= ASTILLA) { var paso = Math.max(1, Math.floor(cs.length / 60)); for (var w = 0; w < cs.length; w += paso) { var cI = cs[w] % g.nx, cJ = (cs[w] - cI) / g.nx; muestra.push([g.x0 + (cI + 0.5) * g.r, g.y0 + (cJ + 0.5) * g.r]); }
        compsD.push({ area: ar, sec: sec, bb: [g.x0 + mx[0] * g.r, g.y0 + mx[1] * g.r, g.x0 + (mx[2] + 1) * g.r, g.y0 + (mx[3] + 1) * g.r], abs: rangoAbs(o, muestra), celdas: cs }); }
      else fila(sec).astillas = (fila(sec).astillas || 0) + ar; }
    // lo que ya tiene el Dashboard (lado Dashboard) por sector, para la columna «Dashboard»
    var dashCel = {}; for (c0 = 0; c0 < nxy; c0++) if (gD[c0]) { var sD = dsups[gD[c0] - 1].sec; dashCel[sD] = (dashCel[sD] || 0) + 1; }
    Object.keys(dashCel).forEach(function (s) { fila(s).dash = dashCel[s] * cel; });
    R.filas = Object.keys(filas).map(function (s) { return filas[s]; }).sort(function (a, b) { return a.sec < b.sec ? -1 : a.sec > b.sec ? 1 : 0; });
    R.dashTotal = R.filas.reduce(function (s, f) { return s + f.dash; }, 0);
    R.decidir = piezasDec.map(function (p) { return { area: p.area, n: p.n, bb: p.bb, abs: p.abs, opciones: p.opciones, eje: p.eje }; });
    R.soloDash = compsD.sort(function (a, b) { return b.area - a.area; }).map(function (c) { return { area: c.area, sec: c.sec, bb: c.bb, abs: c.abs }; });
    // cotas: los puntos de los TXT de esta actividad que caen dentro de la superficie de Civil 3D
    var hT = new Hash(10); for (q = 0; q < nt; q++) { var tx0 = Math.min(TR[9 * q], TR[9 * q + 3], TR[9 * q + 6]), tx1 = Math.max(TR[9 * q], TR[9 * q + 3], TR[9 * q + 6]), ty0 = Math.min(TR[9 * q + 1], TR[9 * q + 4], TR[9 * q + 7]), ty1 = Math.max(TR[9 * q + 1], TR[9 * q + 4], TR[9 * q + 7]);
      for (var gx = Math.floor(tx0 / 10); gx <= Math.floor(tx1 / 10); gx++) for (var gy = Math.floor(ty0 / 10); gy <= Math.floor(ty1 / 10); gy++) { var kk2 = hT.k(gx, gy), l2 = hT.m.get(kk2); if (!l2) hT.m.set(kk2, l2 = []); l2.push(q); } }
    var dzs = [], enCiv = 0, nPts = 0, exactos = 0, dzAbs = [], yaDentro = new Uint8Array(DP.X.length);
    if (ia >= 0) for (var id = 0; id < DP.X.length; id++) { if (DP.A[id] !== ia) continue; nPts++; if (nPts % 20000 === 0) await o.ceder();
      var px = DP.X[id], py = DP.Y[id], pz = DP.Z[id], cand = hT.m.get(hT.k(Math.floor(px / 10), Math.floor(py / 10))), hit = false;
      if (cand) for (var ci2 = 0; ci2 < cand.length; ci2++) { var t = cand[ci2], ax = TR[9 * t], ay = TR[9 * t + 1], bx2 = TR[9 * t + 3], by2 = TR[9 * t + 4], cx2 = TR[9 * t + 6], cy2 = TR[9 * t + 7], den = (by2 - cy2) * (ax - cx2) + (cx2 - bx2) * (ay - cy2); if (Math.abs(den) < 1e-12) continue;
        var l1 = ((by2 - cy2) * (px - cx2) + (cx2 - bx2) * (py - cy2)) / den, l22 = ((cy2 - ay) * (px - cx2) + (ax - cx2) * (py - cy2)) / den, l3 = 1 - l1 - l22;
        if (l1 >= -1e-9 && l22 >= -1e-9 && l3 >= -1e-9) { var zj = l1 * TR[9 * t + 2] + l22 * TR[9 * t + 5] + l3 * TR[9 * t + 8]; dzs.push(pz - zj); dzAbs.push(Math.abs(pz - zj)); hit = true; break; } }
      if (hit) { enCiv++; yaDentro[id] = 1; } }
    // coincidencia exacta: puntos de los TXT que tienen un vértice de Civil 3D a menos de 2 cm
    if (ia >= 0) { var vx = [], vy = [], vz = []; surfs.forEach(function (s) { for (var i = 0; i < s.nP; i++) { vx.push(s.P[3 * i]); vy.push(s.P[3 * i + 1]); vz.push(s.P[3 * i + 2]); } }); var hv = new Hash(1); for (var vi = 0; vi < vx.length; vi++) hv.add(vx[vi], vy[vi], vi);
      for (id = 0; id < DP.X.length; id++) { if (DP.A[id] !== ia) continue; var okv = false, zv = 0; hv.cerca(DP.X[id], DP.Y[id], 0.02, function (vi) { if (!okv && Math.hypot(vx[vi] - DP.X[id], vy[vi] - DP.Y[id]) <= 0.02) { okv = true; zv = vz[vi]; } }); if (okv) { exactos++; if (!yaDentro[id]) { enCiv++; dzs.push(DP.Z[id] - zv); dzAbs.push(Math.abs(DP.Z[id] - zv)); } } } }
    if (nPts) R.cotas = { puntos: nPts, dentro: enCiv, exactos: exactos, p2: enCiv ? dzAbs.filter(function (d) { return d <= TOL.coincide; }).length / enCiv : 0, p10: enCiv ? dzAbs.filter(function (d) { return d <= TOL.igual; }).length / enCiv : 0, med: mediana(dzs), medAbs: mediana(dzAbs) };
    R.fechas = Object.keys(fechasM).sort().map(function (f) { return [f, fechasM[f]]; });
    // dibujo: triángulos de Civil 3D por estado y pedazos que solo tiene el Dashboard
    var mt = new Float64Array(6 * nt), me = new Uint8Array(nt), decT = new Set(); piezasDec.forEach(function (p) { p.tris.forEach(function (t) { decT.add(t); }); });
    for (q = 0; q < nt; q++) { mt[6 * q] = TR[9 * q]; mt[6 * q + 1] = TR[9 * q + 1]; mt[6 * q + 2] = TR[9 * q + 3]; mt[6 * q + 3] = TR[9 * q + 4]; mt[6 * q + 4] = TR[9 * q + 6]; mt[6 * q + 5] = TR[9 * q + 7]; me[q] = decT.has(q) ? 2 : frac[q] >= 0.5 ? 0 : 1; }
    var cajas = []; compsD.forEach(function (c) { if (c.area < ASTILLA) return; var filasC = new Map(); c.celdas.forEach(function (cl) { var ci = cl % g.nx, cj = (cl - ci) / g.nx; (filasC.get(cj) || filasC.set(cj, []).get(cj)).push(ci); });
      filasC.forEach(function (arr, cj) { arr.sort(function (a, b) { return a - b; }); var ini = arr[0], prev = arr[0]; for (var k2 = 1; k2 <= arr.length; k2++) { if (k2 === arr.length || arr[k2] !== prev + 1) { cajas.push([g.x0 + ini * g.r, g.y0 + cj * g.r, g.x0 + (prev + 1) * g.r, g.y0 + (cj + 1) * g.r]); if (k2 < arr.length) ini = arr[k2]; } if (k2 < arr.length) prev = arr[k2]; } }); });
    R.mapa = { tri: mt, est: me, soloDash: cajas.slice(0, 40000) };
    return R;
  }

  async function comparar(o) {
    o.ceder = o.ceder || ceder0;
    var dash = (o.dash || []).filter(function (s) { return s && s.tipoSup !== 'Puntos'; }), DP = indexarPuntos(dash), porAct = {}, orden = [];
    o.superficies.forEach(function (x) { if (!porAct[x.act]) { porAct[x.act] = []; orden.push(x.act); } porAct[x.act].push(x.sup); });
    var res = { corte: o.corte, actividades: [], dashSinCivil: [] };
    for (var i = 0; i < orden.length; i++) { if (o.progreso) o.progreso(orden[i], i, orden.length); await o.ceder(); res.actividades.push(await compAct(orden[i], porAct[orden[i]], dash, DP, o)); }
    var vistas = {}; dash.forEach(function (s) { if (!porAct[s.act] && s.tipo === 'pol') { var a = vistas[s.act] = vistas[s.act] || { act: s.act, area: 0 }; a.area += s.area || 0; } });
    res.dashSinCivil = Object.keys(vistas).map(function (k) { return vistas[k]; });
    return res;
  }
  // Rango que ocupa el Avance (para saber si una superficie está lejos del proyecto)
  function cajaDash(dash) { var bb = [1e18, 1e18, -1e18, -1e18], hay = false; dash.forEach(function (s) { if (!s.pts) return; s.pts.forEach(function (p) { hay = true; if (p[0] < bb[0]) bb[0] = p[0]; if (p[0] > bb[2]) bb[2] = p[0]; if (p[1] < bb[1]) bb[1] = p[1]; if (p[1] > bb[3]) bb[3] = p[1]; }); }); return hay ? { bb: bb } : null; }

  /* ---------- 5. Pestaña «Corte semanal» (solo mira: no guarda nada) ---------- */
  function norm(s) { return String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]/g, ''); }
  function sugerirAct(nom, acts, cods) {
    var n = norm(nom), i, a; for (i = 0; i < acts.length; i++) if (norm(acts[i]) === n) return acts[i];
    for (a in cods) if (cods[a].some(function (c) { return norm(c) === n; })) return a;
    if (n.length >= 4) { var c = acts.filter(function (x) { var y = norm(x); return y.indexOf(n) >= 0 || n.indexOf(y) >= 0; }); if (c.length === 1) return c[0]; }
    return null;
  }
  function cssUna() {
    if (document.getElementById('cs-css')) return; var st = document.createElement('style'); st.id = 'cs-css';
    st.textContent = '.cs{font-size:14px;color:#1d2b36}.cs h4{margin:16px 0 6px;font-size:15px}.cs .cs-nota{background:#eef6ff;border:1px solid #bcd7f5;border-radius:8px;padding:8px 10px;margin:0 0 10px}.cs .cs-fila{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin:8px 0}.cs table{border-collapse:collapse;width:100%;font-size:13.5px}.cs th{text-align:left;font-size:12px;color:#4b5b67;padding:5px 7px;border-bottom:2px solid #cfd8e3;white-space:nowrap}.cs td{padding:5px 7px;border-bottom:1px solid #e3e9f0;vertical-align:top}.cs td.n,.cs th.n{text-align:right;white-space:nowrap}.cs .cs-act td{background:#f0f4f8;font-weight:800}.cs .cs-dec td{background:#f5ecfb}.cs .cs-ok{color:#14744b;font-weight:800}.cs .cs-mal{color:#b3261e;font-weight:800}.cs .cs-av{color:#8a5a00;font-weight:800}.cs button.cs-b{min-height:36px;padding:0 12px;border-radius:8px;border:1px solid #2a6f4f;background:#fff;color:#14543a;font-weight:800;cursor:pointer}.cs button.cs-p{background:#14744b;color:#fff}.cs button:disabled{opacity:.5;cursor:default}.cs .cs-leg span{display:inline-block;width:12px;height:12px;border-radius:3px;margin:0 4px 0 12px;vertical-align:-1px}.cs .cs-sc{overflow-x:auto}.cs select{max-width:230px}';
    document.head.appendChild(st);
  }
  var NF = null; function m2(v) { if (!NF) NF = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }); return NF.format(Math.round(v)); }
  function pct(v) { return (v * 100).toFixed(1).replace('.', ',') + ' %'; }
  function pestana(ctx) {
    cssUna(); var h = ctx.h, ST = G.CORTE_ST = G.CORTE_ST || { arch: '', info: null, sups: [], res: null, resRango: null, corte: '', msg: '', calc: '' };
    var raiz = h('div', { class: 'cs' }), K = function (v) { return v == null ? '—' : ctx.fmtK(v); }, fa = function (r) { return r ? K(r[0]) + ' → ' + K(r[1]) : '—'; };
    var mapaCapa = null;
    function memo() { try { return JSON.parse(localStorage.getItem('corte_map') || '{}'); } catch (e) { return {}; } }
    function guardaMemo(nom, act) { try { var m = memo(); m[norm(nom)] = act; localStorage.setItem('corte_map', JSON.stringify(m)); } catch (e) {} }
    function datosAvance() { var av = ctx.avance(), res = av.res, acts = [], cods = {}; if (res) res.sups.forEach(function (s) { if (s.tipoSup === 'Puntos') return; if (acts.indexOf(s.act) < 0) acts.push(s.act); (cods[s.act] = cods[s.act] || []).push.apply(cods[s.act], s.cods || []); }); acts.sort(); return { av: av, acts: acts, cods: cods }; }
    async function leer(f) {
      ST.msg = 'Leyendo el archivo…'; ST.res = null; render(); var t0 = Date.now();
      try { var txt = await f.text(); var info = leerLandXML(txt); ST.arch = f.name; ST.info = { version: info.version, metrico: info.metrico, avisos: info.avisos, seg: (Date.now() - t0) / 1000, mb: f.size / 1048576 };
        var d = datosAvance(), ref = d.av.res ? cajaDash(d.av.res.sups) : null, mm = memo();
        ST.sups = info.superficies.map(function (s) { var v = verificar(s, ref), a = mm[norm(s.nom)]; if (!a || (d.acts.length && d.acts.indexOf(a) < 0 && a !== '*')) a = sugerirAct(s.nom, d.acts, d.cods); return { sup: s, v: v, usar: !v.ignorar && v.estado !== 'vacia', act: a || (d.av.res && !v.ignorar ? '*' : '') }; });
        if (!ST.corte) ST.corte = d.av.hasta || ctx.hoy(); ST.msg = ''; }
      catch (e) { ST.msg = 'No se pudo leer el archivo. ' + (e && e.message || ''); ST.sups = []; ST.info = null; }
      render();
    }
    function tablaVerif() {
      var d = datosAvance(), filas = ST.sups.map(function (x) { var s = x.sup, v = x.v;
        var chk = h('input', { type: 'checkbox' }); chk.checked = x.usar; chk.disabled = v.estado === 'vacia'; chk.onchange = function () { x.usar = chk.checked; render(); };
        var sel = h('select', {}, h('option', { value: '' }, '(elegir actividad)'), d.acts.map(function (a) { return h('option', { value: a }, a); }), h('option', { value: '*' }, 'Actividad nueva: ' + s.nom));
        sel.value = x.act === '*' || d.acts.indexOf(x.act) >= 0 ? x.act : ''; sel.disabled = !x.usar; sel.onchange = function () { x.act = sel.value; if (sel.value) guardaMemo(s.nom, sel.value); render(); };
        var est = v.estado === 'ok' ? h('span', { class: 'cs-ok' }, 'Lista') : h('span', { class: v.estado === 'area' ? 'cs-av' : 'cs-mal' }, v.estado === 'vacia' ? 'Vacía' : v.estado === 'fuera' ? 'Fuera de coordenadas' : 'Área distinta');
        return h('tr', {}, h('td', {}, chk), h('td', {}, h('b', {}, s.nom), v.ignorar ? h('div', { class: 'small' }, 'Parece de referencia: se deja sin usar') : null), h('td', {}, sel), h('td', { class: 'n' }, m2(s.nP)), h('td', { class: 'n' }, m2(s.nT)), h('td', { class: 'n' }, m2(s.a2)), h('td', { class: 'n' }, s.nP ? s.zmin.toFixed(2) + ' – ' + s.zmax.toFixed(2) : '—'), h('td', {}, est, v.avisos.length ? h('div', { class: 'small' }, v.avisos.join(' ')) : null)); });
      return h('div', { class: 'cs-sc' }, h('table', {}, h('thead', {}, h('tr', {}, ['Usar', 'Superficie', 'Actividad en el Dashboard', 'Puntos', 'Triángulos', 'Área plano m²', 'Cota (m)', 'Estado'].map(function (t, i) { return h('th', { class: i > 2 && i < 7 ? 'n' : '' }, t); }))), h('tbody', {}, filas)));
    }
    function quitarMapa() { var m = ctx.mapa(); if (mapaCapa && m) { try { m.removeLayer(mapaCapa); } catch (e) {} } mapaCapa = null; }
    function verMapa(a, caja) {
      var m = ctx.mapa(), L = ctx.L; if (!m || !L) { ctx.banner('El mapa todavía no está listo.'); return; } quitarMapa(); try { m.getContainer().scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {} var grp = L.featureGroup().addTo(m); mapaCapa = grp; var rc = L.canvas({ padding: 0.3 });
      var cols = ['#1f9d6b', '#e67e22', '#8e44ad'], R = [[], [], []], tri = a.mapa.tri, est = a.mapa.est, ll = ctx.tmInv, i;
      for (i = 0; i < est.length; i++) R[est[i]].push([ll(tri[6 * i], tri[6 * i + 1]), ll(tri[6 * i + 2], tri[6 * i + 3]), ll(tri[6 * i + 4], tri[6 * i + 5])]);
      R.forEach(function (r, k) { if (r.length) L.polygon(r, { color: cols[k], weight: 0.5, fillColor: cols[k], fillOpacity: 0.55, interactive: false, renderer: rc }).addTo(grp); });
      var sd = a.mapa.soloDash.slice(0, 6000).map(function (b) { return [ll(b[0], b[1]), ll(b[2], b[1]), ll(b[2], b[3]), ll(b[0], b[3])]; }); if (sd.length) L.polygon(sd, { color: '#c0392b', weight: 0.5, fillColor: '#c0392b', fillOpacity: 0.55, interactive: false, renderer: rc }).addTo(grp);
      if (caja) { var p = ll(caja[0], caja[1]), q = ll(caja[2], caja[3]); L.polygon([[p, [p[0], q[1]], q, [q[0], p[1]]]], { color: '#f1c40f', weight: 3, fillOpacity: 0, interactive: false, renderer: rc }).addTo(grp); m.fitBounds([[Math.min(p[0], q[0]) - 0.0003, Math.min(p[1], q[1]) - 0.0003], [Math.max(p[0], q[0]) + 0.0003, Math.max(p[1], q[1]) + 0.0003]]); }
      else { var b = grp.getBounds && grp.getBounds(); if (b && b.isValid && b.isValid()) m.fitBounds(b); }
    }
    function veredictoCotas(c) { if (!c || !c.dentro) return h('span', {}, 'Sin puntos de los TXT dentro de la superficie'); var bien = c.p10 >= 0.95 && Math.abs(c.med) <= 0.03; return h('span', { class: bien ? 'cs-ok' : 'cs-mal' }, bien ? 'Coinciden' : 'Revisar: hay diferencias de cota'); }
    function tablaRes(r) {
      var cuerpo = h('tbody', {}), Tt = { civ: 0, dash: 0, ambos: 0, sj: 0, sd: 0, tx: 0, co: 0 };
      r.actividades.forEach(function (a) {
        var tot = { civ: 0, dash: 0, ambos: 0, sj: 0, sd: 0, tx: 0, co: 0 }; a.filas.forEach(function (f) { tot.civ += f.civ; tot.dash += f.dash; tot.ambos += f.ambos; tot.sj += f.soloCiv; tot.sd += f.soloDash; tot.tx += f.txt; tot.co += f.corte; });
        Object.keys(tot).forEach(function (k) { Tt[k] += tot[k]; });
        var bt = a.mapa ? h('button', { class: 'cs-b', type: 'button', onclick: function () { verMapa(a, null); } }, 'Ver en el mapa') : null;
        cuerpo.appendChild(h('tr', { class: 'cs-act' }, h('td', {}, a.act, a.nota ? h('div', { class: 'small', style: 'font-weight:400' }, a.nota) : null), h('td', { class: 'n' }, m2(tot.civ)), h('td', { class: 'n' }, m2(tot.dash)), h('td', { class: 'n' }, m2(tot.ambos)), h('td', { class: 'n' }, m2(tot.sj)), h('td', { class: 'n' }, m2(tot.sd)), h('td', { class: 'n' }, m2(tot.tx)), h('td', { class: 'n' }, m2(tot.co)), h('td', {}, bt)));
        a.filas.forEach(function (f) { cuerpo.appendChild(h('tr', { class: f.sec === SEC_DECIDIR ? 'cs-dec' : '' }, h('td', { style: 'padding-left:22px' }, f.sec === SEC_DECIDIR ? 'Por decidir (sin sector claro)' : f.sec), h('td', { class: 'n' }, m2(f.civ)), h('td', { class: 'n' }, m2(f.dash)), h('td', { class: 'n' }, m2(f.ambos)), h('td', { class: 'n' }, m2(f.soloCiv)), h('td', { class: 'n' }, m2(f.soloDash)), h('td', { class: 'n' }, m2(f.txt)), h('td', { class: 'n' }, m2(f.corte)), h('td', {}))); });
      });
      cuerpo.appendChild(h('tr', { class: 'cs-act' }, h('td', {}, 'TOTAL'), h('td', { class: 'n' }, m2(Tt.civ)), h('td', { class: 'n' }, m2(Tt.dash)), h('td', { class: 'n' }, m2(Tt.ambos)), h('td', { class: 'n' }, m2(Tt.sj)), h('td', { class: 'n' }, m2(Tt.sd)), h('td', { class: 'n' }, m2(Tt.tx)), h('td', { class: 'n' }, m2(Tt.co)), h('td', {})));
      return h('div', { class: 'cs-sc' }, h('table', {}, h('thead', {}, h('tr', {}, ['Actividad y sector', 'Civil 3D m²', 'Dashboard m²', 'En los dos', 'Solo Civil 3D', 'Solo Dashboard', 'Fecha con TXT', 'Fecha del corte', ''].map(function (t, i) { return h('th', { class: i > 0 && i < 8 ? 'n' : '' }, t); }))), cuerpo));
    }
    function resultado(r) {
      var out = [], hayDec = false, hayDash = false;
      out.push(h('h4', {}, 'Resultado por actividad y sector'), h('div', { class: 'small' }, 'Áreas en planta (m²). «Fecha con TXT» es la parte de Civil 3D que tiene un TXT cerca (hasta ' + RESP_FECHA + ' m); el resto tomaría la fecha del corte (' + fmtFecha(r.corte) + ').'), tablaRes(r));
      out.push(h('div', { class: 'cs-leg small', style: 'margin:6px 0' }, 'En el mapa:', h('span', { style: 'background:#1f9d6b' }), 'en los dos', h('span', { style: 'background:#e67e22' }), 'solo Civil 3D', h('span', { style: 'background:#8e44ad' }), 'por decidir', h('span', { style: 'background:#c0392b' }), 'solo Dashboard', h('button', { class: 'cs-b', type: 'button', style: 'margin-left:14px;min-height:28px', onclick: quitarMapa }, 'Quitar del mapa')));
      // cotas
      var fc = r.actividades.filter(function (a) { return a.cotas; });
      if (fc.length) out.push(h('h4', {}, '¿Civil 3D y los TXT hablan el mismo idioma?'), h('div', { class: 'small' }, 'Se mide la cota de cada punto de los TXT contra la superficie de Civil 3D en ese mismo lugar. Si casi todos coinciden, las coordenadas y las cotas están bien.'),
        h('div', { class: 'cs-sc' }, h('table', {}, h('thead', {}, h('tr', {}, ['Actividad', 'Puntos TXT dentro', 'Punto idéntico', 'Cota ≤ 2 cm', 'Cota ≤ 10 cm', 'Diferencia típica (cm)', ''].map(function (t, i) { return h('th', { class: i > 0 && i < 6 ? 'n' : '' }, t); }))), h('tbody', {}, fc.map(function (a) { var c = a.cotas; return h('tr', {}, h('td', {}, a.act), h('td', { class: 'n' }, m2(c.dentro) + ' de ' + m2(c.puntos)), h('td', { class: 'n' }, m2(c.exactos)), h('td', { class: 'n' }, pct(c.p2)), h('td', { class: 'n' }, pct(c.p10)), h('td', { class: 'n' }, (c.med * 100).toFixed(1).replace('.', ',')), h('td', {}, veredictoCotas(c))); })))));
      // por decidir
      var fd = [], mini = 0; r.actividades.forEach(function (a) { a.decidir.forEach(function (p) { if (p.area >= 1) fd.push([a, p]); else mini++; }); });
      if (fd.length) { hayDec = true; fd.sort(function (x, y) { return y[1].area - x[1].area; });
        out.push(h('h4', {}, 'Para decidir el sector (' + fd.length + ' pedazos)'), h('div', { class: 'small' }, 'Pedazos de Civil 3D donde los TXT cercanos no dejan claro el sector, o no hay TXT cerca. En la Fase 2 aquí se elige el sector o se crea uno nuevo.'),
          h('div', { class: 'cs-sc' }, h('table', {}, h('thead', {}, h('tr', {}, ['Actividad', 'm²', 'Abscisa', 'Opciones (según TXT cercanos)', 'Por el eje', ''].map(function (t, i) { return h('th', { class: i === 1 ? 'n' : '' }, t); }))), h('tbody', {}, fd.slice(0, 60).map(function (x) { var a = x[0], p = x[1]; return h('tr', {}, h('td', {}, a.act), h('td', { class: 'n' }, m2(p.area)), h('td', {}, fa(p.abs)), h('td', {}, p.opciones.length ? p.opciones.map(function (o) { return o.sec + ' ' + o.p + ' %'; }).join(' · ') : 'Sin TXT cerca'), h('td', {}, p.eje || '—'), h('td', {}, h('button', { class: 'cs-b', type: 'button', style: 'min-height:28px', onclick: function () { verMapa(a, p.bb); } }, 'Ver'))); }))), fd.length > 60 || mini ? h('div', { class: 'small' }, (fd.length > 60 ? 'Se muestran los 60 más grandes. ' : '') + (mini ? mini + ' pedacitos menores de 1 m² no se listan.' : '')) : null)); }
      // solo dashboard
      var fs = []; r.actividades.forEach(function (a) { a.soloDash.forEach(function (p) { fs.push([a, p]); }); });
      if (fs.length) { hayDash = true; fs.sort(function (x, y) { return y[1].area - x[1].area; });
        out.push(h('h4', {}, 'Está en el Dashboard y Civil 3D no lo trae (' + fs.length + ' pedazos)'), h('div', { class: 'small' }, 'Se mantendría en el corte. Los pedazos menores de ' + ASTILLA + ' m² no se listan.'),
          h('div', { class: 'cs-sc' }, h('table', {}, h('thead', {}, h('tr', {}, ['Actividad', 'Sector', 'm²', 'Abscisa', ''].map(function (t, i) { return h('th', { class: i === 2 ? 'n' : '' }, t); }))), h('tbody', {}, fs.slice(0, 60).map(function (x) { var a = x[0], p = x[1]; return h('tr', {}, h('td', {}, a.act), h('td', {}, p.sec), h('td', { class: 'n' }, m2(p.area)), h('td', {}, fa(p.abs)), h('td', {}, h('button', { class: 'cs-b', type: 'button', style: 'min-height:28px', onclick: function () { verMapa(a, p.bb); } }, 'Ver'))); }))), fs.length > 60 ? h('div', { class: 'small' }, 'Se muestran los 60 más grandes.') : null)); }
      if (r.dashSinCivil.length) out.push(h('h4', {}, 'Actividades del Dashboard que el archivo no trae'), h('div', { class: 'small' }, r.dashSinCivil.map(function (a) { return a.act + ' (' + m2(a.area) + ' m²)'; }).join(' · ') + '. Se mantendrían igual.'));
      if (!hayDec && !hayDash) out.push(h('div', { class: 'small', style: 'margin-top:8px' }, 'No hay pedazos por decidir ni pedazos que solo tenga el Dashboard.'));
      out.push(h('div', { class: 'cs-nota', style: 'margin-top:14px' }, 'Nada se guardó ni se cambió. Los TXT y el Avance siguen igual.'));
      return out;
    }
    function fmtFecha(f) { return ctx.fmtF(f); }
    async function correr() {
      var d = datosAvance(); if (!d.av.res) { ST.msg = 'El Avance todavía no está listo. Espera a que termine de cargar y vuelve a comparar.'; render(); return; }
      var lista = ST.sups.filter(function (x) { return x.usar && x.act; }).map(function (x) { return { sup: x.sup, act: x.act === '*' ? x.sup.nom : x.act }; });
      if (!lista.length) { ST.msg = 'Elige la actividad de al menos una superficie.'; render(); return; }
      ST.msg = ''; ST.calc = 'Comparando…'; render(); var t0 = Date.now();
      try { var r = await comparar({ superficies: lista, dash: d.av.res.sups, corte: ST.corte, abscisa: ctx.abscisa, sectorEje: ctx.sectorEje, ceder: function () { return new Promise(function (ok) { setTimeout(ok, 0); }); },
          progreso: function (a, i, n) { ST.calc = 'Comparando ' + a + ' (' + (i + 1) + ' de ' + n + ')…'; var e = raiz.querySelector('.cs-prog'); if (e) e.textContent = ST.calc; } });
        ST.res = r; ST.resRango = [d.av.desde, d.av.hasta]; ST.seg = (Date.now() - t0) / 1000; ST.calc = ''; }
      catch (e) { ST.calc = ''; ST.msg = 'No se pudo comparar. ' + (e && e.message || ''); }
      render();
    }
    function render() {
      raiz.textContent = ''; var d = datosAvance(), av = d.av;
      raiz.appendChild(h('div', { class: 'cs-nota' }, 'Aquí se compara el archivo que exporta Civil 3D (LandXML) con lo que ya tiene el Dashboard. Es una prueba: nada se guarda ni se cambia.'));
      var inp = h('input', { type: 'file', accept: '.xml,text/xml,application/xml' }); inp.onchange = function () { if (inp.files && inp.files[0]) leer(inp.files[0]); };
      raiz.appendChild(h('div', { class: 'cs-fila' }, h('b', {}, '1. Archivo'), inp, ST.arch ? h('span', { class: 'small' }, ST.arch + (ST.info ? ' · LandXML ' + ST.info.version + ' · ' + ST.info.mb.toFixed(1).replace('.', ',') + ' MB · leído en ' + ST.info.seg.toFixed(1).replace('.', ',') + ' s' : '')) : h('span', { class: 'small' }, 'Ej: EXC.UF1_DIC_2026.xml')));
      if (ST.info && ST.info.avisos.length) raiz.appendChild(h('div', { class: 'cs-mal' }, ST.info.avisos.join(' ')));
      if (ST.msg) raiz.appendChild(h('div', { class: ST.msg.indexOf('…') > 0 ? 'small' : 'cs-mal', style: 'margin:6px 0' }, ST.msg));
      if (ST.sups.length) {
        raiz.appendChild(h('h4', {}, '2. Revisar el archivo')); raiz.appendChild(tablaVerif());
        var fe = h('input', { type: 'date' }); fe.value = ST.corte; fe.onchange = function () { ST.corte = fe.value; };
        var nUsar = ST.sups.filter(function (x) { return x.usar && x.act; }).length, bt = h('button', { class: 'cs-b cs-p', type: 'button', disabled: !nUsar || !!ST.calc, onclick: correr }, ST.calc ? 'Comparando…' : 'Comparar con el Dashboard');
        var avTxt = !av.res ? 'El Avance todavía no ha cargado (debe estar en vista agrupada).' : 'Se compara con el Avance del filtro: ' + ctx.fmtF(av.desde) + ' a ' + ctx.fmtF(av.hasta) + '.';
        raiz.appendChild(h('h4', {}, '3. Comparar')); raiz.appendChild(h('div', { class: 'cs-fila' }, h('span', {}, 'Corte a:'), fe, bt, h('span', { class: 'small' }, avTxt)));
        if (av.res && ST.corte && av.hasta && av.hasta < ST.corte) raiz.appendChild(h('div', { class: 'cs-av' }, 'El filtro «Hasta» (' + ctx.fmtF(av.hasta) + ') es anterior al corte: los TXT posteriores no entran en la comparación. Pon «Hasta» en la fecha del corte o después y toca Actualizar.'));
        if (ST.calc) raiz.appendChild(h('div', { class: 'small cs-prog' }, ST.calc));
      }
      if (ST.res) { if (ST.resRango && (ST.resRango[0] !== av.desde || ST.resRango[1] !== av.hasta)) raiz.appendChild(h('div', { class: 'cs-av', style: 'margin-top:8px' }, 'Este resultado se hizo con el filtro ' + ctx.fmtF(ST.resRango[0]) + ' a ' + ctx.fmtF(ST.resRango[1]) + '. Si cambió el filtro, vuelve a comparar.')); resultado(ST.res).forEach(function (x) { raiz.appendChild(x); }); raiz.appendChild(h('div', { class: 'small' }, 'Comparado en ' + ST.seg.toFixed(1).replace('.', ',') + ' s.')); }
    }
    render(); return raiz;
  }

  G.CORTE = { leerLandXML: leerLandXML, verificar: verificar, comparar: comparar, anillosDeTriangulos: anillosDeTriangulos, cajaDash: cajaDash, pestana: pestana, SEC_DECIDIR: SEC_DECIDIR, TOL: TOL, UM_SECTOR: UM_SECTOR, VOTOS: VOTOS };
  if (typeof module !== 'undefined' && module.exports) module.exports = G.CORTE;
})(typeof window !== 'undefined' ? window : globalThis);
