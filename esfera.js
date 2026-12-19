/* J.A.R.V.I.S. - Esfera de puntos que respira. JS clasico, sin dependencias.
   API: Esfera.init(canvas), setEstado(e), pulso(f), setProgreso(p|null), setNivel(n) */
(function () {
  'use strict';

  var TAU = Math.PI * 2;
  var canvas = null, ctx = null, W = 0, H = 0, dpr = 1, running = false, rafId = 0, lastT = 0, T = 0;
  var reduced = false;
  try {
    var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reduced = !!(mq && mq.matches);
    if (mq && mq.addEventListener) mq.addEventListener('change', function (e) { reduced = e.matches; });
  } catch (e) { /* nada */ }

  // ---- Estado y parametros interpolados ----
  // 0 rot, 1 expand, 2 bright, 3 swirl, 4 waveIn, 5 waveOut, 6 waveLat, 7 flicker, 8 gather, 9 energia/halo
  var NP = 10;
  var PRESETS = {
    reposo:     [0.10, 1.00, 0.55, 0.00, 0, 0, 0, 0, 0, 0.18],
    escuchando: [0.20, 1.08, 0.95, 0.00, 1, 0, 0, 0, 0, 0.55],
    pensando:   [0.35, 0.97, 0.85, 0.85, 0, 0, 1, 1, 0, 0.60],
    hablando:   [0.16, 1.02, 0.90, 0.00, 0, 1, 0, 0, 0, 0.65],
    cargando:   [0.12, 1.00, 0.70, 0.00, 0, 0, 0, 0, 1, 0.30]
  };
  var cur = new Float32Array(PRESETS.reposo);
  var tgt = new Float32Array(PRESETS.reposo);
  var estado = 'reposo';

  var pulseT = 0, pulse = 0, nivelT = 0, nivel = 0;
  var progT = 0, prog = 0, ringT = 0, ring = 0;

  // ---- Datos ----
  var N = 0, NN = 0, NM = 120;
  var ux, uy, uz, ph, rnd, rf, sz, far, isN;
  var px, py, pz, pa; // proyeccion reutilizable
  var neur, pairA, pairB, nPairs = 0;
  var mR, mA, mI, mS, mP;
  var sprites = [], halo = null;
  var angY = 0;

  function mkSprite(r, g, b) {
    var c = document.createElement('canvas');
    c.width = c.height = 64;
    var x = c.getContext('2d');
    var gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.12, 'rgba(' + r + ',' + g + ',' + b + ',0.95)');
    gr.addColorStop(0.35, 'rgba(' + r + ',' + g + ',' + b + ',0.35)');
    gr.addColorStop(1, 'rgba(' + r + ',' + g + ',' + b + ',0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    return c;
  }
  function mkHalo() {
    var c = document.createElement('canvas');
    c.width = c.height = 256;
    var x = c.getContext('2d');
    var gr = x.createRadialGradient(128, 128, 0, 128, 128, 128);
    gr.addColorStop(0, 'rgba(63,169,255,0.55)');
    gr.addColorStop(0.35, 'rgba(47,107,255,0.22)');
    gr.addColorStop(0.7, 'rgba(47,107,255,0.06)');
    gr.addColorStop(1, 'rgba(47,107,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 256, 256);
    return c;
  }

  function build(n) {
    N = n;
    ux = new Float32Array(N); uy = new Float32Array(N); uz = new Float32Array(N);
    ph = new Float32Array(N); rnd = new Float32Array(N); rf = new Float32Array(N);
    sz = new Float32Array(N); far = new Float32Array(N); isN = new Uint8Array(N);
    var ga = Math.PI * (3 - Math.sqrt(5)), i;
    for (i = 0; i < N; i++) {
      var y = 1 - (i + 0.5) / N * 2, r = Math.sqrt(1 - y * y), th = ga * i;
      ux[i] = Math.cos(th) * r; uy[i] = y; uz[i] = Math.sin(th) * r;
      ph[i] = Math.random() * TAU; rnd[i] = Math.random();
      sz[i] = Math.random();
      far[i] = Math.random();
      rf[i] = Math.random() < 0.15 ? 1.05 + Math.random() * 0.4 : 0.97 + Math.random() * 0.06;
    }
    // neuronas: ~150 no dispersas
    var cand = [], k;
    for (i = 0; i < N; i++) if (rf[i] < 1.04) cand.push(i);
    for (i = cand.length - 1; i > 0; i--) { k = (Math.random() * (i + 1)) | 0; var t = cand[i]; cand[i] = cand[k]; cand[k] = t; }
    NN = Math.min(150, cand.length);
    neur = new Int32Array(NN);
    for (i = 0; i < NN; i++) { neur[i] = cand[i]; isN[cand[i]] = 1; }
    var pa_ = [], pb_ = [], j;
    for (i = 0; i < NN; i++) {
      var a = neur[i], b1 = -1, b2 = -1, d1 = 9, d2 = 9;
      for (j = 0; j < NN; j++) {
        if (j === i) continue;
        var b = neur[j], dx = ux[a] - ux[b], dy = uy[a] - uy[b], dz = uz[a] - uz[b];
        var d = dx * dx + dy * dy + dz * dz;
        if (d < d1) { d2 = d1; b2 = b1; d1 = d; b1 = b; } else if (d < d2) { d2 = d; b2 = b; }
      }
      if (b1 >= 0) { pa_.push(a); pb_.push(b1); }
      if (b2 >= 0 && Math.random() < 0.5) { pa_.push(a); pb_.push(b2); }
    }
    nPairs = pa_.length;
    pairA = new Int32Array(pa_); pairB = new Int32Array(pb_);
    px = new Float32Array(N); py = new Float32Array(N); pz = new Float32Array(N); pa = new Float32Array(N);
    mR = new Float32Array(NM); mA = new Float32Array(NM); mI = new Float32Array(NM);
    mS = new Float32Array(NM); mP = new Float32Array(NM * 3);
    for (i = 0; i < NM; i++) {
      mR[i] = 1.4 + Math.random() * 0.8; mA[i] = Math.random() * TAU;
      mI[i] = (Math.random() - 0.5) * 2.4;
      mS[i] = (0.02 + Math.random() * 0.05) * (Math.random() < 0.5 ? -1 : 1);
      mP[i * 3] = Math.random(); mP[i * 3 + 1] = Math.random() * TAU; mP[i * 3 + 2] = Math.random();
    }
  }

  function resize() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    var w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    var h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (w !== canvas.width) canvas.width = w;
    if (h !== canvas.height) canvas.height = h;
    W = w; H = h;
    var want = canvas.clientWidth < 600 ? 800 : 1500;
    if (want !== N) build(want);
  }

  function ease(x) { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); }

  // ---- Frame ----
  function frame(now) {
    rafId = 0;
    if (!running) return;
    var dt = (now - lastT) / 1000; lastT = now;
    if (!(dt > 0)) dt = 0.016;
    if (dt > 0.05) dt = 0.05;
    var ts = reduced ? 0.25 : 1;
    var dts = dt * ts;
    T += dts;
    draw(dt, dts);
    rafId = requestAnimationFrame(frame);
  }

  function draw(dt, dts) {
    var i, t = T;
    // suavizado de parametros
    var k = 1 - Math.exp(-dt * (reduced ? 1.2 : 2.6));
    for (i = 0; i < NP; i++) cur[i] += (tgt[i] - cur[i]) * k;
    var flickAmt = reduced ? 0 : cur[7];
    pulseT *= Math.exp(-dt * 9);
    pulse += (pulseT - pulse) * (1 - Math.exp(-dt * 40));
    if (reduced) pulse *= 0.35;
    nivel += (nivelT - nivel) * (1 - Math.exp(-dt * 12));
    prog += (progT - prog) * (1 - Math.exp(-dt * 3));
    ring += (ringT - ring) * (1 - Math.exp(-dt * 4));

    var energy = cur[9] + nivel * 0.5 + pulse * 0.5;
    var bright = cur[2] + pulse * 0.45 + nivel * 0.4;
    angY += dts * (cur[0] + cur[3]);
    var tilt = 0.28 * Math.sin(t * 0.17) + 0.12;
    var cy_ = Math.cos(angY), sy_ = Math.sin(angY), cx_ = Math.cos(tilt), sx_ = Math.sin(tilt);

    var cx = W * 0.5, cy = H * 0.5, m = Math.min(W, H);
    var R = m * 0.23, D = 3.4, ds = m / 700;
    var breath = 1 + 0.03 * Math.sin(t * TAU / 4);
    var G = cur[1] * breath * (1 + pulse * 0.08);
    var gather = cur[8], gp = ease(prog);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';

    // halo
    var hr = R * (2.1 + energy * 0.6);
    ctx.globalAlpha = Math.min(1, 0.25 + energy * 0.85);
    ctx.drawImage(halo, cx - hr, cy - hr, hr * 2, hr * 2);

    // anillos de onda
    var wi = cur[4], wo = cur[5];
    if (wi > 0.02 || wo > 0.02) {
      ctx.lineWidth = Math.max(1, dpr);
      ctx.strokeStyle = '#8fe6ff';
      for (i = 0; i < 3; i++) {
        var u = (t * 0.45 + i / 3) % 1;
        if (wi > 0.02) {
          ctx.globalAlpha = Math.sin(u * Math.PI) * wi * 0.22;
          ctx.beginPath(); ctx.arc(cx, cy, R * (2.1 - 1.2 * u), 0, TAU); ctx.stroke();
        }
        if (wo > 0.02) {
          ctx.globalAlpha = (1 - u) * wo * (0.12 + pulse * 0.3);
          ctx.beginPath(); ctx.arc(cx, cy, R * (1.05 + 1.0 * u), 0, TAU); ctx.stroke();
        }
      }
    }

    // puntos
    var wl = cur[6];
    for (i = 0; i < N; i++) {
      var p = ph[i], r = rf[i] * G;
      r *= 1 + 0.035 * Math.sin(p + t * 0.9);
      var b = bright, y0 = uy[i];
      if (wl > 0.01) {
        var w = Math.sin(y0 * 6 - t * 4) * wl;
        r *= 1 + 0.05 * w; b += 0.35 * w;
      }
      if (wi > 0.01 && rf[i] > 1.04) b += wi * 0.45 * Math.max(0, Math.sin(rf[i] * 7 + t * 4));
      if (wo > 0.01) b += wo * 0.3 * Math.max(0, Math.sin(rf[i] * 6 - t * 4 + p * 0.2));
      if (flickAmt > 0.01) {
        var f = Math.sin(t * 6 + p * 20);
        if (f > 0.8) b += flickAmt * (f - 0.8) * 4;
        else b -= flickAmt * 0.08 * rnd[i];
      }
      var al = 1;
      if (gather > 0.01) {
        var d = 1 - ease(gp * 1.5 - far[i] * 0.5);
        var off = gather * d;
        r += off * (0.9 + far[i] * 1.2);
        al = 1 - off * 0.55;
      }
      var X = ux[i] * r, Y = y0 * r, Z = uz[i] * r;
      var x1 = X * cy_ + Z * sy_, z1 = -X * sy_ + Z * cy_;
      var y2 = Y * cx_ - z1 * sx_, z2 = Y * sx_ + z1 * cx_;
      var pf = D / (D - z2);
      var sx = cx + x1 * R * pf, sy = cy + y2 * R * pf;
      var dn = 0.5 + z2 * 0.33; dn = dn < 0 ? 0 : dn > 1 ? 1 : dn;
      var alpha = (0.18 + dn * 0.82) * b * al;
      if (rf[i] > 1.04) alpha *= 0.65;
      px[i] = sx; py[i] = sy; pz[i] = dn; pa[i] = alpha;
      if (alpha <= 0.01) continue;
      var s = (1.6 + sz[i] * 2.6) * (isN[i] ? 1.5 : 1) * (0.5 + dn * 0.9) * pf * ds * dpr * 1.7;
      if (rf[i] > 1.04) s *= 0.8;
      var cv = rnd[i] * 0.55 + dn * 0.6;
      ctx.globalAlpha = alpha > 1 ? 1 : alpha;
      ctx.drawImage(sprites[cv < 0.4 ? 0 : cv < 0.85 ? 1 : 2], sx - s, sy - s, s * 2, s * 2);
    }

    // lineas "Obsidian"
    if (nPairs) {
      ctx.lineWidth = Math.max(0.6, 0.8 * dpr * ds);
      ctx.strokeStyle = '#6fbfff';
      for (var pass = 0; pass < 2; pass++) {
        ctx.globalAlpha = Math.min(0.5, (pass ? 0.16 : 0.06) * (0.6 + energy));
        ctx.beginPath();
        for (i = 0; i < nPairs; i++) {
          var a = pairA[i], c = pairB[i];
          if (pa[a] <= 0.02 || pa[c] <= 0.02) continue;
          var front = (pz[a] + pz[c]) > 1.0;
          if (front !== (pass === 1)) continue;
          ctx.moveTo(px[a], py[a]); ctx.lineTo(px[c], py[c]);
        }
        ctx.stroke();
      }
    }

    // motas libres
    var ang = angY * 0.5;
    for (i = 0; i < NM; i++) {
      var ma = mA[i] + t * mS[i], rr = mR[i] * (1 + 0.02 * Math.sin(t * 0.5 + mP[i * 3 + 1]));
      var X2 = Math.cos(ma) * rr, Yt = Math.sin(ma) * rr * Math.sin(mI[i]), Zt = Math.sin(ma) * rr * Math.cos(mI[i]);
      var cA = Math.cos(ang), sA = Math.sin(ang);
      var xm = X2 * cA + Zt * sA, zm = -X2 * sA + Zt * cA;
      var ym = Yt * cx_ - zm * sx_, zz = Yt * sx_ + zm * cx_;
      var pf2 = D / (D - zz), dn2 = 0.5 + zz * 0.25; dn2 = dn2 < 0 ? 0 : dn2 > 1 ? 1 : dn2;
      var tw = 0.6 + 0.4 * Math.sin(t * 0.8 + mP[i * 3 + 1]);
      ctx.globalAlpha = (0.12 + 0.3 * dn2) * tw * (0.5 + bright * 0.6) * (gather > 0.01 ? 1 - gather * 0.3 * (1 - gp) : 1);
      var s2 = (1.2 + mP[i * 3] * 2.2) * pf2 * ds * dpr * 2;
      ctx.drawImage(sprites[mP[i * 3 + 2] < 0.5 ? 1 : 2], cx + xm * R * pf2 - s2, cy + ym * R * pf2 - s2, s2 * 2, s2 * 2);
    }

    // anillo de progreso
    if (ring > 0.01) {
      var rr2 = R * 1.65;
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(1, 1.6 * dpr * ds);
      ctx.strokeStyle = '#3fa9ff';
      ctx.globalAlpha = 0.14 * ring;
      ctx.beginPath(); ctx.arc(cx, cy, rr2, 0, TAU); ctx.stroke();
      ctx.strokeStyle = '#8fe6ff';
      ctx.globalAlpha = 0.9 * ring;
      var a0 = -Math.PI / 2, a1 = a0 + TAU * (prog < 0 ? 0 : prog > 1 ? 1 : prog);
      ctx.beginPath(); ctx.arc(cx, cy, rr2, a0, a1); ctx.stroke();
      if (prog > 0.003) {
        var hs = 10 * dpr * ds;
        ctx.globalAlpha = ring;
        ctx.drawImage(sprites[2], cx + Math.cos(a1) * rr2 - hs, cy + Math.sin(a1) * rr2 - hs, hs * 2, hs * 2);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function start() {
    if (running || !ctx) return;
    running = true; lastT = performance.now();
    if (!rafId) rafId = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  }

  var Esfera = {
    init: function (c) {
      if (!c || !c.getContext) return;
      canvas = c; ctx = c.getContext('2d');
      sprites = [mkSprite(47, 107, 255), mkSprite(63, 169, 255), mkSprite(143, 230, 255)];
      halo = mkHalo();
      N = 0; resize();
      if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(c);
      else window.addEventListener('resize', resize);
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) stop(); else start();
      });
      if (!document.hidden) start();
    },
    setEstado: function (e) {
      if (!PRESETS[e]) return;
      estado = e;
      tgt.set(PRESETS[e]);
    },
    pulso: function (f) {
      f = +f; if (!(f > 0)) f = 0; if (f > 1) f = 1;
      if (f > pulseT) pulseT = f;
    },
    setProgreso: function (p) {
      if (p === null || p === undefined || isNaN(p)) { ringT = 0; return; }
      progT = p < 0 ? 0 : p > 1 ? 1 : +p; ringT = 1;
    },
    setNivel: function (n) {
      n = +n; nivelT = n > 0 ? (n > 1 ? 1 : n) : 0;
    }
  };
  window.Esfera = Esfera;
})();
