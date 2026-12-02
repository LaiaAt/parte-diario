(function (root) {
  'use strict';

  const UNIDADES = [
    { cod: 'M3', texto: 'Metros cúbicos (m³)', pdf: 'M3', dims: ['Largo (m)', 'Ancho (m)', 'Alto (m)'] },
    { cod: 'M2', texto: 'Metros cuadrados (m²)', pdf: 'M2', dims: ['Largo (m)', 'Ancho (m)'] },
    { cod: 'ML', texto: 'Metros lineales (m)', pdf: 'ML', dims: ['Largo (m)'] },
    { cod: 'UND', texto: 'Unidades', pdf: 'UND', dims: ['Cantidad'] },
    { cod: 'KG', texto: 'Kilos (kg)', pdf: 'KG', dims: ['Kilos'] },
    { cod: 'TON', texto: 'Toneladas', pdf: 'TON', dims: ['Toneladas'] },
    { cod: 'GL', texto: 'Global', pdf: 'GL', dims: ['Cantidad'] }
  ];

  const SINONIMOS = { 'MTRS': 'ML', 'MTS': 'ML', 'MT': 'ML', 'MTR': 'ML', 'M': 'ML', 'METRO': 'ML', 'METROS': 'ML', 'MTRS2': 'M2', 'M²': 'M2', 'METROS CUADRADOS': 'M2', 'M³': 'M3', 'METROS CUBICOS': 'M3', 'METROS CÚBICOS': 'M3',
    'UNIDAD': 'UND', 'UNIDADES': 'UND', 'UN': 'UND', 'UNID': 'UND', 'UNDS': 'UND', 'KILO': 'KG', 'KILOS': 'KG', 'KGS': 'KG', 'TONELADA': 'TON', 'TONELADAS': 'TON', 'TONS': 'TON', 'TN': 'TON', 'GLOBAL': 'GL' };

  function num(v) {
    if (v === null || v === undefined || v === '') return NaN;
    const n = Number(String(v).trim().replace(',', '.'));
    return isFinite(n) ? n : NaN;
  }

  // Medidas que se piden. Una unidad que no está en la lista (la escribió el usuario) pide una sola cantidad.
  function dimsLabels(cod) {
    const u = UNIDADES.find(x => x.cod === cod);
    return u ? u.dims : (String(cod || '').trim() ? ['Cantidad'] : []);
  }
  function dimsDe(cod) { return dimsLabels(cod).length; }
  // Lo que escribe el usuario -> código de la lista si coincide; si no, el texto en mayúsculas.
  function normUnidad(t) {
    const s = String(t || '').trim(); if (!s) return '';
    const k = s.toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
    const sin = SINONIMOS[k];
    const u = UNIDADES.find(x => x.cod === (sin || k) || x.texto.toUpperCase() === k || x.texto.toUpperCase().replace(/\s*\(.*\)\s*$/, '') === k);
    return u ? u.cod : k;
  }
  // Se aceptan las de la lista o una unidad escrita (hasta 20 caracteres).
  function unidadValida(t) { const k = normUnidad(t); return /^[A-Z0-9ÁÉÍÓÚÑ³²\/\-. ]{1,20}$/.test(k); } // lista o unidad escrita por el usuario

  function undPdf(cod) {
    const u = UNIDADES.find(x => x.cod === cod);
    return u ? u.pdf : String(cod || '');
  }

  // (producto de dimensiones - descuentos) x factor. NaN si falta algo.
  function cantidadActividad(a) {
    const n = dimsDe(a.unidad);
    if (!n) return NaN;
    let p = 1;
    for (let i = 1; i <= n; i++) {
      const d = num(a['d' + i]);
      if (!(d > 0)) return NaN;
      p *= d;
    }
    const desc = num(a.descuentos);
    const f = num(a.factor);
    if (isNaN(desc) || desc < 0 || !(f > 0)) return NaN;
    const t = (p - desc) * f;
    return t < 0 ? NaN : Math.round(t * 1000) / 1000;
  }

  function fmt(n) { // acepta coma o punto decimal (lo que escribe el usuario en el celular)
    if (n === '' || n === null || n === undefined) return '';
    const x = num(n);
    if (isNaN(x)) return '';
    return String(Math.round(x * 1000) / 1000);
  }

  function horasEntre(ini, fin) {
    const m = s => { const p = String(s || '').split(':'); return Number(p[0]) * 60 + Number(p[1]); };
    const a = m(ini), b = m(fin);
    if (isNaN(a) || isNaN(b) || b === a) return 0;
    let h = (b > a ? b - a : b + 1440 - a) / 60;
    if (h >= 6) h -= 1; // 1 hora de almuerzo
    return Math.round(h * 100) / 100;
  }

  function fechaLarga(f) {
    const p = String(f || '').split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(f || '');
  }

  // PK: la persona escribe solo numeros (metros); se muestra como K00+000
  function pkDigitos(v) { const d = String(v || '').replace(/\D/g, '').slice(0, 6); return d ? String(Number(d)) : ''; }
  function formatoPK(v) {
    const d = pkDigitos(v);
    if (!d) return '';
    const n = Number(d);
    return 'K' + String(Math.floor(n / 1000)).padStart(2, '0') + '+' + String(n % 1000).padStart(3, '0');
  }

  // codigo unico y estable del parte: fecha + codigo del usuario (lo crea el sistema; la llave nunca se muestra)
  function codigoParte(fecha, codigoUsuario, n, rev) { return 'PD-' + String(fecha || '').replace(/-/g, '') + '-' + String(codigoUsuario || '').toUpperCase() + ((n || 1) > 1 ? '-' + n : '') + ((rev || 1) > 1 ? '-R' + rev : ''); }

  const PD = { codigoParte, UNIDADES, num, dimsDe, dimsLabels, normUnidad, unidadValida, undPdf, cantidadActividad, fmt, horasEntre, fechaLarga, pkDigitos, formatoPK };
  if (typeof module !== 'undefined' && module.exports) module.exports = PD;
  else root.PD = PD;
})(typeof window !== 'undefined' ? window : globalThis);
