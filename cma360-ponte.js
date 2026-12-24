/*
 * Ponte do CMA 360 com o Supabase do Centro Médico Avelar.
 *
 * A página do painel (index.html) nasceu como artifact do Claude e fala com
 * `window.claude.use("db" | "user" | "downloads" | "assets" | "sample")`.
 * Este arquivo entrega essas mesmas peças, só que em cima do banco do Avelar:
 *
 *   db         → tabela public.cma360_docs (uma linha por documento; colecao =
 *                caminho da coleção, ex.: "atendimentos", "auditoria/<uid>/dias").
 *                Leitura por coleção, tempo real pela publicação supabase_realtime
 *                e gravação com conferência de versão (ninguém sobrescreve
 *                alteração de outra pessoa sem ver).
 *   user       → a conta do Vitta Link (Supabase Auth). Gestor = Editor do
 *                painel; secretaria = Colaborador (regra: cma360_papel()).
 *   downloads  → baixa o arquivo no navegador.
 *   assets     → pasta privada cma360-arquivos do Storage.
 *   sample     → assistente de IA: ainda não ligado fora do Claude (null).
 *
 * Quem pode ler e gravar cada coleção NÃO é decidido aqui: são as regras do
 * banco (RLS cma360_pode + trigger cma360_docs_trava). Aqui só repassamos.
 */
(() => {
  "use strict";
  const cfg = window.CMA360_CONFIG || {};
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "cma360-sessao" },
  });
  const TABELA = "cma360_docs";

  let resolverAcesso;
  const acesso = new Promise((r) => { resolverAcesso = r; }); // { uid, papel }

  /* ------------------------------------------------------------------ util */
  const copia = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
  const limpo = (o) => { const c = copia(o || {}); if (c && typeof c === "object") delete c._id; return c; };
  const ehObjeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  function mesclar(base, patch) {
    const out = ehObjeto(base) ? { ...base } : {};
    for (const [k, v] of Object.entries(patch || {})) out[k] = ehObjeto(v) && ehObjeto(out[k]) ? mesclar(out[k], v) : v;
    return out;
  }
  const ALFA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  function novoId() { const b = crypto.getRandomValues(new Uint8Array(20)); return Array.from(b, (x) => ALFA[x % ALFA.length]).join(""); }
  function separar(caminho) {
    const p = String(caminho).split("/").filter(Boolean);
    if (p.length < 2 || p.length % 2) throw new Error("Caminho de documento inválido: " + caminho);
    return { colecao: p.slice(0, -1).join("/"), id: p[p.length - 1] };
  }
  function erro(e) {
    const msg = e?.message || String(e);
    const x = new Error(msg);
    x.code = e?.code === "42501" || /permission|permiss|row-level/i.test(msg) ? "invalid_argument"
      : e?.code === "PGRST116" ? "not_found" : e?.code === "429" ? "resource_exhausted" : (e?.code || "unknown");
    return x;
  }

  /* ---------------------------------------------------- cache por coleção */
  const colecoes = new Map(); // colecao -> { pronto: Promise, docs: Map(id -> {dados, versao}), ouvintes: Set }
  const ouvintesDoc = new Map(); // "colecao/id" -> Set(fn)

  async function lerColecao(colecao) {
    const docs = new Map();
    for (let de = 0; ; de += 1000) {
      const { data, error } = await sb.from(TABELA).select("id,dados,versao").eq("colecao", colecao).range(de, de + 999);
      if (error) throw erro(error);
      for (const r of data) docs.set(r.id, { dados: r.dados, versao: r.versao });
      if (data.length < 1000) break;
    }
    return docs;
  }
  function entrada(colecao) {
    let c = colecoes.get(colecao);
    if (!c) {
      c = { docs: new Map(), ouvintes: new Set(), carregada: false };
      c.pronto = lerColecao(colecao).then((docs) => { c.docs = docs; c.carregada = true; return c; });
      c.pronto.catch(() => colecoes.delete(colecao));
      colecoes.set(colecao, c);
    }
    return c;
  }
  function fotoDoc(id, linha) {
    return { id, exists: !!linha, data: () => (linha ? copia(linha.dados) : undefined) };
  }
  function fotoColecao(c) {
    const docs = [...c.docs.entries()].map(([id, l]) => fotoDoc(id, l));
    return { docs, size: docs.length, empty: !docs.length, forEach: (f) => docs.forEach(f) };
  }
  function avisar(colecao, id) {
    const c = colecoes.get(colecao);
    if (c && c.carregada) for (const f of c.ouvintes) { try { f(fotoColecao(c)); } catch (e) { console.error(e); } }
    const s = ouvintesDoc.get(colecao + "/" + id);
    if (s) { const l = c?.docs.get(id); for (const f of s) { try { f(fotoDoc(id, l)); } catch (e) { console.error(e); } } }
  }
  function guardar(colecao, id, linha) {
    const c = colecoes.get(colecao);
    if (c && c.carregada) { if (linha) c.docs.set(id, linha); else c.docs.delete(id); }
    avisar(colecao, id);
  }

  /* -------------------------------------------- tempo real (um canal só) */
  let canal = null;
  function ligarTempoReal() {
    if (canal) return;
    canal = sb.channel("cma360-docs-" + novoId().slice(0, 8))
      .on("postgres_changes", { event: "*", schema: "public", table: TABELA }, (p) => {
        if (p.eventType === "DELETE") { const o = p.old || {}; if (o.colecao) guardar(o.colecao, o.id, null); return; }
        const n = p.new; if (!n || !n.colecao) return;
        const atual = colecoes.get(n.colecao)?.docs.get(n.id);
        if (atual && atual.versao > n.versao) return; // chegou atrasado
        guardar(n.colecao, n.id, { dados: n.dados, versao: n.versao });
      })
      .subscribe();
  }

  /* --------------------------------------------------- gravação por doc */
  const filas = new Map(); // "colecao/id" -> Promise (uma gravação por vez em cada documento)
  function enfileirar(chave, fn) {
    const ant = filas.get(chave) || Promise.resolve();
    const prox = ant.catch(() => {}).then(fn);
    filas.set(chave, prox);
    prox.finally(() => { if (filas.get(chave) === prox) filas.delete(chave); }).catch(() => {});
    return prox;
  }
  async function lerLinha(colecao, id) {
    const { data, error } = await sb.from(TABELA).select("dados,versao").eq("colecao", colecao).eq("id", id).maybeSingle();
    if (error) throw erro(error);
    return data;
  }
  // monta = (linhaAtual|null) => dados novos; null em `monta` com linha inexistente = erro not_found
  async function gravarDoc(colecao, id, monta) {
    const { uid } = await acesso;
    return enfileirar(colecao + "/" + id, async () => {
      for (let tentativa = 0; tentativa < 4; tentativa++) {
        const atual = await lerLinha(colecao, id);
        const dados = monta(atual);
        let res;
        if (!atual) {
          res = await sb.from(TABELA).insert({ colecao, id, dados, versao: 1, atualizado_por: uid }).select("dados,versao").maybeSingle();
          if (res.error && res.error.code === "23505") continue; // outra pessoa criou agora: tenta de novo por cima
        } else {
          res = await sb.from(TABELA).update({ dados, versao: atual.versao + 1, atualizado_por: uid })
            .eq("colecao", colecao).eq("id", id).eq("versao", atual.versao).select("dados,versao").maybeSingle();
          if (!res.error && !res.data) continue; // versão mudou no meio: relê e aplica de novo
        }
        if (res.error) throw erro(res.error);
        guardar(colecao, id, { dados: res.data.dados, versao: res.data.versao });
        return;
      }
      throw Object.assign(new Error("O documento mudou várias vezes seguidas. Tente de novo."), { code: "resource_exhausted" });
    });
  }

  /* ------------------------------------------------ referências (API db) */
  function refColecao(colecao) {
    return {
      id: colecao.split("/").pop(),
      path: colecao,
      doc: (id) => refDoc(colecao + "/" + (id || novoId())),
      async get() { const c = await entrada(colecao).pronto; return fotoColecao(c); },
      onSnapshot(cb, onErr) {
        const c = entrada(colecao); let ativo = true;
        c.pronto.then(() => { if (!ativo) return; c.ouvintes.add(cb); cb(fotoColecao(c)); }, (e) => { if (ativo && onErr) onErr(erro(e)); });
        ligarTempoReal();
        return () => { ativo = false; c.ouvintes.delete(cb); };
      },
    };
  }
  function refDoc(caminho) {
    const { colecao, id } = separar(caminho);
    const chave = colecao + "/" + id;
    return {
      id, path: chave,
      collection: (sub) => refColecao(chave + "/" + sub),
      async get() { const l = await lerLinha(colecao, id); if (colecoes.get(colecao)?.carregada) guardar(colecao, id, l); return fotoDoc(id, l); },
      onSnapshot(cb, onErr) {
        let ativo = true; const s = ouvintesDoc.get(chave) || new Set(); ouvintesDoc.set(chave, s);
        lerLinha(colecao, id).then((l) => { if (!ativo) return; s.add(cb); cb(fotoDoc(id, l)); }, (e) => { if (ativo && onErr) onErr(erro(e)); });
        ligarTempoReal();
        return () => { ativo = false; s.delete(cb); };
      },
      set: (dados) => gravarDoc(colecao, id, () => limpo(dados)),
      update: (patch) => gravarDoc(colecao, id, (atual) => {
        if (!atual) throw Object.assign(new Error("Documento não existe."), { code: "not_found" });
        return mesclar(atual.dados, limpo(patch));
      }),
      async delete() { throw Object.assign(new Error("Apagar documentos não é permitido no CMA 360."), { code: "invalid_argument" }); },
    };
  }
  const db = { collection: (c) => refColecao(c), doc: (c) => refDoc(c) };

  /* ------------------------------------------------------------- user */
  function fazerUser(uid, papel) {
    return {
      id: async () => uid,
      canEdit: async () => papel === "gestor",
      can: async () => true, // gestor e secretaria gravam; o banco recusa o que não pode
      papel,
      async profiles(ids) {
        const lista = [...new Set((ids || []).filter((x) => /^[0-9a-f-]{36}$/i.test(String(x))))];
        if (!lista.length) return {};
        const { data, error } = await sb.rpc("cma360_nomes", { ids: lista });
        if (error) return {};
        return Object.fromEntries((data || []).map((r) => [r.id, { name: r.nome }]));
      },
    };
  }

  /* -------------------------------------------- downloads e arquivos */
  const downloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: "application/octet-stream" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename || "arquivo";
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    },
  };
  const PASTA = "cma360-arquivos";
  const assets = {
    async upload(arquivo) {
      const nome = String(arquivo.name || "arquivo").normalize("NFD").replace(/[^\w.-]+/g, "_").slice(-80);
      const caminho = `${new Date().toISOString().slice(0, 7)}/${novoId().slice(0, 12)}-${nome}`;
      const { error } = await sb.storage.from(PASTA).upload(caminho, arquivo, { upsert: false, contentType: arquivo.type || undefined });
      if (error) throw erro(error);
      return { id: caminho, url: "/_blob/" + caminho };
    },
  };
  // A página abre arquivos por "/_blob/<id>": aqui isso vira um link temporário do Storage.
  document.addEventListener("click", async (ev) => {
    const a = ev.target.closest && ev.target.closest('a[href^="/_blob/"]');
    if (!a) return;
    ev.preventDefault();
    const janela = window.open("", "_blank");
    const caminho = decodeURIComponent(a.getAttribute("href").slice("/_blob/".length));
    const { data, error } = await sb.storage.from(PASTA).createSignedUrl(caminho, 300);
    if (error || !data) { if (janela) janela.close(); alert("Não foi possível abrir o arquivo."); return; }
    if (janela) janela.location = data.signedUrl; else window.location = data.signedUrl;
  }, true);

  /* ------------------------------------------------ window.claude.use */
  window.claude = {
    async use(nome) {
      const { uid, papel } = await acesso;
      if (nome === "db") return db;
      if (nome === "user") return fazerUser(uid, papel);
      if (nome === "downloads") return downloads;
      if (nome === "assets") return assets;
      return null; // "sample" (IA) e demais: indisponíveis fora do Claude
    },
  };

  /* --------------------------------------------------- tela de entrada */
  const CSS = `
  #cmaEntrada{position:fixed;inset:0;z-index:200;background:var(--bg,#F6F3EC);display:grid;place-items:center;padding:16px;font-family:var(--f-body,system-ui)}
  #cmaEntrada .cx{background:var(--surface,#fff);border:1px solid var(--line,#DCD5C6);border-radius:12px;padding:22px;width:min(380px,100%);display:grid;gap:12px}
  #cmaEntrada h1{font:800 22px var(--f-display,system-ui);margin:0}
  #cmaEntrada p{margin:0;color:var(--muted,#5E6B68);font-size:14px}
  #cmaEntrada label{display:grid;gap:4px;font-size:13px;font-weight:600;color:var(--muted,#5E6B68)}
  #cmaEntrada .erro{color:var(--bad,#B42318);font-size:13.5px;min-height:1em}
  #cmaSair{position:fixed;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:60;font-size:12.5px;padding:4px 10px}`;
  function el(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; }
  let caixa = null;
  function tela(html) {
    if (!caixa) { document.head.appendChild(el(`<style>${CSS}</style>`)); caixa = el('<div id="cmaEntrada" role="dialog" aria-modal="true" aria-labelledby="cmaT"></div>'); document.body.appendChild(caixa); }
    caixa.innerHTML = `<div class="cx"><div><h1 id="cmaT">CMA 360</h1><p>Centro Médico Avelar</p></div>${html}</div>`;
    return caixa;
  }
  function fecharTela() { if (caixa) { caixa.remove(); caixa = null; } }

  function telaLogin(msg) {
    const c = tela(`<p>Entre com a mesma conta do sistema da clínica (Vitta Link).</p>
      <form id="cmaF" class="f" style="display:grid;gap:10px">
        <label>E-mail<input id="cmaE" type="email" autocomplete="username" required></label>
        <label>Senha<input id="cmaS" type="password" autocomplete="current-password" required></label>
        <div class="erro" id="cmaErr">${msg || ""}</div>
        <button class="pri" type="submit">Entrar</button>
      </form><p style="font-size:12.5px">Esqueceu a senha? Redefina pelo sistema da clínica.</p>`);
    c.querySelector("#cmaE").focus();
    c.querySelector("#cmaF").onsubmit = async (ev) => {
      ev.preventDefault();
      const b = c.querySelector("button"); b.disabled = true;
      const { error } = await sb.auth.signInWithPassword({ email: c.querySelector("#cmaE").value.trim(), password: c.querySelector("#cmaS").value });
      if (error) { b.disabled = false; c.querySelector("#cmaErr").textContent = /invalid/i.test(error.message) ? "E-mail ou senha incorretos." : "Não foi possível entrar. Tente de novo."; return; }
      conferir();
    };
  }
  function telaCodigo(factorId, msg) {
    const c = tela(`<p>Digite o código de 6 dígitos do seu aplicativo autenticador.</p>
      <form id="cmaF2" style="display:grid;gap:10px">
        <label>Código<input id="cmaC" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
        <div class="erro" id="cmaErr">${msg || ""}</div>
        <button class="pri" type="submit">Confirmar</button>
        <button type="button" id="cmaVolta">Usar outra conta</button>
      </form>`);
    c.querySelector("#cmaC").focus();
    c.querySelector("#cmaVolta").onclick = sair;
    c.querySelector("#cmaF2").onsubmit = async (ev) => {
      ev.preventDefault();
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: c.querySelector("#cmaC").value.trim() });
      if (error) { telaCodigo(factorId, "Código inválido ou vencido."); return; }
      conferir();
    };
  }
  function telaSemAcesso(texto) {
    const c = tela(`<p>${texto}</p><button type="button" id="cmaVolta">Sair</button>`);
    c.querySelector("#cmaVolta").onclick = sair;
  }
  async function sair() { try { await sb.auth.signOut(); } catch (e) {} location.reload(); }

  let liberado = false;
  async function conferir() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return telaLogin();
    const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
      const { data: f } = await sb.auth.mfa.listFactors();
      const totp = (f?.totp || []).find((x) => x.status === "verified");
      if (totp) return telaCodigo(totp.id);
    }
    const { data: papel, error } = await sb.rpc("cma360_papel");
    if (error) return telaSemAcesso("Não foi possível conferir suas permissões. Verifique a conexão e recarregue a página.");
    if (!papel) return telaSemAcesso("Sua conta não tem acesso ao CMA 360. O acesso é para gestor e secretaria. Se a clínica exige verificação em duas etapas, ative-a primeiro no sistema da clínica.");
    fecharTela();
    if (!liberado) {
      liberado = true;
      document.body.appendChild(el('<button id="cmaSair" type="button" class="sm">Sair</button>')).onclick = sair;
      resolverAcesso({ uid: session.user.id, papel });
    }
  }
  sb.auth.onAuthStateChange((evento) => { if (evento === "SIGNED_OUT" && liberado) location.reload(); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", conferir); else conferir();
})();
