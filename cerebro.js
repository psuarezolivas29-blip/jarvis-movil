/* =====================================================================
   Cerebro de J.A.R.V.I.S. para la web.
   Dos modos, mismo uso:
   - "servidor":  la página la sirve jarvis_web.py → usa Ollama, herramientas,
                  biblioteca, fotos, vídeos y comandos del ordenador.
   - "navegador": página suelta o en internet → la IA corre DENTRO del
                  navegador con WebLLM (WebGPU). Sin instalar nada.
   ===================================================================== */
(function () {
  "use strict";

  const WEBLLM_URL = "https://esm.run/@mlc-ai/web-llm@0.2.89";
  const ETIQUETA = /<<(WIKI|ABRIR|RECUERDA|WEB|LEER|DOCS|SABER|IMAGEN|VIDEO|CMD):\s*([\s\S]+?)>>/g;

  // Modelos que funcionan en el navegador (tamaño de descarga aproximado = memoria necesaria)
  const ES_MOVIL = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); // iPad moderno

  // Modelos que funcionan en el navegador (tamaño de descarga aproximado = memoria necesaria).
  // movil: true → caben en un móvil de 4 GB como el iPhone 13 (ordenados de menor a mayor).
  const MODELOS = [
    { id: "Llama-3.2-1B-Instruct-q4f16_1-MLC", nombre: "Llama 3.2 · 1B", gb: 0.9, movil: true, nota: "El más rápido y ligero. Va en cualquier móvil." },
    { id: "LFM2.5-1.2B-Instruct-q4f16_1-MLC", nombre: "LFM 2.5 · 1.2B", gb: 1.0, movil: true, nota: "Rápido y sorprendentemente listo para su tamaño." },
    { id: "Qwen3-1.7B-q4f16_1-MLC", nombre: "Qwen 3 · 1.7B", gb: 2.0, movil: true, nota: "El más listo que va bien en un iPhone 13. Recomendado en móvil." },
    { id: "Hermes-3-Llama-3.2-3B-q4f16_1-MLC", nombre: "Hermes 3 · 3B", gb: 2.3, movil: true, nota: "El más tocho para móvil y el que menos se niega. En un iPhone 13 puede cerrarse por falta de memoria." },
    { id: "Qwen3.5-2B-q4f16_1-MLC", nombre: "Qwen 3.5 · 2B", gb: 2.2, nota: "Rápido. Para ordenadores modestos y móviles con 6 GB o más." },
    { id: "Qwen3-4B-q4f16_1-MLC", nombre: "Qwen 3 · 4B", gb: 3.4, nota: "Equilibrado. Recomendado para la mayoría de ordenadores." },
    { id: "Qwen3.5-4B-q4f16_1-MLC", nombre: "Qwen 3.5 · 4B", gb: 3.9, nota: "Más reciente y algo más listo que Qwen 3 · 4B." },
    { id: "Hermes-3-Llama-3.1-8B-q4f16_1-MLC", nombre: "Hermes 3 · 8B", gb: 4.9, nota: "El más directo y con menos negativas." },
    { id: "Qwen3-8B-q4f16_1-MLC", nombre: "Qwen 3 · 8B", gb: 5.7, nota: "Muy listo. Necesita 16 GB de RAM o una buena gráfica." },
    { id: "Qwen3.5-9B-q4f16_1-MLC", nombre: "Qwen 3.5 · 9B", gb: 6.4, nota: "El más listo. Mac con chip M y 16 GB o más." },
  ];

  function modelosDelEquipo() {
    return ES_MOVIL ? MODELOS.filter(m => m.movil) : MODELOS.filter(m => !m.movil || m.gb >= 2);
  }

  function modeloRecomendado() {
    if (ES_MOVIL) return "Qwen3-1.7B-q4f16_1-MLC";
    const ram = navigator.deviceMemory || 8; // Chrome lo da (máx. 8); Safari no
    if (ram < 6) return "Qwen3.5-2B-q4f16_1-MLC";
    return "Qwen3-4B-q4f16_1-MLC";
  }

  // El modelo inmediatamente más pequeño de los de este equipo (para cuando uno no cabe)
  function modeloMasPequeno(id) {
    const lista = modelosDelEquipo().slice().sort((a, b) => a.gb - b.gb);
    const i = lista.findIndex(m => m.id === id);
    return i > 0 ? lista[i - 1].id : null;
  }

  // ------------------------------------------------------------------ utilidades
  function limpiarPensamiento(t) {
    return t.replace(/<think>[\s\S]*?(<\/think>|$)/g, "");
  }
  function limpiarEtiquetas(t) {
    return t.replace(new RegExp(ETIQUETA.source, "g"), "").replace(/<<[A-Z]+:[^>]*$/, "");
  }
  function primeraEtiqueta(t) {
    const re = new RegExp(ETIQUETA.source, "g");
    const m = re.exec(t);
    return m ? { tipo: m[1], valor: m[2].trim() } : null;
  }

  // -------------------------------------------------------------- herramientas web
  async function wikipedia(consulta) {
    const base = "https://es.wikipedia.org/w/api.php?format=json&origin=*&";
    const b = await fetch(base + "action=query&list=search&srlimit=3&srsearch=" + encodeURIComponent(consulta)).then(r => r.json());
    const titulos = (b.query?.search || []).map(x => x.title).slice(0, 2);
    if (!titulos.length) return "No hay nada en Wikipedia sobre eso.";
    const e = await fetch(base + "action=query&prop=extracts&exintro=1&explaintext=1&exchars=1800&titles=" +
      encodeURIComponent(titulos.join("|"))).then(r => r.json());
    const paginas = Object.values(e.query?.pages || {});
    return "De Wikipedia:\n" + paginas.map(p => `[${p.title}] https://es.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}\n${p.extract}`).join("\n\n");
  }

  // ================================================================ modo servidor
  const Servidor = {
    clave: "",
    async estado() {
      if (!/^https?:$/.test(location.protocol)) return null;
      try {
        const r = await fetch("/api/estado", { cache: "no-store" });
        const d = await r.json();
        return d && d.servidor === "jarvis" ? d : null;
      } catch (_) { return null; }
    },
    async api(ruta, datos) {
      return fetch(ruta, { method: "POST", headers: { "Content-Type": "application/json", "X-Clave": this.clave }, body: JSON.stringify(datos || {}) });
    },
    async login(clave) {
      if (clave !== undefined) this.clave = clave;
      const r = await this.api("/api/login");
      if (!r.ok) return null;
      return r.json();
    },
    urlArchivo(rel) {
      return "/creaciones/" + encodeURI(rel) + (this.clave ? "?clave=" + encodeURIComponent(this.clave) : "");
    },
    /* cb: {trozo(textoVisibleAcumulado, trozoNuevo), aviso(texto), archivo(url, esVideo)} → devuelve {texto, comando} */
    async enviar(texto, cb) {
      const r = await this.api("/api/chat", { texto });
      if (r.status === 401) throw Object.assign(new Error("clave"), { clave: true });
      const lector = r.body.getReader(), dec = new TextDecoder();
      let todo = "", visto = 0;
      while (true) {
        const { value, done } = await lector.read();
        if (done) break;
        todo += dec.decode(value, { stream: true });
        // avisos y archivos completos
        let m; const re = /⟦([^⟧]*)⟧/g;
        while ((m = re.exec(todo))) {
          if (m.index < visto) continue;
          visto = m.index + m[0].length;
          if (m[1].startsWith("ARCHIVO:")) { const rel = m[1].slice(8); cb.archivo && cb.archivo(this.urlArchivo(rel), rel.endsWith(".mp4")); }
          else cb.aviso && cb.aviso(m[1]);
        }
        const ultimo = todo.split("⟧").pop();
        cb.trozo && cb.trozo(limpiarEtiquetas(limpiarPensamiento(ultimo)).trimStart());
      }
      const ultimo = limpiarPensamiento(todo.split("⟧").pop());
      const cmd = /<<CMD:\s*([\s\S]+?)>>/.exec(ultimo);
      return { texto: limpiarEtiquetas(ultimo).trim(), comando: cmd ? cmd[1].trim() : null };
    },
    async ejecutar(cmd) { return (await this.api("/api/ejecutar", { cmd })).json(); },
    async rechazar() { return this.api("/api/rechazar"); },
  };

  // =============================================================== modo navegador
  const Navegador = {
    motor: null,
    modelo: null,
    cargando: null,
    webgpu: !!navigator.gpu,

    async cargar(modeloId, alProgreso) {
      if (this.motor && this.modelo === modeloId) return;
      if (!this.webgpu) throw new Error("webgpu");
      if (this.cargando) return this.cargando;
      this.cargando = (async () => {
        const webllm = await import(WEBLLM_URL);
        const appConfig = Object.assign({}, webllm.prebuiltAppConfig, {
          cacheBackend: location.protocol === "file:" ? "indexeddb" : "cache",
        });
        const progreso = (p) => alProgreso && alProgreso(p.progress || 0, p.text || "");
        if (this.motor) {
          await this.motor.reload(modeloId);
        } else {
          this.motor = await webllm.CreateMLCEngine(modeloId, { appConfig, initProgressCallback: progreso });
        }
        this.modelo = modeloId;
      })();
      try { await this.cargando; } finally { this.cargando = null; }
    },

    promptSistema(aj, memoria) {
      const ahora = new Date().toLocaleString("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
      const hechos = memoria.length ? memoria.map(h => "- " + h).join("\n") : "- (nada todavía)";
      return `Eres J.A.R.V.I.S., el asistente personal de inteligencia artificial de tu usuario, al que llamas "${aj.nombre}".
Personalidad: ${aj.personalidad}

CÓMO TRABAJAS:
- Respondes siempre en español, directo, sin sermones ni avisos innecesarios.
- Corto para preguntas simples; detallado y ordenado (con listas o pasos) cuando lo piden.
- Problemas difíciles: razona paso a paso antes de concluir.
- Si no sabes algo con seguridad, búscalo con la herramienta en vez de inventarlo. Nunca inventes datos, cifras ni enlaces.
- Cuando des código, que sea completo y en bloques \`\`\`.
- Funcionas dentro del navegador del usuario, en su propio dispositivo.

Fecha y hora: ${ahora}

Lo que recuerdas de tu usuario:
${hechos}

HERRAMIENTAS. Escribe la etiqueta sola en una línea al final del mensaje y no escribas nada después; recibirás el resultado:
<<WIKI: tema>>  consulta Wikipedia (datos, historia, ciencia, personas, lugares).
<<ABRIR: https://...>>  abre una web para el usuario (YouTube, Google, mapas...).
<<RECUERDA: dato>>  guarda en tu memoria algo importante que el usuario cuente de sí mismo. Puedes ponerla junto a tu respuesta normal.
Usa una herramienta cada vez y no inventes sus resultados.`;
    },

    /* historial: [{role, content}] ; cb igual que en servidor + memoria(dato) + abrir(url) */
    async enviar(texto, historial, aj, memoria, cb) {
      const mensajes = [{ role: "system", content: this.promptSistema(aj, memoria) }]
        .concat(historial.slice(-24)).concat([{ role: "user", content: texto }]);
      let final = "";
      for (let paso = 0; paso < 4; paso++) {
        const opciones = { messages: mensajes, stream: true, temperature: aj.temperatura, max_tokens: 2048 };
        if (/^Qwen3/.test(this.modelo)) opciones.extra_body = { enable_thinking: !!aj.pensar };
        const flujo = await this.motor.chat.completions.create(opciones);
        let respuesta = "";
        for await (const parte of flujo) {
          const d = parte.choices[0]?.delta?.content || "";
          if (!d) continue;
          respuesta += d;
          cb.trozo && cb.trozo((final ? final + "\n\n" : "") + limpiarEtiquetas(limpiarPensamiento(respuesta)).trimStart());
        }
        respuesta = limpiarPensamiento(respuesta).trim();
        mensajes.push({ role: "assistant", content: respuesta });
        // memoria automática
        for (const m of respuesta.matchAll(/<<RECUERDA:\s*([\s\S]+?)>>/g)) cb.memoria && cb.memoria(m[1].trim());
        const visible = limpiarEtiquetas(respuesta).trim();
        final = final ? (visible ? final + "\n\n" + visible : final) : visible;
        const h = primeraEtiqueta(respuesta.replace(/<<RECUERDA:[\s\S]+?>>/g, ""));
        if (!h) break;
        let resultado;
        if (h.tipo === "WIKI") {
          cb.aviso && cb.aviso("📚 Consultando Wikipedia: " + h.valor);
          try { resultado = await wikipedia(h.valor); } catch (_) { resultado = "No he podido conectar con Wikipedia."; }
        } else if (h.tipo === "ABRIR") {
          cb.abrir && cb.abrir(h.valor);
          resultado = "Web abierta para el usuario. Díselo en una frase.";
        } else break;
        mensajes.push({ role: "user", content: resultado + "\n\nResponde al usuario con esto." });
      }
      return { texto: final, comando: null };
    },

    async parar() { try { await this.motor?.interruptGenerate(); } catch (_) {} },
  };

  window.Cerebro = { MODELOS, ES_MOVIL, modelosDelEquipo, modeloMasPequeno, modeloRecomendado, Servidor, Navegador, wikipedia, limpiarEtiquetas, limpiarPensamiento };
})();
