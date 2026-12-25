/* CMA 360 — Conversas (WhatsApp) e Funis de atendimento.
   Mostra as conversas e os funis que já existem no sistema da clínica, ao vivo e com a conta da pessoa:
   nada é copiado para o painel. A ligação com o banco está em cma360-ponte.js (window.claude.use("vitta")). */
(window.CMA360_MODULOS ||= []).push((K) => {
"use strict";
const { S, MK, VIEWS, MK_FILTROS, $, esc, toast, brl, int, fmtD, abrir, abrirForm, dlg, render, irPara, bannerMk, erroMsg, MKS, CL, el: criar } = K;

/* ===== Peças comuns ===== */
const I = (d, t = 18) => `<svg viewBox="0 0 24 24" width="${t}" height="${t}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  busca: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', nova: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M12.5 9v6M9.5 12h6"/>', recarrega: '<path d="M20 11a8 8 0 1 0-2.3 6.2M20 5v6h-6"/>',
  volta: '<path d="M15 5l-7 7 7 7"/>', mais: '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>', ficha: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.5 4-6 8-6s7 1.5 8 6"/>',
  clipe: '<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.3 8.3a1.7 1.7 0 0 1-2.4-2.4L14.5 7"/>', raio: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>', relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  envia: '<path d="M4 12 20 4l-5 16-3.5-6.5z"/>', robo: '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 8V4M9 13h.01M15 13h.01"/>', nota: '<path d="M5 4h14v11l-5 5H5z"/><path d="M14 20v-5h5"/>', arquivo: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  alerta: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17h.01"/>', conversa: '<path d="M21 12a8 8 0 0 1-11.6 7.100L4 20l1-4.6A8 8 0 1 1 21 12z"/>', fora: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>', ok: '<path d="m5 13 4 4L19 7"/>',
};
const min = (iso) => iso ? Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000)) : 0;
const dur = (m) => m < 60 ? `${Math.max(1, m)} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`;
const hora = (iso) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const diaCurto = (iso) => { if (!iso) return ""; const d = new Date(iso), h = new Date(); return d.toDateString() === h.toDateString() ? hora(iso) : new Date(h - 864e5).toDateString() === d.toDateString() ? "ontem" : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }); };
const diaLongo = (iso) => { const d = new Date(iso), h = new Date(); return d.toDateString() === h.toDateString() ? "Hoje" : new Date(h - 864e5).toDateString() === d.toDateString() ? "Ontem" : d.toLocaleDateString("pt-BR", { day: "numeric", month: "long", ...(d.getFullYear() === h.getFullYear() ? {} : { year: "numeric" }) }); };
function fone(t) { let d = String(t || "").replace(/\D/g, ""); if (/^55\d{10,11}$/.test(d)) d = d.slice(2); return /^\d{10,11}$/.test(d) ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : t || ""; }
const nomeC = (c) => c.nome || (c.canal === "whatsapp" ? fone(c.telefone) : "") || "Sem nome";
const letras = (n) => { const p = String(n).replace(/[^\p{L} ]/gu, "").trim().split(/\s+/).filter(Boolean); return p.length ? (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase() : "#"; };
const corOk = (c) => /^#[0-9a-f]{3,8}$/i.test(c || "") ? c : "var(--muted)";
const urlOk = (u) => /^(https:|blob:|data:image\/)/i.test(u || "") ? u : "";
const linkSis = (caminho) => CL.sistema ? CL.sistema + caminho : "";
/* negrito e links do jeito do WhatsApp, sempre depois de escapar o texto */
const rico = (t) => esc(t).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`).replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s.,;:!?)])/g, "$1<b>$2</b>");
const msgErro = (e) => e?.code === "permission_denied" || e?.code === "invalid_argument" ? (e.message && !/row-level|permission/i.test(e.message) ? e.message : "Sua conta não tem permissão para isso nesta clínica.") : (e?.message || erroMsg(e));
const FILTRO_ANTIGO = { mk_atd: "mkresp", mk_crm: "mkcamp mkcanal mkserv prof mkresp" }; MK_FILTROS.mk_atd = MK_FILTROS.mk_crm = ""; // os filtros do topo só valem nas abas de marketing
const trocarAba = (tab, chave, k, principal) => { S[chave] = k; MK_FILTROS[tab] = k === principal ? "" : FILTRO_ANTIGO[tab]; render(); };

/* ===== Fonte: sistema da clínica ou demonstração ===== */
let real = null;
async function fonte() { if (S.mkDemo) return (demo ||= criarDemo()); return (real ||= await window.claude.use("vitta")); }
let apoio = null, apoioDe = null;
async function pegarApoio(f) { if (apoioDe !== f) { apoio = await f.apoio(); apoioDe = f; } return apoio; }
/* Área "viva": continua na tela quando o painel redesenha (senão o texto digitado sumiria). */
function areaViva(tab, raiz, chave) { return (v) => { const r = raiz(); return !!(r && r.parentNode && v.contains(r) && r.dataset.chave === chave()); }; }
const abasHTML = (id, lista, on) => `<div class="seg" id="${id}" role="group">${lista.map(([k, t]) => `<button type="button" data-k="${k}" aria-pressed="${k === on}">${t}</button>`).join("")}</div>`;

/* ==========================================================================
   CONVERSAS
   ========================================================================== */
const ABAS = [["aguardando", "Esperando", "O paciente escreveu e a equipe ainda não respondeu"], ["minhas", "Minhas", "Conversas que você assumiu"], ["abertas", "Com a equipe", "Todas as que saíram da IA"], ["ia", "Com a IA", "O agente está respondendo"],
  ["nao_lidas", "Não lidas", "Com mensagem nova para você"], ["todas", "Todas", "Todas as conversas"], ["finalizadas", "Encerradas", "Atendimento finalizado"], ["ocultas", "Ocultas", "Escondidas da lista"]];
const C = { filtro: "todas", busca: "", limite: 60, lista: [], cont: null, eu: null, sel: null, atual: null, msgs: [], aviso: "", lendo: false, erroConv: "", erro: "", interno: false, rasc: {}, anexos: [], assinar: true, ocupado: false, fichaAberta: null, ficha: null, visto: "", pedido: 0 };
let raizC = null, relogioC = null;

function situacao(c) {
  if (c.finalizada_em) return ["fim", "Encerrada"];
  const espera = c.ultima_papel === "paciente" ? min(c.ultima_em || c.atualizado_em) : 0, tom = espera >= 30 ? "urgente" : "espera", quem = (c.assumida_nome || "").split(" ")[0];
  if (c.com_humano) return espera ? [tom, `${quem ? "Esperando " + quem : "Esperando a equipe"} há ${dur(espera)}`] : [quem ? "equipe" : "espera", quem ? "Com " + (quem === "Você" ? "você" : quem) : "Na fila da equipe"];
  if (c.ia_desligada) return espera ? [tom, `IA desligada · esperando há ${dur(espera)}`] : ["fim", "IA desligada"];
  return espera >= 10 ? [tom, `Sem resposta há ${dur(espera)}`] : ["ia", "IA atendendo"];
}
const avatar = (c) => `<span class="cv-av" style="--c:${corOk(c.departamento_cor)}">${urlOk(c.foto_url) ? `<img src="${esc(c.foto_url)}" alt="" loading="lazy" onerror="this.remove()">` : ""}${esc(letras(nomeC(c)))}${c.canal !== "whatsapp" ? `<i title="${esc(c.canal)}">${{ instagram: "IG", messenger: "FB", app: "App" }[c.canal] || ""}</i>` : ""}</span>`;

VIEWS.mk_atd = (v) => {
  const aba = S.atdAba || "conversas";
  const topo = `<div class="cv-topo"><h1>Conversas</h1>${abasHTML("atdAbas", [["conversas", "WhatsApp"], ["tarefas", "Tarefas e modelos"]], aba)}</div>`;
  const ligar = () => { $("atdAbas").onclick = (e) => { const b = e.target.closest("[data-k]"); if (b && b.dataset.k !== aba) trocarAba("mk_atd", "atdAba", b.dataset.k, "conversas"); }; };
  if (aba !== "conversas") { K.atendimentoAntigo(v, topo); ligar(); return; }
  v.innerHTML = topo + bannerMk(); ligar();
  const chave = S.mkDemo ? "demo" : "real";
  if (!raizC || raizC.dataset.chave !== chave) { Object.assign(C, { lista: [], cont: null, eu: null, sel: null, atual: null, msgs: [], ficha: null, erro: "", limite: 60, anexos: [], rasc: {} }); raizC = criar('<div class="cv"><aside class="cv-lista"></aside><section class="cv-conv"></section><aside class="cv-ficha"></aside></div>'); raizC.dataset.chave = chave; montarLista(); }
  v.appendChild(raizC); desenharLista(); desenharConversa(); desenharFicha(); carregarLista();
  clearInterval(relogioC); relogioC = setInterval(() => { if (!raizC.isConnected) { clearInterval(relogioC); return; } if (!document.hidden) carregarLista(true); }, 20000);
  if (C.abrir) { const a = C.abrir; C.abrir = null; abrirPorContato(a); }
};
VIEWS.mk_atd.vivo = areaViva("mk_atd", () => raizC, () => S.mkDemo ? "demo" : "real");
document.addEventListener("visibilitychange", () => { if (!document.hidden && raizC?.isConnected) carregarLista(true); });

function montarLista() {
  const L = raizC.querySelector(".cv-lista");
  L.innerHTML = `<div class="cv-lt"><label class="cv-busca">${I(IC.busca, 16)}<input type="search" placeholder="Buscar nome ou telefone" aria-label="Buscar nome ou telefone"></label><button type="button" class="bt-ico" data-a="nova" title="Nova conversa por número" aria-label="Nova conversa por número">${I(IC.nova)}</button></div>
    <div class="cv-abas" role="group" aria-label="Situação das conversas"></div><div class="cv-itens" tabindex="-1"></div>`;
  let t; L.querySelector("input").oninput = (e) => { C.busca = e.target.value; clearTimeout(t); t = setTimeout(() => { C.limite = 60; carregarLista(); }, 350); };
  L.onclick = (e) => {
    const f = e.target.closest("[data-f]"), c = e.target.closest("[data-c]"), a = e.target.closest("[data-a]");
    if (f) { C.filtro = f.dataset.f; C.limite = 60; C.lista = []; C.carregando = true; desenharLista(); L.querySelector(".cv-itens").scrollTop = 0; carregarLista(); }
    else if (c) selecionar(c.dataset.c); else if (a?.dataset.a === "mais") { C.limite += 60; carregarLista(); } else if (a?.dataset.a === "nova") novaConversa(); else if (a?.dataset.a === "de-novo") carregarLista();
  };
}
async function carregarLista(silencioso) {
  const n = ++C.pedido; if (!C.lista.length && !silencioso) { C.carregando = true; desenharLista(); }
  try {
    const f = await fonte(); if (!f) throw new Error("A ligação com o sistema da clínica não está disponível.");
    const [r] = await Promise.all([f.conversas({ filtro: C.filtro, busca: C.busca, limite: C.limite }), pegarApoio(f)]);
    if (n !== C.pedido) return; Object.assign(C, { lista: r.lista || [], cont: r.contagens, eu: r.eu, erro: "", carregando: false });
    if (C.sel) {
      const antes = C.atual; let nova = C.lista.find((x) => x.conversa_id === C.sel);
      if (!nova) nova = (await f.conversas({ conversa: C.sel, limite: 1 })).lista?.[0];
      if (nova && n === C.pedido) { C.atual = nova; if (!antes || JSON.stringify(antes) !== JSON.stringify(nova)) desenharCabeca(); if (!C.lendo && C.visto !== marca(nova)) lerMensagens(); }
    }
  } catch (e) { if (n !== C.pedido) return; C.erro = msgErro(e); C.carregando = false; }
  desenharLista(); if (!C.sel && raizC?.isConnected) desenharConversa();
}
const marca = (c) => (c.ultima_em || "") + (c.ultima_papel || "");
function desenharLista() {
  if (!raizC) return; const L = raizC.querySelector(".cv-lista"), ct = C.cont;
  L.querySelector(".cv-abas").innerHTML = ABAS.filter(([k]) => k !== "ocultas" || ct?.ocultas || C.filtro === k).map(([k, t, d]) => { const q = ct ? ct[k] : null; return `<button type="button" data-f="${k}" aria-pressed="${C.filtro === k}" title="${d}"${k === "aguardando" && q ? ' class="al"' : ""}>${t}${q === null || q === undefined ? "" : ` <b>${q > 999 ? "999+" : q}</b>`}</button>`; }).join("");
  const itens = L.querySelector(".cv-itens"), topo = itens.scrollTop;
  itens.innerHTML = C.erro ? `<div class="cv-vazio">${I(IC.alerta, 26)}<p>${esc(C.erro)}</p><button type="button" class="sm" data-a="de-novo">Tentar de novo</button></div>`
    : C.carregando ? Array.from({ length: 7 }, () => '<div class="cv-osso"><i></i><span></span></div>').join("")
    : !C.lista.length ? `<div class="cv-vazio">${I(IC.ok, 26)}<p>${C.eu && !C.eu.ve ? "Sua conta não tem acesso às conversas desta clínica." : C.busca ? `Nada encontrado para “${esc(C.busca)}”.` : C.filtro === "aguardando" ? "Ninguém esperando a equipe." : C.filtro === "minhas" ? "Você não assumiu nenhuma conversa." : "Nenhuma conversa aqui."}</p></div>`
    : C.lista.map((c) => { const [tom, rot] = situacao(c); return `<button type="button" class="cv-item t-${tom}${c.nao_lida ? " nova" : ""}" data-c="${esc(c.conversa_id)}"${c.conversa_id === C.sel ? ' aria-current="true"' : ""}>${avatar(c)}<span class="cv-tx"><span class="l1"><b>${esc(nomeC(c))}</b><time>${diaCurto(c.ultima_em || c.atualizado_em)}</time></span>
      <span class="l2">${c.ultima_papel === "equipe" ? "Equipe: " : c.ultima_papel && c.ultima_papel !== "paciente" ? "IA: " : ""}${esc((c.ultima_texto || "").replace(/\s+/g, " "))}</span><span class="l3"><em>${esc(rot)}</em>${c.departamento ? `<small><i style="background:${corOk(c.departamento_cor)}"></i>${esc(c.departamento)}</small>` : ""}</span></span></button>`; }).join("")
      + (C.lista.length >= C.limite ? '<button type="button" class="cv-mais" data-a="mais">Mostrar mais conversas</button>' : "");
  itens.scrollTop = topo;
}

/* ---------- conversa aberta ---------- */
function selecionar(id, dados) {
  if (id !== C.sel) C.anexos = [];
  Object.assign(C, { sel: id, atual: id ? dados || C.lista.find((x) => x.conversa_id === id) || null : null, msgs: [], aviso: "", erroConv: "", interno: false, ficha: null, visto: "" });
  raizC.classList.toggle("aberta", !!id); desenharLista(); desenharConversa(); desenharFicha();
  if (id) { lerMensagens(); lerFicha(); }
}
async function lerMensagens() {
  const id = C.sel, c = C.atual; if (!id || !c) return;
  if (C.eu && !C.eu.atende) { C.erroConv = "perfil"; desenharMensagens(); return; }
  C.lendo = true; C.visto = marca(c); if (!C.msgs.length) desenharMensagens();
  try {
    const f = await fonte(), [h, ag] = await Promise.all([f.caixa("historico", { conversaId: id }), f.caixa("agendadas", { conversaId: id }).catch(() => null)]);
    if (id !== C.sel) return; Object.assign(C, { msgs: h.mensagens || [], aviso: h.aviso || "", agendadas: ag?.agendadas || [], erroConv: "" });
    const x = C.lista.find((y) => y.conversa_id === id); if (x?.nao_lida) { x.nao_lida = false; if (C.cont?.nao_lidas) C.cont.nao_lidas--; desenharLista(); }
  } catch (e) { if (id === C.sel) C.erroConv = msgErro(e); }
  finally { if (id === C.sel) { C.lendo = false; desenharMensagens(); } }
}
function desenharConversa() {
  const P = raizC.querySelector(".cv-conv"), c = C.atual;
  if (!c) {
    const n = C.cont?.aguardando || 0;
    P.innerHTML = `<div class="cv-vazio g">${I(IC.conversa, 40)}<h2>${n ? (n === 1 ? "1 paciente esperando a equipe" : n + " pacientes esperando a equipe") : "Escolha uma conversa"}</h2><p>${n ? "Comece por quem espera há mais tempo. A faixa vermelha marca mais de 30 minutos sem resposta." : "Aqui aparecem as mensagens reais do WhatsApp da clínica. O que você responder sai pelo número da clínica."}</p>${n && C.filtro !== "aguardando" ? '<button type="button" class="pri" id="cvVer">Ver quem está esperando</button>' : ""}</div>`;
    const b = P.querySelector("#cvVer"); if (b) b.onclick = () => raizC.querySelector('[data-f="aguardando"]').click(); return;
  }
  P.innerHTML = '<header class="cv-cab"></header><div class="cv-msgs" tabindex="0" aria-label="Mensagens"></div><div class="cv-esc"></div>';
  desenharCabeca(); desenharMensagens(); desenharEscrita();
  const m = P.querySelector(".cv-msgs"); m.onclick = (e) => { const r = e.target.closest("[data-reenviar]"), a = e.target.closest("[data-canc]"); if (r) agir("reenviar_crm", { mensagemId: r.dataset.reenviar }, "Mensagem reenviada"); if (a) agir("cancelar_agendada", { id: a.dataset.canc }, "Envio cancelado"); };
}
function desenharCabeca() {
  const H = raizC.querySelector(".cv-cab"), c = C.atual; if (!H || !c) return; const [tom, rot] = situacao(c), at = C.eu?.atende;
  H.innerHTML = `<button type="button" class="bt-ico so-cel" data-a="volta" aria-label="Voltar para a lista">${I(IC.volta)}</button>${avatar(c)}<div class="cv-quem"><b>${esc(nomeC(c))}</b><span><em class="t-${tom}">${esc(rot)}</em><i>${esc(c.canal === "whatsapp" || c.canal === "app" ? fone(c.telefone) : c.canal)}</i></span></div>
    <div class="cv-acoes">${!at ? "" : c.finalizada_em ? '<button type="button" class="sm" data-a="reabrir">Reabrir</button>' : `${!c.com_humano || !c.assumida_por ? '<button type="button" class="sm pri" data-a="assumir">Assumir</button>' : ""}<button type="button" class="sm so-pc" data-a="finalizar">Finalizar</button>`}
    <button type="button" class="bt-ico" data-a="ficha" aria-label="Ficha do contato" title="Ficha do contato">${I(IC.ficha)}</button>${at ? `<button type="button" class="bt-ico" data-a="menu" aria-label="Mais ações" title="Mais ações">${I(IC.mais)}</button>` : ""}</div>`;
  H.onclick = (e) => { const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return;
    if (a === "volta") selecionar(null); else if (a === "ficha") { C.fichaAberta = !fichaVisivel(); desenharFicha(); } else if (a === "menu") menuConversa();
    else if (a === "assumir") agir("assumir", {}, "Conversa com você"); else if (a === "reabrir") agir("reabrir", {}, "Conversa reaberta"); else if (a === "finalizar") finalizar(); };
}
const finalizar = () => abrir("Encerrar atendimento", "<p>O atendimento é encerrado aqui e no sistema da clínica. Se o paciente escrever de novo, a conversa reabre sozinha.</p>", [{ t: "Voltar", f: () => dlg.close() }, { t: "Encerrar", pri: true, f: () => { dlg.close(); agir("finalizar", {}, "Atendimento encerrado"); } }]);
const ROT = { ia: "Agente de IA", equipe: "Equipe", clinica: "Clínica", sistema: "Mensagem automática" };
function anexoHTML(a) {
  const u = urlOk(a.url), nome = esc(a.nome || "Arquivo"); if (!u) return `<span class="cv-arq">${I(IC.arquivo, 16)}${nome}</span>`;
  if (a.tipo === "IMAGE") return `<a href="${esc(u)}" target="_blank" rel="noopener"><img class="cv-img" src="${esc(u)}" alt="${nome}" loading="lazy"></a>`;
  if (a.tipo === "AUDIO") return `<audio controls preload="none" src="${esc(u)}"></audio>`; if (a.tipo === "VIDEO") return `<video controls preload="none" src="${esc(u)}"></video>`;
  return `<a class="cv-arq" href="${esc(u)}" target="_blank" rel="noopener">${I(IC.arquivo, 16)}${nome}</a>`;
}
function desenharMensagens() {
  const B = raizC?.querySelector(".cv-msgs"); if (!B) return; const c = C.atual, embaixo = B.scrollHeight - B.scrollTop - B.clientHeight < 120, assin = C.sel + C.interno, troca = B.dataset.de !== assin;
  if (C.erroConv === "perfil") {
    B.innerHTML = `<div class="cv-vazio g">${I(IC.alerta, 34)}<h2>Falta liberar as mensagens para a sua conta</h2><p>No sistema desta clínica, só gestores e recepção abrem as conversas. A sua conta está com outro perfil, por isso aqui aparece só a lista.</p><p>Um gestor pode mudar o perfil em <b>Administração → Usuários</b> no sistema da clínica.</p></div>`; return; }
  const ms = C.interno ? C.msgs.filter((m) => m.papel === "nota") : C.msgs; let ant = null;
  B.innerHTML = (C.aviso ? `<p class="cv-aviso">${esc(C.aviso)}</p>` : "") + (C.erroConv ? `<div class="cv-vazio">${I(IC.alerta, 26)}<p>${esc(C.erroConv)}</p></div>` : C.lendo && !C.msgs.length ? '<div class="cv-vazio"><p>Carregando a conversa…</p></div>' : !ms.length ? `<div class="cv-vazio"><p>${C.interno ? "Nenhum recado ainda. O que você escrever aqui só a equipe vê." : "Nenhuma mensagem nesta conversa."}</p></div>` : ms.map((m) => {
    const novoDia = !ant || new Date(ant.em).toDateString() !== new Date(m.em).toDateString(), novo = novoDia || ant.papel !== m.papel || new Date(m.em) - new Date(ant.em) > 6e5; ant = m;
    const dia = novoDia ? `<div class="cv-dia"><span>${diaLongo(m.em)}</span></div>` : "";
    if (m.papel === "nota") return `${dia}<div class="cv-nota">${I(IC.nota, 15)}<p>${rico(m.texto || "")}</p><time>${hora(m.em)}</time></div>`;
    const esq = m.papel === "paciente", semWa = /not on whatsapp/i.test(m.erro || "");
    return `${dia}<div class="cv-b ${esq ? "esq" : "dir"} p-${esc(m.papel)}${novo ? " novo" : ""}">${novo && !esq ? `<small>${esc(ROT[m.papel] || "Clínica")}</small>` : ""}${(m.anexos || []).map(anexoHTML).join("")}${m.texto ? `<p>${rico(m.texto)}</p>` : ""}<time>${hora(m.em)}</time>${m.falhou ? `<div class="cv-falha">${I(IC.alerta, 14)} ${semWa ? "Não entregue: este número não tem WhatsApp" : "Não entregue"}${m.id && !semWa ? ` <button type="button" class="sm" data-reenviar="${esc(m.id)}">Reenviar</button>` : ""}</div>` : ""}</div>`;
  }).join("")) + (!C.interno ? (C.agendadas || []).map((a) => `<div class="cv-b dir p-agendada novo"><small>${I(IC.relogio, 13)} ${a.status === "erro" ? "Não saiu" : "Sai"} ${esc(new Date(a.enviar_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }))}</small><p>${rico(a.texto || "")}</p>${a.status === "erro" ? "" : `<button type="button" class="sm" data-canc="${esc(a.id)}">Cancelar envio</button>`}</div>`).join("") : "");
  B.dataset.de = assin; if (troca || embaixo) { B.scrollTop = B.scrollHeight; B.querySelectorAll("img").forEach((x) => x.addEventListener("load", () => { if (B.scrollHeight - B.scrollTop - B.clientHeight < 420) B.scrollTop = B.scrollHeight; }, { once: true })); }
  const q = C.msgs.filter((m) => m.papel === "nota").length, bt = raizC.querySelector('[data-m="interno"]'); if (bt) bt.textContent = "Recado interno" + (q ? ` (${q})` : "");
}
/* ---------- escrever ---------- */
function rapidas() {
  const M = MKS(), pri = nomeC(C.atual).split(" ")[0], ap = apoio?.rapidas || [];
  return [...ap.map((r) => ({ t: "/" + r.atalho, x: r.texto })), ...M.modelos.filter((m) => m.ativo !== false && m.finalidade === "operacional" && MK.aprovado(M, "modelo", m._id, m.versao || 1)).map((m) => ({ t: m.nome, x: MK.preencherModelo(m.texto, { nome: /\d/.test(pri) ? "" : pri, clinica: CL.nome, endereco: CL.endereco || "" }) }))];
}
function desenharEscrita() {
  const X = raizC.querySelector(".cv-esc"), c = C.atual; if (!X || !c) return;
  if (!C.eu || !C.eu.atende) { X.innerHTML = ""; return; }
  const app = c.canal === "app", chave = C.sel + (C.interno ? "#i" : "");
  X.innerHTML = `<div class="cv-modo" role="group"><button type="button" data-m="paciente" aria-pressed="${!C.interno}">Responder paciente</button><button type="button" data-m="interno" aria-pressed="${C.interno}">Recado interno</button></div>
    ${C.anexos.length ? `<div class="chips">${C.anexos.map((a, i) => `<span class="chip">${esc(a.nome)} <button type="button" data-tira="${i}" aria-label="Tirar anexo">×</button></span>`).join("")}</div>` : ""}
    <div class="cv-campo${C.interno ? " nota" : ""}"><textarea rows="1" maxlength="3000" placeholder="${C.interno ? "Recado para a equipe (o paciente não vê)" : "Escreva a mensagem"}" aria-label="Mensagem">${esc(C.rasc[chave] || "")}</textarea>
    <div class="cv-ferr">${C.interno ? "" : `${app ? "" : `<button type="button" class="bt-ico" data-a="clipe" title="Anexar arquivo" aria-label="Anexar arquivo">${I(IC.clipe)}</button>`}<button type="button" class="bt-ico" data-a="rapida" title="Mensagens prontas" aria-label="Mensagens prontas">${I(IC.raio)}</button>${app ? "" : `<button type="button" class="bt-ico" data-a="agendar" title="Agendar envio" aria-label="Agendar envio">${I(IC.relogio)}</button>`}<label class="cv-ass"><input type="checkbox"${C.assinar || apoio?.assinaturaObrigatoria ? " checked" : ""}${apoio?.assinaturaObrigatoria ? " disabled" : ""}> Assinar com meu nome</label>`}
    <button type="button" class="pri cv-env" data-a="enviar"${C.ocupado ? " disabled" : ""}>${C.interno ? "Salvar recado" : I(IC.envia, 16) + "Enviar"}</button></div><input type="file" multiple hidden></div>`;
  const tx = X.querySelector("textarea"), arq = X.querySelector("input[type=file]"), ajusta = () => { tx.style.height = "auto"; tx.style.height = Math.min(tx.scrollHeight, 150) + "px"; };
  tx.oninput = () => { C.rasc[chave] = tx.value; ajusta(); }; ajusta();
  tx.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(hover:hover)").matches) { e.preventDefault(); enviar(); } };
  tx.onpaste = (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length && !app && !C.interno) { e.preventDefault(); anexar(fs); } };
  arq.onchange = () => anexar([...arq.files]);
  const ck = X.querySelector(".cv-ass input"); if (ck) ck.onchange = () => { C.assinar = ck.checked; };
  X.onclick = (e) => { const m = e.target.closest("[data-m]"), t = e.target.closest("[data-tira]"), a = e.target.closest("[data-a]")?.dataset.a;
    if (m) { C.interno = m.dataset.m === "interno"; desenharEscrita(); desenharMensagens(); raizC.querySelector(".cv-esc textarea").focus(); } else if (t) { C.anexos.splice(+t.dataset.tira, 1); desenharEscrita(); }
    else if (a === "clipe") arq.click(); else if (a === "enviar") enviar(); else if (a === "agendar") agendarEnvio();
    else if (a === "rapida") { const rs = rapidas(); abrir("Mensagens prontas", rs.length ? rs.map((r, i) => `<button type="button" class="cv-pronta" data-r="${i}"><b>${esc(r.t)}</b><span>${esc(r.x)}</span></button>`).join("") : '<div class="empty">Nenhuma mensagem pronta. Crie em “Tarefas e modelos” e aprove, ou cadastre atalhos na Caixa do sistema da clínica.</div>', [{ t: "Fechar", f: () => dlg.close() }]);
      $("dlgB").querySelectorAll("[data-r]").forEach((b) => b.onclick = () => { const campo = raizC.querySelector(".cv-esc textarea"); campo.value = (campo.value ? campo.value + "\n" : "") + rs[+b.dataset.r].x; campo.dispatchEvent(new Event("input")); dlg.close(); campo.focus(); }); } };
}
async function anexar(fs) {
  const id = C.sel; toast("Enviando arquivo…");
  try { const f = await fonte(); for (const a of fs.slice(0, 10 - C.anexos.length)) { const r = await f.anexar(a); if (id === C.sel) C.anexos.push(r); } if (id === C.sel) { desenharEscrita(); toast("Arquivo pronto para enviar"); } } catch (e) { toast(msgErro(e)); }
}
async function agir(acao, corpo, ok) {
  const id = C.sel; if (C.ocupado || !id) return false; C.ocupado = true; raizC.querySelectorAll(".cv-env,.cv-acoes button").forEach((b) => { b.disabled = true; });
  try { const f = await fonte(); await f.caixa(acao, { conversaId: id, ...corpo }); if (ok) toast(ok); if (acao !== "nao_lida") C.visto = ""; return true; }
  catch (e) { toast(msgErro(e)); return false; }
  finally { C.ocupado = false; if (id === C.sel) { desenharCabeca(); const b = raizC.querySelector(".cv-env"); if (b) b.disabled = false; } await carregarLista(true); if (id === C.sel && C.atual && acao !== "nao_lida" && !C.lendo && C.msgs.length && ["nota", "agendar", "cancelar_agendada"].includes(acao)) lerMensagens(); }
}
async function enviar() {
  const id = C.sel, chave = id + (C.interno ? "#i" : ""), texto = (C.rasc[chave] || "").trim(); if (C.ocupado || (!texto && !C.anexos.length)) return;
  if (/\{\w+\}/.test(texto)) { toast("Complete o que está entre chaves { } antes de enviar."); return; }
  const interno = C.interno, ok = await agir(interno ? "nota" : "responder", interno ? { texto } : { texto, assinar: C.assinar || !!apoio?.assinaturaObrigatoria, anexos: C.anexos });
  if (!ok) return; delete C.rasc[chave]; if (!interno && id === C.sel) C.anexos = []; if (id === C.sel) { desenharEscrita(); if (matchMedia("(hover:hover)").matches) raizC.querySelector(".cv-esc textarea")?.focus(); }
}
function agendarEnvio() {
  const chave = C.sel, d = new Date(Date.now() + 36e5); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  abrirForm("Agendar envio", [{ id: "agT", label: "Mensagem", type: "textarea", wide: true, required: true, value: C.rasc[chave] || "" }, { id: "agQ", label: "Enviar em", type: "datetime-local", required: true, value: d.toISOString().slice(0, 16) }], "Agendar", async (f) => {
    const q = new Date(f.agQ); if (!(q > new Date(Date.now() + 6e4))) return { erro: "Escolha um horário no futuro." };
    if (await agir("agendar", { texto: f.agT, assinar: C.assinar, enviarEm: q.toISOString(), anexos: C.anexos }, "Envio agendado")) { delete C.rasc[chave]; C.anexos = []; desenharEscrita(); } else return { erro: "Não foi possível agendar." }; });
}
function menuConversa() {
  const c = C.atual, app = c.canal === "app", itens = [];
  itens.push(["Passar para outra pessoa", "Escolhe quem da equipe continua", () => escolher("Passar para", [{ v: "", t: "Sem atendente (fila da equipe)" }, ...(apoio?.atendentes || []).filter((a) => a.id !== c.assumida_por).map((a) => ({ v: a.id, t: a.nome }))], (v) => agir("transferir_atendente", { userId: v || null }, "Conversa transferida"))]);
  if (apoio?.departamentos.length) itens.push(["Mandar para outro setor", c.departamento ? "Hoje está em " + c.departamento : "Nenhum setor definido", () => escolher("Mandar para o setor", apoio.departamentos.map((d) => ({ v: d.id, t: d.nome })), (v) => agir("transferir_departamento", { departamentoId: v }, "Conversa transferida"))]);
  if (!app && c.com_humano && !c.finalizada_em) itens.push(["Devolver para a IA", "O agente volta a atender esta conversa", () => agir("devolver", {}, "A IA voltou a atender")]);
  if (!app) itens.push(c.ia_desligada ? ["Ligar a IA nesta conversa", "O agente volta a responder", () => agir("ia", { ligada: true }, "IA ligada")] : ["Desligar a IA nesta conversa", "O agente para de responder até religar", () => agir("ia", { ligada: false }, "IA desligada")]);
  if (!c.finalizada_em) itens.push(["Encerrar atendimento", "Se o paciente escrever, a conversa reabre", finalizar]);
  itens.push(["Marcar como não lida", "Volta a aparecer como nova para você", async () => { if (await agir("nao_lida", {}, "Marcada como não lida")) selecionar(null); }]);
  itens.push(c.oculta ? ["Mostrar conversa", "Volta para a lista", () => agir("ocultar", { oculta: false }, "Conversa de volta na lista")] : ["Ocultar conversa", "Some da lista até o paciente escrever de novo", () => agir("ocultar", { oculta: true }, "Conversa ocultada")]);
  if (linkSis("")) itens.push(["Abrir no sistema da clínica", "Mesclar conversas, gravar áudio e mais", () => window.open(linkSis("/crm/conversas?c=" + encodeURIComponent(c.conversa_id)), "_blank", "noopener")]);
  abrir(nomeC(c), itens.map((x, i) => `<button type="button" class="cv-pronta" data-i="${i}"><b>${esc(x[0])}</b><span>${esc(x[1])}</span></button>`).join(""), [{ t: "Fechar", f: () => dlg.close() }]);
  $("dlgB").querySelectorAll("[data-i]").forEach((b) => b.onclick = () => { dlg.close(); itens[+b.dataset.i][2](); });
}
const escolher = (titulo, options, fn) => abrirForm(titulo, [{ id: "esO", label: "Escolha", type: "select", options, wide: true }], "Confirmar", async (f) => { fn(f.esO); });
function novaConversa(pre = {}) {
  if (C.eu && !C.eu.atende) { toast("Sua conta não pode abrir conversas nesta clínica."); return; }
  abrirForm("Nova conversa no WhatsApp", [{ id: "nvT", label: "Número com DDD", required: true, placeholder: "(24) 99999-9999", value: pre.telefone ? fone(pre.telefone) : "" }, { id: "nvM", label: "Primeira mensagem (você confere antes de enviar)", type: "textarea", wide: true, value: pre.texto || "" }], "Abrir conversa", async (f) => {
    const d = f.nvT.replace(/\D/g, ""); if (d.length < 10) return { erro: "Digite o número com DDD." };
    const fo = await fonte(), r = await fo.caixa("abrir_conversa", { telefone: d, pacienteId: pre.paciente || null }), id = r.conversaId, x = (await fo.conversas({ conversa: id, limite: 1 })).lista?.[0];
    if (f.nvM.trim()) C.rasc[id] = f.nvM.trim(); selecionar(id, x || { conversa_id: id, nome: pre.nome || "", telefone: d, canal: "whatsapp" }); });
}
async function abrirPorContato({ telefone, nome, paciente }) {
  try { const f = await fonte(), d = String(telefone || "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, ""), r = d.length >= 8 ? await f.conversas({ filtro: "todas", busca: d.slice(-8), limite: 5 }) : { lista: [] }; C.eu ||= r.eu;
    if (r.lista.length) selecionar(r.lista[0].conversa_id, r.lista[0]); else novaConversa({ telefone: d, nome, paciente }); } catch (e) { toast(msgErro(e)); }
}
K.abrirConversa = (x) => { C.abrir = x; S.atdAba = "conversas"; MK_FILTROS.mk_atd = ""; if (dlg.open) dlg.close(); irPara("mk_atd"); };

/* ---------- ficha do contato ---------- */
const fichaVisivel = () => C.fichaAberta ?? innerWidth >= 1280;
async function lerFicha() {
  const id = C.sel, c = C.atual; if (!c) return; try { const f = await fonte(), r = await f.ficha({ contato: c.contato_id, paciente: c.paciente_id, telefone: c.telefone }); if (id !== C.sel) return; C.ficha = r; } catch (e) { if (id === C.sel) C.ficha = { erro: msgErro(e) }; } desenharFicha();
}
const ST_AG = { agendado: ["ok", "Agendado"], esperando: ["wn", "Na recepção"], finalizado: ["nt", "Atendido"], cancelado: ["bd", "Cancelado"], nao_compareceu: ["bd", "Faltou"], reagendado: ["nt", "Reagendado"] };
const tagHTML = (ids) => (ids || []).map((x) => apoio?.tags.find((t) => t.id === (x.tag_id || x))).filter(Boolean);
function desenharFicha() {
  const A = raizC?.querySelector(".cv-ficha"); if (!A) return; const c = C.atual, on = !!c && fichaVisivel(); raizC.classList.toggle("ficha", on); if (!on) { A.innerHTML = ""; return; }
  const F = C.ficha, k = F?.contato, tags = tagHTML(k?.tags);
  A.innerHTML = `<div class="cv-fc"><b>Ficha do contato</b><button type="button" class="bt-ico" data-a="fecha" aria-label="Fechar ficha">×</button></div><div class="cv-fb"><div class="cv-perfil">${avatar(c)}<h3>${esc(nomeC(c))}</h3><p>${esc(fone(c.telefone))}</p></div>
    ${!F ? '<p class="help">Carregando a ficha…</p>' : F.erro ? `<p class="help">${esc(F.erro)}</p>` : `
    ${k ? `<div class="chips">${tags.map((t) => `<span class="chip" style="border-color:${corOk(t.cor)};color:${corOk(t.cor)}">${esc(t.nome)}${apoio.pode.contatos ? ` <button type="button" data-tag="${t.id}" aria-label="Tirar etiqueta">×</button>` : ""}</span>`).join("")}${apoio.pode.contatos ? '<button type="button" class="chip" data-a="tag">+ etiqueta</button>' : ""}</div>` : '<p class="help">Este número ainda não tem cadastro no CRM.</p>'}
    <h4>Nos funis</h4>${F.negocios.length ? F.negocios.map((n) => { const e = apoio.etapas.find((x) => x.id === n.etapa_id), fu = apoio.funis.find((x) => x.id === n.funil_id); return `<div class="cv-neg" style="--c:${corOk(e?.cor)}"><b>${esc(e?.nome || "—")}</b><span>${esc(fu?.nome || "")}${n.valor ? " · " + brl(n.valor) : ""}${n.status !== "aberto" ? ` · ${n.status === "ganho" ? "ganho" : "perdido"}` : ""}</span></div>`; }).join("") : '<p class="help">Nenhum negócio.</p>'}
    <h4>Consultas</h4>${F.consultas.length ? F.consultas.map((a) => { const s = ST_AG[a.status] || ["nt", a.status]; return `<div class="cv-cons"><span><b>${fmtD(String(a.inicio).slice(0, 10))}</b> ${esc(a.profissional?.nome || "")}</span><i class="pill ${s[0]}">${esc(s[1])}</i></div>`; }).join("") : '<p class="help">Nenhuma consulta.</p>'}
    <h4>Notas e tarefas</h4>${k && apoio.pode.mover ? '<button type="button" class="sm" data-a="nota">Adicionar</button>' : ""}${atividadesHTML(F.atividades)}`}</div>`;
  A.onclick = async (e) => { const a = e.target.closest("[data-a]")?.dataset.a, t = e.target.closest("[data-tag]"), ck = e.target.closest("[data-feita]");
    if (a === "fecha") { C.fichaAberta = false; desenharFicha(); } else if (a === "nota") formNota({ contato: k.id }, lerFicha);
    else if (a === "tag") escolher("Etiqueta", apoio.tags.filter((x) => !tags.includes(x)).map((x) => ({ v: x.id, t: x.nome })), async (v) => { try { if (v) await (await fonte()).tag(k.id, v, true); lerFicha(); } catch (er) { toast(msgErro(er)); } });
    else if (t) { try { await (await fonte()).tag(k.id, t.dataset.tag, false); lerFicha(); } catch (er) { toast(msgErro(er)); } } else if (ck) marcarFeita(ck, lerFicha); };
}
const ROT_AT = { etapa: "Mudou de etapa", ganho: "Ganho", perdido: "Perdido", reaberto: "Reaberto", criado: "Entrou no funil", sistema: "Sistema" };
const atividadesHTML = (as) => as.length ? `<div class="cv-ats">${as.map((a) => a.tipo === "tarefa" ? `<label><input type="checkbox" data-feita="${a.id}"${a.concluida ? " checked" : ""}><span>${esc(a.texto || "")}${a.vence_em ? `<small>até ${fmtD(String(a.vence_em).slice(0, 10))}</small>` : ""}</span></label>` : `<div>${ROT_AT[a.tipo] ? `<b>${ROT_AT[a.tipo]}</b> ` : ""}${esc(a.texto || "")}<small>${fmtD(String(a.criado_em).slice(0, 10))}</small></div>`).join("")}</div>` : '<p class="help">Nada anotado.</p>';
async function marcarFeita(ck, depois) { try { await (await fonte()).concluir(ck.dataset.feita, ck.checked); depois?.(); } catch (e) { ck.checked = !ck.checked; toast(msgErro(e)); } }
const formNota = (alvo, depois) => abrirForm("Nota ou tarefa", [{ id: "ntT", label: "Tipo", type: "select", options: [{ v: "nota", t: "Nota" }, { v: "tarefa", t: "Tarefa" }] }, { id: "ntV", label: "Prazo (só para tarefa)", type: "date" }, { id: "ntX", label: "Texto administrativo (sem dados clínicos)", type: "textarea", wide: true, required: true }], "Salvar", async (f) => {
  await (await fonte()).anotar({ ...alvo, tipo: f.ntT, texto: f.ntX.trim(), vence: f.ntT === "tarefa" && f.ntV ? f.ntV + "T18:00:00-03:00" : null }); toast("Salvo"); setTimeout(() => depois?.(), 0); });

/* ==========================================================================
   FUNIS
   ========================================================================== */
const F = { funil: null, resumo: {}, col: {}, busca: "", erro: "", fechados: false, n: 0 };
let raizF = null, relogioF = null;
VIEWS.mk_crm = (v) => {
  const aba = S.crmAba || "funis";
  const topo = `<div class="cv-topo"><h1>CRM</h1>${abasHTML("crmAbas", [["funis", "Funis"], ["origem", "Origem e campanhas"]], aba)}</div>`;
  const ligar = () => { $("crmAbas").onclick = (e) => { const b = e.target.closest("[data-k]"); if (b && b.dataset.k !== aba) trocarAba("mk_crm", "crmAba", b.dataset.k, "funis"); }; };
  if (aba !== "funis") { K.crmAntigo(v, topo); ligar(); return; }
  v.innerHTML = topo + bannerMk(); ligar(); const chave = S.mkDemo ? "demo" : "real";
  if (!raizF || raizF.dataset.chave !== chave) { Object.assign(F, { funil: null, resumo: {}, col: {}, busca: "", fechados: false }); raizF = criar('<div class="fn"><div class="fn-barra"></div><div class="fn-area"></div></div>'); raizF.dataset.chave = chave; ligarFunis(); }
  v.appendChild(raizF); desenharFunis(); carregarFunil();
  clearInterval(relogioF); relogioF = setInterval(() => { if (!raizF.isConnected) { clearInterval(relogioF); return; } if (!document.hidden && !dlg.open && !F.arrasta && !F.busca) carregarFunil(true); }, 60000);
};
VIEWS.mk_crm.vivo = areaViva("mk_crm", () => raizF, () => S.mkDemo ? "demo" : "real");
const etapasDo = (id) => (apoio?.etapas || []).filter((e) => e.funil_id === id);
async function carregarFunil(silencioso) {
  const n = ++F.n; try {
    const f = await fonte(); if (!f) throw new Error("A ligação com o sistema da clínica não está disponível."); await pegarApoio(f);
    if (!apoio.funis.length) throw new Error("Nenhum funil liberado para a sua conta nesta clínica.");
    F.funil = apoio.funis.some((x) => x.id === F.funil) ? F.funil : apoio.funis[0].id; if (!silencioso) desenharFunis();
    const id = F.funil, res = await f.resumo(id), col = {}; F.resumo = Object.fromEntries(res.map((r) => [r.etapa_id, r]));
    if (F.fechados) F.lista = await f.negocios({ funil: id, fechados: true, busca: F.busca, quantos: 100 });
    else if (F.busca) { const l = await f.negocios({ funil: id, busca: F.busca, quantos: 100 }); for (const e of etapasDo(id)) col[e.id] = l.filter((x) => x.etapa_id === e.id); }
    else await Promise.all(etapasDo(id).map(async (e) => { const q = +F.resumo[e.id]?.abertos || 0; col[e.id] = q ? await f.negocios({ etapa: e.id, quantos: Math.max(25, silencioso ? F.col[e.id]?.length || 0 : 0) }) : []; }));
    if (n !== F.n) return; F.col = col; F.erro = "";
  } catch (e) { if (n !== F.n) return; F.erro = msgErro(e); }
  desenharFunis(true);
}
function cartao(n) {
  const t = tagHTML(n.contato?.tags), at = min(n.entrou_na_etapa_em), pode = apoio.pode.mover;
  return `<div class="fn-card" data-n="${n.id}" tabindex="0" role="button"${pode ? ' draggable="true"' : ""}><b>${esc(n.contato?.nome || n.titulo || "Sem nome")}</b>${n.titulo && n.titulo !== n.contato?.nome ? `<span class="m">${esc(n.titulo)}</span>` : ""}${t.length ? `<div class="fn-tags">${t.slice(0, 3).map((x) => `<i style="background:${corOk(x.cor)}">${esc(x.nome)}</i>`).join("")}${t.length > 3 ? `<i class="q">+${t.length - 3}</i>` : ""}</div>` : ""}
    <div class="fn-pe"><span title="Tempo nesta etapa">${n.entrou_na_etapa_em ? "há " + dur(at) : ""}</span>${n.valor ? `<strong>${brl(n.valor)}</strong>` : ""}${n.contato?.telefone ? `<button type="button" class="bt-ico" data-zap="${n.id}" title="Abrir conversa" aria-label="Abrir conversa">${I(IC.conversa, 16)}</button>` : ""}</div></div>`;
}
function desenharFunis(pronto) {
  const B = raizF.querySelector(".fn-barra"), A = raizF.querySelector(".fn-area"), fu = apoio?.funis || [], foco = document.activeElement === B.querySelector("input");
  if (!foco || !B.children.length) B.innerHTML = `<div class="fn-pil" role="group" aria-label="Funil">${fu.map((x) => `<button type="button" data-fu="${x.id}" aria-pressed="${x.id === F.funil}"><i style="background:${corOk(x.cor)}"></i>${esc(x.nome)}</button>`).join("")}</div><div class="toolbar"><label class="cv-busca">${I(IC.busca, 16)}<input type="search" placeholder="Buscar nome ou telefone neste funil" aria-label="Buscar neste funil" value="${esc(F.busca)}"></label><button type="button" class="sm" data-a="fechados" aria-pressed="${F.fechados}">${F.fechados ? "Voltar ao quadro" : "Ganhos e perdidos da semana"}</button><button type="button" class="bt-ico" data-a="atualiza" title="Atualizar" aria-label="Atualizar">${I(IC.recarrega)}</button></div>`;
  if (F.erro) { A.innerHTML = `<div class="notice">${esc(F.erro)}</div>`; return; }
  if (!pronto && !Object.keys(F.col).length) { A.innerHTML = '<div class="empty">Carregando o funil…</div>'; return; }
  if (F.fechados) { A.innerHTML = `<div class="panel">${(F.lista || []).length ? F.lista.map((n) => `<div class="fn-lin" data-n="${n.id}" tabindex="0" role="button"><b>${esc(n.contato?.nome || n.titulo || "—")}</b><span class="pill ${n.status === "ganho" ? "ok" : "bd"}">${n.status}</span><span class="help">${fmtD(String(n.fechado_em).slice(0, 10))}${n.valor ? " · " + brl(n.valor) : ""}</span></div>`).join("") : '<div class="empty">Nada fechado nos últimos 7 dias.</div>'}</div>`; return; }
  const velho = A.querySelector(".fn-quadro"), x = velho?.scrollLeft || 0, ys = Object.fromEntries([...A.querySelectorAll("[data-e]")].map((c) => [c.dataset.e, c.querySelector(".fn-cs").scrollTop]));
  A.innerHTML = `${apoio.pode.mover ? "" : '<p class="help">Sua conta pode ver este funil, mas não mover cartões.</p>'}<div class="fn-quadro">${etapasDo(F.funil).map((e) => { const r = F.resumo[e.id] || {}, l = F.col[e.id] || [], tot = F.busca ? l.length : +r.abertos || 0;
    return `<section class="fn-col" data-e="${e.id}" style="--c:${corOk(e.cor)}"><header><h3>${esc(e.nome)}</h3><span>${int(tot)}</span>${+r.valor ? `<p>${brl(+r.valor)}</p>` : ""}${+r.ganhos_30d || +r.perdidos_30d ? `<p>30 dias: ${int(+r.ganhos_30d)} ganhos · ${int(+r.perdidos_30d)} perdidos</p>` : ""}</header><div class="fn-cs">${l.map(cartao).join("") || '<div class="fn-vazio">Vazio</div>'}${!F.busca && l.length < tot ? `<button type="button" class="cv-mais" data-mais="${e.id}">Mostrar mais (${int(tot - l.length)})</button>` : ""}</div></section>`; }).join("")}</div>`;
  const q = A.querySelector(".fn-quadro"); q.scrollLeft = x; A.querySelectorAll("[data-e]").forEach((c) => { c.querySelector(".fn-cs").scrollTop = ys[c.dataset.e] || 0; });
}
const acharN = (id) => [...Object.values(F.col).flat(), ...(F.lista || [])].find((n) => n.id === id);
function ligarFunis() {
  let t; raizF.addEventListener("input", (e) => { if (e.target.type !== "search") return; F.busca = e.target.value.trim(); clearTimeout(t); t = setTimeout(() => carregarFunil(), 400); });
  raizF.addEventListener("click", async (e) => {
    const f = e.target.closest("[data-fu]"), z = e.target.closest("[data-zap]"), m = e.target.closest("[data-mais]"), a = e.target.closest("[data-a]")?.dataset.a, c = e.target.closest("[data-n]");
    if (f) { Object.assign(F, { funil: f.dataset.fu, col: {}, resumo: {}, fechados: false, lista: [] }); desenharFunis(); carregarFunil(); }
    else if (z) { const n = acharN(z.dataset.zap); K.abrirConversa({ telefone: n.contato.telefone, nome: n.contato.nome, paciente: n.contato.paciente_id }); }
    else if (m) { m.disabled = true; const l = F.col[m.dataset.mais]; try { l.push(...(await (await fonte()).negocios({ etapa: m.dataset.mais, de: l.length, quantos: 25 })).filter((x) => !l.some((y) => y.id === x.id))); } catch (er) { toast(msgErro(er)); } desenharFunis(true); }
    else if (a === "fechados") { F.fechados = !F.fechados; F.lista = []; carregarFunil(); desenharFunis(); } else if (a === "atualiza") { await carregarFunil(true); toast("Funil atualizado"); } else if (c) detalheNegocio(acharN(c.dataset.n));
  });
  raizF.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[data-n]")) detalheNegocio(acharN(e.target.dataset.n)); });
  raizF.addEventListener("dragstart", (e) => { const c = e.target.closest?.("[data-n]"); if (!c) return; F.arrasta = c.dataset.n; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.dataset.n); c.classList.add("indo"); });
  raizF.addEventListener("dragend", () => { F.arrasta = null; raizF.querySelectorAll(".indo,.alvo").forEach((x) => x.classList.remove("indo", "alvo")); });
  raizF.addEventListener("dragover", (e) => { const c = e.target.closest("[data-e]"); if (!c || !F.arrasta) return; e.preventDefault(); raizF.querySelectorAll(".alvo").forEach((x) => x !== c && x.classList.remove("alvo")); c.classList.add("alvo"); });
  raizF.addEventListener("drop", (e) => { const c = e.target.closest("[data-e]"); if (!c || !F.arrasta) return; e.preventDefault(); const n = acharN(F.arrasta); F.arrasta = null; if (n && n.etapa_id !== c.dataset.e) confirmarMover(n, c.dataset.e); else desenharFunis(true); });
}
/* Mover aqui vale no sistema: as automações do funil (que podem mandar mensagem) também rodam. */
function confirmarMover(n, etapa) {
  const e = apoio.etapas.find((x) => x.id === etapa); if (F.sabe) return mover(n, etapa);
  abrir("Mover cartão", `<p>Mover <b>${esc(n.contato?.nome || "este cartão")}</b> para <b>${esc(e.nome)}</b>?</p><div class="notice">Vale no sistema da clínica. Se esta etapa tiver automação, ela roda e pode mandar mensagem ao paciente.</div><label class="fl ck"><input type="checkbox" id="fnSabe"> Não perguntar de novo até eu sair do painel</label>`, [{ t: "Cancelar", f: () => { dlg.close(); desenharFunis(true); } }, { t: "Mover", pri: true, f: () => { F.sabe = $("fnSabe").checked; dlg.close(); mover(n, etapa); } }]);
}
async function mudar(n, patch, ok) { try { await (await fonte()).mudarNegocio(n.id, patch); toast(ok); return true; } catch (e) { toast(msgErro(e)); return false; } finally { carregarFunil(true); } }
async function mover(n, etapa) { const de = n.etapa_id; F.col[de] = (F.col[de] || []).filter((x) => x !== n); (F.col[etapa] ||= []).unshift(n); n.etapa_id = etapa; desenharFunis(true); if (!await mudar(n, { etapa_id: etapa }, "Cartão movido")) n.etapa_id = de; }
async function detalheNegocio(n) {
  if (!n) return; const c = n.contato || {}, ed = apoio.pode.mover, B = [];
  if (c.telefone) B.push({ t: "Abrir conversa", pri: true, f: () => K.abrirConversa({ telefone: c.telefone, nome: c.nome, paciente: c.paciente_id }) });
  if (ed && n.status === "aberto") B.push({ t: "Ganho", f: () => abrir("Marcar como ganho", `<p>Fechar <b>${esc(c.nome || "este cartão")}</b> como ganho? Ele sai do quadro e entra na conta do mês.</p>`, [{ t: "Voltar", f: () => detalheNegocio(n) }, { t: "Marcar ganho", pri: true, f: () => { dlg.close(); mudar(n, { status: "ganho" }, "Marcado como ganho"); } }]) }, { t: "Perdido", f: () => perder(n) });
  if (ed && n.status !== "aberto") B.push({ t: "Reabrir", f: () => { dlg.close(); mudar(n, { status: "aberto" }, "Cartão reaberto"); } });
  if (ed) B.push({ t: "Nota ou tarefa", f: () => formNota({ contato: n.contato_id, negocio: n.id }, () => detalheNegocio(n)) }); B.push({ t: "Fechar", f: () => dlg.close() });
  abrir(c.nome || n.titulo || "Cartão", `<dl class="meta"><dt>Telefone</dt><dd>${esc(fone(c.telefone) || "—")}</dd>${c.email ? `<dt>E-mail</dt><dd>${esc(c.email)}</dd>` : ""}<dt>Etapa</dt><dd>${ed && n.status === "aberto" ? `<select id="fnE">${etapasDo(n.funil_id).map((e) => `<option value="${e.id}"${e.id === n.etapa_id ? " selected" : ""}>${esc(e.nome)}</option>`).join("")}</select>` : esc(apoio.etapas.find((e) => e.id === n.etapa_id)?.nome || "—")}</dd>
    ${n.valor ? `<dt>Valor</dt><dd>${brl(n.valor)}</dd>` : ""}<dt>Entrou</dt><dd>${fmtD(String(n.criado_em).slice(0, 10))}${n.entrou_na_etapa_em ? ` · nesta etapa há ${dur(min(n.entrou_na_etapa_em))}` : ""}</dd>${c.origem ? `<dt>Origem</dt><dd>${esc(c.origem)}</dd>` : ""}${tagHTML(c.tags).length ? `<dt>Etiquetas</dt><dd class="fn-tags">${tagHTML(c.tags).map((t) => `<i style="background:${corOk(t.cor)}">${esc(t.nome)}</i>`).join("")}</dd>` : ""}</dl><h3>Notas e histórico</h3><div id="fnAt"><p class="help">Carregando…</p></div>`, B);
  if ($("fnE")) $("fnE").onchange = () => { const v = $("fnE").value; dlg.close(); confirmarMover(n, v); };
  try { const r = await (await fonte()).ficha({ contato: n.contato_id, paciente: c.paciente_id }); if ($("fnAt")) { $("fnAt").innerHTML = atividadesHTML(r.atividades); $("fnAt").onclick = (e) => { const k = e.target.closest("[data-feita]"); if (k) marcarFeita(k); }; } } catch (e) { if ($("fnAt")) $("fnAt").innerHTML = `<p class="help">${esc(msgErro(e))}</p>`; }
}
function perder(n) {
  abrirForm("Marcar como perdido", [{ id: "pdM", label: "Motivo", type: "select", options: [{ v: "", t: "Escolha" }, ...apoio.motivos.map((m) => ({ v: m.id, t: m.nome }))], required: true }, { id: "pdJ", label: "Explicação", type: "textarea", wide: true }], "Marcar perdido", async (f) => {
    const m = apoio.motivos.find((x) => x.id === f.pdM); if (m?.justificativa_obrigatoria && !f.pdJ.trim()) return { erro: "Este motivo pede uma explicação." };
    if (!await mudar(n, { status: "perdido", motivo_perda_id: f.pdM, justificativa: f.pdJ.trim() || null }, "Marcado como perdido")) return { erro: "Não foi possível salvar." }; });
}

/* ==========================================================================
   DEMONSTRAÇÃO (dados inventados, só na memória)
   ========================================================================== */
let demo = null;
function criarDemo() {
  const ha = (m) => new Date(Date.now() - m * 60000).toISOString(), Dp = [{ id: "d1", nome: "Recepção", cor: "#2C716F" }, { id: "d2", nome: "Financeiro", cor: "#CA8A04" }], T = [{ id: "t1", nome: "Primeira consulta", cor: "#2563eb" }, { id: "t2", nome: "Retorno", cor: "#16a34a" }, { id: "t3", nome: "Convênio", cor: "#a855f7" }, { id: "t4", nome: "Instagram", cor: "#db2777" }];
  const fun = [["f1", "Agendamentos", "#0f6e73", [["Solicitado", "#6B7280"], ["Agendado", "#84CC16"], ["Confirmado", "#3B82F6"], ["Concluído", "#10B981"], ["Falta", "#FB923C"]]], ["f2", "Captação", "#db2777", [["Novo contato", "#3B82F6"], ["Em atendimento", "#F59E0B"], ["Orçamento enviado", "#84CC16"], ["Agendou", "#10B981"]]], ["f3", "Resgate", "#ea580c", [["A resgatar", "#3B82F6"], ["Contato feito", "#6366F1"], ["Remarcou", "#10B981"]]]];
  const funis = fun.map(([id, nome, cor], i) => ({ id, nome, cor, ordem: i, ativo: true })), etapas = fun.flatMap(([f, , , es]) => es.map(([nome, cor], i) => ({ id: f + "e" + i, funil_id: f, nome, cor, ordem: i })));
  const nomes = ["Ana Exemplo", "Bruno Modelo", "Carla Teste", "Diego Amostra", "Elisa Fictícia", "Fábio Exemplo", "Gabriela Modelo", "Heitor Teste", "Íris Amostra", "João Fictício", "Karen Exemplo", "Leandro Modelo"];
  const cont = nomes.map((nome, i) => ({ id: "c" + i, nome, telefone: "2490000" + String(1000 + i), email: "", paciente_id: i % 3 ? "p" + i : null, origem: i % 4 ? "WhatsApp" : "Instagram", tags: [{ tag_id: T[i % 4].id }, ...(i % 4 && !(i % 3) ? [{ tag_id: "t1" }] : [])] }));
  const neg = []; let q = 0; for (const e of etapas) for (let i = 0; i < (e.funil_id === "f1" ? [31, 7, 4, 3, 2][e.ordem] : 2 + e.ordem % 3); i++, q++) { const c = cont[q % 12]; neg.push({ id: "n" + q, titulo: ["Consulta", "Retorno", "Avaliação"][q % 3], valor: q % 2 ? 350 : null, status: "aberto", funil_id: e.funil_id, etapa_id: e.id, contato_id: c.id, contato: c, entrou_na_etapa_em: ha(q * 700 + 30), criado_em: ha(q * 900 + 60) }); }
  const M = (papel, m, texto, mais) => ({ id: "m" + (q++), papel, em: ha(m), texto, anexos: [], ...mais });
  const falas = {
    0: [M("paciente", 95, "Bom dia! Vocês têm horário para esta semana?"), M("ia", 94, "Olá, Ana! Bom dia. Sou a assistente virtual da clínica. A consulta é a primeira ou é retorno?"), M("paciente", 90, "Primeira consulta"), M("ia", 89, "Certo! Vou chamar a nossa recepção para ver os horários com você."), M("nota", 60, "Prefere atendimento no fim da tarde."), M("paciente", 42, "Consigo quinta depois das 16h?")],
    1: [M("equipe", 1500, "Olá, Bruno! Sua consulta está marcada para *quinta-feira*."), M("paciente", 1490, "Perfeito, obrigado!"), M("sistema", 180, "Lembrete: sua consulta é amanhã. Responda SIM para confirmar."), M("paciente", 170, "Sim, confirmado"), M("equipe", 165, "Combinado! Até amanhã.")],
    2: [M("paciente", 14, "Oi, queria saber o valor da consulta"), M("ia", 13, "Olá, Carla! Claro. Para qual atendimento você gostaria do valor?"), M("paciente", 4, "Avaliação"), M("ia", 3, "A avaliação é feita com hora marcada. Quer que eu veja as próximas datas?")],
    3: [M("paciente", 260, "Segue o comprovante", { anexos: [{ tipo: "FILE", nome: "comprovante.pdf", url: "" }] }), M("equipe", 240, "Recebido, Diego. Obrigado!")],
  };
  const conv = nomes.slice(0, 10).map((n, i) => { const c = cont[i], ms = falas[i] || [M("paciente", 300 + i * 400, "Olá, gostaria de remarcar a minha consulta."), M(i % 2 ? "ia" : "equipe", 290 + i * 400, "Claro! Posso ver as próximas datas para você.")], u = ms[ms.length - 1], hum = [0, 1, 3, 6].includes(i); falas[i] = ms;
    return { conversa_id: "wa:demo" + i, contato_id: c.id, paciente_id: c.paciente_id, nome: n, telefone: "55" + c.telefone, canal: i === 4 ? "instagram" : "whatsapp", com_humano: hum, assumida_por: i === 1 ? "eu" : i === 3 ? "a2" : null, assumida_nome: i === 1 ? "Você" : i === 3 ? "Recepção Teste" : null, finalizada_em: i > 7 ? ha(900) : null, ia_desligada: false, oculta: false, nao_lida: i === 0 || i === 2, departamento_id: hum ? (i === 3 ? "d2" : "d1") : null, ultima_papel: u.papel, ultima_texto: u.texto, ultima_em: u.em, atualizado_em: u.em }; });
  const at = [{ id: "a1", contato_id: "c0", tipo: "tarefa", texto: "Confirmar horário de quinta", vence_em: ha(-1440), concluida: false, criado_em: ha(50) }, { id: "a2", contato_id: "c0", tipo: "etapa", texto: "Novo contato → Solicitado", criado_em: ha(90) }], ids = (x) => +x.replace(/\D/g, "");
  const nada = () => toast("Demonstração: só mudou nesta tela, nada foi enviado."), FIL = { minhas: (c) => !c.finalizada_em && c.assumida_por === "eu", aguardando: (c) => !c.finalizada_em && c.com_humano && c.ultima_papel === "paciente", abertas: (c) => !c.finalizada_em && c.com_humano, ia: (c) => !c.finalizada_em && !c.com_humano && !c.ia_desligada, nao_lidas: (c) => c.nao_lida, finalizadas: (c) => !!c.finalizada_em, ocultas: (c) => c.oculta, todas: () => true };
  const passa = (k) => (c) => (k === "ocultas" ? c.oculta : !c.oculta) && FIL[k](c);
  return {
    conversas: async ({ filtro = "todas", busca = "", conversa }) => { const b = busca.toLowerCase(), d = busca.replace(/\D/g, "");
      for (const c of conv) { const x = Dp.find((y) => y.id === c.departamento_id); c.departamento = x?.nome; c.departamento_cor = x?.cor; }
      return { eu: { uid: "eu", atende: true, ve: true }, contagens: Object.fromEntries(Object.keys(FIL).map((k) => [k, conv.filter(passa(k)).length])), lista: conv.filter((c) => conversa ? c.conversa_id === conversa : passa(filtro)(c) && (!b || c.nome.toLowerCase().includes(b) || (d.length > 3 && c.telefone.includes(d)))).sort((x, y) => y.ultima_em.localeCompare(x.ultima_em)).map((c) => ({ ...c })) }; },
    async caixa(acao, p) {
      if (acao === "abrir_conversa") throw new Error("Demonstração: nenhuma conversa nova é aberta."); const c = conv.find((x) => x.conversa_id === p.conversaId), ms = falas[ids(p.conversaId)];
      if (acao === "historico") { c.nao_lida = false; return { mensagens: [...ms] }; } if (acao === "agendadas") return { agendadas: [] };
      const por = (papel, texto) => { ms.push(M(papel, 0, texto)); if (papel !== "nota") Object.assign(c, { ultima_papel: papel, ultima_texto: texto, ultima_em: ha(0) }); }, meu = { com_humano: true, assumida_por: "eu", assumida_nome: "Você", finalizada_em: null };
      if (acao === "responder") { por("equipe", p.texto); Object.assign(c, meu); } else if (acao === "nota") por("nota", p.texto); else if (acao === "assumir") Object.assign(c, meu); else if (acao === "devolver") Object.assign(c, { com_humano: false, assumida_por: null, assumida_nome: null });
      else if (acao === "finalizar") c.finalizada_em = ha(0); else if (acao === "reabrir") c.finalizada_em = null; else if (acao === "ia") c.ia_desligada = !p.ligada; else if (acao === "ocultar") c.oculta = p.oculta; else if (acao === "nao_lida") c.nao_lida = true; else if (acao === "transferir_departamento") c.departamento_id = p.departamentoId; else if (acao === "transferir_atendente") Object.assign(c, { com_humano: true, assumida_por: p.userId, assumida_nome: p.userId ? "Recepção Teste" : null });
      setTimeout(nada, 30); return { ok: true };
    },
    apoio: async () => ({ departamentos: Dp, atendentes: [{ id: "a2", nome: "Recepção Teste" }], rapidas: [{ id: "r1", atalho: "bomdia", texto: "Bom dia! Como podemos ajudar?" }, { id: "r2", atalho: "endereco", texto: "Nosso endereço está no nosso perfil. Quer que eu envie a localização?" }], funis, etapas, tags: T, motivos: [{ id: "x1", nome: "Achou caro" }, { id: "x2", nome: "Não respondeu mais" }], pode: { mover: true, contatos: true } }),
    resumo: async (f) => etapas.filter((e) => e.funil_id === f).map((e) => { const l = neg.filter((n) => n.etapa_id === e.id && n.status === "aberto"); return { etapa_id: e.id, abertos: l.length, valor: l.reduce((s, n) => s + (n.valor || 0), 0), ganhos_30d: e.ordem === 3 ? 12 : 0, perdidos_30d: e.ordem === 4 ? 3 : 0 }; }),
    negocios: async ({ etapa, funil, busca, fechados, de = 0, quantos = 25 }) => neg.filter((n) => (!etapa || n.etapa_id === etapa) && (!funil || n.funil_id === funil) && (fechados ? n.status !== "aberto" : n.status === "aberto") && (!busca || n.contato.nome.toLowerCase().includes(busca.toLowerCase()))).slice(de, de + quantos),
    async mudarNegocio(id, patch) { const n = neg.find((x) => x.id === id); Object.assign(n, patch, patch.status && patch.status !== "aberto" ? { fechado_em: ha(0) } : {}, patch.etapa_id ? { entrou_na_etapa_em: ha(0) } : {}); setTimeout(nada, 30); },
    async ficha({ contato, telefone }) { const c = cont.find((x) => x.id === contato) || cont.find((x) => telefone?.endsWith(x.telefone)); return { contato: c || null, negocios: neg.filter((n) => n.contato_id === c?.id).slice(0, 3), atividades: at.filter((a) => a.contato_id === c?.id), consultas: c?.paciente_id || c?.id === "c0" ? [{ id: "k1", inicio: ha(-2880), status: "agendado", profissional: { nome: "Profissional Teste" } }, { id: "k2", inicio: ha(40000), status: "finalizado", profissional: { nome: "Profissional Teste" } }] : [] }; },
    async anotar(x) { at.unshift({ id: "a" + q++, contato_id: x.contato, tipo: x.tipo, texto: x.texto, vence_em: x.vence, concluida: false, criado_em: ha(0) }); }, async concluir(id, s) { at.find((a) => a.id === id).concluida = s; },
    async tag(c, t, por) { const k = cont.find((x) => x.id === c); k.tags = por ? [...k.tags, { tag_id: t }] : k.tags.filter((x) => x.tag_id !== t); }, async anexar(a) { return { path: "demo", nome: a.name, mime: a.type }; },
  };
}
});
