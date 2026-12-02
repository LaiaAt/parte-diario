/* Datos reservados del proyecto (nombre, logo, códigos de formato, clave de los catálogos).
   NO están en este repositorio: la app los pide al servidor con la llave del usuario, al entrar,
   y los guarda en el aparato para abrir al instante y funcionar sin señal. */
(function (root) {
  'use strict';
  var CLAVE = 'pd_marca', DIA = 24 * 3600e3;
  var NEUTRO = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  var K = '', TS = 0, pidiendo = false, esperas = [];
  var MARCA = { n: '', n1: '', n2: '', s: '', t: 'CONTROL DE OBRA', a: '', ext: '', logo: '', pdfLogo: '', docs: { parte: { c: '', r: '', f: '' }, transp: { c: '', r: '', f: '' } }, NEUTRO: NEUTRO };

  function copiar(m) {
    ['n', 'n1', 'n2', 's', 'a', 'ext', 'logo', 'pdfLogo'].forEach(function (k) { if (typeof m[k] === 'string') MARCA[k] = m[k]; });
    if (m.t) MARCA.t = m.t;
    if (m.docs) ['parte', 'transp'].forEach(function (d) { if (m.docs[d]) MARCA.docs[d] = { c: m.docs[d].c || '', r: m.docs[d].r || '', f: m.docs[d].f || '' }; });
  }
  try {
    var c = JSON.parse(root.localStorage.getItem(CLAVE) || 'null');
    if (c && c.m && c.k) { copiar(c.m); K = c.k; TS = c.ts || 0; }
  } catch (e) {}

  // ---------- Lo que se ve: imágenes y textos marcados con data-marca ----------
  var st = root.document.createElement('style');
  st.textContent = 'img[data-marca="logo"]:not([data-ok]){display:none!important}';
  root.document.head.appendChild(st);
  function aplicar() {
    var L = root.document.querySelectorAll('[data-marca]');
    for (var i = 0; i < L.length; i++) {
      var el = L[i], k = el.getAttribute('data-marca');
      if (k === 'logo') {
        if (MARCA.logo) { if (el.getAttribute('src') !== MARCA.logo) el.setAttribute('src', MARCA.logo); if (el.getAttribute('alt') !== MARCA.n) el.setAttribute('alt', MARCA.n); el.setAttribute('data-ok', '1'); }
        else el.removeAttribute('data-ok');
      } else if (typeof MARCA[k] === 'string' && el.textContent !== MARCA[k]) el.textContent = MARCA[k];
    }
  }
  function vigilar() {
    aplicar();
    try { new root.MutationObserver(aplicar).observe(root.document.documentElement, { childList: true, subtree: true }); } catch (e) {}
  }
  if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', vigilar); else vigilar();

  // ---------- Pedir los datos al servidor (una vez al día, o si faltan) ----------
  var f0 = root.fetch ? root.fetch.bind(root) : null;
  function guardar(x) {
    copiar(x.m); K = x.k; TS = Date.now();
    try { root.localStorage.setItem(CLAVE, JSON.stringify({ m: x.m, k: x.k, ts: TS })); } catch (e) {}
    aplicar();
    var E = esperas; esperas = []; E.forEach(function (f) { f(); });
    try { root.dispatchEvent(new root.Event('marca')); } catch (e) {}
  }
  function pedir(url, llave, forzar) {
    if (pidiendo || !f0) return Promise.resolve();
    if (!forzar && K && Date.now() - TS < DIA) return Promise.resolve();
    pidiendo = true;
    return f0(url, { method: 'POST', body: JSON.stringify({ accion: 'marca', llave: llave }) })
      .then(function (r) { return r.json(); })
      .then(function (x) { if (x && x.ok && x.m && x.k) guardar(x); })
      .catch(function () {})
      .then(function () { pidiendo = false; });
  }
  var ULT = null; // { url, llave }: la última llave vista en una llamada al servidor
  if (f0) {
    root.fetch = function (u, o) {
      try {
        var url = typeof u === 'string' ? u : (u && u.url) || '';
        if (o && typeof o.body === 'string' && url.indexOf('script.google.com/macros/s/') > 0 && (!K || Date.now() - TS >= DIA)) {
          var m = /"llave":"([^"]{1,60})"/.exec(o.body);
          if (m) { ULT = { url: url, llave: m[1] }; pedir(url, m[1]); }
        }
      } catch (e) {}
      return f0.apply(null, arguments);
    };
  }

  // ---------- Datos cifrados del repositorio (catálogos): se descifran con la clave del servidor ----------
  function b64(s) { var b = root.atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
  function esperarClave(ms) {
    if (K) return Promise.resolve();
    return new Promise(function (ok, no) {
      var t = setTimeout(function () { no(new Error('sin clave')); }, ms);
      esperas.push(function () { clearTimeout(t); ok(); });
    });
  }
  function descifrar(buf) {
    var d = new Uint8Array(buf);
    return root.crypto.subtle.importKey('raw', b64(K), 'AES-GCM', false, ['decrypt'])
      .then(function (k) { return root.crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.slice(0, 12) }, k, d.slice(12)); })
      .then(function (t) { return JSON.parse(new TextDecoder().decode(t)); });
  }
  // MARCA.datos('oe/c.dat') → el objeto JSON. Espera a tener la clave (se pide al entrar). Si la clave cambió, la pide de nuevo.
  MARCA.datos = function (url, ms) {
    return esperarClave(ms == null ? 25000 : ms)
      .then(function () { return f0(url); })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.arrayBuffer(); })
      .then(function (buf) {
        return descifrar(buf).catch(function (e) {
          if (!ULT) throw e;
          K = ''; return pedir(ULT.url, ULT.llave, true).then(function () { return esperarClave(15000); }).then(function () { return descifrar(buf); });
        });
      });
  };
  // Para quien necesite pedir los datos sin esperar a otra llamada (llave conocida)
  MARCA.pedir = function (url, llave) { return pedir(url, llave, true); };
  root.MARCA = MARCA;
})(window);
