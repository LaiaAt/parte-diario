/* Carga de un PDF escaneado con varios formatos firmados: lo comprime, lee el código impreso en cada hoja,
   agrupa las hojas por formato y sube cada grupo como el documento firmado de su formato. Todo se hace en el equipo de quien lo usa. */
(function () {
  'use strict';
  const DIR = new URL('vendor/ocr/', location.href).href;
  let LECTOR = null, O = null;
  const cargaScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('No cargó ' + src)); document.head.appendChild(s); });
  async function lector() {
    if (LECTOR) return LECTOR;
    if (!window.Tesseract) await cargaScript(DIR + 'tesseract.min.js');
    const w = await window.Tesseract.createWorker('eng', 1, { workerPath: DIR + 'worker.min.js', corePath: DIR, langPath: DIR, gzip: true, workerBlobURL: false });
    await w.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-. ', tessedit_pageseg_mode: '11' });
    return (LECTOR = w);
  }
  // ---- código del formato: se busca el más parecido entre los formatos existentes (tolera letras mal leídas)
  const CONF = { O: '0', Q: '0', D: '0', I: '1', L: '1', B: '8', Z: '2', G: '6' };
  const norm = t => String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/[OQDILBZG]/g, c => CONF[c]);
  function aprox(T, C) { // menor distancia de edición entre C y cualquier tramo de T
    const n = C.length; let prev = new Array(n + 1), cur = new Array(n + 1), mejor = n; for (let i = 0; i <= n; i++) prev[i] = i;
    for (let j = 1; j <= T.length; j++) { cur[0] = 0; for (let i = 1; i <= n; i++) cur[i] = Math.min(prev[i] + 1, cur[i - 1] + 1, prev[i - 1] + (C[i - 1] === T[j - 1] ? 0 : 1)); if (cur[n] < mejor) mejor = cur[n]; const t = prev; prev = cur; cur = t; }
    return mejor;
  }
  function emparejar(texto, F) { // F: [{ codigo, semana, cuadrilla }] → { c, d } o null (d = letras distintas del código; 0 = exacto). Además del código se mira «SEMANA n» y «CUADRILLA x» del encabezado
    const T = norm(texto); if (T.length < 8) return null; let mejor = null, empate = false;
    F.forEach(f => { const dc = aprox(T, norm(f.codigo)), tot = dc + aprox(T, norm('SEMANA' + f.semana)) + aprox(T, norm('CUADRILLA' + f.cuadrilla)); if (dc > 2) return;
      if (!mejor || tot < mejor.tot) { mejor = { c: f.codigo, d: dc, tot: tot }; empate = false; } else if (tot === mejor.tot) empate = true; });
    return mejor && mejor.tot <= 4 && !empate ? mejor : null;
  }
  const lienzo = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  function rotar(cv, g) { if (!g) return cv; const o = lienzo(g % 180 ? cv.height : cv.width, g % 180 ? cv.width : cv.height), x = o.getContext('2d'); x.translate(o.width / 2, o.height / 2); x.rotate(g * Math.PI / 180); x.drawImage(cv, -cv.width / 2, -cv.height / 2); return o; }
  function tope(cv) { const hh = Math.round(cv.height * 0.3), o = lienzo(cv.width, hh); o.getContext('2d').drawImage(cv, 0, 0, cv.width, hh, 0, 0, cv.width, hh); return o; }
  function final(cv, g) { // hoja derecha, a color (se conservan los colores del original) y liviana (lado largo 1400 px)
    const r = rotar(cv, g), e = Math.min(1, 1400 / Math.max(r.width, r.height)), o = lienzo(r.width * e, r.height * e), x = o.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, o.width, o.height); x.drawImage(r, 0, 0, o.width, o.height);
    return { jpg: o.toDataURL('image/jpeg', 0.7), w: o.width, h: o.height };
  }
  const miniatura = jpg => new Promise(ok => { const i = new Image(); i.onload = () => { const e = 150 / i.naturalHeight, c = lienzo(i.naturalWidth * e, 150); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', 0.6)); }; i.src = jpg; });

  function enBlanco(cv) { // hoja sin tinta: se mira el centro (sin sombras de borde) y se cuentan los puntos claramente más oscuros que el fondo
    const e = 700 / Math.max(cv.width, cv.height), o = lienzo(cv.width * e, cv.height * e), x = o.getContext('2d'); x.drawImage(cv, 0, 0, o.width, o.height);
    const m = Math.round(Math.min(o.width, o.height) * 0.07), w = o.width - 2 * m, hh = o.height - 2 * m; if (w < 20 || hh < 20) return false;
    const d = x.getImageData(m, m, w, hh).data, g = new Uint8Array(w * hh), H = new Array(256).fill(0); for (let i = 0, k = 0; i < d.length; i += 4, k++) { const y = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) | 0; g[k] = y; H[y]++; }
    let ac = 0, fondo = 255; for (let v = 0; v < 256; v++) { ac += H[v]; if (ac >= g.length * 0.6) { fondo = v; break; } } // el fondo es el tono del 60 % de los puntos
    let tinta = 0; for (let k = 0; k < g.length; k++) if (g[k] < fondo - 45) tinta++;
    return tinta / g.length < 0.004; }
  async function leer(archivo, F, prog) {
    if (!window.pdfjsLib) throw new Error('Falta el lector de PDF');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.js', location.href).href;
    const buf = await archivo.arrayBuffer(), pdf = await window.pdfjsLib.getDocument({ data: buf }).promise, N = pdf.numPages, P = [];
    let w = null, lectorOk = true; try { w = await lector(); } catch (e) { lectorOk = false; }
    for (let i = 1; i <= N; i++) {
      prog(i - 1, N, 'Leyendo la hoja ' + i + ' de ' + N + '…');
      const pg = await pdf.getPage(i), v0 = pg.getViewport({ scale: 1 }), cv = lienzo(v0.width * (1800 / Math.max(v0.width, v0.height)), v0.height * (1800 / Math.max(v0.width, v0.height)));
      await pg.render({ canvasContext: cv.getContext('2d'), viewport: pg.getViewport({ scale: cv.width / v0.width }) }).promise;
      const blanca = enBlanco(cv); let hallado = null, giro = 0; const orden = cv.width >= cv.height ? [0, 180, 90, 270] : [90, 270, 0, 180];
      if (w && !blanca) for (const g of orden) { try { const r = await w.recognize(tope(rotar(cv, g))), m = emparejar(r.data.text, F); if (m) { hallado = m; giro = g; break; } } catch (e) {} }
      const f = final(cv, hallado ? giro : (cv.height > cv.width ? 90 : 0)); // sin código: una hoja vertical se gira, porque los formatos son horizontales
      P.push({ n: i, jpg: f.jpg, w: f.w, h: f.h, cod: hallado ? hallado.c : '', d: hallado ? hallado.d : -1, blanca: blanca, mini: await miniatura(f.jpg) });
      cv.width = cv.height = 1; pg.cleanup();
    }
    prog(N, N, 'Listo'); try { pdf.destroy(); } catch (e) {}
    return { P: P, lectorOk: lectorOk };
  }
  function agrupar(P) { // hojas del mismo formato van juntas; una hoja que no se leyó se une a la anterior. «Revisa» = ninguna hoja se leyó exacta o quedó alguna sin leer
    const G = []; let ult = null;
    P.forEach(p => { if (p.blanca) return; if (p.cod) { let g = G.find(q => q.cod === p.cod); if (!g) { g = { cod: p.cod, pag: [], dudoso: false, inf: 0, ex: 0 }; G.push(g); } g.pag.push(p); if (p.d === 0) g.ex++; ult = g; }
      else { if (!ult) { ult = { cod: '', pag: [], dudoso: true, inf: 0, ex: 0 }; G.push(ult); } ult.pag.push(p); ult.inf++; } });
    G.forEach(g => { if (g.inf || !g.ex) g.dudoso = true; });
    return G;
  }
  function pdfDe(pag) {
    const J = window.jspdf.jsPDF; let doc = null;
    pag.forEach(p => { const w = p.w * 0.55, hh = p.h * 0.55, f = [Math.min(w, hh), Math.max(w, hh)], o = w >= hh ? 'l' : 'p'; if (!doc) doc = new J({ unit: 'pt', format: f, orientation: o, compress: true }); else doc.addPage(f, o); doc.addImage(p.jpg, 'JPEG', 0, 0, w, hh, undefined, 'FAST'); });
    return doc.output('datauristring').split(',')[1];
  }

  function abrir(op) { // op: { h, api, banner, llave: () => ..., formatos: [{codigo, semana, anio, cuadrilla, firmado}], alSubir: (codigo, firmado) => {}, alTerminar: () => {} }
    if (O) O.remove(); const h = op.h;
    let vivo = true; const cerrar = () => { vivo = false; if (O) { O.remove(); O = null; } };
    const caja = h('div', { style: 'background:#fff;border-radius:14px;max-width:880px;width:100%;max-height:92vh;overflow:auto;padding:16px 18px;box-shadow:0 10px 40px rgba(0,0,0,.35)' });
    O = h('div', { style: 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:12px' }, caja);
    document.body.appendChild(O);
    O.appendChild(h('style', {}, '.fmEscO button{background:#0b5d1e!important;color:#fff!important;border:2px solid #063d14!important;font-weight:700;opacity:1!important}.fmEscO button:hover:not(:disabled){background:#084a18!important}.fmEscO button.sec{background:#fff!important;color:#0f172a!important;border:2px solid #334155!important}.fmEscO button.sec:hover:not(:disabled){background:#e2e8f0!important}.fmEscO button:disabled{background:#475569!important;color:#fff!important;border-color:#334155!important;cursor:not-allowed}.fmEscO button[data-x]{background:#b3261e!important;border:2px solid #fff!important}.fmEscO [data-dest]{border-color:#475569!important}.fmEscO [data-dest][style*="d9a400"]{border-color:#8a5a00!important}'));
    O.className = 'fmEscO';
    const F = op.formatos.slice().sort((a, b) => (a.firmado ? 1 : 0) - (b.firmado ? 1 : 0) || String(b.anio + String(b.semana).padStart(2, '0')).localeCompare(a.anio + String(a.semana).padStart(2, '0')) || String(a.cuadrilla).localeCompare(String(b.cuadrilla), 'es', { numeric: true }));
    const nom = c => { const f = F.find(x => x.codigo === c); return f ? 'Sem. ' + f.semana + ' · ' + (f.cuadrilla ? 'Cuadrilla ' + f.cuadrilla : 'Sin cuadrilla') + ' · ' + f.codigo + (f.firmado ? ' (ya firmado)' : '') : c; };
    const titulo = t => h('div', { style: 'display:flex;align-items:center;gap:10px;margin-bottom:10px' }, h('b', { style: 'font-size:17px;flex:1' }, t), h('button', { type: 'button', class: 'sec', style: 'width:auto;min-height:34px;padding:0 12px', onclick: cerrar }, '✕'));
    const pantallaElegir = () => { caja.textContent = '';
      const inp = h('input', { type: 'file', accept: 'application/pdf', style: 'display:none' });
      inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) procesar(f); };
      caja.appendChild(titulo('Subir el PDF escaneado con todos los formatos'));
      caja.appendChild(h('div', { style: 'font-size:14px;line-height:1.5;color:#334155;margin-bottom:12px' }, 'Elige el PDF completo. El Dashboard lo comprime, lee el código de cada hoja (ej. AC-2026-S49-C1) y arma un documento firmado por formato. Antes de subir ves la propuesta y la corriges.'));
      caja.appendChild(h('button', { type: 'button', style: 'min-height:48px;font-size:16px', onclick: () => inp.click() }, '📄 Elegir el PDF escaneado')); caja.appendChild(inp); };
    const procesar = async f => {
      if (!/pdf/i.test(f.type) && !/\.pdf$/i.test(f.name)) { op.banner('Elige un archivo PDF', 'mal'); return; }
      caja.textContent = ''; caja.appendChild(titulo('Leyendo el PDF'));
      const barra = h('div', { style: 'height:14px;width:0%;background:#0a7a32;border-radius:8px;transition:width .2s' }), txt = h('div', { style: 'font-size:14px;color:#334155;margin-top:8px' }, 'Preparando… la primera vez descarga el lector (unos segundos).');
      caja.appendChild(h('div', { style: 'height:14px;background:#e3e9ef;border-radius:8px;overflow:hidden' }, barra)); caja.appendChild(txt);
      try {
        const r = await leer(f, op.formatos, (i, n, t) => { if (!vivo) throw new Error('cancelado'); barra.style.width = Math.round(100 * i / Math.max(1, n)) + '%'; txt.textContent = t; });
        propuesta(f, r.P, agrupar(r.P), r.lectorOk);
      } catch (e) { if (!vivo) return; caja.textContent = ''; caja.appendChild(titulo('No se pudo leer el PDF')); caja.appendChild(h('div', { style: 'color:#b3261e;font-size:14px' }, 'No se pudo abrir el archivo. Revisa que sea un PDF y vuelve a intentar.')); caja.appendChild(h('button', { type: 'button', class: 'sec', style: 'margin-top:12px', onclick: pantallaElegir }, 'Elegir otro')); }
    };
    const propuesta = (f, P, G, lectorOk) => {
      // Tablero: cada hoja está en un formato o en «Por asignar». Se mueve arrastrando la hoja, o con ✕ (la manda a «Por asignar») y el selector «Asignar a…».
      P.forEach(p => { p.leido = p.cod; p.dest = ''; p.manual = false; }); const nBl = P.filter(p => p.blanca).length; G.forEach(g => g.pag.forEach(p => { p.dest = g.cod; }));
      const firmado = c => !!(F.find(x => x.codigo === c) || {}).firmado, INC = {};
      const KB = Math.round(P.reduce((t, p) => t + p.jpg.length * 0.75, 0) / 1024);
      const raiz = h('div', {}), pie = h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px;position:sticky;bottom:-16px;background:#fff;padding:10px 0;border-top:1px solid #e3e9ef' });
      const btn = h('button', { type: 'button', style: 'width:auto;min-height:44px;padding:0 18px' }, 'Subir'), aviso = h('span', { style: 'font-size:13px;color:#8a5a00;flex:1' });
      const ver = jpg => { const v = h('div', { style: 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.8);display:flex;align-items:center;justify-content:center;padding:10px', onclick: () => v.remove() }, h('img', { src: jpg, style: 'max-width:100%;max-height:100%;background:#fff' })); document.body.appendChild(v); };
      const mover = (p, dest) => { if (p.dest === dest) { pintar(); return; } p.dest = dest; p.manual = !!dest; p.blanca = false; if (dest && INC[dest] === undefined) INC[dest] = !firmado(dest); pintar(); };
      let resalta = null; const marcar = el => { if (resalta && resalta !== el) { resalta.style.outline = ''; resalta.style.background = resalta.__bg || ''; } resalta = el; if (el) { el.__bg = el.__bg === undefined ? el.style.background : el.__bg; el.style.outline = '3px dashed #0a7a32'; el.style.background = '#e8f5e9'; } };
      const destDe = e => { const t = document.elementFromPoint(e.clientX, e.clientY), z = t && t.closest ? t.closest('[data-dest]') : null; return z; };
      const arrastrable = (el, p) => { el.style.touchAction = 'none'; el.onpointerdown = ev => {
        if (ev.button || (ev.target.closest && ev.target.closest('select,[data-x]'))) return; const x0 = ev.clientX, y0 = ev.clientY; let g = null, act = false;
        const mv = e => { if (!act) { if (Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return; act = true; g = el.cloneNode(true); g.style.cssText += ';position:fixed;z-index:100002;pointer-events:none;opacity:.9;box-shadow:0 8px 24px rgba(0,0,0,.4);transform:rotate(-3deg);margin:0'; document.body.appendChild(g); el.style.opacity = '.3'; }
          g.style.left = (e.clientX - 30) + 'px'; g.style.top = (e.clientY - 40) + 'px'; marcar(destDe(e));
          const r = caja.getBoundingClientRect(); if (e.clientY < r.top + 50) caja.scrollTop -= 14; else if (e.clientY > r.bottom - 50) caja.scrollTop += 14; };
        const fin = e => { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', fin); document.removeEventListener('pointercancel', fin);
          if (!act) { if (e.type === 'pointerup') ver(p.jpg); return; } g.remove(); const z = destDe(e); marcar(null); if (z && e.type === 'pointerup') mover(p, z.getAttribute('data-dest')); else pintar(); };
        document.addEventListener('pointermove', mv); document.addEventListener('pointerup', fin); document.addEventListener('pointercancel', fin); ev.preventDefault(); }; };
      const hoja = (p, conAsignar) => {
        const x = h('button', { type: 'button', 'data-x': '1', title: 'Quitar esta hoja de aquí (pasa a «Por asignar»)', style: 'position:absolute;top:-6px;right:-6px;width:24px;height:24px;min-height:0;padding:0;border-radius:50%;background:#b3261e;color:#fff;border:2px solid #fff;font-size:13px;line-height:1;font-weight:900;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.4)', onclick: e => { e.stopPropagation(); mover(p, ''); } }, '✕');
        const nota = p.blanca ? 'en blanco' : !p.leido ? 'sin leer' : '';
        const caj = h('div', { title: 'Hoja ' + p.n + ' del PDF · toca para ampliar · arrástrala a otro formato', style: 'position:relative;flex:none;cursor:grab;user-select:none' },
          h('img', { src: p.mini, draggable: false, style: 'height:84px;display:block;border:1px solid #cfd8e3;border-radius:6px;background:#fff;pointer-events:none;' + (p.leido || p.blanca ? '' : 'outline:2px solid #f0b429') }),
          h('span', { style: 'position:absolute;left:3px;bottom:3px;font-size:10.5px;font-weight:800;background:rgba(255,255,255,.9);border-radius:5px;padding:0 4px;color:#334155' }, 'Hoja ' + p.n + (nota ? ' · ' + nota : '')));
        if (p.dest) caj.appendChild(x);
        arrastrable(caj, p); return caj; };
      const opcionesF = () => F.map(x => h('option', { value: x.codigo }, nom(x.codigo)));
      const pintar = () => { const y = caja.scrollTop; raiz.textContent = '';
        const por = P.filter(p => !p.dest && !p.blanca).sort((a, b) => a.n - b.n), bl = P.filter(p => !p.dest && p.blanca).sort((a, b) => a.n - b.n), cods = []; P.slice().sort((a, b) => a.n - b.n).forEach(p => { if (p.dest && !cods.includes(p.dest)) cods.push(p.dest); });
        const faltan = F.filter(x => !x.firmado && !cods.includes(x.codigo)).map(x => x.codigo);
        // — Por asignar —
        if (por.length) { const z = h('div', { 'data-dest': '', style: 'border:2px dashed #d9a400;background:#fff8e1;border-radius:10px;padding:8px 10px;margin-bottom:10px' });
          z.appendChild(h('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:6px' }, h('b', { style: 'font-size:15px' }, '📥 Por asignar'), h('span', { class: 'small' }, por.length + (por.length === 1 ? ' hoja' : ' hojas') + ' · arrástralas a un formato o elige uno abajo de cada hoja')));
          z.appendChild(h('div', { style: 'display:flex;gap:10px;overflow-x:auto;padding:6px 6px 2px' }, por.map(p => { const sl = h('select', { style: 'min-height:32px;max-width:190px;font-size:12.5px;margin-top:4px' }, h('option', { value: '' }, 'Asignar a…'), opcionesF()); sl.onchange = () => { if (sl.value) mover(p, sl.value); };
            const c = hoja(p); return h('div', { style: 'flex:none' }, c, sl); })));
          raiz.appendChild(z); }
        // — Hojas en blanco —
        if (bl.length) raiz.appendChild(h('div', { style: 'border:1px solid #d5dbe1;background:#f1f4f7;border-radius:10px;padding:8px 10px;margin-bottom:10px' }, h('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap' }, h('b', { style: 'font-size:14px' }, '📄 Hojas en blanco'), h('span', { class: 'small' }, bl.length + (bl.length === 1 ? ' hoja · no se sube' : ' hojas · no se suben') + ' · si alguna tiene algo, arrástrala a su formato')),
          h('div', { style: 'display:flex;gap:10px;overflow-x:auto;padding:6px 6px 2px;opacity:.8' }, bl.map(p => hoja(p)))));
        // — Formatos con hojas —
        if (cods.length) raiz.appendChild(h('div', { style: 'font-weight:800;font-size:14px;margin:4px 0 6px;color:#1b5e20' }, '✔ Formatos encontrados en el PDF'));
        cods.forEach(c => { const hs = P.filter(p => p.dest === c).sort((a, b) => a.n - b.n), ya = firmado(c), buenas = hs.every(p => p.manual || (p.d === 0 && p.leido === c));
          if (INC[c] === undefined) INC[c] = !ya;
          const chk = h('input', { type: 'checkbox', style: 'width:22px;height:22px;flex:none' }); chk.checked = !!INC[c]; chk.onchange = () => { INC[c] = chk.checked; calc(); };
          const t = ya ? ['Ya firmado · marca para reemplazar', '#475569', '#eef2f6'] : buenas ? ['✔ Leído', '#1b5e20', '#e8f5e9'] : ['⚠ Revisa', '#8a5a00', '#fff3cd'];
          raiz.appendChild(h('div', { 'data-dest': c, style: 'border:1px solid #cfd8e3;border-radius:10px;padding:8px 10px;margin-bottom:8px;background:#fff' },
            h('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap' }, chk, h('b', { style: 'font-size:14.5px' }, nom(c)), h('span', { style: 'font-size:12.5px;font-weight:800;border-radius:8px;padding:2px 8px;white-space:nowrap;color:' + t[1] + ';background:' + t[2] }, t[0]), h('span', { class: 'small' }, hs.length + (hs.length === 1 ? ' hoja' : ' hojas'))),
            h('div', { style: 'display:flex;gap:10px;overflow-x:auto;padding:8px 6px 2px' }, hs.map(p => hoja(p))))); });
        // — Formatos que faltan —
        if (faltan.length) { raiz.appendChild(h('div', { style: 'font-weight:800;font-size:14px;margin:10px 0 6px;color:#8a5a00' }, '⚠ Faltan por firmar (no los encontré en el PDF) · arrastra hojas aquí'));
          const caja2 = h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px' });
          faltan.forEach(c => caja2.appendChild(h('div', { 'data-dest': c, style: 'border:2px dashed #b8c4d2;border-radius:10px;padding:8px 10px;min-height:54px;background:#f8fafc;display:flex;flex-direction:column;justify-content:center' }, h('b', { style: 'font-size:13.5px' }, nom(c)), h('span', { class: 'small' }, 'Suelta aquí sus hojas')))); raiz.appendChild(caja2); }
        caja.scrollTop = y; calc(); };
      const calc = () => { const sel = Object.keys(INC).filter(c => INC[c] && P.some(p => p.dest === c)), suel = P.filter(p => !p.dest && !p.blanca).length;
        btn.textContent = 'Subir ' + sel.length + (sel.length === 1 ? ' formato' : ' formatos'); btn.disabled = !sel.length;
        aviso.textContent = suel ? 'Quedan ' + suel + (suel === 1 ? ' hoja' : ' hojas') + ' por asignar: no se subirán.' : ''; };
      caja.textContent = ''; caja.appendChild(titulo('Esto encontré en el PDF'));
      caja.appendChild(h('div', { style: 'font-size:14px;color:#334155;margin-bottom:10px;line-height:1.45' }, P.length + ' hojas' + (nBl ? ' (' + nBl + ' en blanco, no se suben)' : '') + ' · peso total ≈ ' + (KB > 1024 ? (KB / 1024).toFixed(1) + ' MB' : KB + ' KB') + (lectorOk ? '' : ' · el lector de códigos no cargó: asigna cada hoja a mano') + '. Si una hoja quedó mal, arrástrala a su formato o quítala con la ✕.'));
      caja.appendChild(raiz);
      btn.onclick = async () => { const sel = Object.keys(INC).filter(c => INC[c] && P.some(p => p.dest === c));
        const yas = sel.filter(firmado); if (yas.length && !confirm((yas.length === 1 ? 'Este formato ya tiene un PDF firmado cargado' : 'Estos formatos ya tienen un PDF firmado cargado') + ':\n' + yas.map(nom).join('\n') + '\n\nSe reemplaza el PDF firmado cargado anteriormente: el anterior se elimina y queda solo el nuevo.\n\n¿Reemplazar?')) return;
        btn.disabled = true; const ok = [], mal = [];
        for (const c of sel) { aviso.textContent = 'Subiendo ' + (ok.length + mal.length + 1) + ' de ' + sel.length + '…'; aviso.style.color = '#8a5a00';
          try { const data = pdfDe(P.filter(p => p.dest === c).sort((a, b) => a.n - b.n)); let r = await op.api({ accion: 'admin_oe_formato_firmado_subir', llave: op.llave(), codigo: c, tipo: 'application/pdf', data: data, reemplazar: yas.includes(c) }, 120000);
            if (!r.ok && r.existe) { if (confirm('El formato ' + c + ' ya tiene un PDF firmado cargado.\n\nSe reemplaza el PDF firmado cargado anteriormente.\n\n¿Reemplazar?')) r = await op.api({ accion: 'admin_oe_formato_firmado_subir', llave: op.llave(), codigo: c, tipo: 'application/pdf', data: data, reemplazar: true }, 120000); else { mal.push(c); continue; } }
            if (r.ok) { ok.push(c); op.alSubir(c, r.firmado); } else { mal.push(c); op.banner((r.mensaje || 'No se pudo subir') + ' (' + c + ')', 'mal'); } } catch (x) { mal.push(c); } }
        if (!mal.length) { caja.textContent = ''; caja.appendChild(titulo('✔ Listo'));
          caja.appendChild(h('div', { style: 'font-size:15px;line-height:1.5' }, ok.length + (ok.length === 1 ? ' formato quedó firmado' : ' formatos quedaron firmados') + '.'));
          caja.appendChild(h('button', { type: 'button', style: 'margin-top:12px;width:auto;padding:0 18px', onclick: () => { cerrar(); op.alTerminar(); } }, 'Cerrar')); op.alTerminar(true); return; }
        // Algunos no subieron: se quitan los que sí subieron y queda el tablero con los pendientes para reintentar
        ok.forEach(c => { for (let i = P.length - 1; i >= 0; i--) if (P[i].dest === c) P.splice(i, 1); delete INC[c]; const fx = F.find(x => x.codigo === c); if (fx) fx.firmado = true; });
        mal.forEach(c => { INC[c] = true; }); if (ok.length) op.alTerminar(true); pintar();
        aviso.textContent = (ok.length ? 'Subieron ' + ok.length + '. ' : '') + 'No se pudo subir: ' + mal.join(', ') + '. Revisa la señal y pulsa de nuevo.'; aviso.style.color = '#b3261e'; btn.disabled = false; };
      pie.appendChild(aviso); pie.appendChild(h('button', { type: 'button', class: 'sec', style: 'width:auto;min-height:44px;padding:0 14px', onclick: pantallaElegir }, 'Elegir otro PDF')); pie.appendChild(btn);
      caja.appendChild(pie); pintar();
    };
    pantallaElegir();
  }
  window.FMESC = { abrir: abrir, _t: { norm: norm, aprox: aprox, emparejar: emparejar, agrupar: agrupar } };
})();
