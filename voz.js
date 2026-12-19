/* J.A.R.V.I.S. - sistema de voz (Web Speech API). JavaScript clásico, sin dependencias. */
(function () {
  'use strict';
  var W = typeof window !== 'undefined' ? window : this;

  var cfg = { idioma: 'es-ES', palabraClave: 'jarvis', vozNombre: null, velocidad: 1.0, tono: 1.0 };
  var SR = W.SpeechRecognition || W.webkitSpeechRecognition || null;
  var synth = W.speechSynthesis || null;
  var soporte = { oir: !!SR, hablar: !!(synth && W.SpeechSynthesisUtterance) };

  var Voz = { soporte: soporte, onParcial: null, onOrden: null, onEstado: null, onHablando: null, onPalabra: null, onError: null };
  W.Voz = Voz;

  // ---------- utilidades ----------
  function emitir(nombre, a) {
    var f = Voz[nombre];
    if (typeof f === 'function') { try { f(a); } catch (e) { /* el callback del usuario no debe romper la voz */ } }
  }
  function error(msg) { emitir('onError', msg); }
  var avisado = {};
  function sinSoporte(que) {
    if (avisado[que]) return;
    avisado[que] = true;
    error(que === 'oir'
      ? 'Este navegador no admite el reconocimiento de voz. Usa Google Chrome (o Safari reciente).'
      : 'Este navegador no admite la síntesis de voz. Usa Google Chrome.');
  }
  // minúsculas y sin tildes, sustituyendo carácter a carácter (conserva longitudes)
  function plano(s) {
    return String(s).toLowerCase().replace(/[áàäâ]/g, 'a').replace(/[éèëê]/g, 'e').replace(/[íìïî]/g, 'i')
      .replace(/[óòöô]/g, 'o').replace(/[úùüû]/g, 'u');
  }

  // ---------- limpieza de texto ----------
  var FRASE_CODIGO = ' Te dejo el código en el chat. ';
  function limpiar(t) {
    t = String(t == null ? '' : t);
    t = t.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/i, '');
    t = t.replace(/<<[\s\S]*?>>/g, '').replace(/<<[\s\S]*$/, '').replace(/<\/?t?h?i?n?k?$/i, '');
    t = t.replace(/```[\s\S]*?```/g, FRASE_CODIGO).replace(/```[\s\S]*$/, FRASE_CODIGO);
    t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    t = t.replace(/\[([^\]]*)\]\([^)]*$/, '$1');
    t = t.replace(/(?:https?:\/\/|www\.)[^\s)>\]]+/gi, 'enlace');
    t = t.replace(/^[ \t]*[-=*_]{3,}[ \t]*$/gm, '');
    t = t.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '').replace(/^[ \t]*>+[ \t]?/gm, '').replace(/^[ \t]*[-*+•][ \t]+/gm, '');
    t = t.replace(/[*_~`#]/g, '');
    try { t = t.replace(/[\p{Extended_Pictographic}\u200d\ufe0f\u20e3]/gu, ''); }
    catch (e) { t = t.replace(/[\u2600-\u27bf\ud83c-\ud83e][\udc00-\udfff]?|\u200d|\ufe0f/g, ''); }
    t = t.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n');
    return t.replace(/^\s+/, '');
  }
  Voz._limpiar = limpiar;

  // ---------- voces ----------
  var vocesCache = [];
  function refrescarVoces() {
    try { vocesCache = (synth && synth.getVoices && synth.getVoices()) || []; } catch (e) { vocesCache = []; }
  }
  function esEs(v) { return /^es([-_]|$)/i.test(v.lang || ''); }
  function lang(v) { return String(v.lang || '').replace('_', '-'); }
  if (synth) {
    refrescarVoces();
    try {
      if (synth.addEventListener) synth.addEventListener('voiceschanged', refrescarVoces);
      else synth.onvoiceschanged = refrescarVoces;
    } catch (e) { /* nada */ }
  }
  function vocesEs() {
    refrescarVoces();
    var es = vocesCache.filter(esEs);
    return es.filter(function (v) { return lang(v).toLowerCase() === 'es-es'; })
      .concat(es.filter(function (v) { return lang(v).toLowerCase() !== 'es-es'; }));
  }
  Voz.voces = function () {
    return vocesEs().map(function (v) { return { nombre: v.name, idioma: lang(v) }; });
  };
  var PREFERIDAS = [/jorge/i, /m[oó]nica/i, /google espa[nñ]ol/i, /microsoft [aá]lvaro/i, /paulina/i];
  function elegirVoz() {
    refrescarVoces();
    var i, v;
    if (cfg.vozNombre) {
      for (i = 0; i < vocesCache.length; i++) if (vocesCache[i].name === cfg.vozNombre) return vocesCache[i];
    }
    var es = vocesEs();
    for (i = 0; i < PREFERIDAS.length; i++) {
      for (v = 0; v < es.length; v++) if (PREFERIDAS[i].test(es[v].name)) return es[v];
    }
    return es.length ? es[0] : null; // es-ES primero (ya ordenadas), si no cualquier es-*
  }

  // ---------- configuración ----------
  Voz.configurar = function (o) {
    o = o || {};
    for (var k in cfg) if (Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined) cfg[k] = o[k];
    cfg.velocidad = Number(cfg.velocidad) || 1;
    cfg.tono = Number(cfg.tono) || 1;
  };

  // ---------- síntesis ----------
  var cola = [], actual = null, abierta = false, hablando = false;
  var acumulado = '', hechos = 0;
  var timerResume = null, timerPalabra = null, timerGuardia = null, ultimoBoundary = 0;

  function setHablando(b) {
    if (hablando === b) return;
    hablando = b;
    if (b) {
      pausarReconocimiento();
      if (!timerResume) timerResume = setInterval(function () {
        try { if (synth) synth.resume(); } catch (e) { /* nada */ }
      }, 4000);
      if (!timerPalabra) timerPalabra = setInterval(function () {
        if (actual && Date.now() - ultimoBoundary > 400) emitir('onPalabra');
      }, 180);
    } else {
      clearInterval(timerResume); timerResume = null;
      clearInterval(timerPalabra); timerPalabra = null;
    }
    emitir('onHablando', b);
    if (!b) reanudar();
  }

  function comprobarFin() {
    if (!actual && !cola.length && !abierta) setHablando(false);
  }

  function siguiente() {
    if (actual || !cola.length || !soporte.hablar) { comprobarFin(); return; }
    var texto = cola.shift();
    var u;
    try { u = new W.SpeechSynthesisUtterance(texto); } catch (e) { cola = []; comprobarFin(); return; }
    u.lang = cfg.idioma; u.rate = cfg.velocidad; u.pitch = cfg.tono;
    var v = elegirVoz();
    if (v) { u.voice = v; if (v.lang) u.lang = v.lang; }
    actual = u;
    ultimoBoundary = 0;
    var terminado = false;
    function fin() {
      if (terminado || actual !== u) return;
      terminado = true;
      clearTimeout(timerGuardia);
      actual = null;
      siguiente();
    }
    u.onboundary = function (e) {
      if (actual !== u) return;
      if (!e || !e.name || e.name === 'word') { ultimoBoundary = Date.now(); emitir('onPalabra'); }
    };
    u.onend = fin;
    u.onerror = fin;
    clearTimeout(timerGuardia);
    timerGuardia = setTimeout(fin, 6000 + texto.length * 150); // por si el navegador no avisa del final
    try { synth.speak(u); } catch (e) { fin(); }
  }

  function encolar(texto) {
    texto = texto.replace(/\s+/g, ' ').trim();
    if (!/[\p{L}\p{N}]/u.test(texto)) return;
    var trozos = [];
    while (texto.length > 200) {
      var c = texto.lastIndexOf(', ', 200);
      if (c < 60) c = texto.lastIndexOf(' ', 200);
      if (c < 60) c = 200;
      trozos.push(texto.slice(0, c + 1).trim());
      texto = texto.slice(c + 1).trim();
    }
    if (texto) trozos.push(texto);
    for (var i = 0; i < trozos.length; i++) cola.push(trozos[i]);
    setHablando(true);
    siguiente();
  }

  function procesar(final) {
    var limpio = limpiar(acumulado);
    if (hechos > limpio.length) hechos = limpio.length;
    if (final) {
      encolar(limpio.slice(hechos));
      hechos = limpio.length;
      return;
    }
    var re = /[.!?:;]+["'»)\]]*(?=\s)|\n/g;
    for (;;) {
      var resto = limpio.slice(hechos), m, corte = -1;
      re.lastIndex = 0;
      while ((m = re.exec(resto))) {
        var fin = m.index + m[0].length;
        if (resto.slice(0, fin).trim().length >= 25) { corte = fin; break; }
      }
      if (corte < 0) return;
      encolar(resto.slice(0, corte));
      hechos += corte;
    }
  }

  Voz.empezarRespuesta = function () {
    if (!soporte.hablar) { sinSoporte('hablar'); return; }
    abierta = true; acumulado = ''; hechos = 0;
  };
  Voz.agregarTexto = function (t) {
    if (!soporte.hablar || !abierta) return;
    acumulado = String(t == null ? '' : t);
    procesar(false);
  };
  Voz.terminarRespuesta = function () {
    if (!soporte.hablar || !abierta) return;
    procesar(true);
    abierta = false;
    comprobarFin();
  };
  Voz.decir = function (texto) {
    Voz.empezarRespuesta();
    Voz.agregarTexto(texto);
    Voz.terminarRespuesta();
  };
  Voz.callar = function () {
    cola = []; abierta = false; actual = null; acumulado = ''; hechos = 0;
    clearTimeout(timerGuardia);
    try { if (synth) synth.cancel(); } catch (e) { /* nada */ }
    setHablando(false);
  };
  Voz.estaHablando = function () { return hablando; };

  // ---------- reconocimiento ----------
  var rec = null, modo = null, mhActivo = false, despierto = false;
  var timerDespierto = null, timerReinicio = null, errores = 0, estado = null;

  function setEstado(e) {
    if (estado === e) return;
    estado = e;
    emitir('onEstado', e);
  }
  function detenerRec() {
    var r = rec;
    rec = null;
    if (!r) return;
    r.onstart = r.onresult = r.onerror = r.onend = null;
    try { r.abort(); } catch (e) { try { r.stop(); } catch (e2) { /* nada */ } }
  }
  function pausarReconocimiento() {
    clearTimeout(timerReinicio);
    detenerRec();
    modo = null;
  }
  function reanudar() {
    if (mhActivo && !hablando && !rec) {
      setEstado(despierto ? 'despierto' : 'escuchando');
      iniciar('mh');
    } else if (!rec && !mhActivo) setEstado('inactivo');
  }
  function programarReinicio(ms) {
    clearTimeout(timerReinicio);
    timerReinicio = setTimeout(function () {
      if (mhActivo && !hablando && !rec) iniciar('mh');
    }, ms);
  }

  var VARIANTES = /\b[jyhgc]h?[aeo]r\s?[vb][iy]s\b/;
  function buscarClave(texto) {
    var p = plano(texto), m;
    var kw = plano(cfg.palabraClave || 'jarvis').trim();
    if (kw === 'jarvis') m = VARIANTES.exec(p);
    else m = new RegExp('\\b' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').exec(p);
    if (!m) return null;
    var resto = texto.slice(m.index + m[0].length).replace(/^[\s,.:;!¡¿?\-]+/, '').trim();
    return { resto: resto };
  }

  function despertar() {
    despierto = true;
    setEstado('despierto');
    clearTimeout(timerDespierto);
    timerDespierto = setTimeout(function () {
      if (!despierto) return;
      despierto = false;
      setEstado('escuchando');
    }, 8000);
  }
  function entregar(orden) {
    despierto = false;
    clearTimeout(timerDespierto);
    setEstado('escuchando');
    emitir('onOrden', orden);
  }

  function final(texto) {
    texto = texto.trim();
    if (!texto) return;
    if (modo === 'ptt') {
      var r = rec;
      emitir('onOrden', texto);
      if (r && rec === r) { detenerRec(); modo = null; setEstado(mhActivo ? 'escuchando' : 'inactivo'); reanudar(); }
      return;
    }
    var k = buscarClave(texto);
    if (despierto) { entregar(k && k.resto ? k.resto : texto); return; }
    if (!k) return;
    if (k.resto) entregar(k.resto); else despertar();
  }

  function iniciar(m) {
    if (!soporte.oir) { sinSoporte('oir'); return; }
    detenerRec();
    var r;
    try { r = new SR(); } catch (e) { sinSoporte('oir'); return; }
    r.lang = cfg.idioma;
    r.continuous = (m === 'mh');
    r.interimResults = true;
    r.maxAlternatives = 1;
    rec = r; modo = m;

    r.onresult = function (ev) {
      if (rec !== r) return;
      errores = 0;
      var interino = '', fin = '';
      for (var i = ev.resultIndex || 0; i < ev.results.length; i++) {
        var res = ev.results[i], t = (res[0] && res[0].transcript) || '';
        if (res.isFinal) fin += t; else interino += t;
      }
      if (interino) emitir('onParcial', interino.trim());
      if (fin) final(fin);
    };
    r.onerror = function (ev) {
      if (rec !== r) return;
      var e = ev && ev.error;
      if (e === 'not-allowed' || e === 'service-not-allowed') {
        mhActivo = false; despierto = false;
        clearTimeout(timerDespierto); clearTimeout(timerReinicio);
        detenerRec(); modo = null;
        setEstado('inactivo');
        error('No tengo permiso para usar el micrófono. Actívalo en los ajustes del navegador para este sitio.');
        return;
      }
      if (e === 'no-speech' || e === 'aborted') return;
      errores++;
      if (e === 'audio-capture') error('No detecto ningún micrófono.');
      else if (e === 'network') error('Error de red en el reconocimiento de voz.');
    };
    r.onend = function () {
      if (rec !== r) return;
      rec = null;
      if (m === 'mh' && mhActivo) {
        if (!hablando) programarReinicio(Math.min(30000, errores ? 300 * Math.pow(2, errores - 1) : 200));
      } else {
        modo = null;
        setEstado(mhActivo ? 'escuchando' : 'inactivo');
        if (mhActivo) reanudar();
      }
    };
    try {
      r.start();
      setEstado(despierto ? 'despierto' : 'escuchando');
    } catch (e) {
      rec = null; modo = null;
      errores++;
      if (mhActivo) programarReinicio(Math.min(30000, 300 * Math.pow(2, errores - 1)));
      else setEstado('inactivo');
    }
  }

  Voz.pulsarParaHablar = function () {
    if (!soporte.oir) { sinSoporte('oir'); return; }
    if (modo === 'ptt' && rec) {
      detenerRec(); modo = null;
      setEstado(mhActivo ? 'escuchando' : 'inactivo');
      reanudar();
      return;
    }
    if (hablando) Voz.callar();
    clearTimeout(timerReinicio);
    iniciar('ptt');
  };

  Voz.manosLibres = function (activo) {
    if (!soporte.oir) { sinSoporte('oir'); return; }
    if (activo) {
      if (mhActivo) return;
      mhActivo = true; errores = 0; despierto = false;
      if (!hablando) { if (modo !== 'ptt') iniciar('mh'); } else setEstado('escuchando');
    } else {
      mhActivo = false; despierto = false;
      clearTimeout(timerDespierto); clearTimeout(timerReinicio);
      if (modo === 'mh') { detenerRec(); modo = null; }
      if (!rec) setEstado('inactivo');
    }
  };
  Voz.estaManosLibres = function () { return mhActivo; };
})();
