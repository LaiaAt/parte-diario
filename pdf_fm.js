(function (root) {
  'use strict';
  // Formato semanal «Actividades de campo registro» (F-CONS-60) en PDF, Carta horizontal, listo para imprimir.
  const VERDE = [27, 94, 32], CLARO = [232, 245, 233], GRIS = [244, 246, 248], NEGRO = [0, 0, 0];
  const fx = x => { const p = String(x || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(x || ''); };
  const num = v => v === '' || v === null || v === undefined || !isFinite(Number(v)) ? null : Number(v);
  const dos = v => v === null ? '' : v.toFixed(2);
  const fmtImg = d => /^data:image\/png/.test(d) ? 'PNG' : 'JPEG';

  const PW = 792, PH = 612, ML = 28;
  function dibujar(doc, d, FO, lg, cols, abFm, ex) {
    const f = d.formato, R = d.registros || [], fi = d.firmas || {};
    const TW = PW - 2 * ML, TOP = 24, BOT = PH - 34;
    const PES = [18, 13, 7, 15.5, 11, 20, 12.5, 15.5, 15.5, 7.5, 9, 9, 9, 8.5, 10, 12.5, 16, 19.5]; // anchos pensados para el PDF (el Excel usa otros)
    const NC = cols.length, tot = (NC === PES.length ? PES : cols.map(c => c[1])).reduce((a, c) => a + c, 0), cw = (NC === PES.length ? PES : cols.map(c => c[1])).map(w => w * TW / tot), cx = [ML]; cw.forEach((w, i) => cx.push(cx[i] + w));
    const colX = i => cx[i], span = (a, b) => cx[b] - cx[a]; // columnas [a, b) en base 0
    doc.setLineWidth(0.5); doc.setDrawColor(0);
    const celda = (x, y, w, h, t, o) => {
      o = o || {}; if (o.fill) { doc.setFillColor.apply(doc, o.fill); doc.rect(x, y, w, h, 'FD'); } else doc.rect(x, y, w, h, 'S');
      if (t === '' || t === null || t === undefined) return;
      doc.setFont('helvetica', o.bold ? 'bold' : (o.italic ? 'italic' : 'normal')); doc.setFontSize(o.size || 7); doc.setTextColor.apply(doc, o.color || NEGRO);
      const L = doc.splitTextToSize(String(t), w - 6), lh = (o.size || 7) * 1.2, y0 = y + h / 2 - (L.length * lh) / 2 + (o.size || 7) * 0.88;
      L.forEach((ln, i) => { if (o.align === 'left') doc.text(ln, x + 3, y0 + i * lh); else doc.text(ln, x + w / 2, y0 + i * lh, { align: 'center' }); });
    };
    // Encabezado de cada página (filas 1 a 4 del formato)
    const H1 = 30, H2 = 20, H3 = 22, H4 = 24, HT = H1 + H2 + H3 + H4;
    const encabezado = y => {
      const xr = colX(NC - 3), wr = TW - (xr - ML);
      doc.rect(ML, y, span(0, 4), H1 + H2 + H3, 'S');
      if (lg && lg.data) { const bw = span(0, 4) - 12, bh = H1 + H2 + H3 - 10, e = Math.min(bw / lg.w, bh / lg.h), iw = lg.w * e, ih = lg.h * e; try { doc.addImage(lg.data, fmtImg(lg.data), ML + (span(0, 4) - iw) / 2, y + (H1 + H2 + H3 - ih) / 2, iw, ih); } catch (e) {} }
      celda(colX(4), y, xr - colX(4), H1, 'ACTIVIDADES DE CAMPO REGISTRO', { size: 15, bold: true, color: VERDE });
      celda(xr, y, wr, H1, 'F-CONS-60', { size: 10, bold: true });
      celda(colX(4), y + H1, xr - colX(4), H2, 'CUADRILLA ' + f.cuadrilla, { size: 10, bold: true });
      celda(xr, y + H1, wr, H2, 'SEMANA ' + f.semana + ' · ' + f.anio, { size: 8, bold: true, fill: CLARO });
      const xm = colX(11);
      celda(colX(4), y + H1 + H2, xm - colX(4), H3, 'PERÍODO DE LA SEMANA:  DEL LUNES ' + fx(f.ini) + '  AL DOMINGO ' + fx(f.fin), { size: 7, bold: true, fill: CLARO });
      celda(xm, y + H1 + H2, TW - (xm - ML), H3, 'FORMATO N°  ' + f.codigo, { size: 11, bold: true, fill: CLARO, color: VERDE });
      celda(ML, y + H1 + H2 + H3, xr - ML, H4, 'INTEGRANTES: ' + ((f.miembros || []).map(m => m.nombre + (m.cargo || m.rango ? ' (' + [m.cargo, m.rango].filter(Boolean).join(', ') + ')' : '')).join(' · ') || '—'), { size: 7, align: 'left' });
      celda(xr, y + H1 + H2 + H3, wr, H4, f.n + ' actividades', { size: 8, bold: true });
      return y + HT;
    };
    let y = encabezado(TOP);
    const nuevaPagina = () => { doc.addPage(); y = encabezado(TOP); };
    const encCols = () => { cols.forEach((c, i) => celda(colX(i), y, cw[i], 26, c[0], { size: 6, bold: true, fill: CLARO })); y += 26; };
    encCols();
    R.forEach(r => {
      const V = ex.fila(r).map((v, c) => c >= 10 && c <= 15 ? dos(v) : (v === null || v === undefined ? '' : v));
      doc.setFont('helvetica', 'normal');
      const lin = V.map((v, c) => { doc.setFontSize(c === 0 || c === 3 ? 6 : 7); return doc.splitTextToSize(String(v), cw[c] - 6).length; });
      const hh = Math.max(20, Math.max.apply(null, lin) * 8.6 + 7);
      if (y + hh > BOT) { nuevaPagina(); encCols(); }
      V.forEach((v, c) => celda(colX(c), y, cw[c], hh, v, { size: c === 0 || c === 3 ? 6 : 7, align: [5, 17].includes(c) ? 'left' : 'center', bold: c === 15 }));
      y += hh;
    });
    if (!R.length) { celda(ML, y, TW, 24, 'La cuadrilla no reportó actividades en esta semana.', { italic: true, size: 8 }); y += 24; }
    // Registro fotográfico: 5 por fila, una por reporte
    const fotos = []; R.forEach(r => (FO[r.id] || []).slice(0, 1).forEach(im => fotos.push({ im: im, cap: fx(r.fecha) + ' · ' + String(r.actividad || '').slice(0, 60) })));
    const PHF = 104, PHC = 20, FW = TW / 5;
    if (fotos.length) {
      if (y + 18 + PHF + PHC > BOT) nuevaPagina();
      celda(ML, y, TW, 18, 'REGISTRO FOTOGRÁFICO', { size: 9, bold: true, fill: CLARO }); y += 18;
      for (let i = 0; i < fotos.length; i += 5) {
        if (y + PHF + PHC > BOT) nuevaPagina();
        for (let g = 0; g < 5; g++) {
          const x = ML + g * FW; doc.rect(x, y, FW, PHF, 'S'); celda(x, y + PHF, FW, PHC, '', { fill: GRIS });
          const t = fotos[i + g]; if (!t) continue;
          const bw = FW - 8, bh = PHF - 8, e = Math.min(bw / t.im.w, bh / t.im.h), iw = t.im.w * e, ih = t.im.h * e;
          try { doc.addImage(t.im.data, 'JPEG', x + (FW - iw) / 2, y + (PHF - ih) / 2, iw, ih); } catch (er) {}
          doc.setFont('helvetica', 'normal'); doc.setFontSize(5.5); doc.setTextColor(0);
          doc.splitTextToSize(t.cap, FW - 6).slice(0, 2).forEach((ln, k) => doc.text(ln, x + 3, y + PHF + 8 + k * 6.5));
        }
        y += PHF + PHC;
      }
    }
    // Firmas: tres bloques del mismo tamaño, siempre juntos en la misma página
    const SH = 20 + 18 + 56;
    if (y + 10 + SH + 22 > BOT) nuevaPagina();
    y += 10;
    const mitad = TW / 3;
    [[ML, ex.topoCuad(f)], [ML + mitad, fi.topo], [ML + 2 * mitad, fi.cg]].forEach(b => {
      const x = b[0], s = b[1] || {};
      celda(x, y, mitad, 20, 'V/Bo ' + String(s.cargo || '').toUpperCase(), { size: 6.5, bold: true, fill: CLARO });
      celda(x, y + 20, mitad, 18, 'NOMBRE:  ' + (s.nombre || ''), { size: 7.5, align: 'left' });
      celda(x, y + 38, mitad, 56, 'FIRMA:', { size: 7.5, align: 'left' });
      doc.setFont('helvetica', 'normal');
    });
    // «FIRMA:» arriba a la izquierda para dejar espacio al firmar
    y += SH + 6;
    doc.setFont('helvetica', 'italic'); doc.setFontSize(6); doc.setTextColor(91, 107, 120);
    doc.text((f.ajustado ? 'Este formato se cerró automáticamente el domingo a media noche y lleva las cantidades ajustadas por la oficina, iguales a las del Dashboard.' : 'Este formato se cerró automáticamente el domingo a media noche y registra lo reportado por la cuadrilla en campo: no se modifica.'), ML + TW / 2, y + 6, { align: 'center' });
  }
  // ds: lista de respuestas de admin_oe_formato (una por cuadrilla; cada una empieza en página nueva) · FO: { id: [{data,w,h}] } · lg: logo {data,w,h} o null · cols: [[titulo, ancho], …] · abFm: formateador de abscisas
  function generar(ds, FO, lg, cols, abFm, JsPDF, ex) {
    const doc = new JsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter' }), rg = [];
    ds.forEach((d, k) => { if (k > 0) doc.addPage(); const p0 = doc.getNumberOfPages(); dibujar(doc, d, FO, lg, cols, abFm, ex); rg.push([p0, doc.getNumberOfPages(), d.formato]); });
    // Pie de página de cada formato: código · cuadrilla, «Página x de y», semana
    rg.forEach(r => { const f = r[2], n = r[1] - r[0] + 1;
      for (let p = r[0]; p <= r[1]; p++) {
        doc.setPage(p); doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(60);
        doc.text(f.codigo + ' · CUADRILLA ' + f.cuadrilla, ML, PH - 18);
        doc.text('Página ' + (p - r[0] + 1) + ' de ' + n, PW / 2, PH - 18, { align: 'center' });
        doc.text('Semana del ' + fx(f.ini) + ' al ' + fx(f.fin), PW - ML, PH - 18, { align: 'right' });
      } });
    return doc;
  }
  root.PDFM = { generar: generar };
})(typeof window !== 'undefined' ? window : this);
