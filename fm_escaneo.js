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
  function final(cv, g) { // hoja derecha, en gris y liviana (lado largo 1400 px)
    const r = rotar(cv, g), e = Math.min(1, 1400 / Math.max(r.width, r.height)), o = lienzo(r.width * e, r.height * e), x = o.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, o.width, o.height); x.drawImage(r, 0, 0, o.width, o.height);
    const im = x.getImageData(0, 0, o.width, o.height), d = im.data; for (let i = 0; i < d.length; i += 4) { const y = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) | 0; d[i] = d[i + 1] = d[i + 2] = y; } x.putImageData(im, 0, 0);
    return { jpg: o.toDataURL('image/jpeg', 0.62), w: o.width, h: o.height };
  }
  const miniatura = jpg => new Promise(ok => { const i = new Image(); i.onload = () => { const e = 150 / i.naturalHeight, c = lienzo(i.naturalWidth * e, 150); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', 0.6)); }; i.src = jpg; });

  async function leer(archivo, F, prog) {
    if (!window.pdfjsLib) throw new Error('Falta el lector de PDF');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.js', location.href).href;
    const buf = await archivo.arrayBuffer(), pdf = await window.pdfjsLib.getDocument({ data: buf }).promise, N = pdf.numPages, P = [];
    let w = null, lectorOk = true; try { w = await lector(); } catch (e) { lectorOk = false; }
    for (let i = 1; i <= N; i++) {
      prog(i - 1, N, 'Leyendo la hoja ' + i + ' de ' + N + '…');
      const pg = await pdf.getPage(i), v0 = pg.getViewport({ scale: 1 }), cv = lienzo(v0.width * (1800 / Math.max(v0.width, v0.height)), v0.height * (1800 / Math.max(v0.width, v0.height)));
      await pg.render({ canvasContext: cv.getContext('2d'), viewport: pg.getViewport({ scale: cv.width / v0.width }) }).promise;
      let hallado = null, giro = 0; const orden = cv.width >= cv.height ? [0, 180, 90, 270] : [90, 270, 0, 180];
      if (w) for (const g of orden) { try { const r = await w.recognize(tope(rotar(cv, g))), m = emparejar(r.data.text, F); if (m) { hallado = m; giro = g; break; } } catch (e) {} }
      const f = final(cv, hallado ? giro : (cv.height > cv.width ? 90 : 0)); // sin código: una hoja vertical se gira, porque los formatos son horizontales
      P.push({ n: i, jpg: f.jpg, w: f.w, h: f.h, cod: hallado ? hallado.c : '', d: hallado ? hallado.d : -1, mini: await miniatura(f.jpg) });
      cv.width = cv.height = 1; pg.cleanup();
    }
    prog(N, N, 'Listo'); try { pdf.destroy(); } catch (e) {}
    return { P: P, lectorOk: lectorOk };
  }
  function agrupar(P) { // hojas del mismo formato van juntas; una hoja que no se leyó se une a la anterior. «Revisa» = ninguna hoja se leyó exacta o quedó alguna sin leer
    const G = []; let ult = null;
    P.forEach(p => { if (p.cod) { let g = G.find(q => q.cod === p.cod); if (!g) { g = { cod: p.cod, pag: [], dudoso: false, inf: 0, ex: 0 }; G.push(g); } g.pag.push(p); if (p.d === 0) g.ex++; ult = g; }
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
    const cerrar = () => { if (O) { O.remove(); O = null; } };
    const caja = h('div', { style: 'background:#fff;border-radius:14px;max-width:880px;width:100%;max-height:92vh;overflow:auto;padding:16px 18px;box-shadow:0 10px 40px rgba(0,0,0,.35)' });
    O = h('div', { style: 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:12px' }, caja);
    document.body.appendChild(O);
    const F = op.formatos.slice().sort((a, b) => (a.firmado ? 1 : 0) - (b.firmado ? 1 : 0) || String(b.anio + String(b.semana).padStart(2, '0')).localeCompare(a.anio + String(a.semana).padStart(2, '0')) || String(a.cuadrilla).localeCompare(String(b.cuadrilla), 'es', { numeric: true }));
    const nom = c => { const f = F.find(x => x.codigo === c); return f ? 'Sem. ' + f.semana + ' · Cuadrilla ' + f.cuadrilla + ' · ' + f.codigo + (f.firmado ? ' (ya firmado)' : '') : c; };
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
        const r = await leer(f, op.formatos, (i, n, t) => { barra.style.width = Math.round(100 * i / Math.max(1, n)) + '%'; txt.textContent = t; });
        propuesta(f, r.P, agrupar(r.P), r.lectorOk);
      } catch (e) { caja.textContent = ''; caja.appendChild(titulo('No se pudo leer el PDF')); caja.appendChild(h('div', { style: 'color:#b3261e;font-size:14px' }, 'No se pudo abrir el archivo. Revisa que sea un PDF y vuelve a intentar.')); caja.appendChild(h('button', { type: 'button', class: 'sec', style: 'margin-top:12px', onclick: pantallaElegir }, 'Elegir otro')); }
    };
    const propuesta = (f, P, G, lectorOk) => {
      caja.textContent = ''; caja.appendChild(titulo('Esto encontré en el PDF'));
      const KB = Math.round(P.reduce((s, p) => s + p.jpg.length * 0.75, 0) / 1024);
      caja.appendChild(h('div', { style: 'font-size:14px;color:#334155;margin-bottom:10px' }, P.length + ' hojas · ' + G.filter(g => g.cod).length + ' formatos' + (G.some(g => !g.cod) ? ' · hojas sin identificar: ' + G.filter(g => !g.cod).reduce((s, g) => s + g.pag.length, 0) : '') + ' · peso total ≈ ' + (KB > 1024 ? (KB / 1024).toFixed(1) + ' MB' : KB + ' KB') + (lectorOk ? '' : ' · el lector de códigos no cargó: elige el formato de cada grupo')));
      const E = G.map(g => ({ g: g, cod: g.cod, inc: !!g.cod && !(F.find(x => x.codigo === g.cod) || {}).firmado })); // por defecto solo los que aún no tienen firmado
      const lista = h('div', {}), pie = h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px;position:sticky;bottom:-16px;background:#fff;padding:10px 0' });
      const btn = h('button', { type: 'button', style: 'width:auto;min-height:44px;padding:0 18px' }, 'Subir'), aviso = h('span', { style: 'font-size:13px;color:#8a5a00;flex:1' });
      const ver = jpg => { const v = h('div', { style: 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.8);display:flex;align-items:center;justify-content:center;padding:10px', onclick: () => v.remove() }, h('img', { src: jpg, style: 'max-width:100%;max-height:100%;background:#fff' })); document.body.appendChild(v); };
      const calc = () => { const sel = E.filter(e => e.inc), faltan = sel.filter(e => !e.cod), rep = sel.filter((e, i) => e.cod && sel.findIndex(q => q.cod === e.cod) !== i);
        btn.textContent = 'Subir ' + sel.length + (sel.length === 1 ? ' formato' : ' formatos'); btn.disabled = !sel.length || !!faltan.length || !!rep.length;
        aviso.textContent = faltan.length ? 'Elige el formato de cada grupo marcado.' : rep.length ? 'Hay dos grupos con el mismo formato.' : ''; };
      E.forEach(e => {
        const sel = h('select', { style: 'min-height:38px;max-width:100%;font-size:14px' }, h('option', { value: '' }, '— Elige el formato —'), F.map(x => h('option', { value: x.codigo }, nom(x.codigo))));
        sel.value = e.cod; sel.onchange = () => { e.cod = sel.value; e.inc = !!e.cod; chk.checked = e.inc; estado(); calc(); };
        const chk = h('input', { type: 'checkbox', style: 'width:22px;height:22px;flex:none' }); chk.checked = e.inc; chk.onchange = () => { e.inc = chk.checked; calc(); };
        const chip = h('span', { style: 'font-size:12.5px;font-weight:800;border-radius:8px;padding:2px 8px;white-space:nowrap' });
        const estado = () => { const yaF = e.cod && (F.find(x => x.codigo === e.cod) || {}).firmado; let t, c, b;
          if (!e.cod) { t = '✕ Sin identificar'; c = '#b3261e'; b = '#fdecea'; } else if (e.g.dudoso && e.cod === e.g.cod) { t = '⚠ Revisa'; c = '#8a5a00'; b = '#fff3cd'; } else if (yaF) { t = 'Ya tiene firmado'; c = '#475569'; b = '#eef2f6'; } else { t = '✔ Leído'; c = '#1b5e20'; b = '#e8f5e9'; }
          chip.textContent = t; chip.style.color = c; chip.style.background = b; }; estado();
        const minis = h('div', { style: 'display:flex;gap:6px;overflow-x:auto;padding:4px 0' }, e.g.pag.map(p => h('img', { src: p.mini, title: 'Hoja ' + p.n + ' del PDF · tocar para ampliar', style: 'height:84px;border:1px solid #cfd8e3;border-radius:6px;cursor:zoom-in;flex:none;' + (p.cod ? '' : 'outline:2px solid #f0b429'), onclick: () => ver(p.jpg) })));
        lista.appendChild(h('div', { style: 'border:1px solid #cfd8e3;border-radius:10px;padding:8px 10px;margin-bottom:8px' }, h('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap' }, chk, sel, chip, h('span', { class: 'small' }, e.g.pag.length + (e.g.pag.length === 1 ? ' hoja' : ' hojas') + (e.g.inf ? ' · ' + e.g.inf + ' sin leer, unidas a este grupo' : ''))), minis));
      });
      caja.appendChild(lista);
      btn.onclick = async () => { const sel = E.filter(e => e.inc); btn.disabled = true; let hechos = 0, mal = 0;
        for (const e of sel) { aviso.textContent = 'Subiendo ' + (hechos + mal + 1) + ' de ' + sel.length + '…';
          try { const data = pdfDe(e.g.pag), r = await op.api({ accion: 'admin_oe_formato_firmado_subir', llave: op.llave(), codigo: e.cod, tipo: 'application/pdf', data: data }, 120000);
            if (r.ok) { hechos++; op.alSubir(e.cod, r.firmado); } else { mal++; op.banner((r.mensaje || 'No se pudo subir') + ' (' + e.cod + ')', 'mal'); } } catch (x) { mal++; } }
        aviso.textContent = ''; caja.textContent = ''; caja.appendChild(titulo(mal ? 'Terminó con avisos' : '✔ Listo'));
        caja.appendChild(h('div', { style: 'font-size:15px;line-height:1.5' }, hechos + (hechos === 1 ? ' formato quedó firmado' : ' formatos quedaron firmados') + (mal ? ' · ' + mal + ' no se pudieron subir (revisa tu permiso o la señal)' : '') + '.'));
        caja.appendChild(h('button', { type: 'button', style: 'margin-top:12px;width:auto;padding:0 18px', onclick: () => { cerrar(); op.alTerminar(); } }, 'Cerrar')); op.alTerminar(true); };
      pie.appendChild(aviso); pie.appendChild(h('button', { type: 'button', class: 'sec', style: 'width:auto;min-height:44px;padding:0 14px', onclick: pantallaElegir }, 'Elegir otro PDF')); pie.appendChild(btn);
      caja.appendChild(pie); calc();
    };
    pantallaElegir();
  }
  window.FMESC = { abrir: abrir, _t: { norm: norm, aprox: aprox, emparejar: emparejar, agrupar: agrupar } };
})();
