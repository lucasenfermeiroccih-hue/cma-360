# CMA 360 — Sistema Integrado de Gestão do Centro Médico Avelar

Painel de gestão do Centro Médico Avelar (financeiro, CMA+, marketing, agenda,
pessoas, compras, qualidade, estratégia e relatórios), rodando fora do Claude e
sem Lovable: é um site estático que fala direto com o Supabase do Avelar.

## Como está montado

| Arquivo | O que é |
|---|---|
| `index.html` | A página do painel (a mesma que rodava como artifact no Claude, versão 3.0). |
| `estilo.css` | Design system: as mesmas cores, fontes, sombras e botões do sistema do Avelar (tema claro e escuro). |
| `marca/`, `manifest.webmanifest` | Ícones das clínicas e do painel; permitem instalar o CMA 360 na tela inicial do celular. |
| `cma360-ponte.js` | Liga a página ao Supabase: login, leitura e gravação dos documentos, tempo real, arquivos e downloads. Substitui o `window.claude` do Claude. |
| `config.js` | Endereço do Supabase do Avelar e a chave **pública** (publicável); lista de sistemas da tela de entrada (`CMA360_SISTEMAS`). |
| `vendor/supabase-2.120.0.js` | Biblioteca oficial do Supabase para o navegador (cópia fixa, sem depender de CDN). |
| `vercel.json` | Publicação na Vercel. |

### Dados

Tudo fica na tabela `public.cma360_docs` do Supabase do Avelar (projeto
`shahlfscrmigoneobxfc`), uma linha por documento:

- `colecao`: o caminho da coleção (`atendimentos`, `titulos`, `config`, `auditoria/<uid>/dias`…);
- `id`, `dados` (JSON) e `versao` (cada gravação confere a versão, para ninguém
  sobrescrever a alteração de outra pessoa sem ver).

A Edge Function `cma360-sincronizar` traz do Vitta Link, a cada 15 minutos, os
atendimentos, contratos e mensalidades do CMA+, o CRM e a agenda (paciente só
como código). Esses registros chegam só para leitura no painel.

### Tela de entrada

"Onde você quer entrar?" mostra um ícone por sistema: Neuropsiquiatria, Centro
Médico Avelar e CMA 360. Os dois primeiros são atalhos para o sistema de cada
clínica, que tem banco e login próprios; o CMA 360 só tem dados do Avelar.
A escolha vale para a aba; "Trocar de sistema", no menu, abre os outros.

### Modo demonstração

Em Configurações gerais. Todas as telas passam a mostrar dados fictícios e a
ponte recusa qualquer gravação (`window.cma360Demo`) até ele ser desligado.

### Quem entra

A mesma conta do sistema da clínica (Vitta Link do Avelar):

- **gestor** → acesso de Editor (todas as áreas);
- contas listadas em `public.cma360_acessos` → também gestor, só no CMA 360
  (ver `supabase/20261224_cma360_acessos.sql`);
- demais papéis → sem acesso (desde 25/11/2026 a secretaria também não entra).

Senha esquecida: redefinir em https://sistema.centromedicoavelar.com ("Esqueci a senha").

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
