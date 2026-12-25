# CMA 360 — Gestão das clínicas

Painel de gestão do Centro Médico Avelar e da Clínica Neuropsiquiatria
(financeiro, marketing, agenda, pessoas, compras, qualidade, estratégia e
relatórios), sem Lovable: é um site estático que fala direto com o Supabase da
clínica escolhida na entrada. Cada clínica tem banco, login e dados próprios;
nada é misturado.

## Como está montado

| Arquivo | O que é |
|---|---|
| `index.html` | A página do painel (a mesma que rodava como artifact no Claude, versão 3.0). |
| `estilo.css` | Design system: as mesmas cores, fontes, sombras e botões do sistema do Avelar (tema claro e escuro). |
| `marca/`, `manifest.webmanifest` | Ícones das clínicas e do painel; permitem instalar o CMA 360 na tela inicial do celular. |
| `cma360-ponte.js` | Liga a página ao Supabase: login, leitura e gravação dos documentos, tempo real, arquivos e downloads. Substitui o `window.claude` do Claude. |
| `atendimento.js` | Telas **Conversas** (WhatsApp) e **Funis**. Leem e respondem pelo próprio sistema da clínica (`window.claude.use("vitta")`), com a permissão da pessoa; nada é copiado para o painel. |
| `estudio.js` | **Estúdio de Conteúdo**: quadro do mês, calendário, montar o mês e briefing da marca (`mk_conteudos` e `mk_config/marca`). |
| `config.js` | Uma ficha por clínica (`CMA360_CLINICAS`: Supabase, chave **pública**, marca e o que ela não usa) e as portas da tela de entrada (`CMA360_SISTEMAS`). |
| `supabase/neuro/` | O que foi criado no banco da Neuropsiquiatria: tabelas do painel, sincronização e agendamento. |
| `vendor/supabase-2.120.0.js` | Biblioteca oficial do Supabase para o navegador (cópia fixa, sem depender de CDN). |
| `vercel.json` | Publicação na Vercel. |

### Dados

Tudo fica na tabela `public.cma360_docs` do Supabase de cada clínica (Avelar:
`shahlfscrmigoneobxfc`; Neuropsiquiatria: `nmqwqawfgbidvxhbynxo`), uma linha
por documento:

- `colecao`: o caminho da coleção (`atendimentos`, `titulos`, `config`, `auditoria/<uid>/dias`…);
- `id`, `dados` (JSON) e `versao` (cada gravação confere a versão, para ninguém
  sobrescrever a alteração de outra pessoa sem ver).

No Avelar, a Edge Function `cma360-sincronizar` traz do Vitta Link, a cada 15 minutos, os
atendimentos, contratos e mensalidades do CMA+, o CRM e a agenda (paciente só
como código). Esses registros chegam só para leitura no painel.

Na Neuropsiquiatria, a função do banco `cma360_sincronizar()` faz o mesmo a cada
15 minutos (tarefa `cma360-sincronizar` do pg_cron) e só grava o que mudou. Ela
lê as tabelas da clínica e escreve apenas em `cma360_docs`. O painel começa em
novembro de 2026.

### Diferenças da Neuropsiquiatria (`clube: false`, `soSistema: true`)

- Sem CMA+, projeções, investimentos e lucros entre sócias.
- Consulta, agendamento, recebimento, despesa e repasse se registram só no
  sistema da clínica; no painel são leitura.
- A conferência com o extrato fica em `config/conciliado`, à parte dos registros
  do sistema.
- `tributosRegra: "maior"`: vale a estimativa enquanto os tributos lançados no
  mês forem menores que ela.

### Aplicativo no computador

A tela de entrada se instala como aplicativo (`manifest.webmanifest`): botão na própria tela, menu do Chrome, ou Safari → Arquivo → Adicionar ao Dock. O botão direito no ícone abre cada sistema direto (`/?abrir=neuro`, `avelar`, `g-neuro`, `g-avelar`).

### Versão e atualização

O aplicativo instalado abre este mesmo endereço: publicar em `main` já atualiza todos. A Vercel grava `versao.json` a cada publicação e `versao.js` mostra a data da versão e avisa "Nova versão disponível" em quem está com a tela aberta. A atualização só acontece quando a pessoa clica, para não apagar o que ela digita.

### Conversas e funis

- A lista vem da função `cma360_conversas` (`supabase/20261225_cma360_conversas.sql`, só leitura, nas duas clínicas). A tela atualiza a cada 20 s, só quando está aberta e visível.
- Ler e responder usa a Edge Function `ia-caixa` do sistema. Ela só aceita gestor e recepção; para outro perfil, a tela mostra a lista e explica o que falta.
- Mover, ganhar ou perder um cartão vale no sistema e dispara as automações do funil.
- Módulos em arquivos próprios se registram em `window.CMA360_MODULOS` e recebem do `index.html` o que usam. Uma tela com dados próprios define `VIEWS.x.vivo` para não ser redesenhada enquanto alguém digita.

### Tela de entrada

"Onde você quer entrar?" mostra quatro ícones: o sistema de cada clínica
(atalhos) e o painel de gestão de cada uma. A escolha do painel vale para a aba;
"Trocar de sistema", no menu, abre os outros.

### Modo demonstração

Em Configurações gerais. Todas as telas passam a mostrar dados fictícios e a
ponte recusa qualquer gravação (`window.cma360Demo`) até ele ser desligado.

### Quem entra

A mesma conta do sistema da clínica escolhida:

- **gestor** → acesso de Editor (todas as áreas);
- contas listadas em `public.cma360_acessos` → também gestor, só no CMA 360
  (ver `supabase/20261224_cma360_acessos.sql`);
- demais papéis → sem acesso (desde 25/11/2026 a secretaria também não entra).

Senha esquecida: redefinir no sistema da própria clínica ("Esqueci a senha").

Quem decide é o banco (funções `cma360_papel` e `cma360_pode`, regras RLS e o
gatilho `cma360_docs_trava`), não a página. Se a clínica exige verificação em
duas etapas, o painel pede o código do aplicativo autenticador.

## Rodar no computador

```bash
python3 -m http.server 8080
# abra http://localhost:8080
```

## Publicar

Na Vercel: importar este repositório, sem comando de build (site estático,
diretório raiz). Qualquer serviço de site estático também serve.

## Limitações conhecidas

- **Assistente de IA**: os botões de IA não aparecem fora do Claude.
- **Arquivos enviados** vão para a pasta privada `cma360-arquivos` do Storage e
  abrem por link temporário (5 minutos).
- **Apagar documentos** não é permitido (o banco não tem regra de exclusão),
  igual ao painel original.
