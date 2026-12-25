/* CMA 360 — versão publicada e aviso de versão nova.
   A cada publicação a Vercel escreve versao.json (buildCommand em vercel.json); ninguém edita à mão.
   Vale para o site e para o aplicativo instalado, que abre este mesmo endereço. */
(() => {
  "use strict";
  let minha = null, visto = 0;
  const ler = async () => { try { const r = await fetch("/versao.json", { cache: "no-store" }); const v = r.ok ? await r.json() : null; return v && v.id ? v : null; } catch (e) { return null; } };
  const texto = (v) => { const d = new Date(v.em); return isNaN(d) ? "" : `Versão de ${d.toLocaleDateString("pt-BR")}, ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`; };
  function mostrar() { // a tela de entrada é refeita ao trocar de sistema: por isso confere de novo
    if (!minha) return; for (const onde of [document.querySelector("#cmaEntrada .esc"), document.getElementById("peMenu")]) if (onde && !onde.querySelector(".versao")) { const p = document.createElement("p"); p.className = "versao"; p.textContent = texto(minha); onde.appendChild(p); }
  }
  function avisar() {
    if (document.getElementById("versaoNova")) return; const a = document.createElement("div"); a.id = "versaoNova"; a.setAttribute("role", "status");
    a.innerHTML = '<span>Nova versão disponível</span><button type="button" class="sm pri">Atualizar</button><button type="button" class="sm">Depois</button>';
    const [ja, depois] = a.querySelectorAll("button"); ja.onclick = () => location.reload(); depois.onclick = () => { a.remove(); visto = Date.now() + 36e5; }; // volta a avisar em 1 hora
    document.body.appendChild(a);
  }
  async function conferir() { if (document.hidden || Date.now() < visto) return; visto = Date.now() + 6e4; const v = await ler(); if (!v) return; if (!minha) { minha = v; mostrar(); } else if (v.id !== minha.id) avisar(); }
  addEventListener("DOMContentLoaded", () => { conferir(); new MutationObserver(mostrar).observe(document.body, { childList: true }); });
  document.addEventListener("visibilitychange", conferir); addEventListener("focus", conferir); setInterval(conferir, 6e5);
})();
