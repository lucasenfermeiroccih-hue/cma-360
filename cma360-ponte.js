/*
 * Ponte do CMA 360 com o Supabase da clínica escolhida na entrada (config.js).
 *
 * A página do painel (index.html) nasceu como artifact do Claude e fala com
 * `window.claude.use("db" | "user" | "downloads" | "assets" | "sample")`.
 * Este arquivo entrega essas mesmas peças, só que em cima do banco dela:
 *
 *   db         → tabela public.cma360_docs (uma linha por documento; colecao =
 *                caminho da coleção, ex.: "atendimentos", "auditoria/<uid>/dias").
 *                Leitura por coleção, tempo real pela publicação supabase_realtime
 *                e gravação com conferência de versão (ninguém sobrescreve
 *                alteração de outra pessoa sem ver).
 *   user       → a conta do Vitta Link (Supabase Auth). Gestor = Editor do
 *                painel; os demais só entram se estiverem na lista
 *                cma360_acessos (regra: cma360_papel()).
 *   downloads  → baixa o arquivo no navegador.
 *   assets     → pasta privada cma360-arquivos do Storage.
 *   sample     → assistente de IA: ainda não ligado fora do Claude (null).
 *
 * Quem pode ler e gravar cada coleção NÃO é decidido aqui: são as regras do
 * banco (RLS cma360_pode + trigger cma360_docs_trava). Aqui só repassamos.
 */
(() => {
  "use strict";
  const CLINICAS = window.CMA360_CLINICAS || {}, SISTEMAS = window.CMA360_SISTEMAS || [];
  // Painel escolhido na entrada; vale para esta aba. ("1" = escolha guardada pela versão antiga, só do Avelar.)
  const porta = {
    ler() { try { const v = sessionStorage.getItem("cma-360-porta"); return v === "1" ? "avelar" : CLINICAS[v] ? v : ""; } catch (e) { return ""; } },
    marcar(v) { try { if (v) sessionStorage.setItem("cma-360-porta", v); else sessionStorage.removeItem("cma-360-porta"); } catch (e) {} },
  };
  // Atalhos do ícone do aplicativo (botão direito): /?abrir=<id de config.js>
  const atalho = SISTEMAS.find((x) => x.id === new URLSearchParams(location.search).get("abrir"));
  if (atalho?.url) location.replace(atalho.url); else if (atalho) { porta.marcar(atalho.painel); history.replaceState(null, "", "/"); }
  const cfg = window.CMA360_CLINICA = CLINICAS[porta.ler()] || CLINICAS.avelar;
  document.documentElement.dataset.clinica = cfg.id;
  // Cada painel tem banco e login próprios: trocar de clínica recarrega a página com a outra conexão.
  window.cma360Abrir = (id) => { if (CLINICAS[id]) { porta.marcar(id); location.reload(); } };
  // Aparência: a dos sistemas das clínicas é clara; o tema escuro é escolha da pessoa, guardada no navegador.
  try { document.documentElement.dataset.theme = localStorage.getItem("cma-360-tema") === "dark" ? "dark" : "light"; } catch (e) { document.documentElement.dataset.theme = "light"; }
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: cfg.sessao },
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
      const { data, error } = await sb.from(TABELA).select("id,dados,versao").eq("colecao", colecao).order("id").range(de, de + 999); // sem ordem fixa, páginas podem repetir ou pular registros
      if (error) throw erro(error);
      for (const r of data) docs.set(r.id, { dados: r.dados, versao: r.versao });
      if (data.length < 1000) break;
    }
    return docs;
  }
  function entrada(colecao) {
    let c = colecoes.get(colecao);
    if (!c) {
      c = { docs: new Map(), ouvintes: new Set(), carregada: false, durante: [] };
      c.pronto = lerColecao(colecao).then((docs) => {
        c.docs = docs; c.carregada = true;
        // mudanças que chegaram enquanto a coleção ainda carregava
        for (const [id, l] of c.durante) { if (!l) docs.delete(id); else if (!docs.has(id) || docs.get(id).versao < l.versao) docs.set(id, l); }
        c.durante = []; return c;
      });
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
  function avisarColecao(colecao) {
    const c = colecoes.get(colecao);
    if (c && c.carregada) for (const f of c.ouvintes) { try { f(fotoColecao(c)); } catch (e) { console.error(e); } }
  }
  function avisar(colecao, id, linha, soDoc) {
    if (!soDoc) avisarColecao(colecao);
    const s = ouvintesDoc.get(colecao + "/" + id);
    // a linha vem de quem chamou: documento avulso não tem a coleção na memória
    if (s) { for (const f of s) { try { f(fotoDoc(id, linha)); } catch (e) { console.error(e); } } }
  }
  function guardar(colecao, id, linha, soDoc) {
    const c = colecoes.get(colecao);
    if (c && c.carregada) { if (linha) c.docs.set(id, linha); else c.docs.delete(id); }
    else if (c) c.durante.push([id, linha]);
    avisar(colecao, id, linha, soDoc);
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
      .subscribe((estado) => {
        if (estado === "SUBSCRIBED") { if (caiu) { caiu = false; recuperar(); } }
        else if (estado === "CHANNEL_ERROR" || estado === "TIMED_OUT" || estado === "CLOSED") caiu = true;
      });
  }
  // Depois de queda de internet ou do computador dormir, busca só o que mudou nesse meio-tempo.
  let caiu = false, recuperando = false, desde = new Date().toISOString(), escondidoEm = 0;
  async function recuperar() {
    if (recuperando || !colecoes.size) return;
    recuperando = true;
    const mudaram = new Set(), inicio = new Date().toISOString(), corte = new Date(Date.parse(desde) - 120000).toISOString();
    try {
      for (let de = 0; ; de += 1000) {
        const { data, error } = await sb.from(TABELA).select("colecao,id,dados,versao").gt("atualizado_em", corte).order("colecao").order("id").range(de, de + 999);
        if (error) return; // tenta de novo na próxima volta
        for (const r of data) {
          const atual = colecoes.get(r.colecao)?.docs.get(r.id);
          if (!(atual && atual.versao >= r.versao)) { guardar(r.colecao, r.id, { dados: r.dados, versao: r.versao }, true); mudaram.add(r.colecao); }
        }
        if (data.length < 1000) break;
      }
      desde = inicio;
    } finally { recuperando = false; mudaram.forEach(avisarColecao); } // um aviso por coleção, não por registro
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { escondidoEm = Date.now(); return; }
    if (escondidoEm && Date.now() - escondidoEm > 300000) recuperar();
  });

  /* --------------------------------------------------- gravação por doc */
  const filas = new Map(); // "colecao/id" -> Promise (uma gravação por vez em cada documento)
  function enfileirar(chave, fn) {
    const ant = filas.get(chave) || Promise.resolve();
    const prox = ant.catch(() => {}).then(fn);
    filas.set(chave, prox);
    prox.finally(() => { if (filas.get(chave) === prox) filas.delete(chave); }).catch(() => {});
    return prox;
  }
  // Trava única do modo demonstração: nenhum caminho de gravação passa por aqui com ele ligado.
  function naoNaDemonstracao() { if (window.cma360Demo) throw Object.assign(new Error("Modo demonstração: nada foi gravado."), { code: "demo" }); }
  async function lerLinha(colecao, id) {
    const { data, error } = await sb.from(TABELA).select("dados,versao").eq("colecao", colecao).eq("id", id).maybeSingle();
    if (error) throw erro(error);
    return data;
  }
  // monta = (linhaAtual|null) => dados novos; null em `monta` com linha inexistente = erro not_found
  async function gravarDoc(colecao, id, monta) {
    const { uid } = await acesso;
    naoNaDemonstracao();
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
      naoNaDemonstracao();
      const nome = String(arquivo.name || "arquivo").normalize("NFD").replace(/[^\w.-]+/g, "_").slice(-80);
      const caminho = `${new Date().toISOString().slice(0, 7)}/${novoId().slice(0, 12)}-${nome}`;
      const { error } = await sb.storage.from(PASTA).upload(caminho, arquivo, { upsert: false, contentType: arquivo.type || undefined });
      if (error) throw erro(error);
      return { id: caminho, url: "/_blob/" + caminho };
    },
    async links(ids) { // miniaturas: links temporários de uma hora
      if (!ids.length) return {};
      const { data } = await sb.storage.from(PASTA).createSignedUrls(ids, 3600);
      return Object.fromEntries((data || []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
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

  /* ------------------- sistema da clínica: conversas e funis de verdade */
  // Nada é copiado para o painel: cada chamada vai com a conta da própria pessoa, e o banco e as
  // funções do sistema decidem o que ela pode ver e fazer (as mesmas regras de lá).
  const dado = ({ data, error }) => { if (error) throw erro(error); return data; };
  const vitta = {
    sistema: cfg.sistema,
    conversas: async ({ filtro, busca, limite, conversa } = {}) => dado(await sb.rpc("cma360_conversas", { p_filtro: filtro || "todas", p_busca: busca || "", p_limite: limite || 60, p_conversa: conversa || null })),
    async caixa(acao, corpo) {
      if (!["historico", "agendadas"].includes(acao)) naoNaDemonstracao();
      const { data, error } = await sb.functions.invoke("ia-caixa", { body: { acao, ...corpo } });
      if (error) {
        let texto = ""; const resp = error.context;
        try { texto = (await resp.json()).erro || ""; } catch (e) {}
        throw Object.assign(new Error(texto || "O sistema da clínica não respondeu. Tente de novo."), { code: resp && resp.status === 403 ? "permission_denied" : "" });
      }
      if (data && data.erro) throw new Error(data.erro);
      return data;
    },
    async apoio() {
      const { uid } = await acesso;
      const ler = async (q) => { const r = await q; return r.error ? [] : r.data || []; };
      const pode = async (chave) => { const r = await sb.rpc("crm_pode", { uid, chave }); return r.data === true; };
      const [departamentos, atendentes, rapidas, config, funis, etapas, tags, motivos, mover, contatos] = await Promise.all([
        ler(sb.from("crm_departamentos").select("id,nome,cor,ativo").order("nome")), ler(sb.rpc("caixa_atendentes_lista")), ler(sb.from("caixa_mensagens_rapidas").select("id,atalho,texto").order("atalho")),
        ler(sb.from("caixa_config").select("assinatura_obrigatoria").limit(1)), ler(sb.from("crm_funis").select("id,nome,cor,tipo,ordem,ativo").eq("ativo", true).order("ordem")), ler(sb.from("crm_etapas").select("id,funil_id,nome,cor,ordem,chave").order("ordem")),
        ler(sb.from("crm_tags").select("id,nome,cor")), ler(sb.from("crm_motivos_perda").select("id,nome,ativo,justificativa_obrigatoria").order("nome")), pode("crm_funis_editar"), pode("crm_contatos_editar")]);
      return { departamentos: departamentos.filter((d) => d.ativo !== false), atendentes, rapidas, assinaturaObrigatoria: !!config[0]?.assinatura_obrigatoria, funis, etapas, tags, motivos: motivos.filter((m) => m.ativo !== false), pode: { mover, contatos } };
    },
    resumo: async (funil) => dado(await sb.rpc("crm_resumo_funil", { p_funil: funil })) || [],
    async negocios({ etapa, funil, busca, fechados, de = 0, quantos = 25 }) {
      let q = sb.from("crm_negocios").select(NEGOCIO.replace("CONTATO", busca ? "crm_contatos!inner" : "crm_contatos"));
      if (etapa) q = q.eq("etapa_id", etapa); if (funil) q = q.eq("funil_id", funil);
      q = fechados ? q.in("status", ["ganho", "perdido"]).gte("fechado_em", new Date(Date.now() - 7 * 864e5).toISOString()) : q.eq("status", "aberto");
      if (busca) { const d = busca.replace(/\D/g, ""); q = d.length >= 4 && !/[a-z]/i.test(busca) ? q.ilike("contato.telefone", `%${d}%`) : q.ilike("contato.nome", `%${busca}%`); }
      return dado(await q.order(fechados ? "fechado_em" : "posicao", { ascending: false }).range(de, de + quantos - 1)) || [];
    },
    async mudarNegocio(id, patch) { naoNaDemonstracao(); const r = dado(await sb.from("crm_negocios").update(patch).eq("id", id).select("id")); if (!r || !r.length) throw Object.assign(new Error("Sua conta não pode alterar este funil."), { code: "permission_denied" }); },
    async ficha({ contato, paciente, telefone }) {
      let c = null; const campos = "id,nome,telefone,email,paciente_id,origem,observacoes,criado_em,tags:crm_contato_tags(tag_id)";
      if (contato) c = dado(await sb.from("crm_contatos").select(campos).eq("id", contato).maybeSingle());
      else if (telefone) { let d = telefone.replace(/\D/g, ""); if (/^55\d{10,11}$/.test(d)) d = d.slice(2); c = (dado(await sb.from("crm_contatos").select(campos).eq("telefone", d).limit(1)) || [])[0] || null; }
      const pac = paciente || c?.paciente_id, vazio = { data: [] };
      const [negocios, atividades, consultas] = await Promise.all([
        c ? sb.from("crm_negocios").select("id,titulo,valor,status,funil_id,etapa_id,entrou_na_etapa_em,criado_em").eq("contato_id", c.id).order("criado_em", { ascending: false }).limit(8) : vazio,
        c ? sb.from("crm_atividades").select("id,tipo,texto,vence_em,concluida,criado_em").eq("contato_id", c.id).order("criado_em", { ascending: false }).limit(12) : vazio,
        pac ? sb.from("agendamentos").select("id,inicio,status,profissional:profissionais(nome)").eq("paciente_id", pac).order("inicio", { ascending: false }).limit(6) : vazio]);
      return { contato: c, negocios: negocios.data || [], atividades: atividades.data || [], consultas: consultas.data || [] };
    },
    async anotar({ contato, negocio, tipo, texto, vence }) { const { uid } = await acesso; naoNaDemonstracao(); dado(await sb.from("crm_atividades").insert({ contato_id: contato, negocio_id: negocio || null, tipo, texto, vence_em: vence || null, autor: uid })); },
    async concluir(id, sim) { naoNaDemonstracao(); dado(await sb.from("crm_atividades").update({ concluida: sim }).eq("id", id)); },
    async tag(contato, tag, por) { naoNaDemonstracao(); dado(await (por ? sb.from("crm_contato_tags").insert({ contato_id: contato, tag_id: tag }) : sb.from("crm_contato_tags").delete().eq("contato_id", contato).eq("tag_id", tag))); },
    async anexar(arquivo) {
      naoNaDemonstracao();
      if (arquivo.size > 100 * 1048576) throw new Error("O arquivo passa de 100 MB.");
      const ext = (String(arquivo.name).match(/\.([a-z0-9]{1,6})$/i) || [, "bin"])[1].toLowerCase(), path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
      dado(await sb.storage.from("caixa-anexos").upload(path, arquivo, { upsert: false, contentType: arquivo.type || undefined }));
      return { path, nome: arquivo.name, mime: arquivo.type || "application/octet-stream" };
    },
  };
  const NEGOCIO = "id,titulo,valor,status,origem,funil_id,etapa_id,contato_id,entrou_na_etapa_em,fechado_em,criado_em,contato:CONTATO(id,nome,telefone,email,paciente_id,origem,tags:crm_contato_tags(tag_id))";

  /* ------------------------------------------------ window.claude.use */
  window.claude = {
    async use(nome) {
      const { uid, papel } = await acesso;
      if (nome === "db") return db;
      if (nome === "user") return fazerUser(uid, papel);
      if (nome === "downloads") return downloads;
      if (nome === "assets") return assets;
      if (nome === "vitta") return vitta;
      return null; // "sample" (IA) e demais: indisponíveis fora do Claude
    },
  };

  /* ------------------------------------- entrada: escolha do sistema e login */
  // Cada clínica tem o próprio banco e o próprio login. A primeira tela só escolhe a porta.
  function el(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; }
  let caixa = null;
  function cobrir(html, rotulo) {
    if (!caixa) { caixa = el('<div id="cmaEntrada" role="dialog" aria-modal="true"></div>'); document.body.appendChild(caixa); const app = document.getElementById("app"); if (app) app.inert = true; }
    caixa.setAttribute("aria-label", rotulo); caixa.innerHTML = html;
    return caixa;
  }
  function tela(html) {
    return cobrir(`<div class="cx"><div class="cab"><img src="${cfg.id === "avelar" ? "/marca/cma360.svg" : cfg.marca}" alt=""><h1>CMA 360</h1><p>Gestão · ${cfg.nome}</p></div>${html}</div>`, "Entrar no CMA 360");
  }
  function fecharTela() { if (caixa) { caixa.remove(); caixa = null; const app = document.getElementById("app"); if (app) app.inert = false; } }
  // Aplicativo no computador: o navegador instala esta página com ícone e janela próprios (manifest.webmanifest).
  let convite = null; window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); convite = e; });
  window.addEventListener("appinstalled", () => { convite = null; const b = document.querySelector("#cmaEntrada .instala"); if (b) b.textContent = "Instalado. Abra pelo ícone “Meus sistemas”."; });
  const noAplicativo = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  async function instalar(ev) {
    if (convite) { const c = convite; convite = null; c.prompt(); return; }
    ev.currentTarget.replaceWith(el('<div class="instala-como"><b>Para instalar no computador</b><p><b>Chrome:</b> menu de três pontos (⋮) → Transmitir, salvar e compartilhar → Instalar página como app.</p><p><b>Safari:</b> menu Arquivo → Adicionar ao Dock.</p></div>'));
  }
  function telaEscolha() {
    const botao = (x) => { const dentro = `<img src="${x.icone}" alt=""><b>${x.nome}</b><span>${x.texto}</span><em>Entrar</em>`, cor = `style="--c:${x.cor}"`;
      return x.painel ? `<button type="button" class="porta" ${cor} data-painel="${x.painel}">${dentro}</button>` : `<a class="porta" ${cor} href="${x.url}">${dentro}</a>`; };
    const grupos = [...new Set(SISTEMAS.map((x) => x.grupo))];
    const c = cobrir(`<div class="esc"><h1>Onde você quer entrar?</h1><p>Toque no ícone. Cada clínica pede o login dela.</p>${grupos.map((g) => `<h2>${g}</h2><div class="portas">${SISTEMAS.filter((x) => x.grupo === g).map(botao).join("")}</div>`).join("")}</div>`, "Escolha o sistema");
    if (!noAplicativo()) { const b = el('<button type="button" class="instala">Instalar como aplicativo neste computador</button>'); b.onclick = instalar; c.querySelector(".esc").appendChild(b); }
    else c.querySelector(".esc").appendChild(el('<p class="volta-app">Para voltar a esta tela, clique no × no alto da janela.</p>'));
    c.querySelectorAll("[data-painel]").forEach((b) => { b.onclick = () => { const id = b.dataset.painel; if (id !== cfg.id) return window.cma360Abrir(id); porta.marcar(id); conferir(); }; });
  }

  function telaLogin(msg) {
    const c = tela(`<form id="cmaF">
        <label>E-mail<input id="cmaE" type="email" autocomplete="username" placeholder="voce@email.com" required></label>
        <label>Senha<input id="cmaS" type="password" autocomplete="current-password" required></label>
        <div class="erro" id="cmaErr" role="alert"></div>
        <button class="pri" type="submit">Entrar</button>
      </form>
      <p>Use o mesmo e-mail e senha do sistema: ${cfg.nome}.</p>
      <div class="liga"><button type="button" id="cmaTroca">← Trocar de sistema</button>${cfg.sistema ? `<a href="${cfg.sistema}/esqueci-a-senha" target="_blank" rel="noopener">Esqueci a senha</a>` : ""}</div>`);
    c.querySelector("#cmaErr").textContent = msg || "";
    c.querySelector("#cmaE").focus();
    c.querySelector("#cmaTroca").onclick = () => { porta.marcar(""); telaEscolha(); };
    c.querySelector("#cmaF").onsubmit = async (ev) => {
      ev.preventDefault();
      const b = c.querySelector("button[type=submit]"), volta = (t) => { b.disabled = false; b.textContent = "Entrar"; c.querySelector("#cmaErr").textContent = t; };
      b.disabled = true; b.textContent = "Entrando…"; c.querySelector("#cmaErr").textContent = "";
      try {
        const { error } = await sb.auth.signInWithPassword({ email: c.querySelector("#cmaE").value.trim(), password: c.querySelector("#cmaS").value });
        if (error) return volta(/invalid/i.test(error.message) ? "E-mail ou senha incorretos." : /not confirmed/i.test(error.message) ? "Confirme o e-mail da conta antes de entrar." : "Não foi possível entrar. Verifique a internet e tente de novo.");
        await conferir();
      } catch (e) { volta("Não foi possível entrar. Verifique a internet e tente de novo."); }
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
    const c = tela(`<p>${texto}</p><button type="button" class="pri" id="cmaDeNovo">Tentar de novo</button><button type="button" id="cmaVolta">Usar outra conta</button>`);
    c.querySelector("#cmaDeNovo").onclick = () => location.reload();
    c.querySelector("#cmaVolta").onclick = sair;
  }
  // scope local: sair daqui não derruba a pessoa nos outros aparelhos
  async function sair() { porta.marcar(""); try { await sb.auth.signOut({ scope: "local" }); } catch (e) {} location.reload(); }
  window.cma360Sair = sair;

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
    if (!papel) return telaSemAcesso("Sua conta não tem acesso à gestão desta clínica. O acesso é para gestores e para pessoas liberadas pela gestão. Se a clínica exige verificação em duas etapas, ative-a primeiro no sistema da clínica.");
    fecharTela();
    if (!liberado) {
      liberado = true;
      resolverAcesso({ uid: session.user.id, papel });
    }
  }
  function comecar() { if (porta.ler() || !SISTEMAS.length) conferir(); else telaEscolha(); }
  sb.auth.onAuthStateChange((evento) => { if (evento === "SIGNED_OUT" && liberado) location.reload(); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", comecar); else comecar();
})();
