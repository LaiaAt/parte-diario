/* Corte semanal: lee el LandXML que exporta Civil 3D, lo consolida con el Avance del Dashboard y arma el «corte» (triángulos con su fecha)
   que el Avance usa en lugar de agrupar todos los TXT. Se usa desde la pestaña «Corte semanal» del Avance (O. Ejecutada).
   Todo va en plano de Bogotá: E = este, N = norte, Z = cota. */
(function (G) {
  'use strict';
  var TOL = { coincide: 0.02, igual: 0.10 };               // m: cota que coincide / cota que se considera igual
  var UM_SECTOR = 15, VOTOS = 0.8, K_VEC = 8, MIN_VEC = 3;  // sector por cercanía: radio (m), parte de votos, vecinos
  var MIN_PREG = 25;                                       // pieza (m²) a partir de la cual se le pregunta al usuario
  var ASTILLA = 5;                                         // pedazo que solo tiene el Dashboard y se ignora si es menor (m²)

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

  /* ---------- 3b. Localizador de triángulos (¿en qué triángulo cae un punto?) ---------- */
  function Loc(TR, n, c) { // TR: Float64Array(9n) con x, y, z de cada vértice de cada triángulo
    this.TR = TR; this.n = n; this.c = c || 10; this.m = new Map();
    for (var q = 0; q < n; q++) { var b = 9 * q, x0 = Math.min(TR[b], TR[b + 3], TR[b + 6]), x1 = Math.max(TR[b], TR[b + 3], TR[b + 6]), y0 = Math.min(TR[b + 1], TR[b + 4], TR[b + 7]), y1 = Math.max(TR[b + 1], TR[b + 4], TR[b + 7]);
      for (var gx = Math.floor(x0 / this.c); gx <= Math.floor(x1 / this.c); gx++) for (var gy = Math.floor(y0 / this.c); gy <= Math.floor(y1 / this.c); gy++) { var k = gx * 131072 + gy, l = this.m.get(k); if (!l) this.m.set(k, l = []); l.push(q); } }
  }
  Loc.prototype.en = function (x, y) {
    var l = this.m.get(Math.floor(x / this.c) * 131072 + Math.floor(y / this.c)); if (!l) return -1; var TR = this.TR;
    for (var i = 0; i < l.length; i++) { var t = l[i], b = 9 * t, ax = TR[b], ay = TR[b + 1], bx = TR[b + 3], by = TR[b + 4], cx = TR[b + 6], cy = TR[b + 7], den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(den) < 1e-12) continue;
      var l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den; if (l1 >= -1e-9 && l2 >= -1e-9 && 1 - l1 - l2 >= -1e-9) return t; }
    return -1;
  };
  Loc.prototype.z = function (t, x, y) { var TR = this.TR, b = 9 * t, ax = TR[b], ay = TR[b + 1], bx = TR[b + 3], by = TR[b + 4], cx = TR[b + 6], cy = TR[b + 7], den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(den) < 1e-12) return TR[b + 2];
    var l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den; return l1 * TR[b + 2] + l2 * TR[b + 5] + (1 - l1 - l2) * TR[b + 8]; };
  // Cuatro puntos de muestra de un triángulo (el centro y tres cerca de cada vértice): sirven para saber si está cubierto en su mayor parte
  function muestras(TR, q, fn) { var b = 9 * q; fn((TR[b] + TR[b + 3] + TR[b + 6]) / 3, (TR[b + 1] + TR[b + 4] + TR[b + 7]) / 3);
    for (var v = 0; v < 3; v++) { var u = (v + 1) % 3, w = (v + 2) % 3; fn(TR[b + 3 * v] * 2 / 3 + TR[b + 3 * u] / 6 + TR[b + 3 * w] / 6, TR[b + 3 * v + 1] * 2 / 3 + TR[b + 3 * u + 1] / 6 + TR[b + 3 * w + 1] / 6); } }
  function areaTR(TR, q) { var b = 9 * q; return Math.abs((TR[b + 3] - TR[b]) * (TR[b + 7] - TR[b + 1]) - (TR[b + 6] - TR[b]) * (TR[b + 4] - TR[b + 1])) / 2; }

  /* ---------- 3c. Zonas a partir de triángulos exactos (lo que el Avance usa cuando una superficie viene de un corte) ----------
     P: vértices [[x,y,z,...]]; T: índices de a tres (plano); TD: fecha de ejecución de cada triángulo.
     Devuelve lo mismo que supZonas: [{ Z, T, B, a2, a3, TD }], una zona por cada grupo de triángulos conectados. */
  function zonasDeTris(P, T, TD, O) {
    var nt = Math.floor(T.length / 3), n = P.length, par = new Int32Array(n), i, j;
    for (i = 0; i < n; i++) par[i] = i;
    var raiz = function (a) { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
    for (i = 0; i < nt; i++) { var r0 = raiz(T[3 * i]), r1 = raiz(T[3 * i + 1]); if (r0 !== r1) par[r1] = r0; r1 = raiz(T[3 * i + 1]); var r2 = raiz(T[3 * i + 2]); if (r2 !== r1) par[r2] = r1; }
    var gr = new Map(); for (i = 0; i < nt; i++) { var rr = raiz(T[3 * i]), l = gr.get(rr); if (!l) gr.set(rr, l = []); l.push(i); }
    var out = [];
    gr.forEach(function (lista) {
      var loc = new Map(), Z = [], Tl = [], TDl = [], Ol = [], a2 = 0, a3 = 0;
      lista.forEach(function (ti) { var v = [T[3 * ti], T[3 * ti + 1], T[3 * ti + 2]], k;
        for (k = 0; k < 3; k++) if (!loc.has(v[k])) { loc.set(v[k], Z.length); Z.push(P[v[k]]); }
        var A = Z[loc.get(v[0])], B = Z[loc.get(v[1])], C = Z[loc.get(v[2])], ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2], cz = ux * vy - uy * vx;
        if (Math.abs(cz) < 1e-9) return; var t = cz > 0 ? [loc.get(v[0]), loc.get(v[1]), loc.get(v[2])] : [loc.get(v[0]), loc.get(v[2]), loc.get(v[1])];
        Tl.push(t); TDl.push(TD ? TD[ti] : ''); Ol.push(O ? O[ti] : 1); a2 += Math.abs(cz) / 2; a3 += Math.sqrt(Math.pow(uy * vz - uz * vy, 2) + Math.pow(uz * vx - ux * vz, 2) + cz * cz) / 2; });
      if (!Tl.length) return;
      // borde: aristas dirigidas cuyo opuesto no existe; donde dos lóbulos se tocan en un punto se gira siempre hacia el mismo lado (igual que supZonas)
      var N = Z.length, dir = new Set(); Tl.forEach(function (t) { for (var k = 0; k < 3; k++) dir.add(t[k] * N + t[(k + 1) % 3]); });
      var bd = []; Tl.forEach(function (t) { for (var k = 0; k < 3; k++) { var a = t[k], b = t[(k + 1) % 3]; if (!dir.has(b * N + a)) bd.push([a, b]); } });
      var sal = {}; bd.forEach(function (e, ix) { (sal[e[0]] = sal[e[0]] || []).push(ix); });
      var usado = new Array(bd.length).fill(false), B = [];
      bd.forEach(function (e0, i0) { if (usado[i0]) return; usado[i0] = true; var an = [e0[0]], v = e0[1], u = e0[0], g = 0;
        while (v !== e0[0] && g++ < 20000) { an.push(v); var c = (sal[v] || []).filter(function (ix) { return !usado[ix]; }); if (!c.length) break; var sig = c[0];
          if (c.length > 1) { var aU = Math.atan2(Z[u][1] - Z[v][1], Z[u][0] - Z[v][0]), mejor = 1e9; c.forEach(function (ix) { var w = bd[ix][1], aW = Math.atan2(Z[w][1] - Z[v][1], Z[w][0] - Z[v][0]), d = (aU - aW) % (2 * Math.PI); if (d < 0) d += 2 * Math.PI; if (d <= 1e-12) d += 2 * Math.PI; if (d < mejor) { mejor = d; sig = ix; } }); }
          usado[sig] = true; u = v; v = bd[sig][1]; }
        if (an.length >= 3) B.push(an.map(function (ix) { return Z[ix]; })); });
      out.push({ Z: Z, T: Tl, B: B, a2: a2, a3: a3, TD: TDl, O: Ol });
    });
    return out;
  }

  /* ---------- 4. Armar el corte: superficie de Civil 3D + lo que solo tiene el Dashboard ---------- */
  function ceder0() { return Promise.resolve(); }
  function fechaTri(s, A, B, C) { var fe = ''; [A, B, C].forEach(function (p) { var q = s.fl && s.fl[p[4]]; var f = q && q.fecha ? q.fecha : (s.f1 || ''); if (f > fe) fe = f; }); return fe || s.f1 || ''; }
  var r3 = function (v) { return Math.round(v * 1000) / 1000; };
  function mnx(a) { var lo = 1e18, hi = -1e18, i; for (i = 0; i < a.length; i++) { if (a[i] < lo) lo = a[i]; if (a[i] > hi) hi = a[i]; } return a.length ? [lo, hi] : [0, 0]; }
  function tipoSupDe(act, cods) { var n = (act + ' ' + (cods || []).join(' ')).toUpperCase(); return /EXC/.test(n) ? 'Excavación' : /JAR/.test(n) ? 'Acopio' : 'Capa'; }
  /* o: { superficies: [{ sup, act }], dash: sups del Avance a la fecha del corte, zonasDe(sup) → zonas con TD, corte: 'AAAA-MM-DD',
          sectorEje(E,N), sinSector, ceder() }
     → { datos, resumen, avisos } */
  async function construir(o) {
    var ced = o.ceder || ceder0, corte = o.corte, sinSec = o.sinSector || 'SIN SECTOR', avisos = [];
    var dash = (o.dash || []).filter(function (s) { return s && (s.pts && s.pts.length); });
    var fechas = [], fIdx = {}, fi = function (f) { var q = fIdx[f]; if (q === undefined) { q = fIdx[f] = fechas.length; fechas.push(f); } return q; };
    var grupos = {}, orden = [];
    var grupo = function (act, sec, k) { var key = act + '|' + sec + '|' + k, g = grupos[key]; if (!g) { g = grupos[key] = { act: act, sec: sec, k: k, cods: [], tipoSup: '', vm: new Map(), P: [], T: [], D: [], C: [], O: [] }; orden.push(key); } return g; };
    var vert = function (g, x, y, z) { var key = Math.round(x * 1000) + '_' + Math.round(y * 1000) + '_' + Math.round(z * 1000), i = g.vm.get(key); if (i === undefined) { i = g.P.length / 3; g.vm.set(key, i); g.P.push(r3(x), r3(y), r3(z)); } return i; };
    var res = { porUsuario: 0, quitado: 0, preguntas: 0, civ: 0, soloDash: 0, porTxt: 0, porVotos: 0, porEje: 0, sinSector: 0, actividades: 0, nuevas: [], pts: 0 };
    // Avance a la fecha del corte: triángulos con su fecha y sector, por actividad
    var polSups = dash.filter(function (s) { return s.tipo === 'pol' && s.tipoSup !== 'Puntos'; }), ptSups = dash.filter(function (s) { return !(s.tipo === 'pol' && s.tipoSup !== 'Puntos'); });
    var DP = indexarPuntos(polSups), DT = {};
    polSups.forEach(function (s) { var d = DT[s.act] = DT[s.act] || { tr: [], fe: [], se: [], sup: [], or: [] };
      o.zonasDe(s).forEach(function (z) { for (var i = 0; i < z.T.length; i++) { var t = z.T[i], A = z.Z[t[0]], B = z.Z[t[1]], C = z.Z[t[2]];
        d.tr.push(A[0], A[1], A[2], B[0], B[1], B[2], C[0], C[1], C[2]); d.fe.push((z.TD && z.TD[i]) || fechaTri(s, A, B, C)); d.se.push(s.sec); d.sup.push(s); d.or.push(z.O ? z.O[i] : 1); } }); });
    var ptsAct = {}; ptSups.forEach(function (s) { ptsAct[s.act] = true; });
    var dudas = [], faltan = [];
    var porAct = {}, actsJ = []; o.superficies.forEach(function (x) { if (!porAct[x.act]) { porAct[x.act] = []; actsJ.push(x.act); } porAct[x.act].push(x.sup); });
    var notaSup = function (g, s) { (s.cods || []).forEach(function (c) { if (g.cods.indexOf(c) < 0) g.cods.push(c); }); if (!g.tipoSup && s.tipoSup) g.tipoSup = s.tipoSup; };
    for (var ia = 0; ia < actsJ.length; ia++) {
      var act = actsJ[ia], surfs = porAct[act], d = DT[act]; await ced();
      if (ptsAct[act] && !d) { avisos.push('«' + act + '» se dibuja como puntos en el Dashboard: se mantienen sus puntos y no se usa la superficie de Civil 3D.'); continue; }
      var nJ = 0; surfs.forEach(function (s) { nJ += s.nT; });
      var TRJ = new Float64Array(9 * nJ), q = 0; surfs.forEach(function (s) { for (var i = 0; i < s.nT; i++, q++) for (var v = 0; v < 3; v++) { var p = 3 * s.T[3 * i + v]; TRJ[9 * q + 3 * v] = s.P[p]; TRJ[9 * q + 3 * v + 1] = s.P[p + 1]; TRJ[9 * q + 3 * v + 2] = s.P[p + 2]; } });
      var nD = d ? d.fe.length : 0, TRD = d ? Float64Array.from(d.tr) : new Float64Array(0), LD = nD ? new Loc(TRD, nD) : null, LJ = new Loc(TRJ, nJ), iaD = DP.ia[act] === undefined ? -1 : DP.ia[act];
      if (!nD) res.nuevas.push(act);
      var secSug = null;
      for (q = 0; q < nJ; q++) {
        if (q % 3000 === 0) await ced();
        secSug = null; var b = 9 * q, cx = (TRJ[b] + TRJ[b + 3] + TRJ[b + 6]) / 3, cy = (TRJ[b + 1] + TRJ[b + 4] + TRJ[b + 7]) / 3, cz = (TRJ[b + 2] + TRJ[b + 5] + TRJ[b + 8]) / 3, sec = null, fe = corte, ar = areaTR(TRJ, q);
        var t = LD ? LD.en(cx, cy) : -1;
        if (t >= 0) { sec = d.se[t]; res.porTxt += ar; if (Math.abs(cz - LD.z(t, cx, cy)) <= TOL.igual) { fe = d.fe[t]; if (fe > corte) fe = corte; } }
        else { // sin triángulo del Dashboard encima: el sector sale de los TXT cercanos; si no queda claro, del eje del plano
          var v = vecinos(DP, cx, cy, UM_SECTOR, K_VEC, iaD); if (v.length < MIN_VEC) v = vecinos(DP, cx, cy, UM_SECTOR, K_VEC, -1);
          if (v.length >= MIN_VEC) { var vt = {}, bs = null; v.forEach(function (e) { var sn = DP.secs[DP.S[e[1]]]; vt[sn] = (vt[sn] || 0) + 1; if (bs === null || vt[sn] > vt[bs]) bs = sn; }); if (vt[bs] / v.length >= VOTOS) { sec = bs; res.porVotos += ar; } else secSug = bs; }
          if (!sec) { var ej = o.sectorEje ? o.sectorEje(cx, cy) : null; // sin sector claro por los TXT: queda para preguntar (por defecto, el eje del plano)
            dudas.push({ act: act, ar: ar, fe: fe, sg: ej || secSug || sinSec, eje: !!(ej || secSug), co: [TRJ[b], TRJ[b + 1], TRJ[b + 2], TRJ[b + 3], TRJ[b + 4], TRJ[b + 5], TRJ[b + 6], TRJ[b + 7], TRJ[b + 8]], cx: cx, cy: cy, sup: d ? d.sup[0] : null }); res.civ += ar; continue; } }
        var g = grupo(act, sec, 't'); if (d) notaSup(g, d.sup[t >= 0 ? t : 0]);
        g.T.push(vert(g, TRJ[b], TRJ[b + 1], TRJ[b + 2]), vert(g, TRJ[b + 3], TRJ[b + 4], TRJ[b + 5]), vert(g, TRJ[b + 6], TRJ[b + 7], TRJ[b + 8])); g.D.push(fi(fe)); g.O.push(0); res.civ += ar;
      }
      // lo que solo tiene el Dashboard se mantiene: triángulos que Civil 3D no cubre en su mayor parte
      if (nD) {
        var cand = [], cs = 0; for (var qd = 0; qd < nD; qd++) { if (qd % 3000 === 0) await ced(); var cub = 0; muestras(TRD, qd, function (x, y) { if (LJ.en(x, y) >= 0) cub++; }); if (cub < 2) cand.push(qd); }
        var par = new Map(), raiz = function (k) { var r = k; while (par.get(r) !== r) r = par.get(r); while (par.get(k) !== r) { var nx = par.get(k); par.set(k, r); k = nx; } return r; }, vk = function (x, y) { return Math.round(x * 100) + '_' + Math.round(y * 100); };
        cand.forEach(function (qd) { var b = 9 * qd; [vk(TRD[b], TRD[b + 1]), vk(TRD[b + 3], TRD[b + 4]), vk(TRD[b + 6], TRD[b + 7])].forEach(function (k) { if (!par.has(k)) par.set(k, k); }); var k0 = raiz(vk(TRD[b], TRD[b + 1])), k1 = raiz(vk(TRD[b + 3], TRD[b + 4])), k2 = raiz(vk(TRD[b + 6], TRD[b + 7])); if (k1 !== k0) par.set(k1, k0); k2 = raiz(vk(TRD[b + 6], TRD[b + 7])); k0 = raiz(vk(TRD[b], TRD[b + 1])); if (k2 !== k0) par.set(k2, k0); });
        var areaC = new Map(), toca = new Map(), tocaJ = function (x, y) { if (LJ.en(x, y) >= 0) return true; for (var r = 2.5; r <= 5; r += 2.5) for (var a = 0; a < 8; a++) if (LJ.en(x + r * Math.cos(a * Math.PI / 4), y + r * Math.sin(a * Math.PI / 4)) >= 0) return true; return false; };
        var bbm = new Map(); cand.forEach(function (qd) { var k = raiz(vk(TRD[9 * qd], TRD[9 * qd + 1])), bq = bbm.get(k); areaC.set(k, (areaC.get(k) || 0) + areaTR(TRD, qd)); if (!bq) bbm.set(k, bq = [1e18, 1e18, -1e18, -1e18]);
          for (var vq = 0; vq < 3; vq++) { var xq = TRD[9 * qd + 3 * vq], yq = TRD[9 * qd + 3 * vq + 1]; if (xq < bq[0]) bq[0] = xq; if (xq > bq[2]) bq[2] = xq; if (yq < bq[1]) bq[1] = yq; if (yq > bq[3]) bq[3] = yq; } });
        // Un pedazo del Dashboard pegado al borde de Civil 3D (a menos de 5 m) no se conserva: ahí manda Civil 3D, que recorta el borde. Solo se conservan las zonas aparte.
        cand.forEach(function (qd) { var k = raiz(vk(TRD[9 * qd], TRD[9 * qd + 1])); if (toca.get(k)) return; var b = 9 * qd; for (var v = 0; v < 3; v++) if (tocaJ(TRD[b + 3 * v], TRD[b + 3 * v + 1])) { toca.set(k, true); return; } });
        var a0 = new Map(), a2 = new Map(), fcomp = new Map(); // origen de cada triángulo: 0 = Civil 3D, 1 = solo Dashboard (TXT), 2 = lo conservó el usuario
        cand.forEach(function (qd) { var kk = raiz(vk(TRD[9 * qd], TRD[9 * qd + 1])); if (d.or[qd] === 0) a0.set(kk, (a0.get(kk) || 0) + areaTR(TRD, qd)); else if (d.or[qd] === 2) a2.set(kk, (a2.get(kk) || 0) + areaTR(TRD, qd)); });
        cand.forEach(function (qd) { var k0 = raiz(vk(TRD[9 * qd], TRD[9 * qd + 1])), aC = areaC.get(k0), bq = bbm.get(k0), ancho = aC / Math.max(1, Math.hypot(bq[2] - bq[0], bq[3] - bq[1])), pregunta = (a0.get(k0) || 0) >= 0.5 * aC && aC >= MIN_PREG, fijo = (a2.get(k0) || 0) >= 0.5 * aC;
          if (aC < ASTILLA || (toca.get(k0) && !fijo && !(pregunta && ancho >= 10))) return; // astillas y franjas pegadas al borde de Civil 3D: no (un pedazo ancho que traía Civil 3D sí se pregunta)
          var b = 9 * qd;
          if (pregunta) { // lo traía Civil 3D el corte pasado y ya no lo trae: se le pregunta al usuario
            var fc = fcomp.get(k0); if (!fc) { fc = { act: act, tr: [], fe: [], se: [], sup: [], cx: [], area: 0, porSec: {} }; fcomp.set(k0, fc); faltan.push(fc); }
            for (var w = 0; w < 9; w++) fc.tr.push(TRD[b + w]); fc.fe.push(d.fe[qd]); fc.se.push(d.se[qd]); fc.sup.push(d.sup[qd]); var ar2 = areaTR(TRD, qd); fc.area += ar2; fc.porSec[d.se[qd]] = (fc.porSec[d.se[qd]] || 0) + ar2; fc.cx.push([(TRD[b] + TRD[b + 3] + TRD[b + 6]) / 3, (TRD[b + 1] + TRD[b + 4] + TRD[b + 7]) / 3]);
            return; }
          var g = grupo(act, d.se[qd], 't'); notaSup(g, d.sup[qd]); g.T.push(vert(g, TRD[b], TRD[b + 1], TRD[b + 2]), vert(g, TRD[b + 3], TRD[b + 4], TRD[b + 5]), vert(g, TRD[b + 6], TRD[b + 7], TRD[b + 8])); g.D.push(fi(d.fe[qd])); g.O.push(d.or[qd] === 2 ? 2 : 1); res.soloDash += areaTR(TRD, qd); });
      }
    }
    // actividades del Dashboard que Civil 3D no trae: se mantienen completas
    polSups.forEach(function (s) { if (porAct[s.act]) return;
      o.zonasDe(s).forEach(function (z) { var tot = 0, z0 = 0, i, t, A, B, C, ar3, ars = [];
        for (i = 0; i < z.T.length; i++) { t = z.T[i]; A = z.Z[t[0]]; B = z.Z[t[1]]; C = z.Z[t[2]]; ar3 = Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1])) / 2; ars.push(ar3); tot += ar3; if (z.O && z.O[i] === 0) z0 += ar3; }
        var preg = z0 >= 0.5 * tot && tot >= MIN_PREG, fc = preg ? { act: s.act, tr: [], fe: [], se: [], sup: [], cx: [], area: tot, porSec: {} } : null, g = preg ? null : grupo(s.act, s.sec, 't'); if (g) notaSup(g, s); if (fc) fc.porSec[s.sec] = tot;
        for (i = 0; i < z.T.length; i++) { t = z.T[i]; A = z.Z[t[0]]; B = z.Z[t[1]]; C = z.Z[t[2]]; var fz = (z.TD && z.TD[i]) || fechaTri(s, A, B, C);
          if (fc) { fc.tr.push(A[0], A[1], A[2], B[0], B[1], B[2], C[0], C[1], C[2]); fc.fe.push(fz); fc.se.push(s.sec); fc.sup.push(s); fc.cx.push([(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3]); }
          else { g.T.push(vert(g, A[0], A[1], A[2]), vert(g, B[0], B[1], B[2]), vert(g, C[0], C[1], C[2])); g.D.push(fi(fz)); g.O.push(z.O && z.O[i] === 2 ? 2 : 1); res.soloDash += ars[i]; } }
        if (fc) faltan.push(fc); }); });
    // actividades de puntos (y lo que no formó polígono): se mantienen con la fecha de cada punto
    ptSups.forEach(function (s) { if (porAct[s.act] && DT[s.act]) return; var g = grupo(s.act, s.sec, 'p'); notaSup(g, s);
      s.pts.forEach(function (p) { var f = s.fl && s.fl[p[4]] ? s.fl[p[4]].fecha : (s.f1 || corte); g.P.push(r3(p[0]), r3(p[1]), r3(p[2])); g.C.push(p[3] == null ? '' : String(p[3])); g.D.push(fi(f)); res.pts++; }); });
    // ---- Preguntas: sector de las piezas dudosas y polígonos que Civil 3D traía el corte pasado y ya no trae ----
    var tramoDe = function (cs) { if (!o.abscisa || !cs.length) return ''; var vs = [], paso = Math.max(1, Math.floor(cs.length / 40)), i2; for (i2 = 0; i2 < cs.length; i2 += paso) { var av = o.abscisa(cs[i2][0], cs[i2][1]); if (av !== null && av !== undefined && isFinite(av)) vs.push(av); }
      if (!vs.length) return ''; var kf = o.kFmt || function (v) { return Math.round(v) + ' m'; }; return kf(Math.min.apply(null, vs)) + ' → ' + kf(Math.max.apply(null, vs)); };
    var parD = new Map(), rzD = function (k) { var r = k; while (parD.get(r) !== r) r = parD.get(r); while (parD.get(k) !== r) { var nx = parD.get(k); parD.set(k, r); k = nx; } return r; }, vkD = function (x, y) { return Math.round(x * 100) + '_' + Math.round(y * 100); };
    dudas.forEach(function (e) { var ks = [0, 3, 6].map(function (i3) { return e.act + '|' + vkD(e.co[i3], e.co[i3 + 1]); }); ks.forEach(function (k) { if (!parD.has(k)) parD.set(k, k); });
      var ra = rzD(ks[0]), rb = rzD(ks[1]); if (ra !== rb) parD.set(rb, ra); rb = rzD(ks[2]); ra = rzD(ks[0]); if (ra !== rb) parD.set(rb, ra); e.k = ks[0]; });
    var piezas = new Map(), usadoId = {}, idUnico = function (b) { var k = b, n = 1; while (usadoId[k]) k = b + '|' + (++n); usadoId[k] = 1; return k; };
    dudas.forEach(function (e) { var r = rzD(e.k), pz = piezas.get(r); if (!pz) piezas.set(r, pz = { act: e.act, items: [], area: 0, porSg: {}, cs: [] }); pz.items.push(e); pz.area += e.ar; pz.porSg[e.sg] = (pz.porSg[e.sg] || 0) + e.ar; pz.cs.push([e.cx, e.cy]); });
    var secs = {}; dash.forEach(function (s) { if (s.sec) secs[s.sec] = 1; }); (o.sectores || []).forEach(function (n) { if (n) secs[n] = 1; }); secs[sinSec] = 1;
    var info = { sectores: Object.keys(secs).sort(), sinSector: sinSec, piezas: [], faltan: [] }, mayor = function (m) { return Object.keys(m).sort(function (x, y) { return m[y] - m[x]; })[0]; }, prom = function (cs, j) { return cs.length ? cs.reduce(function (u, c) { return u + c[j]; }, 0) / cs.length : 0; };
    piezas.forEach(function (pz) { if (pz.area < MIN_PREG) return; pz.id = idUnico('S|' + pz.act + '|' + Math.round(prom(pz.cs, 0)) + '|' + Math.round(prom(pz.cs, 1))); info.piezas.push({ id: pz.id, act: pz.act, area: pz.area, tramo: tramoDe(pz.cs), sug: mayor(pz.porSg), dividida: Object.keys(pz.porSg).length > 1, tris: pz.items }); });
    // lo que ya quedó en el corte, por sector, dentro de un recuadro (para dibujar el entorno de una zona dudosa): [[sector, ax, ay, bx, by, cx, cy], …]
    info.contexto = function (x0, y0, x1, y1, max) { var L = [], i, j; orden.forEach(function (key) { var g = grupos[key]; if (g.k !== 't') return;
      for (i = 0; i < g.T.length; i += 3) { var A = 3 * g.T[i], B = 3 * g.T[i + 1], C = 3 * g.T[i + 2], ax = g.P[A], ay = g.P[A + 1], bx = g.P[B], by = g.P[B + 1], cx = g.P[C], cy = g.P[C + 1];
        if (Math.max(ax, bx, cx) < x0 || Math.min(ax, bx, cx) > x1 || Math.max(ay, by, cy) < y0 || Math.min(ay, by, cy) > y1) continue; L.push([g.sec, ax, ay, bx, by, cx, cy]); } });
      if (max && L.length > max) { var paso = Math.ceil(L.length / max), M = []; for (j = 0; j < L.length; j += paso) M.push(L[j]); L = M; } return L; };
    faltan.forEach(function (fc) { fc.id = idUnico('F|' + fc.act + '|' + Math.round(prom(fc.cx, 0)) + '|' + Math.round(prom(fc.cx, 1))); info.faltan.push({ id: fc.id, act: fc.act, sec: mayor(fc.porSec), area: fc.area, tramo: tramoDe(fc.cx) }); });
    info.piezas.sort(function (x, y) { return y.area - x.area; }); info.faltan.sort(function (x, y) { return y.area - x.area; });
    res.preguntas = info.piezas.length + info.faltan.length; var resp = null;
    if (res.preguntas && o.decidir) { resp = await o.decidir(info); if (!resp) throw new Error('CANCELADO'); }
    var rs = (resp && resp.sector) || {}, rf = (resp && resp.falt) || {};
    piezas.forEach(function (pz) { var ch = pz.id ? rs[pz.id] : null; if (ch === '*eje') ch = null;
      pz.items.forEach(function (e) { var sec = ch || e.sg; if (ch) res.porUsuario += e.ar; else if (e.eje) res.porEje += e.ar; else res.sinSector += e.ar;
        var g = grupo(e.act, sec, 't'); if (e.sup) notaSup(g, e.sup); g.T.push(vert(g, e.co[0], e.co[1], e.co[2]), vert(g, e.co[3], e.co[4], e.co[5]), vert(g, e.co[6], e.co[7], e.co[8])); g.D.push(fi(e.fe)); g.O.push(0); }); });
    faltan.forEach(function (fc) { if (rf[fc.id] === false) { res.quitado += fc.area; return; }
      for (var i4 = 0; i4 < fc.fe.length; i4++) { var b4 = 9 * i4, g = grupo(fc.act, fc.se[i4], 't'); notaSup(g, fc.sup[i4]); g.T.push(vert(g, fc.tr[b4], fc.tr[b4 + 1], fc.tr[b4 + 2]), vert(g, fc.tr[b4 + 3], fc.tr[b4 + 4], fc.tr[b4 + 5]), vert(g, fc.tr[b4 + 6], fc.tr[b4 + 7], fc.tr[b4 + 8])); g.D.push(fi(fc.fe[i4])); g.O.push(2); }
      res.soloDash += fc.area; });
    var out = [], area = 0;
    orden.forEach(function (key) { var g = grupos[key]; if (!g.cods.length) g.cods = [g.act]; if (!g.tipoSup) g.tipoSup = tipoSupDe(g.act, g.cods);
      var o2 = { act: g.act, sec: g.sec, k: g.k, cods: g.cods, tipoSup: g.tipoSup, P: g.P, D: g.D };
      if (g.k === 't') { o2.T = g.T; o2.O = g.O; for (var i = 0; i < g.T.length; i += 3) { var A = 3 * g.T[i], B = 3 * g.T[i + 1], C = 3 * g.T[i + 2]; area += Math.abs((g.P[B] - g.P[A]) * (g.P[C + 1] - g.P[A + 1]) - (g.P[C] - g.P[A]) * (g.P[B + 1] - g.P[A + 1])) / 2; } } else o2.C = g.C;
      out.push(o2); });
    res.actividades = out.filter(function (g) { return g.k === 't'; }).map(function (g) { return g.act; }).filter(function (a, i, L) { return L.indexOf(a) === i; }).length; res.area = area;
    return { datos: { v: 1, fecha: corte, d: fechas, g: out }, resumen: res, avisos: avisos };
  }

  /* ---------- 4b. Corte + TXT posteriores = lo que ve el Avance ----------
     o: { corte: { id, fecha, datos }, tx: resultado de oeAgrCalc con los TXT posteriores (o null), desde: 'AAAA-MM-DD' o '', supZonas(pts, opt), opt, ll([x,y]) → [lat, lon], fmtF(f) }
     → { sups, avisos } listos para reemplazar res.sups. Lo más nuevo reemplaza a lo más viejo, como en el cálculo de hoy. */
  function componer(o) {
    var cut = o.corte, datos = cut.datos, tx = o.tx || { sups: [] }, desde = o.desde || '', usados = {}, sups = [], extra = [], ll = o.ll;
    var nomC = 'Corte semanal del ' + (o.fmtF ? o.fmtF(cut.fecha) : cut.fecha);
    var virtual = function (sec, n, fecha) { return { k: 'corte|' + cut.id + (fecha ? '|' + fecha : ''), fecha: fecha || cut.fecha, llave: '', archivo: nomC, topografo: 'CORTE SEMANAL', sec: sec, lado: null, kmed: null, man: true, n: n, usados: n, reemp: 0, corte: true }; };
    var buscar = function (act, sec) { for (var i = 0; i < tx.sups.length; i++) if (tx.sups[i].act === act && tx.sups[i].sec === sec) return tx.sups[i]; return null; };
    datos.g.forEach(function (g) {
      var key = g.act + '|' + g.sec; usados[key] = true; var s1 = buscar(g.act, g.sec), nom = g.act + ' · ' + g.sec;
      var cods = g.cods.slice(); if (s1) s1.cods.forEach(function (c) { if (cods.indexOf(c) < 0) cods.push(c); }); cods.sort();
      if (g.k === 'p') { // puntos: se suman los del corte y los posteriores; si un punto se repite a menos de 10 cm queda el más reciente
        var fl = [], flx = {}, flDe = function (f) { var q = flx[f]; if (q === undefined) { q = flx[f] = fl.length; fl.push(virtual(g.sec, 0, f)); } return q; }, mapa = new Map(), kk = function (x, y) { return Math.round(x * 10) + '_' + Math.round(y * 10); };
        for (var i = 0; i < g.D.length; i++) { var f = datos.d[g.D[i]]; if (desde && f < desde) continue; mapa.set(kk(g.P[3 * i], g.P[3 * i + 1]), { p: [g.P[3 * i], g.P[3 * i + 1], g.P[3 * i + 2], g.C[i] === '' ? null : g.C[i], flDe(f)], f: f }); }
        var base = fl.length, flT = s1 ? s1.fl : [];
        if (s1) s1.pts.forEach(function (p) { var q = flT[p[4]], f = q ? q.fecha : s1.f1, k = kk(p[0], p[1]), e = mapa.get(k); if (e && e.f > f) return; mapa.set(k, { p: [p[0], p[1], p[2], p[3], base + p[4]], f: f }); });
        var pts = []; mapa.forEach(function (e) { pts.push(e.p); }); if (!pts.length) return;
        var fl2 = fl.concat(flT.map(function (q) { return Object.assign({}, q); })), cnt = {}; pts.forEach(function (p) { cnt[p[4]] = (cnt[p[4]] || 0) + 1; }); fl2.forEach(function (q, ix) { if (q.corte) { q.n = q.usados = cnt[ix] || 0; } });
        var fs = fl2.map(function (q) { return q.fecha; }).filter(Boolean).sort(), zs = pts.map(function (p) { return p[2]; });
        sups.push({ nom: nom, act: g.act, sec: g.sec, cods: cods, tipoSup: g.tipoSup, tipo: 'pts', fl: fl2, f0: fs[0], f1: fs[fs.length - 1], pts: pts.map(function (p) { return [r3(p[0]), r3(p[1]), r3(p[2]), p[3], p[4]]; }), poly: pts.slice(0, 5000).map(function (p) { var q = ll(p); return q; }), area: 0, area3: 0, n: pts.length, zmin: mnx(zs)[0], zmax: mnx(zs)[1], zprom: r3(zs.reduce(function (u, v) { return u + v; }, 0) / zs.length) });
        return; }
      // superficie: triángulos exactos del corte (con su fecha) + los de los TXT posteriores
      var nb = g.D.length, bTR = [], bFe = [], bO = [];
      for (var q = 0; q < nb; q++) { var f2 = datos.d[g.D[q]]; if (desde && f2 < desde) continue; var a = 3 * g.T[3 * q], b2 = 3 * g.T[3 * q + 1], c = 3 * g.T[3 * q + 2];
        bTR.push(g.P[a], g.P[a + 1], g.P[a + 2], g.P[b2], g.P[b2 + 1], g.P[b2 + 2], g.P[c], g.P[c + 1], g.P[c + 2]); bFe.push(f2); bO.push(g.O ? g.O[q] : 1); }
      var tTR = [], tFe = [], tV = [], flT2 = s1 ? s1.fl : [];
      if (s1 && s1.tipo !== 'pol') extra.push(s1);
      if (s1 && s1.tipo === 'pol') o.supZonas(s1.pts, o.opt).forEach(function (z) { for (var i = 0; i < z.T.length; i++) { var t = z.T[i], A = z.Z[t[0]], B = z.Z[t[1]], C = z.Z[t[2]], fe = '';
        [A, B, C].forEach(function (p) { var q = flT2[p[4]], f = q ? q.fecha : s1.f1; if (f > fe) fe = f; }); tTR.push(A[0], A[1], A[2], B[0], B[1], B[2], C[0], C[1], C[2]); tFe.push(fe); tV.push([A, B, C]); } });
      var nB = bFe.length, nT = tFe.length, BR = Float64Array.from(bTR), TRt = Float64Array.from(tTR), keepB = new Uint8Array(nB).fill(1), keepT = new Uint8Array(nT).fill(1);
      if (nB && nT) { var LB = new Loc(BR, nB), LT = new Loc(TRt, nT), qq, cub;
        for (qq = 0; qq < nB; qq++) { cub = 0; muestras(BR, qq, function (x, y) { var t = LT.en(x, y); if (t >= 0 && tFe[t] >= bFe[qq]) cub++; }); if (cub >= 2) keepB[qq] = 0; }
        for (qq = 0; qq < nT; qq++) { cub = 0; muestras(TRt, qq, function (x, y) { var t = LB.en(x, y); if (t >= 0 && bFe[t] > tFe[qq]) cub++; }); if (cub >= 2) keepT[qq] = 0; } }
      var vm = new Map(), pts2 = [], T = [], TD = [], OO = [], vv = function (x, y, z, desc, fx) { var k = Math.round(x * 1000) + '_' + Math.round(y * 1000) + '_' + Math.round(z * 1000), i = vm.get(k); if (i === undefined) { i = pts2.length; vm.set(k, i); pts2.push([r3(x), r3(y), r3(z), desc, fx]); } return i; };
      var nvB = 0; for (var q1 = 0; q1 < nB; q1++) { if (!keepB[q1]) continue; var bb = 9 * q1; T.push(vv(BR[bb], BR[bb + 1], BR[bb + 2], null, 0), vv(BR[bb + 3], BR[bb + 4], BR[bb + 5], null, 0), vv(BR[bb + 6], BR[bb + 7], BR[bb + 8], null, 0)); TD.push(bFe[q1]); OO.push(bO[q1]); }
      nvB = pts2.length;
      for (var q2 = 0; q2 < nT; q2++) { if (!keepT[q2]) continue; var P3 = tV[q2]; T.push(vv(P3[0][0], P3[0][1], P3[0][2], P3[0][3], 1 + (P3[0][4] || 0)), vv(P3[1][0], P3[1][1], P3[1][2], P3[1][3], 1 + (P3[1][4] || 0)), vv(P3[2][0], P3[2][1], P3[2][2], P3[2][3], 1 + (P3[2][4] || 0))); TD.push(tFe[q2]); OO.push(1); }
      if (!T.length) { if (s1 && s1.tipo === 'pol') sups.push(s1); return; }
      var zonas = zonasDeTris(pts2, T, TD, OO), a2 = 0, a3 = 0, rings = [], R = []; zonas.forEach(function (z) { a2 += z.a2; a3 += z.a3; z.B.forEach(function (r) { R.push(r); rings.push(r.map(ll)); }); });
      var fl3 = [virtual(g.sec, nvB)].concat(flT2.map(function (q) { return Object.assign({}, q); })), fs2 = TD.concat(fl3.slice(1).map(function (q) { return q.fecha; })).filter(Boolean).sort(), zs2 = pts2.map(function (p) { return p[2]; });
      var sup = { nom: nom, act: g.act, sec: g.sec, cods: cods, tipoSup: g.tipoSup, tipo: rings.length ? 'pol' : 'pts', fl: fl3, f0: fs2[0], f1: fs2[fs2.length - 1], pts: pts2, poly: rings, area: Math.round(a2 * 100) / 100, area3: Math.round(a3 * 100) / 100, n: pts2.length, zmin: mnx(zs2)[0], zmax: mnx(zs2)[1], zprom: r3(zs2.reduce(function (u, v) { return u + v; }, 0) / zs2.length), tris: { T: T, TD: TD, O: OO } };
      Object.defineProperty(sup, '_R', { value: R, enumerable: false }); sups.push(sup);
    });
    tx.sups.forEach(function (s) { if (!usados[s.act + '|' + s.sec]) sups.push(s); });
    extra.forEach(function (s) { sups.push(s); });
    sups.sort(function (a, b) { return a.sec < b.sec ? -1 : a.sec > b.sec ? 1 : a.act < b.act ? -1 : a.act > b.act ? 1 : 0; });
    return sups;
  }

  /* ---------- 5. Pantalla «Corte semanal»: archivo, fecha y un botón ---------- */
  function norm(s) { return String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]/g, ''); }
  function sugerirAct(nom, acts, cods) {
    var n = norm(nom), i, a; for (i = 0; i < acts.length; i++) if (norm(acts[i]) === n) return acts[i];
    for (a in cods) if (cods[a].some(function (c) { return norm(c) === n; })) return a;
    if (n.length >= 4) { var c = acts.filter(function (x) { var y = norm(x); return y.indexOf(n) >= 0 || n.indexOf(y) >= 0; }); if (c.length === 1) return c[0]; }
    return null;
  }
  // Rango que ocupa el Avance (para saber si una superficie está lejos del proyecto)
  function cajaDash(dash) { var bb = [1e18, 1e18, -1e18, -1e18], hay = false; dash.forEach(function (s) { if (!s.pts) return; s.pts.forEach(function (p) { hay = true; if (p[0] < bb[0]) bb[0] = p[0]; if (p[0] > bb[2]) bb[2] = p[0]; if (p[1] < bb[1]) bb[1] = p[1]; if (p[1] > bb[3]) bb[3] = p[1]; }); }); return hay ? { bb: bb } : null; }
  function huellaTexto(t) { var a = 5381, b = 52711, i, c; for (i = 0; i < t.length; i++) { c = t.charCodeAt(i); a = Math.imul(a, 33) ^ c; b = (Math.imul(b, 31) + c) | 0; } return (a >>> 0).toString(36) + (b >>> 0).toString(36) + t.length.toString(36); }
  function cssUna() {
    if (document.getElementById('cs-css')) return; var st = document.createElement('style'); st.id = 'cs-css';
    st.textContent = '.cs{font-size:14px;color:#1d2b36}.cs .cs-nota{background:#eef6ff;border:1px solid #bcd7f5;border-radius:8px;padding:8px 10px;margin:0 0 10px}.cs .cs-fila{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin:8px 0}.cs table{border-collapse:collapse;width:100%;font-size:13.5px}.cs th{text-align:left;font-size:12px;color:#4b5b67;padding:5px 7px;border-bottom:2px solid #cfd8e3;white-space:nowrap}.cs td{padding:5px 7px;border-bottom:1px solid #e3e9f0;vertical-align:middle}.cs td.n,.cs th.n{text-align:right;white-space:nowrap}.cs .cs-ok{color:#14744b;font-weight:800}.cs .cs-mal{color:#b3261e;font-weight:800}.cs .cs-av{color:#8a5a00;font-weight:800}.cs button.cs-b{min-height:38px;padding:0 14px;border-radius:8px;border:1px solid #2a6f4f;background:#fff;color:#14543a;font-weight:800;cursor:pointer}.cs button.cs-p{background:#14744b;color:#fff}.cs button.cs-x{min-height:28px;padding:0 8px;border-color:#b3261e;color:#b3261e;font-size:12px}.cs button:disabled{opacity:.5;cursor:default}.cs .cs-sc{overflow-x:auto}.cs select{max-width:240px}.cs .cs-res{background:#e9f7ef;border:1px solid #9fd5b6;border-radius:8px;padding:8px 10px;margin:10px 0}.cs .cs-res div{margin:2px 0}.cs .cs-cortes span{display:inline-flex;gap:8px;align-items:center;border:1px solid #cfd8e3;border-radius:999px;padding:3px 8px 3px 12px;margin:2px 6px 2px 0;background:#fff}';
    st.textContent += '.cs .cs-preg{border:1px solid #f0c36d;background:#fffaf0;border-radius:8px;padding:10px 12px;margin:10px 0}.cs .cs-pt{font-weight:700;margin:0 0 6px}.cs .cs-ph{margin:10px 0 4px;font-weight:600}.cs .cs-ph .cs-b{margin-left:6px}.cs .cs-preg select{min-width:210px}.cs .cs-ley{font-size:12.5px;color:#4b5b67;margin:2px 0 6px}.cs .cs-chip{display:inline-flex;align-items:center;gap:4px;margin:0 8px 0 0;font-weight:600;color:#1d2b36}.cs .cs-chip i{display:inline-block;width:12px;height:12px;border-radius:3px}.cs .cs-mapa{min-width:440px}';
    document.head.appendChild(st);
  }
  var NF = null; function m2(v) { if (!NF) NF = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }); return NF.format(Math.round(v)); }
  /* ctx: { h, fmtF, hoy(), nombre(txt), actividades() → { acts, cods }, referencia() → { bb } | null, cortes() → [{ id, fecha, nombre, bytes }], puedeEditar,
            estadoA(fecha, progreso) → Promise<sups>, zonasDe(sup), sectorEje(E, N), ejeCerca(x0, y0, x1, y1) → [[[E, N, abscisa], …], …] (opcional: dibuja el eje en el plano de cada zona dudosa), sinSector, guardar({ fecha, archivo, huella, bytes, datos, resumen }) → Promise,
            anular(id) → Promise, confirmar(texto) → Promise<bool>, banner(t, ok) } */
  function pestana(ctx) {
    cssUna(); var h = ctx.h, ST = G.CORTE_ST = G.CORTE_ST || { arch: '', bytes: 0, huella: '', info: null, sups: [], fecha: '', msg: '', calc: '', ok: null, preg: null };
    var raiz = h('div', { class: 'cs' });
    function memo() { try { return JSON.parse(localStorage.getItem('corte_map') || '{}'); } catch (e) { return {}; } }
    function guardaMemo(nom, act) { try { var m = memo(); m[norm(nom)] = act; localStorage.setItem('corte_map', JSON.stringify(m)); } catch (e) {} }
    async function leer(f) {
      ST.msg = 'Leyendo el archivo…'; ST.ok = null; render();
      try { var txt = await f.text(), info = leerLandXML(txt); ST.arch = f.name; ST.bytes = f.size; ST.huella = huellaTexto(txt); ST.info = info;
        var a = ctx.actividades(), ref = ctx.referencia(), mm = memo(), hayAv = a.acts.length > 0;
        ST.sups = info.superficies.map(function (s) { var v = verificar(s, ref), ac = mm[norm(s.nom)]; if (!ac || (hayAv && a.acts.indexOf(ac) < 0 && ac !== '*')) ac = sugerirAct(s.nom, a.acts, a.cods); return { sup: s, v: v, usar: !v.ignorar && v.estado !== 'vacia' && v.estado !== 'fuera', act: ac || (!v.ignorar ? '*' : '') }; });
        if (!ST.fecha) ST.fecha = ctx.hoy(); ST.msg = ''; }
      catch (e) { ST.msg = 'No se pudo leer el archivo. ' + (e && e.message || ''); ST.sups = []; ST.info = null; }
      render();
    }
    function tablaSup() {
      var a = ctx.actividades(), filas = ST.sups.map(function (x) { var s = x.sup, v = x.v;
        var chk = h('input', { type: 'checkbox' }); chk.checked = x.usar; chk.disabled = v.estado === 'vacia'; chk.onchange = function () { x.usar = chk.checked; render(); };
        var sel = h('select', {}, h('option', { value: '' }, '(elegir actividad)'), a.acts.map(function (n) { return h('option', { value: n }, n); }), h('option', { value: '*' }, 'Actividad nueva: ' + s.nom));
        sel.value = x.act === '*' || a.acts.indexOf(x.act) >= 0 ? x.act : ''; sel.disabled = !x.usar; sel.onchange = function () { x.act = sel.value; if (sel.value) guardaMemo(s.nom, sel.value); render(); };
        var est = v.estado === 'ok' ? h('span', { class: 'cs-ok' }, 'Lista') : h('span', { class: v.estado === 'area' ? 'cs-av' : 'cs-mal' }, v.estado === 'vacia' ? 'Vacía' : v.estado === 'fuera' ? 'Fuera de coordenadas' : 'Área distinta');
        return h('tr', {}, h('td', {}, chk), h('td', {}, h('b', {}, s.nom), v.ignorar ? h('div', { class: 'small' }, 'Es de referencia: no se usa') : null), h('td', {}, sel), h('td', { class: 'n' }, m2(s.a2)), h('td', {}, est, v.avisos.length ? h('div', { class: 'small' }, v.avisos[0]) : null)); });
      return h('div', { class: 'cs-sc' }, h('table', {}, h('thead', {}, h('tr', {}, ['Usar', 'Superficie', 'Actividad en el Dashboard', 'Área m²', 'Estado'].map(function (t, i) { return h('th', { class: i === 3 ? 'n' : '' }, t); }))), h('tbody', {}, filas)));
    }
    function listaCortes() {
      var cs = ctx.cortes(); if (!cs.length) return h('div', { class: 'small' }, 'Todavía no hay cortes guardados: el Avance agrupa todos los TXT, como hasta hoy.');
      var caja = h('div', { class: 'cs-cortes' }, h('b', {}, 'Cortes guardados: '));
      cs.slice().sort(function (p, q) { return p.fecha < q.fecha ? 1 : -1; }).forEach(function (c) {
        var sp = h('span', {}, ctx.fmtF(c.fecha) + (c.area ? ' · ' + m2(c.area) + ' m²' : ''));
        if (ctx.puedeEditar) sp.appendChild(h('button', { class: 'cs-b cs-x', type: 'button', title: 'Anula este corte: el Avance vuelve a agrupar esos TXT', onclick: async function () {
          if (!(await ctx.confirmar('¿Anular el corte del ' + ctx.fmtF(c.fecha) + '? El Avance vuelve a agrupar los TXT de esas fechas (tarda más). Los TXT no se tocan.'))) return;
          try { await ctx.anular(c.id); ST.ok = null; ST.msg = ''; ctx.repintar(); } catch (e) { ST.msg = 'No se pudo anular. ' + (e && e.message || ''); } render(); } }, 'Anular'));
        caja.appendChild(sp); });
      return caja;
    }
    function avisoProg(t) { ST.calc = t; var e = raiz.querySelector('.cs-prog'); if (e) e.textContent = t; }
    function preguntar(info) { // el motor necesita que el usuario confirme sectores dudosos y polígonos que Civil 3D ya no trae
      return new Promise(function (ok) { var P = { info: info, sec: {}, falt: {}, ok: ok };
        info.piezas.forEach(function (p) { P.sec[p.id] = '*eje'; }); info.faltan.forEach(function (p) { P.falt[p.id] = true; });
        ST.preg = P; ST.calc = 'Esperando tu respuesta…'; render(); setTimeout(function () { var e = raiz.querySelector('.cs-preg'); if (e && e.scrollIntoView) e.scrollIntoView({ block: 'nearest' }); }, 0); });
    }
    function responder(r) { var P = ST.preg; if (!P) return; ST.preg = null; ST.calc = r ? 'Armando el corte…' : ''; render(); P.ok(r ? { sector: P.sec, falt: P.falt } : null); }

    /* ---- Plano de una zona dudosa: la zona resaltada, el eje con sus abscisas, el sector que dice el eje (fondo suave) y lo que ya quedó en el corte, por sector ---- */
    var PAL = ['#1b8a5a', '#e08a1e', '#2f6fd0', '#b03fa0', '#d9453b', '#8a8a1a', '#1f9fa6', '#6b4eaa'];
    function colSec(I, n) { var L = (I.sectores || []).filter(function (x) { return x !== I.sinSector; }), i = L.indexOf(n); return i < 0 ? '#8c8c8c' : PAL[i % PAL.length]; }
    function escX(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    var PW = 440, PH = 150;
    function planoBase(p, I) { // lo que no cambia al elegir otro sector: la ventana, el fondo por eje, los vecinos y el eje
      var tr = p.tris, n = tr.length, cxm = 0, cym = 0, i, k, x0 = 1e18, y0 = 1e18, x1 = -1e18, y1 = -1e18;
      tr.forEach(function (e) { cxm += e.cx; cym += e.cy; for (k = 0; k < 3; k++) { var x = e.co[3 * k], y = e.co[3 * k + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }); cxm /= n; cym /= n;
      var ext = Math.max(x1 - x0, y1 - y0), mgE = Math.max(80, ext), ejes = ctx.ejeCerca ? ctx.ejeCerca(x0 - mgE, y0 - mgE, x1 + mgE, y1 + mgE) : null, th = 0, rot = false;
      if (ejes && ejes.length) { var mejor = 1e18; ejes.forEach(function (L) { for (i = 0; i + 1 < L.length; i++) { var a = L[i], b = L[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy; if (!l2) continue; var t = Math.max(0, Math.min(1, ((cxm - a[0]) * dx + (cym - a[1]) * dy) / l2)), d = Math.hypot(cxm - a[0] - t * dx, cym - a[1] - t * dy); if (d < mejor) { mejor = d; th = Math.atan2(dy, dx); rot = true; } } }); }
      var ct = Math.cos(th), st = Math.sin(th), U = function (x, y) { return (x - cxm) * ct + (y - cym) * st; }, V = function (x, y) { return -(x - cxm) * st + (y - cym) * ct; };
      var u0 = 1e18, u1 = -1e18, v0 = 1e18, v1 = -1e18; tr.forEach(function (e) { for (k = 0; k < 3; k++) { var u = U(e.co[3 * k], e.co[3 * k + 1]), v = V(e.co[3 * k], e.co[3 * k + 1]); if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; } });
      var m = Math.max(14, 0.2 * Math.max(u1 - u0, v1 - v0)), gu0 = u0 - m, gu1 = u1 + m, gv0 = v0 - m, gv1 = v1 + m, gw = gu1 - gu0, gh = gv1 - gv0, c;
      if (gw < 70) { c = (gu0 + gu1) / 2; gu0 = c - 35; gu1 = c + 35; gw = 70; } if (gh < 28) { c = (gv0 + gv1) / 2; gv0 = c - 14; gv1 = c + 14; gh = 28; }
      if (gw / gh > PW / PH) { var nh = gw * PH / PW; c = (gv0 + gv1) / 2; gv0 = c - nh / 2; gv1 = c + nh / 2; gh = nh; } else { var nw = gh * PW / PH; c = (gu0 + gu1) / 2; gu0 = c - nw / 2; gu1 = c + nw / 2; gw = nw; }
      var sc = PW / gw, uc = (gu0 + gu1) / 2, vc = (gv0 + gv1) / 2;
      var sx = function (u) { return (u - uc) * sc + PW / 2; }, sy = function (v) { return PH / 2 - (v - vc) * sc; }, f1 = function (z) { return (Math.round(z * 10) / 10); };
      var px = function (x, y) { return f1(sx(U(x, y))) + ',' + f1(sy(V(x, y))); };
      var aPlano = function (u, v) { return [cxm + u * ct - v * st, cym + u * st + v * ct]; };
      var esq = [aPlano(gu0, gv0), aPlano(gu1, gv0), aPlano(gu0, gv1), aPlano(gu1, gv1)], bx0 = Math.min.apply(null, esq.map(function (q) { return q[0]; })), bx1 = Math.max.apply(null, esq.map(function (q) { return q[0]; })), by0 = Math.min.apply(null, esq.map(function (q) { return q[1]; })), by1 = Math.max.apply(null, esq.map(function (q) { return q[1]; }));
      var out = [], enc = [];
      // fondo: el sector que da el eje en cada punto del recuadro
      if (ctx.sectorEje) { var cw = 10, nx = Math.round(PW / cw), ny = Math.round(PH / cw), ww = PW / nx, hh = PH / ny, fila, j;
        for (j = 0; j < ny; j++) { var run = null; for (i = 0; i <= nx; i++) { var sec = null; if (i < nx) { var q = aPlano((i + 0.5) * ww / sc + gu0, gv1 - (j + 0.5) * hh / sc); sec = ctx.sectorEje(q[0], q[1]); }
            if (run && run.sec === sec) { run.n++; continue; } if (run && run.sec) out.push('<rect x="' + f1(run.i * ww) + '" y="' + f1(j * hh) + '" width="' + f1(run.n * ww) + '" height="' + f1(hh) + '" fill="' + colSec(I, run.sec) + '" fill-opacity=".2" shape-rendering="crispEdges"/>'); run = { sec: sec, i: i, n: 1 }; } } }
      // lo que ya quedó en el corte, por sector
      var ctxT = I.contexto ? I.contexto(bx0, by0, bx1, by1, 2500) : [], por = {};
      ctxT.forEach(function (t) { var d = 'M' + px(t[1], t[2]) + 'L' + px(t[3], t[4]) + 'L' + px(t[5], t[6]) + 'Z'; por[t[0]] = (por[t[0]] || '') + d; });
      Object.keys(por).forEach(function (sn) { out.push('<path d="' + por[sn] + '" fill="' + colSec(I, sn) + '" fill-opacity=".38" stroke="' + colSec(I, sn) + '" stroke-opacity=".28" stroke-width=".4"/>'); });
      // el eje, con sus abscisas
      if (ejes) ejes.forEach(function (L) { var d = '', ult = null; L.forEach(function (q, ii) { d += (ii ? 'L' : 'M') + px(q[0], q[1]); }); enc.push('<path d="' + d + '" fill="none" stroke="#1d2b36" stroke-width="1.3"/>');
        L.forEach(function (q) { var X = sx(U(q[0], q[1])), Y = sy(V(q[0], q[1])); if (X < 14 || X > PW - 14 || Y < 10 || Y > PH - 10) return; if (ult && Math.hypot(X - ult[0], Y - ult[1]) < 70) return; ult = [X, Y];
          enc.push('<circle cx="' + f1(X) + '" cy="' + f1(Y) + '" r="2" fill="#1d2b36"/><text x="' + f1(X) + '" y="' + f1(Y - 5) + '" font-size="9" text-anchor="middle" fill="#1d2b36" stroke="#fff" stroke-width="2.4" paint-order="stroke">' + escX(ctx.kFmt ? ctx.kFmt(q[2]) : Math.round(q[2])) + '</text>'); }); });
      // escala, norte y sentido
      var nice = [5, 10, 20, 50, 100, 200, 500], Ls = 10, z; for (z = 0; z < nice.length; z++) { Ls = nice[z]; if (Ls * sc >= 40) break; }
      enc.push('<g font-size="9" fill="#1d2b36"><line x1="' + (PW - 10 - Ls * sc) + '" y1="' + (PH - 9) + '" x2="' + (PW - 10) + '" y2="' + (PH - 9) + '" stroke="#1d2b36" stroke-width="2"/><text x="' + (PW - 10 - Ls * sc / 2) + '" y="' + (PH - 13) + '" text-anchor="middle" stroke="#fff" stroke-width="2.4" paint-order="stroke">' + Ls + ' m</text>');
      var nu = st, nv = ct; enc.push('<line x1="' + (PW - 30) + '" y1="26" x2="' + f1(PW - 30 + 13 * nu) + '" y2="' + f1(26 - 13 * nv) + '" stroke="#1d2b36" stroke-width="1.4"/><text x="' + f1(PW - 30 + 21 * nu) + '" y="' + f1(30 - 21 * nv) + '" text-anchor="middle" font-weight="700" stroke="#fff" stroke-width="2.4" paint-order="stroke">N</text>');
      if (rot) enc.push('<text x="6" y="12" fill="#52606b" stroke="#fff" stroke-width="2.4" paint-order="stroke">↑ izquierda</text><text x="6" y="' + (PH - 6) + '" fill="#52606b" stroke="#fff" stroke-width="2.4" paint-order="stroke">↓ derecha</text><text x="' + (PW / 2) + '" y="' + (PH - 6) + '" text-anchor="middle" fill="#52606b" stroke="#fff" stroke-width="2.4" paint-order="stroke">abscisa mayor →</text>');
      enc.push('</g>');
      return { fondo: out.join(''), encima: enc.join(''), px: px };
    }
    function planoSVG(B, p, I, ch) { // ch: sector elegido, o '*eje' para el que da el eje en cada triángulo
      var por = {}, ar = {}, bor = {}, key = function (x, y) { return Math.round(x * 100) + '_' + Math.round(y * 100); };
      p.tris.forEach(function (e) { var col = colSec(I, ch && ch !== '*eje' ? ch : e.sg), d = 'M' + B.px(e.co[0], e.co[1]) + 'L' + B.px(e.co[3], e.co[4]) + 'L' + B.px(e.co[6], e.co[7]) + 'Z'; por[col] = (por[col] || '') + d;
        for (var k = 0; k < 3; k++) { var a = key(e.co[3 * k], e.co[3 * k + 1]), b = key(e.co[3 * ((k + 1) % 3)], e.co[3 * ((k + 1) % 3) + 1]), kk = a < b ? a + '|' + b : b + '|' + a; if (!bor[kk]) bor[kk] = { c: 0, d: 'M' + B.px(e.co[3 * k], e.co[3 * k + 1]) + 'L' + B.px(e.co[3 * ((k + 1) % 3)], e.co[3 * ((k + 1) % 3) + 1]) }; bor[kk].c++; } });
      var dB = ''; Object.keys(bor).forEach(function (kk) { if (bor[kk].c === 1) dB += bor[kk].d; });
      var cap = ''; Object.keys(por).forEach(function (col) { cap += '<path d="' + por[col] + '" fill="' + col + '" fill-opacity=".88" stroke="' + col + '" stroke-width=".5"/>'; });
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + PW + ' ' + PH + '" width="' + PW + '" height="' + PH + '" font-family="Arial,Helvetica,sans-serif" role="img" aria-label="Plano de la zona" style="display:block;background:#fff;border:1px solid #cfd8e3;border-radius:6px">' + B.fondo + cap + '<path d="' + dB + '" fill="none" stroke="#000" stroke-width="1.8" stroke-linejoin="round"/>' + B.encima + '</svg>';
    }
    function leyendaPlano(I, P) {
      var usados = {}; I.piezas.forEach(function (q) { (q.tris || []).forEach(function (e) { usados[e.sg] = 1; }); }); (I.sectores || []).forEach(function (n) { if (n !== I.sinSector) usados[n] = 1; });
      var caja = h('div', { class: 'cs-ley' }, 'En cada plano: la zona va con contorno negro; el color es el sector; el fondo suave es el sector que da el eje; los vecinos son lo que ya quedó en el corte; la línea con K es el eje. Sectores: ');
      Object.keys(usados).sort().forEach(function (n) { var sp = h('span', { class: 'cs-chip' }, h('i', { style: 'background:' + colSec(I, n) }), n); caja.appendChild(sp); }); return caja;
    }
    function panelPreg() {
      var P = ST.preg, I = P.info, MAX = 40, caja = h('div', { class: 'cs-preg' }), th = function (t, i) { return h('th', { class: i === 2 ? 'n' : '' }, t); };
      caja.appendChild(h('div', { class: 'cs-pt' }, 'Antes de guardar, confirma esto.'));
      if (I.piezas.length) {
        caja.appendChild(h('div', { class: 'cs-ph' }, '1. Civil 3D trae estas zonas y los TXT no dicen en qué sector van.'));
        P.base = P.base || {}; caja.appendChild(leyendaPlano(I, P));
        var f1 = I.piezas.slice(0, MAX).map(function (p) {
          var sel = h('select', {}, h('option', { value: '*eje' }, 'Según el eje' + (p.sug ? ' (' + (p.dividida ? 'cada lado' : p.sug) + ')' : '')), I.sectores.map(function (n) { return h('option', { value: n }, n); }));
          var mapa = h('div', { class: 'cs-mapa' }), pinta = function () { try { var B = P.base[p.id] || (P.base[p.id] = planoBase(p, I)); mapa.innerHTML = planoSVG(B, p, I, P.sec[p.id] || '*eje'); } catch (e) { mapa.textContent = 'No se pudo dibujar la zona.'; } };
          sel.value = P.sec[p.id] || '*eje'; sel.onchange = function () { P.sec[p.id] = sel.value; pinta(); }; pinta();
          return h('tr', {}, h('td', {}, h('b', {}, p.act)), h('td', {}, p.tramo || '—'), h('td', { class: 'n' }, m2(p.area)), h('td', {}, sel), h('td', {}, mapa)); });
        caja.appendChild(h('div', { class: 'cs-sc' }, h('table', {}, h('thead', {}, h('tr', {}, ['Actividad', 'Dónde', 'Área m²', 'Sector', 'Plano de la zona'].map(th))), h('tbody', {}, f1))));
        if (I.piezas.length > MAX) caja.appendChild(h('div', { class: 'small' }, 'Otras ' + (I.piezas.length - MAX) + ' zonas más pequeñas van según el eje del plano.'));
      }
      if (I.faltan.length) {
        var todas = function (v) { return function () { I.faltan.forEach(function (p) { P.falt[p.id] = v; }); render(); }; };
        caja.appendChild(h('div', { class: 'cs-ph' }, '2. Estaban en el corte anterior y este archivo ya no las trae. ', h('button', { class: 'cs-b', type: 'button', onclick: todas(true) }, 'Conservar todas'), ' ', h('button', { class: 'cs-b', type: 'button', onclick: todas(false) }, 'Quitar todas')));
        var f2 = I.faltan.slice(0, MAX).map(function (p) {
          var sel = h('select', {}, h('option', { value: 'c' }, 'Conservar'), h('option', { value: 'q' }, 'Quitar')); sel.value = P.falt[p.id] === false ? 'q' : 'c'; sel.onchange = function () { P.falt[p.id] = sel.value === 'c'; };
          return h('tr', {}, h('td', {}, h('b', {}, p.act), h('div', { class: 'small' }, p.sec)), h('td', {}, p.tramo || '—'), h('td', { class: 'n' }, m2(p.area)), h('td', {}, sel)); });
        caja.appendChild(h('div', { class: 'cs-sc' }, h('table', {}, h('thead', {}, h('tr', {}, ['Actividad y sector', 'Dónde', 'Área m²', 'Qué hago'].map(th))), h('tbody', {}, f2))));
        if (I.faltan.length > MAX) caja.appendChild(h('div', { class: 'small' }, 'Otros ' + (I.faltan.length - MAX) + ' pedazos más pequeños se conservan.'));
      }
      caja.appendChild(h('div', { class: 'cs-fila' }, h('button', { class: 'cs-b cs-p', type: 'button', onclick: function () { responder(true); } }, 'Continuar'), h('button', { class: 'cs-b', type: 'button', onclick: function () { responder(false); } }, 'Cancelar (no se guarda nada)')));
      return caja;
    }
    async function consolidar() {
      var lista = ST.sups.filter(function (x) { return x.usar; }); if (!lista.length) { ST.msg = 'Marca al menos una superficie.'; render(); return; }
      if (lista.some(function (x) { return !x.act; })) { ST.msg = 'Elige la actividad de cada superficie marcada.'; render(); return; }
      var f = ST.fecha; if (!/^\d{4}-\d\d-\d\d$/.test(f)) { ST.msg = 'Pon la fecha del corte.'; render(); return; } if (f > ctx.hoy()) { ST.msg = 'La fecha del corte no puede ser futura.'; render(); return; }
      var cs = ctx.cortes().slice().sort(function (p, q) { return p.fecha < q.fecha ? -1 : 1; }), ult = cs.length ? cs[cs.length - 1] : null;
      if (ult && f < ult.fecha) { ST.msg = 'Ya hay un corte del ' + ctx.fmtF(ult.fecha) + '. Anúlalo antes de guardar uno con fecha anterior.'; render(); return; }
      var sup = lista.map(function (x) { return { sup: x.sup, act: x.act === '*' ? ctx.nombre(x.sup.nom) : x.act }; });
      ST.msg = ''; ST.ok = null; ST.calc = 'Leyendo el Avance a la fecha del corte…'; render(); var t0 = Date.now();
      try {
        var dash = await ctx.estadoA(f, function (t) { avisoProg(t); });
        avisoProg('Armando el corte…'); var r = await construir({ superficies: sup, dash: dash, zonasDe: ctx.zonasDe, corte: f, sectorEje: ctx.sectorEje, sinSector: ctx.sinSector, abscisa: ctx.abscisa, kFmt: ctx.kFmt, sectores: ctx.sectores ? ctx.sectores() : [], decidir: preguntar, ceder: function () { return new Promise(function (ok) { setTimeout(ok, 0); }); } });
        var R = r.resumen, resumen = { area: Math.round(R.area), civ: Math.round(R.civ), soloDash: Math.round(R.soloDash), eje: Math.round(R.porEje), sinSector: Math.round(R.sinSector), quitado: Math.round(R.quitado), actividades: R.actividades };
        avisoProg('Guardando…'); await ctx.guardar({ fecha: f, archivo: ST.arch, huella: ST.huella, bytes: ST.bytes, datos: r.datos, resumen: resumen });
        var L = ['✔ Corte del ' + ctx.fmtF(f) + ' guardado: ' + R.actividades + (R.actividades === 1 ? ' actividad' : ' actividades') + ' · ' + m2(R.area) + ' m².', 'Lo que trae Civil 3D (' + m2(R.civ) + ' m²) manda' + (R.soloDash >= 1 ? '; se mantuvieron ' + m2(R.soloDash) + ' m² que solo tenía el Dashboard.' : '.')];
        if (R.porEje >= 1 || R.sinSector >= 1) L.push((R.porEje >= 1 ? m2(R.porEje) + ' m² quedaron en el sector que da el eje del plano' : '') + (R.porEje >= 1 && R.sinSector >= 1 ? ' y ' : '') + (R.sinSector >= 1 ? m2(R.sinSector) + ' m² quedaron sin sector' : '') + '.');
        if (R.porUsuario >= 1) L.push(m2(R.porUsuario) + ' m² quedaron en el sector que elegiste.');
        if (R.quitado >= 1) L.push('Quitaste ' + m2(R.quitado) + ' m² que ya no venían en Civil 3D.');
        if (R.nuevas.length) L.push('Actividad nueva: ' + R.nuevas.join(', ') + '.'); r.avisos.forEach(function (t) { L.push(t); });
        ST.ok = { lineas: L, seg: (Date.now() - t0) / 1000 }; ST.sups = []; ST.arch = ''; ST.info = null; ST.calc = ''; ST.huella = ''; try { ctx.repintar(); } catch (e2) {}
      } catch (e) { ST.calc = ''; ST.preg = null; ST.msg = e && e.message === 'CANCELADO' ? 'No se guardó nada.' : 'No se pudo consolidar. ' + (e && e.message || ''); }
      render();
    }
    function render() {
      raiz.textContent = '';
      raiz.appendChild(h('div', { class: 'cs-nota' }, 'Sube el archivo que exporta Civil 3D (LandXML) y toca «Consolidar». El Avance queda con lo de Civil 3D y conserva lo que solo tenga el Dashboard. Los TXT no se borran ni se cambian.'));
      raiz.appendChild(listaCortes());
      if (ST.ok) raiz.appendChild(h('div', { class: 'cs-res' }, ST.ok.lineas.map(function (t) { return h('div', {}, t); })));
      var inp = h('input', { type: 'file', accept: '.xml,text/xml,application/xml' }); inp.onchange = function () { if (inp.files && inp.files[0]) leer(inp.files[0]); };
      raiz.appendChild(h('div', { class: 'cs-fila' }, h('b', {}, 'Archivo de Civil 3D'), inp, ST.arch ? h('span', { class: 'small' }, ST.arch + ' · ' + (ST.bytes / 1048576).toFixed(1).replace('.', ',') + ' MB') : null));
      if (ST.info && ST.info.avisos && ST.info.avisos.length) raiz.appendChild(h('div', { class: 'cs-mal' }, ST.info.avisos.join(' ')));
      if (ST.msg) raiz.appendChild(h('div', { class: ST.msg.indexOf('…') > 0 ? 'small' : 'cs-mal', style: 'margin:6px 0' }, ST.msg));
      if (ST.sups.length) {
        raiz.appendChild(tablaSup());
        var fe = h('input', { type: 'date' }); fe.value = ST.fecha; fe.max = ctx.hoy(); fe.onchange = function () { ST.fecha = fe.value; };
        var bt = h('button', { class: 'cs-b cs-p', type: 'button', disabled: !!ST.calc, onclick: consolidar }, ST.calc ? 'Consolidando…' : 'Consolidar');
        raiz.appendChild(h('div', { class: 'cs-fila' }, h('span', {}, 'Corte a:'), fe, bt));
        if (ST.calc) raiz.appendChild(h('div', { class: 'small cs-prog' }, ST.calc));
        if (ST.preg) raiz.appendChild(panelPreg());
      } else if (ST.calc) raiz.appendChild(h('div', { class: 'small cs-prog' }, ST.calc));
    }
    render(); return raiz;
  }

  G.CORTE = { leerLandXML: leerLandXML, verificar: verificar, anillosDeTriangulos: anillosDeTriangulos, zonasDeTris: zonasDeTris, construir: construir, componer: componer, cajaDash: cajaDash, huellaTexto: huellaTexto, MIN_PREG: MIN_PREG, pestana: pestana, TOL: TOL, UM_SECTOR: UM_SECTOR, VOTOS: VOTOS };
  if (typeof module !== 'undefined' && module.exports) module.exports = G.CORTE;
})(typeof window !== 'undefined' ? window : globalThis);
