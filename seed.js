// Gera dados de demonstração. Uso: npm run seed  (SEED_PASSWORD fixa a senha; sem ela, uma senha aleatória é exibida uma única vez)
const fs = require("fs"), path = require("path"), crypto = require("crypto"), auth = require("./src/auth"), T = require("./src/time");
const DB = process.env.DATA_FILE || path.join(__dirname, "data.json");
const sectors = [["pronto-atendimento", "Pronto Atendimento"], ["internacao", "Internação"], ["raio-x", "Raio-X"], ["recepcao", "Recepção"], ["laboratorio", "Laboratório"], ["maternidade", "Maternidade"]].map(([slug, name], i) => ({ id: i + 1, slug, name, description: "Pesquisa de experiência do setor.", active: true, createdAt: new Date().toISOString() }));
const teams = ["Equipe Horizonte", "Equipe Cuidado", "Equipe Acolher"];
const general = { id: "general", scope: "global", title: "Como foi sua experiência hoje?", helpText: "Escolha uma nota de 1 a 10. 1 significa muito insatisfeito e 10 muito satisfeito.", type: "numeric", scaleMax: 10, labels: ["1 — Muito insatisfeito", "10 — Muito satisfeito"], criticalLimit: 4, positiveLimit: 8, required: true, order: 0, active: true, version: 1 };
const questions = {};
sectors.forEach((s) => (questions[s.slug] = [{ id: `q-${s.slug}-1`, title: "Conte um pouco mais sobre o atendimento", helpText: "Sua resposta ajuda a melhorar o cuidado.", type: "faces", labels: ["Muito insatisfeito", "Insatisfeito", "Neutro", "Satisfeito", "Muito satisfeito"], options: [], required: false, order: 1, active: true, stage: "Geral do Setor", version: 1 }]));
// Perguntas específicas de exemplo: cada uma pertence a UM setor (não existem perguntas compartilhadas). A pergunta geral é separada.
const exemplos = { recepcao: "Como avalia o atendimento na recepção?", "pronto-atendimento": "Como foi seu atendimento no pronto atendimento?", internacao: "Como avalia o atendimento durante sua internação?" };
for (const [slug, title] of Object.entries(exemplos)) questions[slug].push({ id: `q-${slug}-2`, title, helpText: "Escolha a carinha que melhor representa sua experiência.", type: "faces", labels: ["Muito insatisfeito", "Insatisfeito", "Neutro", "Satisfeito", "Muito satisfeito"], options: [], required: false, order: 2, active: true, stage: "Atendimento", version: 1 });

// Respostas de demonstração (determinísticas), notas de 1 a 10 ao longo de 60 dias.
let seed = 42;
const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const weights = [2, 2, 3, 3, 5, 7, 12, 21, 25, 20];
const pick = () => { let r = rnd() * 100, i = 0; while (i < 9 && (r -= weights[i]) > 0) i++; return i + 1; };
const texts = {
  elogio: ["Atendimento muito atencioso e rápido.", "A equipe foi muito cuidadosa.", "Ambiente limpo e confortável.", "Explicaram tudo com clareza.", "Muito acolhimento neste momento especial."],
  sugestao: ["Seria útil indicar o tempo de espera.", "Mais cadeiras na sala de espera ajudariam.", "Sinalização poderia ser mais clara."],
  reclamacao: ["Esperei mais do que o esperado.", "Preciso de retorno da Ouvidoria.", "Fui chamado e ninguém me atendeu por muito tempo.", "Faltou informação sobre o procedimento."],
};
const now = Date.now(), responses = [];
for (let i = 0; i < 120; i++) {
  const sector = sectors[Math.floor(rnd() * sectors.length)].slug;
  let rating = pick();
  if (sector === "recepcao" && rnd() < 0.35) rating = Math.max(1, rating - 2);
  if (sector === "maternidade" && rnd() < 0.3) rating = Math.min(10, rating + 1);
  const ageDays = Math.floor(rnd() * 60);
  const withMsg = rnd() < 0.3 || rating <= 3, type = rating <= 4 ? "reclamacao" : rating >= 9 ? "elogio" : "sugestao";
  const anonymous = !(type === "reclamacao" && rnd() < 0.4), hour = 7 + Math.floor(rnd() * 15), minute = Math.floor(rnd() * 60);
  // Horário local do hospital (Brasília, UTC-3): data/hora e expediente ficam coerentes entre si.
  const base = new Date(now - ageDays * 86400000 - 3 * 3600000);
  let created = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hour + 3, minute));
  if (created.getTime() > now) created = new Date(created.getTime() - 86400000);
  responses.push({
    id: i + 1, rating, sectorSlug: sector,
    manifestationType: withMsg ? type : null,
    message: withMsg ? texts[type][Math.floor(rnd() * texts[type].length)] : "",
    anonymous, phone: anonymous ? "" : `(11) 9${String(Math.floor(rnd() * 90000000) + 10000000)}`.replace(/(\d{5})(\d{4})$/, "$1-$2"),
    privacy: true, imageConsent: false,
    attendanceType: { "pronto-atendimento": "Urgência e emergência", internacao: "Internação", "raio-x": "Exame ou diagnóstico", recepcao: "Consulta ou ambulatório", laboratorio: "Exame ou diagnóstico", maternidade: "Maternidade" }[sector] || null,
    shift: T.shiftAt(created, { timezone: T.DEFAULT_TZ, shifts: T.DEFAULT_SHIFTS }), team: teams[i % 3],
    status: !withMsg ? "novo" : ageDays < 7 ? (rnd() < 0.5 ? "novo" : "em análise") : ageDays < 20 ? ["em análise", "em andamento", "respondida", "concluída"][Math.floor(rnd() * 4)] : rnd() < 0.7 ? "concluída" : "respondida",
    createdAt: created.toISOString(),
    answers: [{ questionId: "general", value: rating, snapshot: general }],
  });
}
responses.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
const password = process.env.SEED_PASSWORD || crypto.randomBytes(9).toString("base64url");
const mk = (id, name, email, role, sectorSlugs) => ({ id, name, email, password: auth.hashPassword(password), role, sectorSlugs, active: true });
const data = {
  sectors, teams,
  users: [mk(1, "Ana Admin", "admin@voz.local", "SUPER_ADMIN", []), mk(2, "Juliana Ouvidoria", "ouvidoria@voz.local", "OUVIDORIA", []), mk(3, "Carlos Gestor", "gestao@voz.local", "ADMIN_SETOR", ["pronto-atendimento", "internacao"]), mk(4, "Rita Recepção", "setor@voz.local", "ADMIN_SETOR", ["recepcao"])],
  survey: { general, questions },
  terms: { global: { id: "term-global", text: "Sua participação é voluntária. Você pode responder anonimamente. Caso informe seu telefone, ele será usado exclusivamente pela Ouvidoria ou equipe autorizada para retorno. O hospital trata seus dados conforme a legislação aplicável. Para dúvidas, contate os canais oficiais do hospital.", active: true, version: 1, updatedAt: new Date().toISOString() }, sectors: {} },
  imageTerms: { global: { id: "image-global", text: "Autorizo, de forma opcional, o uso da minha imagem para a finalidade específica informada pelo hospital. Esta autorização não é necessária para participar da pesquisa.", active: false, version: 1, attachment: null }, sectors: {} },
  auditLogs: [], responses,
};
fs.writeFileSync(DB, JSON.stringify(data, null, 2));
console.log("Dados de demonstração criados.");
console.log("Usuários: admin@voz.local, ouvidoria@voz.local, gestao@voz.local, setor@voz.local");
console.log(process.env.SEED_PASSWORD ? "Senha: definida por SEED_PASSWORD." : "Senha gerada (anote, não será exibida novamente): " + password);
