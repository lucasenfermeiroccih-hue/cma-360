// Endereço do banco do Centro Médico Avelar (Supabase) e a chave PÚBLICA dele.
// A chave publicável pode ficar no código: quem decide o que cada pessoa lê e
// grava são as regras do próprio banco (cma360_papel / cma360_pode).
window.CMA360_CONFIG = {
  supabaseUrl: "https://shahlfscrmigoneobxfc.supabase.co",
  supabaseKey: "sb_publishable_iq2XNEd7i37jWEYigWeTcw_NBhNrM3F",
};

// Portas da tela de entrada. Sem `url` = este próprio painel.
window.CMA360_SISTEMAS = [
  { id: "neuro", nome: "Neuropsiquiatria", texto: "Sistema da clínica: agenda, pacientes e atendimento", icone: "/marca/neuro.png", cor: "#0B5A96", url: "https://vittalinkneuro.com" },
  { id: "avelar", nome: "Centro Médico Avelar", texto: "Sistema da clínica: agenda, pacientes e atendimento", icone: "/marca/avelar.svg", cor: "#165B5A", url: "https://sistema.centromedicoavelar.com" },
  { id: "cma360", nome: "CMA 360", texto: "Gestão do Centro Médico Avelar: financeiro, metas e qualidade", icone: "/marca/cma360.svg", cor: "#284B63" },
];
