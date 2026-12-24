// Painéis de gestão. Cada clínica tem o próprio banco (Supabase), o próprio login e as próprias regras.
// A chave aqui é a PÚBLICA: quem decide o que cada pessoa lê e grava são as regras do
// banco de cada clínica (cma360_papel / cma360_pode).
window.CMA360_CLINICAS = {
  avelar: {
    id: "avelar", nome: "Centro Médico Avelar", curto: "Avelar", artigo: "O", marca: "/marca/avelar.svg", cor: "#165B5A",
    supabaseUrl: "https://shahlfscrmigoneobxfc.supabase.co", supabaseKey: "sb_publishable_iq2XNEd7i37jWEYigWeTcw_NBhNrM3F", sessao: "cma360-sessao",
    sistema: "https://sistema.centromedicoavelar.com", clube: true, regiao: "Avelar e Paty do Alferes", endereco: "Rua Antônio de Mattos, 260 — Avelar, Paty do Alferes/RJ",
    exemploPagina: "https://centromedicoavelar.com.br/cma-plus", ocultas: [],
  },
  neuro: {
    id: "neuro", nome: "Clínica Neuropsiquiatria", curto: "Neuropsiquiatria", artigo: "A", marca: "/marca/neuro.png", cor: "#0B5A96",
    supabaseUrl: "https://nmqwqawfgbidvxhbynxo.supabase.co", supabaseKey: "sb_publishable_gXK9lQNOty18fFWbjW4lCg_x6PGiwBm", sessao: "cma360-sessao-neuro",
    sistema: "https://vittalinkneuro.com", clube: false, // sem CMA+
    soSistema: true, // atendimento, despesa e repasse se registram só no sistema da clínica
    ocultas: ["cma", "mk_rel", "c_cmares", "projecoes", "lucros", "investimentos", "socias", "mk_vitta"],
  },
};

// Portas da tela de entrada: `painel` abre a gestão da clínica aqui; `url` abre o sistema dela.
window.CMA360_SISTEMAS = [
  { id: "neuro", grupo: "Sistema da clínica", nome: "Neuropsiquiatria", texto: "Agenda, pacientes e atendimento", icone: "/marca/neuro.png", cor: "#0B5A96", url: "https://vittalinkneuro.com" },
  { id: "avelar", grupo: "Sistema da clínica", nome: "Centro Médico Avelar", texto: "Agenda, pacientes e atendimento", icone: "/marca/avelar.svg", cor: "#165B5A", url: "https://sistema.centromedicoavelar.com" },
  { id: "g-neuro", grupo: "Painel de gestão", nome: "Gestão da Neuropsiquiatria", texto: "Financeiro, agenda, metas e qualidade", icone: "/marca/neuro.png", cor: "#0B5A96", painel: "neuro" },
  { id: "g-avelar", grupo: "Painel de gestão", nome: "Gestão do Centro Médico Avelar", texto: "Financeiro, CMA+, metas e qualidade", icone: "/marca/cma360.svg", cor: "#284B63", painel: "avelar" },
];
