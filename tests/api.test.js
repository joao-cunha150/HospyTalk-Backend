// Testes da API real em banco temporário (DATA_FILE): nunca tocam no backend/data.json.
const test = require("node:test"), assert = require("node:assert/strict"), { spawn } = require("node:child_process"), path = require("node:path"), fs = require("node:fs"), os = require("node:os");
const PW = "Teste@12345", FILE = path.join(os.tmpdir(), `voz-test-${process.pid}.json`);
let srv, B;
const start = async (port, extra = {}, file = FILE) => {
  const s = spawn("node", [path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: port, DATA_FILE: file, SEED_PASSWORD: PW, ...extra }, stdio: "ignore" });
  for (let n = 0; n < 60; n++) { try { await fetch(`http://localhost:${port}/api/sectors`); return s; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  throw Error("servidor não subiu");
};
const call = (u, o = {}, t, base = B) => fetch(base + u, { ...o, headers: { "Content-Type": "application/json", ...(t ? { Authorization: "Bearer " + t } : {}), ...o.headers }, body: o.body && typeof o.body !== "string" ? JSON.stringify(o.body) : o.body });
const login = (email, password = PW, base = B) => call("/api/login", { method: "POST", body: { email, password } }, null, base);
const tok = async (email) => (await (await login(email)).json()).token;
// O limite de envios públicos (padrão: 60 a cada 10 min por IP) é elevado só neste servidor de testes, que envia muitas respostas.
test.before(async () => { fs.rmSync(FILE, { force: true }); srv = await start(3190, { RATE_RESPONSES: "100000" }); B = "http://localhost:3190"; });
test.after(() => { srv.kill(); fs.rmSync(FILE, { force: true }); });

test("setores e pesquisa pública", async () => {
  assert.ok((await (await call("/api/sectors")).json()).length >= 6);
  const g = (await (await call("/api/survey?sector=recepcao")).json()).questions.at(-1);
  assert.equal(g.id, "general"); assert.equal(g.scaleMax, 10);
});
test("login: inválido 401, válido devolve token assinado e senha fica em hash", async () => {
  assert.equal((await login("admin@voz.local", "errada")).status, 401);
  const r = await (await login("admin@voz.local")).json();
  assert.match(r.token, /^[\w-]+\.[\w-]+$/); assert.equal(r.user.role, "SUPER_ADMIN"); assert.equal(r.user.password, undefined);
  assert.ok(JSON.parse(fs.readFileSync(FILE)).users.every((u) => u.password.startsWith("scrypt$")));
});
test("token forjado ou adulterado é recusado", async () => {
  const forged = Buffer.from(JSON.stringify({ id: 1, role: "SUPER_ADMIN" })).toString("base64url");
  assert.equal((await call("/api/dashboard", {}, forged)).status, 401);
  const t = await tok("setor@voz.local");
  assert.equal((await call("/api/dashboard", {}, t.slice(0, -3) + "AAA")).status, 401);
  assert.equal((await call("/api/dashboard")).status, 401);
});
test("senha antiga em texto puro é migrada para hash no login", async () => {
  const f = path.join(os.tmpdir(), `voz-legacy-${process.pid}.json`), d = JSON.parse(fs.readFileSync(FILE));
  d.users[0].password = "antiga123"; fs.writeFileSync(f, JSON.stringify(d));
  const s = await start(3191, {}, f);
  try { assert.equal((await login("admin@voz.local", "antiga123", "http://localhost:3191")).status, 200); assert.ok(JSON.parse(fs.readFileSync(f)).users[0].password.startsWith("scrypt$")); }
  finally { s.kill(); fs.rmSync(f, { force: true }); }
});
test("módulo auth: hash, token expirado", () => {
  const a = require("../src/auth");
  assert.ok(a.verifyPassword("x", a.hashPassword("x"))); assert.ok(!a.verifyPassword("y", a.hashPassword("x")));
  assert.equal(a.verifyToken(a.signToken({ id: 1 }, -1)), null); assert.equal(a.verifyToken(a.signToken({ id: 7 })).id, 7);
});
test("escopo por perfil: gestor só vê seu setor e nunca telefone", async () => {
  const t = await tok("setor@voz.local"), m = await (await call("/api/manifestations", {}, t)).json();
  assert.ok(m.length > 0 && m.every((x) => x.sectorSlug === "recepcao" && !x.phone && !x.notes));
  const csv = await (await call("/api/export", {}, t)).text();
  assert.doesNotMatch(csv.split("\r\n")[0], /Telefone/);
  assert.match(await (await call("/api/export", {}, await tok("admin@voz.local"))).text(), /Telefone/);
});
test("fluxo: paciente responde, Ouvidoria trata, gestor não altera", async () => {
  const body = { sectorSlug: "recepcao", privacy: true, anonymous: false, phone: "(11) 90000-0000", manifestationType: "reclamacao", message: "Teste", answers: [{ questionId: "general", value: 2 }] };
  const r = await call("/api/responses", { method: "POST", body }); assert.equal(r.status, 201); const { id } = await r.json();
  const ouv = await tok("ouvidoria@voz.local"), ger = await tok("setor@voz.local");
  assert.equal((await call(`/api/manifestations/${id}`, { method: "PATCH", body: { status: "concluída" } }, ger)).status, 403);
  assert.equal((await call(`/api/manifestations/${id}`, { method: "PATCH", body: { status: "xx" } }, ouv)).status, 400);
  const ok = await (await call(`/api/manifestations/${id}`, { method: "PATCH", body: { status: "em análise", note: "Liguei ao paciente" } }, ouv)).json();
  assert.equal(ok.manifestation.status, "em análise"); assert.equal(ok.manifestation.notes[0].by, "Juliana Ouvidoria");
  const mine = (await (await call("/api/manifestations?sector=recepcao", {}, ouv)).json()).find((x) => x.id === id);
  assert.equal(mine.phone, "(11) 90000-0000");
  assert.equal((await call("/api/responses", { method: "POST", body: { ...body, answers: [] } })).status, 400);
});
test("filtro por período e relatório com comparação", async () => {
  const t = await tok("admin@voz.local"), to = new Date().toISOString().slice(0, 10), from = new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
  const all = await (await call("/api/dashboard", {}, t)).json(), per = await (await call(`/api/dashboard?from=${from}&to=${to}`, {}, t)).json();
  assert.ok(per.total > 0 && per.total < all.total);
  const rep = await (await call(`/api/report?from=${from}&to=${to}`, {}, t)).json();
  assert.equal(rep.current.total, per.total); assert.ok(rep.previous.total > 0); assert.equal(rep.previousPeriod.to, new Date(Date.parse(from) - 864e5).toISOString().slice(0, 10));
  assert.equal(rep.bySector.length, 6); assert.ok(rep.current.nps.value >= -100 && rep.current.nps.value <= 100);
  assert.equal((await (await call("/api/report?from=lixo", {}, t)).json()).from, null);
});
test("usuários: CRUD, validações e proteções", async () => {
  const t = await tok("admin@voz.local"), p = (u, b, m = "POST") => call(u, { method: m, body: b }, t);
  assert.equal((await call("/api/admin/users", {}, await tok("setor@voz.local"))).status, 403);
  const list = await (await call("/api/admin/users", {}, t)).json(); assert.ok(list.every((u) => !u.password));
  assert.equal((await p("/api/admin/users", { name: "A", email: "x", role: "OUVIDORIA", password: PW })).status, 400);
  assert.equal((await p("/api/admin/users", { name: "A", email: "admin@voz.local", role: "OUVIDORIA", password: PW })).status, 400);
  assert.equal((await p("/api/admin/users", { name: "A", email: "g@x.com", role: "ADMIN_SETOR", sectorSlugs: [], password: PW })).status, 400);
  assert.equal((await p("/api/admin/users", { name: "A", email: "a@x.com", role: "OUVIDORIA", password: "123" })).status, 400);
  const c = await p("/api/admin/users", { name: "Novo", email: "Novo@X.com", role: "ADMIN_SETOR", sectorSlugs: ["raio-x", "inexistente"], password: "Senha#2026" }); assert.equal(c.status, 201);
  const u = (await c.json()).user; assert.deepEqual(u.sectorSlugs, ["raio-x"]); assert.equal(u.email, "novo@x.com");
  assert.equal((await login("novo@x.com", "Senha#2026")).status, 200);
  assert.equal((await p(`/api/admin/users/${u.id}`, { active: false }, "PATCH")).status, 200);
  assert.equal((await login("novo@x.com", "Senha#2026")).status, 401);
  assert.equal((await p("/api/admin/users/1", { role: "OUVIDORIA" }, "PATCH")).status, 400);
  assert.equal((await p("/api/admin/users/1", { active: false }, "PATCH")).status, 400);
});
test("troca de senha do próprio usuário", async () => {
  const t = await tok("ouvidoria@voz.local"), ch = (current, next) => call("/api/me/password", { method: "PATCH", body: { current, next } }, t);
  assert.equal((await ch("errada", "NovaSenha#1")).status, 400); assert.equal((await ch(PW, "curta")).status, 400);
  assert.equal((await ch(PW, "NovaSenha#1")).status, 200); assert.equal((await login("ouvidoria@voz.local", "NovaSenha#1")).status, 200);
  assert.equal((await (await call("/api/me", {}, t)).json()).role, "OUVIDORIA");
});
test("termos e auditoria: só Admin Total", async () => {
  const a = await tok("admin@voz.local"), g = await tok("gestao@voz.local");
  assert.equal((await call("/api/admin/terms", {}, g)).status, 403); assert.equal((await call("/api/admin/audit", {}, g)).status, 403);
  const r = await call("/api/admin/terms/recepcao", { method: "PUT", body: { text: "Termo da recepção" } }, a); assert.equal(r.status, 200);
  assert.equal((await (await call("/api/survey?sector=recepcao")).json()).term.text, "Termo da recepção");
  assert.ok((await (await call("/api/admin/audit", {}, a)).json()).length > 0);
});
// A pasta do frontend só existe no projeto único; no repositório separado do backend estes testes são dispensados.
const HAS_FRONTEND = fs.existsSync(path.join(__dirname, "..", "..", "frontend", "index.html"));
const rootPkg = () => { for (const f of [path.join(__dirname, "..", "package.json"), path.join(__dirname, "..", "..", "package.json")]) try { const j = JSON.parse(fs.readFileSync(f, "utf8")); if (/^hospytalk/.test(j.name)) return j; } catch {} return {}; };
test("cabeçalhos de segurança nas respostas da API", async () => {
  const r = await fetch(B + "/api/sectors"); assert.match(r.headers.get("content-security-policy"), /default-src 'self'/); assert.equal(r.headers.get("x-frame-options"), "DENY"); assert.equal(r.headers.get("x-content-type-options"), "nosniff");
});
test("rotas do frontend e arquivos estáticos (modo único)", { skip: !HAS_FRONTEND && "sem a pasta frontend (repositório do backend)" }, async () => {
  for (const p of ["/pesquisa/recepcao", "/login", "/dashboard", "/tv-wall", "/blackboard"]) assert.equal((await fetch(B + p)).status, 200, p);
  const r = await fetch(B + "/"); assert.match(r.headers.get("content-security-policy"), /default-src 'self'/); assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal((await fetch(B + "/%2e%2e/backend/server.js")).status === 200 && (await (await fetch(B + "/%2e%2e/backend/server.js")).text()).includes("createServer"), false);
});
test("limitador: login bloqueia após falhas repetidas (429)", async () => {
  const s = await start(3192), base = "http://localhost:3192"; let last;
  try { for (let i = 0; i < 9; i++) last = (await login("admin@voz.local", "x" + i, base)).status; assert.equal(last, 429); assert.equal((await login("admin@voz.local", PW, base)).status, 429); }
  finally { s.kill(); }
});

// ===== Expedientes, fuso horário, relatórios, profissional, perguntas e permissões =====
const T = require("../src/time");
const ADM = () => tok("admin@voz.local"), GES = () => tok("setor@voz.local"), OUV = async () => { const r = await login("ouvidoria@voz.local"); return (await (r.ok ? r : await login("ouvidoria@voz.local", "NovaSenha#1")).json()).token; }; // o teste de troca de senha altera esta senha
const send = (u, m, b, t) => call(u, { method: m, body: b }, t);
test("fuso e expedientes: limites e madrugada (America/Sao_Paulo)", () => {
  const c = { timezone: "America/Sao_Paulo", shifts: T.DEFAULT_SHIFTS };
  const at = (iso) => T.shiftAt(iso, c);
  assert.equal(at("2026-11-08T08:59:00Z"), "noite"); // 05:59 local
  assert.equal(at("2026-11-08T09:00:00Z"), "manhã"); // 06:00
  assert.equal(at("2026-11-08T14:59:00Z"), "manhã"); // 11:59
  assert.equal(at("2026-11-08T15:00:00Z"), "tarde"); // 12:00
  assert.equal(at("2026-11-08T20:59:00Z"), "tarde"); // 17:59
  assert.equal(at("2026-11-08T21:00:00Z"), "noite"); // 18:00
  assert.equal(at("2026-11-08T05:30:00Z"), "noite"); // 02:30 local: madrugada é Noite
  assert.equal(T.localDay("2026-11-09T01:30:00Z", c.timezone), "2026-11-08"); // 22:30 local ainda é dia 8
  assert.equal(T.localDay("2026-11-09T01:30:00Z", "UTC"), "2026-11-09");
});
test("configurações: validações e persistência de expedientes", async () => {
  const a = await ADM(), g = await GES(), cur = await (await call("/api/settings", {}, a)).json();
  assert.equal(cur.timezone, "America/Sao_Paulo"); assert.deepEqual(cur.shifts.map((s) => s.id), ["manhã", "tarde", "noite"]);
  assert.equal((await call("/api/settings", {}, g)).status, 200); assert.equal((await send("/api/admin/settings", "PUT", {}, g)).status, 403);
  const bad = (b) => send("/api/admin/settings", "PUT", b, a).then((r) => r.status);
  assert.equal(await bad({ timezone: "Marte/Olimpo" }), 400);
  assert.equal(await bad({ shifts: [{ label: "A", start: "25:00" }] }), 400);
  assert.equal(await bad({ shifts: [{ label: "A", start: "06:00" }, { label: "B", start: "06:00" }] }), 400);
  assert.equal(await bad({ shifts: [{ id: "manhã", label: "Manhã", start: "06:00" }] }), 400); // tarde/noite já têm avaliações
  const ok = await send("/api/admin/settings", "PUT", { shifts: [{ id: "manhã", label: "Manhã", start: "06:00" }, { id: "tarde", label: "Tarde", start: "12:00" }, { id: "noite", label: "Plantão noturno", start: "18:00" }] }, a);
  assert.equal(ok.status, 200); assert.equal((await (await call("/api/settings", {}, g)).json()).shifts[2].label, "Plantão noturno");
  const rep = await (await call("/api/report", {}, a)).json(); assert.equal(rep.byShift[2].name, "Plantão noturno");
  await send("/api/admin/settings", "PUT", { shifts: T.DEFAULT_SHIFTS }, a); // restaura
});
test("avaliação grava expediente coerente com o horário e o dashboard filtra por ele", async () => {
  const r = await send("/api/responses", "POST", { sectorSlug: "recepcao", privacy: true, manifestationType: "elogio", message: "expediente", answers: [{ questionId: "general", value: 9 }] });
  const { id } = await r.json(), a = await ADM(), m = (await (await call("/api/manifestations?sector=recepcao", {}, a)).json()).find((x) => x.id === id);
  assert.equal(m.shift, T.shiftAt(m.createdAt, { timezone: "America/Sao_Paulo", shifts: T.DEFAULT_SHIFTS }));
  const all = await (await call("/api/dashboard", {}, a)).json(), parts = await Promise.all(["manhã", "tarde", "noite"].map(async (s) => (await (await call(`/api/dashboard?shift=${encodeURIComponent(s)}`, {}, a)).json()).total));
  assert.equal(parts.reduce((x, y) => x + y, 0), all.total);
  assert.ok(all.byShift.every((s) => s.name));
});
test("relatório: identifica quem gerou, quando e o expediente; CSV também", async () => {
  const a = await ADM(), o = await OUV();
  const r = await (await call("/api/report", {}, o)).json();
  assert.equal(r.generatedBy.name, "Juliana Ouvidoria"); assert.equal(r.generatedBy.roleLabel, "Ouvidoria");
  assert.ok(Math.abs(Date.now() - Date.parse(r.generatedAt)) < 5000); assert.match(r.generatedAtLocal, /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/); assert.equal(r.timezone, "America/Sao_Paulo");
  assert.equal(r.shift, null); assert.equal(r.shiftLabel, "Todos os expedientes"); assert.equal(r.byShift.length, 3);
  const t = await (await call("/api/report?shift=tarde", {}, a)).json(); assert.equal(t.shiftLabel, "Tarde"); assert.ok(t.byShift.filter((s) => s.total > 0).every((s) => s.label === "tarde"));
  assert.equal((await call("/api/report?shift=madrugada", {}, a)).status, 400);
  const lines = (await (await call("/api/export?shift=tarde", {}, a)).text()).split("\r\n"), head = lines[0];
  assert.match(head, /Expediente/); assert.match(head, /Gerado por/); assert.match(head, /Gerado em/);
  assert.match(lines[1], /\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/); assert.match(lines[1], /Ana Admin \(Admin Total\)/); assert.match(lines[1], /"Tarde"/);
  assert.ok(lines.slice(1).filter(Boolean).every((l) => l.includes('"Tarde"') && l.includes("Ana Admin (Admin Total)")));
});
test("Ouvidoria: sem dashboard, com relatório, manifestações, resposta e encerramento", async () => {
  const o = await OUV(), a = await ADM(), g = await GES();
  assert.equal((await call("/api/dashboard", {}, o)).status, 403); assert.equal((await call("/api/dashboard", {}, a)).status, 200); assert.equal((await call("/api/dashboard", {}, g)).status, 200);
  assert.equal((await call("/api/report", {}, o)).status, 200); assert.equal((await call("/api/manifestations", {}, o)).status, 200);
  assert.equal((await call("/api/admin/users", {}, o)).status, 403); assert.equal((await call("/api/admin/sectors", {}, o)).status, 403); assert.equal((await send("/api/admin/settings", "PUT", {}, o)).status, 403);
  assert.deepEqual(await (await call("/api/manifestations?status=inexistente", {}, o)).json(), []); // filtro por status
  const id = (await (await call("/api/manifestations", {}, o)).json())[0].id;
  // Concluir exige providência ou justificativa registrada.
  assert.equal((await send(`/api/manifestations/${id}`, "PATCH", { status: "concluída", note: "só uma observação interna" }, o)).status, 400);
  const r = await (await send(`/api/manifestations/${id}`, "PATCH", { status: "concluída", reply: "Retornamos ao paciente.", note: "Interno" }, o)).json();
  assert.deepEqual(r.manifestation.notes.slice(-2).map((n) => n.kind), ["observação", "resposta"]); assert.equal(r.manifestation.status, "concluída");
  assert.ok(r.manifestation.resolvedAt && r.manifestation.updatedAt); assert.ok(r.manifestation.notes.some((n) => n.kind === "status" && /→ concluída/.test(n.text))); // histórico de movimentações
});
test("Ouvidoria: fluxo de status, providência como justificativa e responder sem escolher status", async () => {
  const o = await OUV(), mk = async () => (await (await send("/api/responses", "POST", { sectorSlug: "recepcao", privacy: true, manifestationType: "reclamacao", message: "Fila longa", answers: [{ questionId: "general", value: 3 }] })).json()).id;
  const patch = (id, b) => send(`/api/manifestations/${id}`, "PATCH", b, o);
  const a = await mk();
  assert.equal((await (await patch(a, { status: "em andamento", action: "Equipe acionada" })).json()).manifestation.status, "em andamento");
  const done = await (await patch(a, { status: "concluída" })).json(); // já existe providência registrada antes
  assert.equal(done.manifestation.status, "concluída"); assert.deepEqual(done.manifestation.notes.map((n) => n.kind), ["status", "providência", "status"]);
  const b = await mk(); assert.equal((await patch(b, { status: "concluída" })).status, 400); // sem providência
  assert.equal((await patch(b, { status: "concluída", action: "Orientamos o paciente e ajustamos a escala" })).status, 200);
  const c = await mk(), rep = await (await patch(c, { reply: "Pedimos desculpas e vamos ajustar o fluxo." })).json();
  assert.equal(rep.manifestation.status, "respondida");
  assert.equal((await patch(c, { status: "inexistente" })).status, 400);
});
test("profissional: desligado por padrão, nunca obrigatório, sem cadastros fictícios", async () => {
  const a = await ADM(), g = await GES(), o = await OUV();
  assert.equal((await (await call("/api/survey?sector=recepcao")).json()).professional.enabled, false);
  assert.deepEqual(await (await call("/api/admin/professionals", {}, a)).json(), []); // nada pré-cadastrado
  assert.equal((await call("/api/admin/professionals", {}, g)).status, 403);
  const resp = (extra) => send("/api/responses", "POST", { sectorSlug: "recepcao", privacy: true, manifestationType: "elogio", message: "prof", answers: [{ questionId: "general", value: 10 }], ...extra });
  assert.equal((await resp({ professionalId: "p-qualquer" })).status, 201); // desligado: ignorado
  const pr = await (await send("/api/admin/professionals", "POST", { name: "Profissional de Teste", sectorSlugs: ["recepcao"] }, a)).json();
  assert.equal((await send("/api/admin/professionals", "POST", { name: "profissional de teste" }, a)).status, 400);
  await send("/api/admin/settings", "PUT", { professional: { enabled: true } }, a);
  const sv = await (await call("/api/survey?sector=recepcao")).json(); assert.deepEqual(sv.professional.options, [{ id: pr.professional.id, name: "Profissional de Teste" }]);
  assert.deepEqual((await (await call("/api/survey?sector=raio-x")).json()).professional.options, []);
  assert.equal((await resp({})).status, 201); // opcional
  assert.equal((await resp({ professionalId: "p-inexistente" })).status, 400);
  const ok = await (await resp({ professionalId: pr.professional.id })).json();
  const seen = async (t) => (await (await call("/api/manifestations?sector=recepcao", {}, t)).json()).find((x) => x.id === ok.id);
  assert.equal((await seen(o)).professionalName, "Profissional de Teste"); assert.equal((await seen(await GES())).professionalName, undefined);
  assert.match((await (await call("/api/export", {}, a)).text()).split("\r\n")[0], /Profissional/); assert.doesNotMatch((await (await call("/api/export", {}, await GES())).text()).split("\r\n")[0], /Profissional/);
  assert.equal((await call(`/api/admin/professionals/${pr.professional.id}`, { method: "DELETE" }, a)).status, 200); // já usado: arquiva
  assert.equal((await (await call("/api/survey?sector=recepcao")).json()).professional.options.length, 0);
  await send("/api/admin/settings", "PUT", { professional: { enabled: false } }, a);
});
test("perguntas: Admin Total administra a geral e as de qualquer setor; gestor só as do próprio setor; não há perguntas compartilhadas", async () => {
  const a = await ADM(), g = await GES(), s2 = await tok("setor@voz.local"), o = await OUV();
  // Perguntas compartilhadas não existem mais.
  assert.equal((await call("/api/admin/shared-questions", {}, a)).status, 404);
  assert.equal((await send("/api/admin/shared-questions", "POST", { title: "x", type: "text" }, a)).status, 404);
  // Admin Total pode ler, criar, editar, desativar e reordenar perguntas de qualquer setor (a Ouvidoria não pode).
  assert.equal((await call("/api/questions/recepcao", {}, a)).status, 200);
  assert.equal((await send("/api/questions/recepcao", "POST", { title: "Do admin", type: "text" }, o)).status, 403);
  const aq = await send("/api/questions/raio-x", "POST", { title: "Como foi seu atendimento no Raio-X?", type: "faces" }, a); assert.equal(aq.status, 201);
  const adminQ = (await aq.json()).question;
  assert.equal((await send(`/api/questions/raio-x/${adminQ.id}`, "PATCH", { title: "Como avalia o atendimento no Raio-X?" }, a)).status, 200);
  assert.equal((await send(`/api/questions/raio-x/${adminQ.id}`, "PATCH", { active: false }, a)).status, 200);
  assert.equal((await send("/api/question-order/raio-x", "PUT", { ids: [adminQ.id] }, a)).status, 200);
  assert.equal((await call(`/api/questions/raio-x/${adminQ.id}`, { method: "DELETE" }, a)).status, 204);
  assert.equal((await send("/api/questions/setor-inexistente", "POST", { title: "x", type: "text" }, a)).status, 404);
  // Gestor: 403 em setor que não é dele e na pergunta geral; a pergunta geral continua legível.
  assert.equal((await send("/api/questions/raio-x", "POST", { title: "Invasão", type: "text" }, s2)).status, 403);
  assert.equal((await call("/api/questions/raio-x", {}, s2)).status, 403);
  assert.equal((await send("/api/questions/general", "PATCH", { title: "Alterada pelo gestor" }, g)).status, 403);
  const gq = await (await call("/api/questions/general", {}, g)).json(); assert.equal(gq.editable, false);
  // Admin altera a geral: continua 1–10, obrigatória e a última da pesquisa.
  const up = await send("/api/questions/general", "PATCH", { title: "Como foi sua experiência hoje? (revisada)", scaleMax: 5, required: false }, a); assert.equal(up.status, 200);
  const sv = await (await call("/api/survey?sector=recepcao")).json(), last = sv.questions.at(-1);
  assert.equal(last.id, "general"); assert.equal(last.scaleMax, 10); assert.equal(last.required, true);
  await send("/api/questions/general", "PATCH", { title: "Como foi sua experiência hoje?" }, a);
  // Gestor cria pergunta do próprio setor e ela aparece antes da geral.
  const q = await (await send("/api/questions/recepcao", "POST", { title: "Tempo de espera", type: "numeric" }, g)).json();
  const titles = (await (await call("/api/survey?sector=recepcao")).json()).questions.map((x) => x.title); assert.ok(titles.indexOf("Tempo de espera") < titles.length - 1);
  assert.equal((await call(`/api/questions/recepcao/${q.question.id}`, { method: "DELETE" }, g)).status, 204);
});
test("dados antigos: pergunta compartilhada e status 'resolvida' são migrados sem quebrar respostas antigas", async () => {
  const f = path.join(os.tmpdir(), `hospytalk-mig-${process.pid}.json`);
  fs.copyFileSync(FILE, f);
  const d = JSON.parse(fs.readFileSync(f, "utf8"));
  d.survey.shared = [{ id: "s-antiga", title: "Antiga", type: "text", active: true, scope: "all", order: 1, version: 1 }];
  d.responses[0].status = "resolvida"; d.responses[0].answers = [...(d.responses[0].answers || []), { questionId: "s-antiga", value: "ok", snapshot: d.survey.shared[0] }];
  fs.writeFileSync(f, JSON.stringify(d));
  const s = await start(3191, {}, f), base = "http://localhost:3191";
  try {
    const sv = await (await call("/api/survey?sector=recepcao", {}, null, base)).json(); assert.ok(!sv.questions.some((x) => x.id === "s-antiga")); assert.equal(sv.questions.at(-1).id, "general");
    const t = await (await call("/api/login", { method: "POST", body: { email: "admin@voz.local", password: PW } }, null, base)).json();
    const rows = await (await call("/api/export", {}, t.token, base)).text(); assert.ok(rows.length > 0);
    const saved = JSON.parse(fs.readFileSync(f, "utf8")); assert.equal(saved.survey.shared, undefined); assert.equal(saved.responses[0].status, "concluída");
    assert.equal(saved.responses[0].answers.at(-1).snapshot.title, "Antiga"); // snapshot preservado
  } finally { s.kill(); fs.rmSync(f, { force: true }); fs.rmSync(f + ".tmp", { force: true }); }
});
test("perguntas do setor: criar, reordenar e excluir respeitando respostas existentes", async () => {
  const g = await GES(), a = await ADM(), mk = async (title) => (await (await send("/api/questions/recepcao", "POST", { title, type: "text" }, g)).json()).question;
  const qa = await mk("Setor A"), qb = await mk("Setor B");
  assert.equal((await send("/api/question-order/recepcao", "PUT", { ids: [qb.id, qa.id] }, g)).status, 200);
  assert.equal((await send("/api/question-order/recepcao", "PUT", { ids: [qa.id] }, await OUV())).status, 403); // Ouvidoria não administra perguntas
  assert.equal((await send("/api/question-order/recepcao", "PUT", { ids: [qb.id, qa.id] }, a)).status, 200); // Admin Total administra qualquer setor
  assert.equal((await send("/api/question-order/recepcao", "PUT", { ids: [qb.id, qa.id] }, await tok("gestao@voz.local"))).status, 403); // gestor de outros setores não
  const t = async () => (await (await call("/api/survey?sector=recepcao")).json()).questions.map((x) => x.title);
  const before = await t(); assert.ok(before.indexOf("Setor B") < before.indexOf("Setor A"));
  await send("/api/responses", "POST", { sectorSlug: "recepcao", privacy: true, answers: [{ questionId: "general", value: 7 }, { questionId: qa.id, value: "texto" }] });
  const da = await call(`/api/questions/recepcao/${qa.id}`, { method: "DELETE" }, g); assert.equal(da.status, 200); assert.equal((await da.json()).mode, "archived");
  assert.equal((await call(`/api/questions/recepcao/${qb.id}`, { method: "DELETE" }, g)).status, 204);
  const list = (await (await call("/api/questions/recepcao", {}, g)).json()).questions; assert.ok(list.find((x) => x.id === qa.id).deletedAt); assert.ok(!list.some((x) => x.id === qb.id));
  assert.ok(!(await t()).includes("Setor A"));
  assert.equal((await send("/api/questions/recepcao", "POST", { title: "m", type: "choice", options: ["a"] }, g)).status, 400);
});
test("relatórios: PDF e Excel identificam relatório, período, setor, expediente, responsável e data/hora; CSV também", async () => {
  const a = await ADM(), g = await GES(), qs = "?from=2020-01-01&to=2099-12-31&shift=tarde&sector=recepcao";
  const pdf = await call("/api/report.pdf" + qs, {}, a);
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get("content-type"), "application/pdf");
  const pb = Buffer.from(await pdf.arrayBuffer()), ptxt = pb.toString("latin1");
  assert.equal(pb.subarray(0, 5).toString(), "%PDF-"); assert.ok(ptxt.includes("%%EOF"));
  // Estrutura válida: cada entrada da tabela xref aponta exatamente para o objeto correspondente.
  const sx = +/startxref\n(\d+)/.exec(ptxt)[1]; assert.ok(ptxt.slice(sx).startsWith("xref"));
  const offs = [...ptxt.slice(sx).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => +m[1]); assert.ok(offs.length >= 6);
  offs.forEach((o, i) => assert.ok(ptxt.slice(o).startsWith(`${i + 1} 0 obj`), "xref inválido no objeto " + (i + 1)));
  for (const t of ["Relat", "Per", "Setor", "Expediente", "Tarde", "Ana Admin", "Admin Total", "Recep"]) assert.ok(ptxt.includes(t), "PDF sem: " + t);
  const xl = await call("/api/report.xlsx" + qs, {}, a);
  assert.equal(xl.status, 200); assert.match(xl.headers.get("content-type"), /spreadsheetml/);
  const xb = Buffer.from(await xl.arrayBuffer()), xtxt = xb.toString("utf8");
  assert.equal(xb.subarray(0, 2).toString(), "PK");
  for (const t of ["Nome do relatório", "Gerado por", "Ana Admin (Admin Total)", "Data e horário da geração", "Tarde", "Resumo", "Avaliações"]) assert.ok(xtxt.includes(t), "XLSX sem: " + t);
  // Gestor: sem telefone; sem token: 401; expediente inexistente: 400.
  const gx = Buffer.from(await (await call("/api/report.xlsx", {}, g)).arrayBuffer()).toString("utf8");
  const phoneCol = '<t xml:space="preserve">Telefone</t>'; // célula de cabeçalho da coluna de telefone
  assert.ok(!gx.includes(phoneCol)); assert.ok(gx.includes("Rita Recepção (Gestor de Setor)")); assert.ok(xtxt.includes(phoneCol)); assert.ok(!/\(11\) 9\d{4}-\d{4}/.test(gx));
  assert.equal((await call("/api/report.pdf")).status, 401);
  assert.equal((await call("/api/report.pdf?shift=inexistente", {}, a)).status, 400);
  const csv = (await (await call("/api/export" + qs, {}, a)).text()).split("\r\n");
  assert.match(csv[0], /Relatório.*Período do relatório.*Setor do relatório.*Expediente do relatório.*Gerado por.*Gerado em/);
  assert.ok(csv.slice(1).filter(Boolean).every((l) => l.includes("Relatório de Satisfação do Paciente") && l.includes('"Recepção"') && l.includes("Ana Admin (Admin Total)")));
});
test("tipo de atendimento: pergunta opcional, validada no servidor, filtro e relatório; pode ser desligada", async () => {
  const a = await ADM(), sv = await (await call("/api/survey?sector=recepcao")).json();
  assert.equal(sv.attendance.enabled, true); assert.ok(sv.attendance.options.includes("Internação"));
  const base = { sectorSlug: "recepcao", privacy: true, manifestationType: "elogio", message: "tipo-atend-teste", answers: [{ questionId: "general", value: 9 }] };
  assert.equal((await send("/api/responses", "POST", { ...base, attendanceType: "Internação" })).status, 201);
  assert.equal((await send("/api/responses", "POST", { ...base, attendanceType: "Tipo inventado" })).status, 201); // inválido é ignorado, nunca obrigatório
  assert.equal((await send("/api/responses", "POST", base)).status, 201); // opcional
  const only = await (await call("/api/manifestations?search=tipo-atend-teste&attendance=Internação", {}, a)).json();
  assert.equal(only.length, 1); assert.equal(only[0].attendanceType, "Internação");
  const all = await (await call("/api/manifestations?search=tipo-atend-teste", {}, a)).json(); assert.equal(all.length, 3); assert.equal(all.filter((x) => x.attendanceType).length, 1);
  const rep = await (await call("/api/report?attendance=Internação", {}, a)).json(); assert.equal(rep.attendanceLabel, "Internação"); assert.ok(rep.current.total >= 1);
  assert.equal((await call("/api/report?attendance=xx", {}, a)).status, 400);
  assert.match((await (await call("/api/export?attendance=Internação", {}, a)).text()).split("\r\n")[0], /Tipo de atendimento/);
  assert.equal((await send("/api/admin/settings", "PUT", { attendance: { enabled: false } }, a)).status, 200);
  assert.equal((await (await call("/api/survey?sector=recepcao")).json()).attendance.enabled, false);
  await send("/api/responses", "POST", { ...base, message: "tipo-atend-off", attendanceType: "Internação" });
  assert.equal((await (await call("/api/manifestations?search=tipo-atend-off", {}, a)).json())[0].attendanceType, null); // desligado: não grava
  await send("/api/admin/settings", "PUT", { attendance: { enabled: true } }, a);
});
test("dashboard: NPS, evolução do NPS, classificação das manifestações, melhores setores e setores em atenção", async () => {
  const a = await ADM(), d = await (await call("/api/dashboard", {}, a)).json();
  assert.ok(d.nps && typeof d.nps.value === "number"); assert.ok(d.npsTrend.length > 1);
  assert.deepEqual(d.types.map((t) => t.label), ["reclamacao", "elogio", "sugestao", "solicitacao"]);
  assert.deepEqual(d.statuses.map((t) => t.label), ["novo", "em análise", "em andamento", "respondida", "concluída"]);
  assert.ok(Array.isArray(d.bestSectors) && Array.isArray(d.attentionSectors));
  const pub = JSON.stringify(await (await call("/api/blackboard")).json());
  assert.ok(!/phone|message|\(11\)/.test(pub)); // painel público: só agregados
  const filtered = await (await call("/api/dashboard?status=concluída&type=elogio", {}, a)).json();
  assert.ok(filtered.total <= d.total);
});
test("pergunta geral: obrigatória, de 1 a 10 e sempre a última em todos os setores; ninguém a remove, desativa ou torna opcional", async () => {
  const a = await ADM(), g = await GES(), sectors = await (await call("/api/sectors")).json();
  const shape = async () => { for (const s of sectors) { const q = (await (await call("/api/survey?sector=" + s.slug)).json()).questions, last = q.at(-1); assert.equal(last.id, "general", s.slug); assert.equal(last.required, true); assert.equal(last.type, "numeric"); assert.equal(last.scaleMax, 10); assert.equal(last.active, true); assert.equal(q.filter((x) => x.id === "general").length, 1); } };
  await shape();
  // Tentativas de enfraquecê-la pelo Admin Total são ignoradas pelo servidor.
  const up = await send("/api/questions/general", "PATCH", { title: "Como foi sua experiência hoje?", active: false, required: false, type: "text", scaleMax: 5, id: "outra", order: 1, deletedAt: "2026-01-01" }, a);
  assert.equal(up.status, 200); const gq = (await up.json()).question;
  assert.equal(gq.id, "general"); assert.equal(gq.active, true); assert.equal(gq.required, true); assert.equal(gq.type, "numeric"); assert.equal(gq.scaleMax, 10); assert.equal(gq.deletedAt, undefined);
  await shape();
  // Não há rota para removê-la; o gestor não a altera; um setor chamado "general" não pode existir.
  assert.equal((await call("/api/questions/general", { method: "DELETE" }, a)).status, 404);
  assert.equal((await call("/api/questions/general", { method: "DELETE" }, g)).status, 403);
  assert.equal((await send("/api/questions/general", "PATCH", { active: false }, g)).status, 403);
  assert.equal((await send("/api/admin/sectors", "POST", { name: "General", slug: "general" }, a)).status, 400);
  // Uma pergunta de setor nunca consegue assumir o id "general".
  const fake = await (await send("/api/questions/recepcao", "POST", { id: "general", title: "Tentativa de id reservado", type: "text" }, a)).json();
  assert.ok(fake.question.id.startsWith("q-")); await call(`/api/questions/recepcao/${fake.question.id}`, { method: "DELETE" }, a);
  // Validação no backend: sem a pergunta geral, ou com valor fora de 1–10, a resposta é recusada.
  const post = (answers) => send("/api/responses", "POST", { sectorSlug: "recepcao", privacy: true, answers });
  assert.equal((await post([])).status, 400);
  const spec = (await (await call("/api/survey?sector=recepcao")).json()).questions.find((x) => x.id !== "general");
  if (spec) assert.equal((await post([{ questionId: spec.id, value: 3 }])).status, 400); // só a específica: falta a geral
  for (const v of [0, 11, -1, 5.5, "abc", null, "", [], {}]) assert.equal((await post([{ questionId: "general", value: v }])).status, 400, "valor " + JSON.stringify(v));
  for (const v of [1, 5, 10, "7"]) assert.equal((await post([{ questionId: "general", value: v }])).status, 201, "valor " + JSON.stringify(v));
});
test("perguntas específicas por setor: Admin Total e Gestor administram; aparecem só no setor correspondente; sem duplicados", async () => {
  const a = await ADM(), g = await GES(), g2 = await tok("gestao@voz.local");
  const mk = (slug, title, tok, extra = {}) => send("/api/questions/" + slug, "POST", { title, type: "faces", ...extra }, tok);
  const titles = async (slug) => (await (await call("/api/survey?sector=" + slug)).json()).questions.map((x) => x.title);
  const T1 = "Como avalia o atendimento na recepção? (teste)", T2 = "Como foi seu atendimento no pronto atendimento? (teste)";
  const r1 = await mk("recepcao", T1, a); assert.equal(r1.status, 201); const q1 = (await r1.json()).question;
  const r2 = await mk("pronto-atendimento", T2, a); assert.equal(r2.status, 201); const q2 = (await r2.json()).question;
  assert.notEqual(q1.id, q2.id);
  // Cada pergunta aparece só no próprio setor, e a geral continua por último em todos.
  const rec = await titles("recepcao"), pa = await titles("pronto-atendimento"), rx = await titles("raio-x");
  assert.ok(rec.includes(T1) && !rec.includes(T2)); assert.ok(pa.includes(T2) && !pa.includes(T1)); assert.ok(!rx.includes(T1) && !rx.includes(T2));
  for (const s of ["recepcao", "pronto-atendimento", "raio-x"]) assert.equal((await titles(s)).at(-1), "Como foi sua experiência hoje?");
  // Sem duplicados no mesmo setor (ignora maiúsculas e espaços); o mesmo texto em outro setor é uma pergunta separada.
  assert.equal((await mk("recepcao", "  " + T1.toUpperCase() + " ", a)).status, 400);
  assert.equal((await mk("recepcao", T1, g)).status, 400);
  assert.equal((await send(`/api/questions/recepcao/${q1.id}`, "PATCH", { title: T1 }, a)).status, 200); // renomear para o próprio título é permitido
  const other = await mk("raio-x", T1, a); assert.equal(other.status, 201); const qo = (await other.json()).question; assert.notEqual(qo.id, q1.id);
  assert.equal((await titles("recepcao")).filter((t) => t === T1).length, 1);
  // Editar para o título de outra pergunta do mesmo setor é recusado.
  const q3 = (await (await mk("recepcao", "Clareza das informações (teste)", g)).json()).question;
  assert.equal((await send(`/api/questions/recepcao/${q3.id}`, "PATCH", { title: T1 }, a)).status, 400);
  // O Gestor enxerga e edita o que o Admin criou no próprio setor, mas não mexe em outros setores.
  assert.ok((await (await call("/api/questions/recepcao", {}, g)).json()).questions.some((x) => x.id === q1.id));
  assert.equal((await send(`/api/questions/recepcao/${q1.id}`, "PATCH", { helpText: "Editada pelo gestor" }, g)).status, 200);
  assert.equal((await send(`/api/questions/pronto-atendimento/${q2.id}`, "PATCH", { active: false }, g)).status, 403);
  assert.equal((await send(`/api/questions/pronto-atendimento/${q2.id}`, "PATCH", { active: false }, g2)).status, 200); // gestor do PA
  // Desativar tira da pesquisa do setor, mas a geral permanece; reativar devolve.
  assert.ok(!(await titles("pronto-atendimento")).includes(T2)); assert.equal((await titles("pronto-atendimento")).at(-1), "Como foi sua experiência hoje?");
  await send(`/api/questions/pronto-atendimento/${q2.id}`, "PATCH", { active: true }, a); assert.ok((await titles("pronto-atendimento")).includes(T2));
  // Pergunta obrigatória do setor exige resposta, além da geral.
  const q4 = (await (await mk("laboratorio", "Tempo de espera no laboratório (teste)", a, { required: true })).json()).question;
  const body = (answers) => ({ sectorSlug: "laboratorio", privacy: true, answers });
  assert.equal((await send("/api/responses", "POST", body([{ questionId: "general", value: 8 }]))).status, 400);
  assert.equal((await send("/api/responses", "POST", body([{ questionId: q4.id, value: 4 }, { questionId: "general", value: 8 }]))).status, 201);
  // Já respondida: o tipo não muda; excluir arquiva (histórico preservado).
  assert.equal((await send(`/api/questions/laboratorio/${q4.id}`, "PATCH", { type: "text" }, a)).status, 400);
  assert.equal((await (await call(`/api/questions/laboratorio/${q4.id}`, { method: "DELETE" }, a)).json()).mode, "archived");
  assert.ok(!(await titles("laboratorio")).includes("Tempo de espera no laboratório (teste)"));
  // Só os campos permitidos são aceitos (nada de id, usage etc. vindos do cliente).
  const q5 = (await (await mk("laboratorio", "Campos extras (teste)", a, { id: "x", usage: 99, deletedAt: "2026-01-01", scope: "global" })).json()).question;
  assert.ok(q5.id.startsWith("q-")); assert.equal(q5.usage, undefined); assert.equal(q5.deletedAt, undefined); assert.equal(q5.scope, undefined);
  for (const [s, q] of [["recepcao", q1], ["recepcao", q3], ["pronto-atendimento", q2], ["raio-x", qo], ["laboratorio", q5]]) await call(`/api/questions/${s}/${q.id}`, { method: "DELETE" }, a);
});
test("migração: pergunta geral desativada ou opcional em dados antigos volta a ser ativa e obrigatória", async () => {
  const f = path.join(os.tmpdir(), `hospytalk-geral-${process.pid}.json`);
  fs.copyFileSync(FILE, f);
  const d = JSON.parse(fs.readFileSync(f, "utf8")); d.survey.general.active = false; d.survey.general.required = false; fs.writeFileSync(f, JSON.stringify(d));
  const s = await start(3192, {}, f), base = "http://localhost:3192";
  try {
    const q = (await (await call("/api/survey?sector=recepcao", {}, null, base)).json()).questions; assert.equal(q.at(-1).id, "general"); assert.equal(q.at(-1).required, true);
    const saved = JSON.parse(fs.readFileSync(f, "utf8")); assert.equal(saved.survey.general.active, true); assert.equal(saved.survey.general.required, true);
  } finally { s.kill(); fs.rmSync(f, { force: true }); fs.rmSync(f + ".tmp", { force: true }); }
});
test("Swagger/OpenAPI: /api-docs, especificação válida, sem segredos e igual às rotas reais", async () => {
  // Página e arquivos locais (sem CDN) com a CSP restrita.
  const page = await call("/api-docs"); assert.equal(page.status, 200); assert.match(page.headers.get("content-type"), /text\/html/);
  const html = await page.text(); assert.match(html, /swagger-ui/); assert.ok(!/https?:\/\//.test(html.replace(/<noscript>[\s\S]*<\/noscript>/, "")), "a página não pode carregar recursos externos");
  assert.equal((await call("/api-docs/")).status, 200);
  const csp = page.headers.get("content-security-policy"); assert.match(csp, /default-src 'self'/); assert.ok(!/https?:\/\//.test(csp));
  for (const [u, ct] of [["/api-docs/swagger-ui.css", /css/], ["/api-docs/swagger-ui-bundle.js", /javascript/], ["/api-docs/swagger-init.js", /javascript/], ["/api-docs/hospytalk-docs.css", /css/], ["/api-docs/SWAGGER-UI-LICENSE.txt", /text\/plain/]]) { const r = await call(u); assert.equal(r.status, 200, u); assert.match(r.headers.get("content-type"), ct); }
  // Especificação.
  const res = await call("/api-docs/openapi.json"); assert.equal(res.status, 200); const spec = await res.json();
  assert.match(spec.openapi, /^3\./); assert.equal(spec.info.title, "HospyTalk API"); assert.equal(spec.info.version, rootPkg().version);
  assert.equal(spec.components.securitySchemes.bearerAuth.scheme, "bearer"); assert.match(spec.info.description, /Authorize/); assert.match(spec.info.description, /Bearer/);
  const tags = new Set(spec.tags.map((t) => t.name)); assert.ok(tags.size >= 6);
  const ops = []; for (const [p, item] of Object.entries(spec.paths)) for (const [m, o] of Object.entries(item)) ops.push([p, m, o]);
  assert.ok(ops.length >= 43, "operações documentadas: " + ops.length);
  for (const [p, m, o] of ops) {
    assert.ok(o.summary && o.tags.length && o.tags.every((t) => tags.has(t)), `${m} ${p}: resumo/categoria`); assert.ok(Object.keys(o.responses).length, `${m} ${p}: respostas`);
    const isPublic = Array.isArray(o.security) && o.security.length === 0;
    if (!isPublic) { assert.deepEqual(o.security, [{ bearerAuth: [] }]); assert.ok(o.responses[401], `${m} ${p}: falta 401`); }
    if (["post", "put", "patch"].includes(m) && !["/api/admin/settings"].includes(p) && !p.includes("/terms") && !p.includes("/image-terms")) assert.ok(o.requestBody || p === "/api/login", `${m} ${p}: corpo`);
    for (const pr of (p.match(/\{(\w+)\}/g) || [])) assert.ok((o.parameters || []).some((x) => x.in === "path" && `{${x.name}}` === pr), `${m} ${p}: parâmetro ${pr}`);
  }
  // Rotas públicas documentadas como públicas; protegidas documentadas como protegidas (confere o comportamento real).
  for (const [p, m, o] of ops) {
    const isPublic = o.security.length === 0, url = p.replace("{setor}", "zz-inexistente").replace(/\{id\}/, "999999");
    if (isPublic && m === "get" && !p.includes("survey")) assert.equal((await call(url)).status, 200, p);
    if (!isPublic && m === "get") assert.equal((await call(url)).status, 401, p + " sem token");
  }
  // Sem segredos nem dados reais na documentação.
  const txt = JSON.stringify(spec); assert.ok(!/Teste@12345|Demo#|Robusto@/.test(txt)); assert.ok(!/eyJ[A-Za-z0-9_-]{10,}|[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{24,}/.test(txt)); assert.ok(!/\(\d{2}\) 9\d{4}-\d{4}/.test(txt));
  // Cada rota documentada existe de verdade e responde com um código documentado (identificadores inexistentes: nada de real é alterado).
  const a = await ADM();
  for (const [p, m, o] of ops) {
    const url = p.replace("{setor}", "zz-inexistente").replace("{id}", "999999").replace("/api/survey", "/api/survey?x=1"), isPublic = o.security.length === 0;
    const init = { method: m.toUpperCase() }; if (["post", "put", "patch"].includes(m)) init.body = "{}";
    const r = await call(url, init, isPublic ? null : a), txt2 = r.headers.get("content-type")?.includes("json") ? JSON.stringify(await r.json()) : "";
    assert.ok(!(r.status === 404 && /Endpoint não encontrado/.test(txt2)), `rota documentada inexistente: ${m.toUpperCase()} ${p}`);
    assert.ok(String(r.status) in o.responses, `${m.toUpperCase()} ${p} devolveu ${r.status}, não documentado (${Object.keys(o.responses)})`);
  }
});

// ===================== Perguntas flexíveis (formatos, respostas, resultados e administração) =====================
const answerPost = (sector, answers, extra = {}) => send("/api/responses", "POST", { sectorSlug: sector, privacy: true, answers, ...extra });
test("perguntas flexíveis: formatos, campos de cada formato e validação do cadastro", async () => {
  const a = await ADM(), S = "maternidade", mk = (b, t = a) => send("/api/questions/" + S, "POST", b, t);
  const ok = async (b) => { const r = await mk(b); assert.equal(r.status, 201, JSON.stringify(b)); return (await r.json()).question; };
  const q10 = await ok({ title: "Limpeza do quarto (fmt)", type: "numeric", scaleMax: 10 }); assert.equal(q10.scaleMax, 10);
  assert.equal((await ok({ title: "Numérica sem escala (fmt)", type: "numeric" })).scaleMax, 10);
  assert.equal((await ok({ title: "Numérica com escala inválida (fmt)", type: "numeric", scaleMax: 7 })).scaleMax, 10);
  assert.equal((await ok({ title: "Nota 1-5 numérica (fmt)", type: "numeric", scaleMax: 5 })).scaleMax, 5);
  assert.equal((await ok({ title: "Carinhas (fmt)", type: "faces" })).scaleMax, 5);
  const qy = await ok({ title: "Sim ou não (fmt)", type: "yesno", options: ["a", "b"], scaleMax: 5 }); assert.deepEqual(qy.options, []); assert.equal(qy.scaleMax, undefined); // campos de outros formatos são descartados
  const qc = await ok({ title: "Escolha única (fmt)", type: "choice", options: [" Muito rápido ", "Adequado", "Demorado"] }); assert.deepEqual(qc.options, ["Muito rápido", "Adequado", "Demorado"]);
  const qm = await ok({ title: "Múltipla escolha (fmt)", type: "multiple", options: ["Cordialidade", "Rapidez", "Limpeza"], required: true }); assert.equal(qm.required, true);
  const qt = await ok({ title: "Texto livre (fmt)", type: "text", helpText: "x".repeat(400) }); assert.equal(qt.helpText.length, 300);
  const invalidos = [[{ title: "", type: "text" }, /texto/i], [{ title: "x".repeat(201), type: "text" }, /200/], [{ title: "Tipo ruim (fmt)", type: "xyz" }, /tipo/i], [{ title: "Poucas (fmt)", type: "choice", options: ["a"] }, /duas/], [{ title: "Sem opções (fmt)", type: "multiple" }, /duas/], [{ title: "Repetidas (fmt)", type: "choice", options: ["Sim", "sim"] }, /repet/], [{ title: "Muitas (fmt)", type: "multiple", options: Array.from({ length: 13 }, (_, i) => "opção " + i) }, /12/], [{ title: "Longa (fmt)", type: "choice", options: ["a".repeat(81), "b"] }, /80/]];
  for (const [b, msg] of invalidos) { const r = await mk(b); assert.equal(r.status, 400, JSON.stringify(b).slice(0, 70)); assert.match((await r.json()).error, msg); }
  // Na pesquisa pública: formato correto, só neste setor e antes da pergunta geral.
  const sv = (await (await call("/api/survey?sector=" + S)).json()).questions, by = (t) => sv.find((x) => x.title === t);
  assert.equal(by(qc.title).type, "choice"); assert.equal(by(qm.title).type, "multiple"); assert.deepEqual(by(qm.title).options, ["Cordialidade", "Rapidez", "Limpeza"]);
  assert.equal(sv.at(-1).id, "general"); assert.equal(sv.at(-1).required, true); assert.ok(sv.indexOf(by(qt.title)) < sv.length - 1);
  assert.ok(!(await (await call("/api/survey?sector=recepcao")).json()).questions.some((x) => x.title.includes("(fmt)")));
  // O Gestor cria nos mesmos formatos, mas só no próprio setor.
  const g = await GES(), gr = await send("/api/questions/recepcao", "POST", { title: "Múltipla do gestor (fmt)", type: "multiple", options: ["A", "B"] }, g); assert.equal(gr.status, 201);
  assert.equal((await mk({ title: "Gestor fora do setor (fmt)", type: "text" }, g)).status, 403);
  await call(`/api/questions/recepcao/${(await gr.json()).question.id}`, { method: "DELETE" }, a);
  // Limpeza: nenhuma das perguntas de teste (algumas obrigatórias) fica ativa para os testes seguintes.
  for (const x of (await (await call("/api/questions/" + S, {}, a)).json()).questions.filter((z) => z.title.includes("(fmt)"))) assert.equal((await call(`/api/questions/${S}/${x.id}`, { method: "DELETE" }, a)).status, 204);
  assert.ok(!(await (await call("/api/survey?sector=" + S)).json()).questions.some((x) => x.title.includes("(fmt)")));
});
test("perguntas flexíveis: respostas validadas por formato no servidor e resultados por pergunta nos relatórios", async () => {
  const a = await ADM(), S = "maternidade", mk = async (b) => (await (await send("/api/questions/" + S, "POST", b, a)).json()).question;
  const n10 = await mk({ title: "Nota10 (res)", type: "numeric", scaleMax: 10 }), fc = await mk({ title: "Carinhas (res)", type: "faces" }), yn = await mk({ title: "SimNao (res)", type: "yesno" });
  const ch = await mk({ title: "Escolha (res)", type: "choice", options: ["Rápido", "Adequado", "Demorado"] }), nums = await mk({ title: "Escolha numerica (res)", type: "choice", options: ["1", "2"] });
  const mu = await mk({ title: "Multipla (res)", type: "multiple", options: ["Cordial", "Rápido", "Limpo"] }), tx = await mk({ title: "Texto (res)", type: "text" });
  const G = { questionId: "general", value: 8 }, resp = (answers) => answerPost(S, [...answers, G]);
  // Valores inválidos para o formato são recusados (400).
  const ruins = [[n10, 11], [n10, 0], [n10, "x"], [n10, 5.5], [fc, 6], [fc, 0], [yn, "talvez"], [yn, true], [ch, "Fora"], [ch, ["Rápido"]], [nums, 3], [mu, "Cordial"], [mu, ["Cordial", "Nada"]], [mu, ["Cordial", "Cordial"]], [tx, 123], [tx, ["a"]]];
  for (const [q, v] of ruins) assert.equal((await resp([{ questionId: q.id, value: v }])).status, 400, `${q.title}: ${JSON.stringify(v)}`);
  // Valores válidos são aceitos (inclusive número como texto de alternativa e nota em texto).
  assert.equal((await resp([[n10, 10], [fc, 4], [yn, "Sim"], [ch, "Adequado"], [nums, 1], [mu, ["Cordial", "Limpo"]], [tx, "Resposta escrita exclusiva do teste."]].map(([q, value]) => ({ questionId: q.id, value })))).status, 201);
  assert.equal((await resp([{ questionId: n10.id, value: "7" }, { questionId: yn.id, value: "Não" }, { questionId: ch.id, value: "Rápido" }, { questionId: mu.id, value: ["Rápido"] }, { questionId: tx.id, value: "  Muito demorado.  " }])).status, 201);
  assert.equal((await resp([{ questionId: tx.id, value: "   " }, { questionId: mu.id, value: [] }])).status, 201); // em branco = sem resposta (são opcionais)
  assert.equal((await resp([{ questionId: tx.id, value: "x".repeat(2000) }])).status, 201); // texto longo é limitado
  assert.equal((await resp([{ questionId: "id-inexistente", value: "x" }])).status, 201); // ids que não pertencem à pesquisa são ignorados
  // Resultados por pergunta: cada formato tem a análise que faz sentido.
  const res = await (await call("/api/question-results?sector=" + S, {}, a)).json(); assert.deepEqual(res.sectors.map((s) => s.slug), [S]);
  const R = (id) => res.sectors[0].questions.find((q) => q.id === id);
  assert.equal(R(n10.id).answered, 2); assert.equal(R(n10.id).average, 8.5); assert.equal(R(n10.id).distribution.length, 10); assert.equal(R(n10.id).distribution[9].count, 1); assert.equal(R(n10.id).distribution[6].count, 1);
  assert.equal(R(fc.id).average, 4); assert.equal(R(fc.id).distribution.length, 5);
  assert.deepEqual(R(yn.id).distribution.map((x) => [x.label, x.count]), [["Sim", 1], ["Não", 1]]); assert.equal(R(yn.id).average, undefined);
  assert.deepEqual(R(ch.id).distribution.map((x) => [x.label, x.count]), [["Rápido", 1], ["Adequado", 1], ["Demorado", 0]]); assert.equal(R(ch.id).average, undefined);
  assert.deepEqual(R(nums.id).distribution.map((x) => [x.label, x.count]), [["1", 1], ["2", 0]]); // alternativas numéricas não viram nota
  assert.equal(R(mu.id).answered, 2); assert.equal(R(mu.id).selections, 3); assert.deepEqual(R(mu.id).distribution.map((x) => [x.label, x.count, x.percent]), [["Cordial", 1, 50], ["Rápido", 1, 50], ["Limpo", 1, 50]]);
  const T = R(tx.id); assert.equal(T.answered, 3); assert.equal(T.average, undefined); assert.equal(T.distribution, undefined); // texto: consultável, nunca vira nota
  assert.ok(T.texts.some((t) => t.text === "Resposta escrita exclusiva do teste.") && T.texts.some((t) => t.text === "Muito demorado.")); assert.ok(T.texts.every((t) => t.text.length <= 500 && t.date && t.shift));
  // Setores não se misturam; o gestor só vê o próprio setor; Ouvidoria consulta; sem token é 401.
  const all = await (await call("/api/question-results", {}, a)).json();
  for (const s of all.sectors) if (s.slug !== S) assert.ok(!s.questions.some((q) => q.title.includes("(res)")), s.slug);
  assert.ok((await (await call("/api/question-results", {}, await GES())).json()).sectors.every((s) => s.slug === "recepcao"));
  assert.equal((await call("/api/question-results", {}, await OUV())).status, 200); assert.equal((await call("/api/question-results")).status, 401);
  // Relatórios: JSON, Excel (planilhas "Perguntas" e "Respostas em texto") e PDF (sem o texto livre, só a contagem).
  assert.ok((await (await call("/api/report?sector=" + S, {}, a)).json()).questionResults.sectors[0].questions.length >= 7);
  const xl = Buffer.from(await (await call("/api/report.xlsx?sector=" + S, {}, a)).arrayBuffer()).toString("utf8");
  for (const t of ["Perguntas", "Respostas em texto", "Resposta escrita exclusiva do teste.", "Nota10 (res)", "Cordial: 1 (50%)", "Média 8,5 de 10"]) assert.ok(xl.includes(t), "XLSX sem: " + t);
  const pdf = Buffer.from(await (await call("/api/report.pdf?sector=" + S, {}, a)).arrayBuffer()).toString("latin1");
  assert.ok(pdf.includes("Resultados por pergunta") && pdf.includes("Nota10")); assert.ok(!pdf.includes("Resposta escrita exclusiva do teste"));
  // Histórico: depois de editada e arquivada, a pergunta continua ligada às respostas (título e formato da época).
  assert.equal((await send(`/api/questions/${S}/${n10.id}`, "PATCH", { title: "Nota10 renomeada (res)" }, a)).status, 200);
  assert.equal((await call(`/api/questions/${S}/${n10.id}`, { method: "DELETE" }, a)).status, 200);
  const hq = (await (await call("/api/question-results?sector=" + S, {}, a)).json()).sectors[0].questions.find((q) => q.id === n10.id);
  assert.equal(hq.answered, 2); assert.equal(hq.status, "arquivada"); assert.equal(hq.title, "Nota10 (res)"); assert.equal(hq.average, 8.5);
});
test("perguntas flexíveis: administração por Admin Total e Gestor, ordem, obrigatoriedade, arquivar, restaurar e restrições", async () => {
  const a = await ADM(), g = await GES(), o = await OUV(), S = "recepcao", G = { questionId: "general", value: 7 };
  const mk = async (b, t = a) => (await (await send("/api/questions/" + S, "POST", b, t)).json()).question;
  const titles = async () => (await (await call("/api/survey?sector=" + S)).json()).questions.map((x) => x.title);
  const list = async () => (await (await call("/api/questions/" + S, {}, a)).json()).questions.filter((x) => !x.deletedAt).sort((x, y) => x.order - y.order);
  const p = (id, b, t = a) => send(`/api/questions/${S}/${id}`, "PATCH", b, t), resp = (answers) => answerPost(S, answers);
  const A1 = await mk({ title: "Ordem A (adm)", type: "yesno" }), B1 = await mk({ title: "Ordem B (adm)", type: "text" }, g), C1 = await mk({ title: "Ordem C (adm)", type: "choice", options: ["x1", "x2"] });
  // Novas perguntas vão para o fim, sempre antes da pergunta geral; a ordem pode ser alterada (Admin Total ou Gestor).
  assert.deepEqual((await titles()).slice(-4), ["Ordem A (adm)", "Ordem B (adm)", "Ordem C (adm)", "Como foi sua experiência hoje?"]);
  const mine = [A1.id, B1.id, C1.id], rest = (await list()).map((x) => x.id).filter((id) => !mine.includes(id));
  assert.equal((await send("/api/question-order/" + S, "PUT", { ids: [...rest, C1.id, A1.id, B1.id] }, a)).status, 200);
  assert.deepEqual((await titles()).slice(-4), ["Ordem C (adm)", "Ordem A (adm)", "Ordem B (adm)", "Como foi sua experiência hoje?"]);
  assert.equal((await send("/api/question-order/" + S, "PUT", { ids: [...rest, A1.id, B1.id, C1.id] }, g)).status, 200);
  assert.deepEqual((await titles()).slice(-4), ["Ordem A (adm)", "Ordem B (adm)", "Ordem C (adm)", "Como foi sua experiência hoje?"]);
  // Obrigatória x opcional (a geral continua obrigatória em qualquer caso).
  assert.equal((await resp([G])).status, 201);
  assert.equal((await p(A1.id, { required: true })).status, 200); assert.equal((await resp([G])).status, 400); assert.equal((await resp([G, { questionId: A1.id, value: "Sim" }])).status, 201);
  assert.equal((await p(A1.id, { required: false }, g)).status, 200); assert.equal((await resp([G])).status, 201);
  assert.equal((await resp([{ questionId: A1.id, value: "Sim" }])).status, 400); // sem a geral nunca passa
  // Ativar e desativar.
  assert.equal((await p(B1.id, { active: false })).status, 200); assert.ok(!(await titles()).includes("Ordem B (adm)")); assert.equal((await titles()).at(-1), "Como foi sua experiência hoje?");
  assert.equal((await p(B1.id, { active: true }, g)).status, 200); assert.ok((await titles()).includes("Ordem B (adm)"));
  // Com respostas gravadas o formato não muda; alternativas só podem crescer.
  assert.equal((await resp([G, { questionId: C1.id, value: "x1" }])).status, 201);
  assert.equal((await p(C1.id, { type: "multiple" })).status, 400); assert.equal((await p(C1.id, { options: ["x2"] })).status, 400); assert.equal((await p(C1.id, { options: ["x1", "renomeada"] })).status, 400);
  assert.equal((await p(C1.id, { options: ["x1", "x2", "x3"] })).status, 200); assert.equal((await p(C1.id, { title: "Ordem C editada (adm)" })).status, 200);
  const N = await mk({ title: "Nota usada (adm)", type: "numeric", scaleMax: 10 }); assert.equal((await resp([G, { questionId: N.id, value: 9 }])).status, 201);
  assert.equal((await p(N.id, { scaleMax: 5 })).status, 400); assert.equal((await p(N.id, { type: "faces" })).status, 400);
  const U = await mk({ title: "Sem respostas (adm)", type: "text" }), pu = await p(U.id, { type: "choice", options: ["a1", "b1"] }); assert.equal(pu.status, 200); assert.equal((await pu.json()).question.type, "choice"); // sem respostas pode mudar
  // Excluir sem respostas remove; com respostas arquiva; arquivadas ficam visíveis na lista e podem ser restauradas.
  assert.equal((await call(`/api/questions/${S}/${U.id}`, { method: "DELETE" }, a)).status, 204);
  const arq = await call(`/api/questions/${S}/${N.id}`, { method: "DELETE" }, a); assert.equal(arq.status, 200); assert.equal((await arq.json()).mode, "archived");
  const an = (await (await call("/api/questions/" + S, {}, a)).json()).questions.find((x) => x.id === N.id); assert.ok(an.deletedAt); assert.equal(an.active, false); assert.equal(an.usage, 1);
  assert.ok(!(await titles()).includes("Nota usada (adm)"));
  assert.equal((await p(N.id, { title: "Editar arquivada" })).status, 400); assert.equal((await p(A1.id, { restore: true })).status, 400);
  const N2 = await mk({ title: "Nota usada (adm)", type: "faces" }); // arquivada não conta como duplicada
  assert.equal((await p(N.id, { restore: true })).status, 400); // mas restaurar com título já em uso é recusado
  await call(`/api/questions/${S}/${N2.id}`, { method: "DELETE" }, a);
  assert.equal((await p(N.id, { restore: true }, g)).status, 200); assert.ok((await titles()).includes("Nota usada (adm)"));
  // Permissões e a pergunta geral.
  assert.equal((await p(C1.id, { active: false }, o)).status, 403); assert.equal((await send("/api/question-order/" + S, "PUT", { ids: [C1.id] }, o)).status, 403);
  assert.equal((await send("/api/questions/raio-x/qualquer", "PATCH", { active: false }, g)).status, 403);
  const fin = (await (await call("/api/survey?sector=" + S)).json()).questions; assert.equal(fin.at(-1).id, "general"); assert.equal(fin.at(-1).required, true); assert.equal((await resp([])).status, 400);
  for (const q of [A1, B1, C1, N]) await call(`/api/questions/${S}/${q.id}`, { method: "DELETE" }, a);
});
test("limitador de envios públicos: acima do limite por IP a resposta é 429 (e o limite padrão continua ativo)", async () => {
  const f = path.join(os.tmpdir(), `hospytalk-rate-${process.pid}.json`); fs.copyFileSync(FILE, f);
  const s = await start(3193, { RATE_RESPONSES: "3" }, f), base = "http://localhost:3193";
  try {
    const envia = () => call("/api/responses", { method: "POST", body: { sectorSlug: "recepcao", privacy: true, answers: [{ questionId: "general", value: 8 }] } }, null, base);
    const st = []; for (let i = 0; i < 5; i++) st.push((await envia()).status);
    assert.deepEqual(st, [201, 201, 201, 429, 429]);
  } finally { s.kill(); fs.rmSync(f, { force: true }); fs.rmSync(f + ".tmp", { force: true }); }
});
test("Swagger: documenta o gerenciamento de perguntas (formatos, edição, ativação, restauração, exclusão e arquivamento) e os resultados", async () => {
  const a = await ADM(), spec = await (await call("/api-docs/openapi.json")).json();
  const post = spec.paths["/api/questions/{setor}"].post, patch = spec.paths["/api/questions/{setor}/{id}"].patch, del = spec.paths["/api/questions/{setor}/{id}"].delete;
  const ex = post.requestBody.content["application/json"].examples;
  for (const k of ["Nota de 1 a 10", "Nota de 1 a 5 (carinhas)", "Sim ou não", "Escolha única", "Múltipla escolha", "Texto livre"]) assert.ok(ex[k], "falta exemplo: " + k);
  for (const t of ["numeric", "faces", "yesno", "choice", "multiple", "text"]) assert.ok(spec.components.schemas.PerguntaInput.properties.type.enum.includes(t) && spec.components.schemas.Pergunta.properties.type.enum.includes(t), t);
  assert.ok(spec.components.schemas.PerguntaInput.properties.restore && spec.components.schemas.PerguntaInput.properties.scaleMax && spec.components.schemas.PerguntaInput.properties.options.maxItems === 12);
  assert.match(post.description, /multiple/); assert.match(patch.description, /restore/); assert.match(del.description, /arquivada/i); assert.ok(del.responses[200] && del.responses[204]);
  assert.ok(Object.keys(patch.requestBody.content["application/json"].examples).length >= 5);
  assert.ok(spec.paths["/api/question-results"].get.parameters.some((x) => x.name === "sector")); assert.ok(spec.components.schemas.ResultadosPerguntas);
  // Os exemplos documentados são aceitos pelo servidor de verdade (criação, edição, ativação, desativação e exclusão).
  for (const e of Object.values(ex)) {
    const r = await send("/api/questions/internacao", "POST", e.value, a); assert.equal(r.status, 201, e.summary); const q = (await r.json()).question;
    assert.equal((await send(`/api/questions/internacao/${q.id}`, "PATCH", { active: false }, a)).status, 200); assert.equal((await send(`/api/questions/internacao/${q.id}`, "PATCH", { active: true }, a)).status, 200);
    assert.equal((await call(`/api/questions/internacao/${q.id}`, { method: "DELETE" }, a)).status, 204);
  }
});

// ===================== Frontend e backend separados: CORS, modo só API e Swagger no backend =====================
// Requisição HTTP "crua" (o fetch do Node não deixa definir o cabeçalho Origin como um navegador faria).
const hreq = (base, method, p, headers = {}, body) => new Promise((resolve, reject) => {
  const u = new URL(base + p), r = require("node:http").request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: { ...headers, ...(body ? { "Content-Type": "application/json" } : {}) } }, (res) => { let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: d })); });
  r.on("error", reject); if (body) r.write(JSON.stringify(body)); r.end();
});
test("CORS: só as origens de CORS_ORIGINS; pré-voo, cabeçalhos expostos e autenticação preservada", async () => {
  const f = path.join(os.tmpdir(), `hospytalk-cors-${process.pid}.json`); fs.copyFileSync(FILE, f);
  const s = await start(3194, { CORS_ORIGINS: "http://localhost:5173, https://hospytalk-front.exemplo.com/" }, f), base = "http://localhost:3194";
  const OK = "http://localhost:5173", OK2 = "https://hospytalk-front.exemplo.com", NO = "https://invasor.exemplo.com";
  try {
    let r = await hreq(base, "GET", "/api/sectors", { Origin: OK });
    assert.equal(r.status, 200); assert.equal(r.headers["access-control-allow-origin"], OK); assert.equal(r.headers.vary, "Origin"); assert.match(r.headers["access-control-expose-headers"], /Content-Disposition/);
    assert.equal(r.headers["access-control-allow-credentials"], undefined); // token em cabeçalho, sem cookies
    assert.equal((await hreq(base, "GET", "/api/sectors", { Origin: OK2 })).headers["access-control-allow-origin"], OK2); // a barra final configurada é normalizada
    assert.equal((await hreq(base, "GET", "/api/sectors", { Origin: NO })).headers["access-control-allow-origin"], undefined); // origem não listada
    assert.equal((await hreq(base, "GET", "/api/sectors")).headers["access-control-allow-origin"], undefined); // sem Origin (curl, servidor a servidor)
    // Pré-voo permitido: métodos usados pela API e cabeçalhos Authorization e Content-Type.
    r = await hreq(base, "OPTIONS", "/api/questions/recepcao", { Origin: OK, "Access-Control-Request-Method": "PATCH", "Access-Control-Request-Headers": "authorization,content-type" });
    assert.equal(r.status, 204); assert.equal(r.headers["access-control-allow-origin"], OK);
    for (const m of ["GET", "POST", "PUT", "PATCH", "DELETE"]) assert.match(r.headers["access-control-allow-methods"], new RegExp(m));
    assert.match(r.headers["access-control-allow-headers"], /Authorization/i); assert.match(r.headers["access-control-allow-headers"], /Content-Type/i);
    // Pré-voo de origem não permitida é recusado.
    r = await hreq(base, "OPTIONS", "/api/dashboard", { Origin: NO, "Access-Control-Request-Method": "GET" }); assert.equal(r.status, 403); assert.equal(r.headers["access-control-allow-origin"], undefined);
    // CORS não substitui a autenticação: sem token continua 401 (com o cabeçalho para o navegador poder ler o erro).
    r = await hreq(base, "GET", "/api/dashboard", { Origin: OK }); assert.equal(r.status, 401); assert.equal(r.headers["access-control-allow-origin"], OK);
    // Fluxo entre origens: login e depois rota protegida com Authorization; o nome do arquivo de download fica visível ao navegador.
    const t = JSON.parse((await hreq(base, "POST", "/api/login", { Origin: OK }, { email: "admin@voz.local", password: PW })).body).token; assert.ok(t);
    r = await hreq(base, "GET", "/api/export", { Origin: OK, Authorization: "Bearer " + t });
    assert.equal(r.status, 200); assert.match(r.headers["content-disposition"], /attachment/); assert.match(r.headers["access-control-expose-headers"], /Content-Disposition/);
    assert.equal((await hreq(base, "GET", "/api/me", { Origin: NO, Authorization: "Bearer " + t })).headers["access-control-allow-origin"], undefined); // ainda sem CORS para origem não listada
  } finally { s.kill(); fs.rmSync(f, { force: true }); fs.rmSync(f + ".tmp", { force: true }); }
});
test("CORS desligado por padrão: sem CORS_ORIGINS nenhuma origem externa recebe cabeçalhos", async () => {
  const r = await hreq(B, "GET", "/api/sectors", { Origin: "https://qualquer.exemplo.com" });
  assert.equal(r.status, 200); assert.equal(r.headers["access-control-allow-origin"], undefined);
  assert.equal((await hreq(B, "OPTIONS", "/api/sectors", { Origin: "https://qualquer.exemplo.com", "Access-Control-Request-Method": "GET" })).status, 403);
  assert.equal((await hreq(B, "GET", "/health")).status, 200); // rota de saúde também no modo único
});
test("modo só API (frontend hospedado à parte): /health, raiz informativa, sem arquivos do frontend e Swagger com o link do frontend", async () => {
  const f = path.join(os.tmpdir(), `hospytalk-api-${process.pid}.json`); fs.copyFileSync(FILE, f);
  const s1 = await start(3196, { SERVE_FRONTEND: "0" }, f), s2 = await start(3197, { SERVE_FRONTEND: "0", FRONTEND_URL: "https://hospytalk-front.exemplo.com/" }, f);
  try {
    const A = "http://localhost:3196", Bf = "http://localhost:3197";
    const health = JSON.parse((await hreq(A, "GET", "/health")).body); assert.equal(health.status, "ok"); assert.equal(health.app, "HospyTalk API"); assert.equal(health.version, rootPkg().version);
    assert.equal(JSON.parse((await hreq(A, "GET", "/")).body).docs, "/api-docs");
    for (const p of ["/login", "/dashboard", "/pesquisa/recepcao", "/tv-wall", "/css/theme.css", "/js/core.js", "/index.html"]) assert.equal((await hreq(A, "GET", p)).status, 404, p); // nada de frontend
    assert.equal((await hreq(A, "GET", "/api/sectors")).status, 200); assert.equal((await hreq(A, "GET", "/api/survey?sector=recepcao")).status, 200); // a API segue igual
    // Swagger vem do backend, com a logo própria; sem frontend conhecido o link "Voltar ao sistema" some, e com FRONTEND_URL aponta para ele.
    const doc = await hreq(A, "GET", "/api-docs"); assert.equal(doc.status, 200); assert.ok(!/Voltar ao sistema/.test(doc.body)); assert.ok(!/__FRONTEND_LOGIN__/.test(doc.body)); assert.match(doc.body, /\/api-docs\/fhdod-logo\.png/);
    assert.equal((await hreq(A, "GET", "/api-docs/fhdod-logo.png")).status, 200); assert.equal((await hreq(A, "GET", "/api-docs/openapi.json")).status, 200); assert.equal((await hreq(A, "GET", "/api-docs/swagger-ui-bundle.js")).status, 200);
    assert.equal((await hreq(A, "GET", "/api-docs/../server.js")).status, 404);
    const doc2 = await hreq(Bf, "GET", "/api-docs"); assert.match(doc2.body, /href="https:\/\/hospytalk-front\.exemplo\.com\/login">Voltar ao sistema/);
  } finally { s1.kill(); s2.kill(); fs.rmSync(f, { force: true }); fs.rmSync(f + ".tmp", { force: true }); }
});
test("modo único: o backend só serve ao navegador o que é do frontend (index, config, css, js, img), não scripts nem package.json", { skip: !HAS_FRONTEND && "sem a pasta frontend (repositório do backend)" }, async () => {
  for (const p of ["/config.js", "/css/theme.css", "/js/core.js", "/img/fhdod-logo.png", "/login"]) assert.equal((await hreq(B, "GET", p)).status, 200, p);
  for (const p of ["/scripts/build.js", "/scripts/dev-server.js", "/package.json", "/tests/frontend.test.js"]) assert.equal((await hreq(B, "GET", p)).status, 404, p);
  assert.match((await hreq(B, "GET", "/config.js")).body, /HOSPYTALK_API_URL\s*=\s*""/); // vazio = mesma origem
  assert.match((await hreq(B, "GET", "/api-docs")).body, /href="\/login">Voltar ao sistema/); // no modo único o link volta ao /login
});
