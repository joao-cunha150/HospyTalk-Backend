const http = require("http"),
  fs = require("fs"),
  path = require("path");
const { URL } = require("url");
const auth = require("./src/auth");
const T = require("./src/time");
const report = require("./src/report");
const { buildSpec } = require("./src/openapi");
const Q = require("./src/questions");
const { buildXlsx } = require("./src/xlsx");
// Persistência em src/store.js: arquivo JSON (padrão) ou PostgreSQL quando DATABASE_URL está definida.
// Com PostgreSQL os dados são carregados do banco antes de o servidor subir (npm start continua sendo "node server.js").
// O Node processa as requisições em uma única thread e read/save são síncronos, portanto não há gravações simultâneas.
const store = require("./src/store");
if (!store.ready) {
  store.ready = true;
  store.init()
    .then(() => { delete require.cache[__filename]; require(__filename); })
    .catch((e) => { console.error("Falha ao iniciar o armazenamento:", e.message); process.exit(1); });
  return;
}
const read = store.read, save = store.save;
for (const sig of ["SIGTERM", "SIGINT"]) process.once(sig, () => store.flush().then(() => process.exit(0)));
{
  let d = read(),
    g = d.survey.general;
  // Migração: perguntas compartilhadas foram removidas (só a geral e as de cada setor existem). As respostas antigas
  // mantêm o snapshot da pergunta, então o histórico continua legível.
  let dirty = false;
  if (d.survey.shared) { delete d.survey.shared; dirty = true; }
  // Migração: "resolvida" passou a se chamar "concluída".
  for (const r of d.responses) if (r.status === "resolvida") { r.status = "concluída"; dirty = true; }
  // A pergunta geral (1 a 10) é sempre obrigatória e ativa: ninguém pode desativá-la nem torná-la opcional.
  if (g.active !== true || g.required !== true) { g.active = true; g.required = true; dirty = true; }
  if (dirty) save(d);
  if (g.type !== "numeric" || g.scaleMax !== 10) {
    d.survey.general = {
      ...g,
      type: "numeric",
      scaleMax: 10,
      helpText:
        "Escolha uma nota de 1 a 10. 1 significa muito insatisfeito e 10 muito satisfeito.",
      labels: ["1 — Muito insatisfeito", "10 — Muito satisfeito"],
      criticalLimit: 4,
      positiveLimit: 8,
      required: true,
      order: 0,
    };
    save(d);
  }
}
const send = (r, s, x) => {
  r.writeHead(s, { "Content-Type": "application/json; charset=utf-8" });
  r.end(JSON.stringify(x));
};
const body = (r) =>
  r.bodyCache
    ? Promise.resolve(r.bodyCache)
    : new Promise((done) => {
        let x = "", over = false;
        r.on("data", (c) => { if (x.length > 1e6) over = true; else x += c; });
        r.on("end", () => {
          try { done(over ? {} : JSON.parse(x || "{}")); } catch { done({}); }
        });
      });
const clientIp = (r) => (process.env.TRUST_PROXY === "1" && r.headers["x-forwarded-for"] ? String(r.headers["x-forwarded-for"]).split(",")[0].trim() : r.socket.remoteAddress) || "?";
const DUMMY_HASH = auth.hashPassword("dummy");
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
// ---------- Frontend e backend separados (compatível com o modo único) ----------
// CORS_ORIGINS: origens do frontend permitidas, separadas por vírgula (ex.: https://hospytalk-frontend.onrender.com,http://localhost:5173).
// Sem a variável, nenhum cabeçalho CORS é enviado (comportamento atual: frontend e API na mesma origem).
const CORS_ORIGINS = (process.env.CORS_ORIGINS || "").split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
// O frontend é servido por este mesmo servidor quando a pasta existe (modo único). SERVE_FRONTEND=0 força o modo só API.
const FRONTEND_DIR = process.env.FRONTEND_DIR || path.join(__dirname, "..", "frontend");
const SERVE_FRONTEND = process.env.SERVE_FRONTEND !== "0" && fs.existsSync(path.join(FRONTEND_DIR, "index.html"));
// FRONTEND_URL: endereço público do frontend (usado no link "Voltar ao sistema" do Swagger quando ele é hospedado à parte).
const FRONTEND_URL = (process.env.FRONTEND_URL || "").trim().replace(/\/+$/, "");
const API_DOCS_DIR = path.join(__dirname, "public", "api-docs"); // Swagger UI faz parte do backend
const PKG = (() => { for (const f of [path.join(__dirname, "package.json"), path.join(__dirname, "..", "package.json")]) try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch {} return {}; })();
const apiInfo = () => ({ app: "HospyTalk API", status: "ok", version: PKG.version || "", docs: "/api-docs", storage: store.status().mode });
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".txt": "text/plain; charset=utf-8" };
const ATTENDANCE_TYPES = ["Urgência e emergência", "Consulta ou ambulatório", "Internação", "Exame ou diagnóstico", "Cirurgia ou procedimento", "Maternidade", "Outro"];
const MANIFESTATION_TYPES = ["reclamacao", "elogio", "sugestao", "solicitacao"];
const STATUS = ["novo", "em análise", "em andamento", "respondida", "concluída"], ROLES = ["SUPER_ADMIN", "OUVIDORIA", "ADMIN_SETOR"];
const pubUser = (x) => ({ id: x.id, name: x.name, email: x.email, role: x.role, sectorSlugs: x.sectorSlugs || [], active: x.active !== false });
const summary = (rows, g) => {
  const n = rows.length, sum = rows.reduce((a, x) => a + x.rating, 0), pro = rows.filter((x) => x.rating >= 9).length, det = rows.filter((x) => x.rating <= 6).length;
  const type = (t) => rows.filter((x) => x.manifestationType === t).length;
  return {
    total: n, average: n ? +(sum / n).toFixed(1) : 0, satisfaction: n ? Math.round((sum / n) * 10) : 0,
    positive: n ? Math.round((rows.filter((x) => x.rating >= (g.positiveLimit || 8)).length / n) * 100) : 0,
    critical: rows.filter((x) => x.rating <= g.criticalLimit).length,
    nps: n ? { value: Math.round(((pro - det) / n) * 100), promoters: pro, passives: n - pro - det, detractors: det } : null,
    manifestations: { elogio: type("elogio"), sugestao: type("sugestao"), reclamacao: type("reclamacao"), solicitacao: type("solicitacao") },
  };
};
const user = (r) => {
  const t = auth.verifyToken((r.headers.authorization || "").replace("Bearer ", ""));
  if (!t) return null;
  const x = read().users.find((a) => a.id === t.id);
  return x && x.active !== false ? pubUser(x) : null;
};
const cfg = (d) => {
  const s = d.settings || {};
  // Tipo de atendimento: pergunta opcional na última etapa da pesquisa (ligada por padrão; o Admin Total pode desligar).
  return { timezone: s.timezone || process.env.HOSPITAL_TZ || T.DEFAULT_TZ, shifts: Array.isArray(s.shifts) && s.shifts.length ? s.shifts : T.DEFAULT_SHIFTS, professional: { enabled: !!s.professional?.enabled }, attendance: { enabled: s.attendance ? !!s.attendance.enabled : true, options: ATTENDANCE_TYPES } };
};
const shiftName = (d, id) => (cfg(d).shifts.find((s) => s.id === id) || {}).label || (id ? id.charAt(0).toUpperCase() + id.slice(1) : "—");
const shiftIds = (d, rows) => { const c = cfg(d).shifts.map((s) => s.id); return [...c, ...new Set(rows.map((r) => r.shift).filter((id) => id && !c.includes(id)))]; };
const dayOf = (d, iso) => T.localDay(iso, cfg(d).timezone);
const stamp = (d, iso) => new Intl.DateTimeFormat("pt-BR", { timeZone: cfg(d).timezone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(",", "");
const ROLE_LABEL = { SUPER_ADMIN: "Admin Total", OUVIDORIA: "Ouvidoria", ADMIN_SETOR: "Gestor de Setor" };
const used = (d, id) => d.responses.filter((r) => (r.answers || []).some((a) => a.questionId === id)).length;
const admin = (u) => u?.role === "SUPER_ADMIN",
  manager = (u, s) =>
    u?.role === "ADMIN_SETOR" && (u.sectorSlugs || []).includes(s);
const audit = (d, u, action, target) =>
  d.auditLogs.push({
    id: Date.now(),
    userId: u.id,
    action,
    target,
    createdAt: new Date().toISOString(),
  });
const byOrder = (a, b) => a.order - b.order;
// Perguntas específicas do setor (ativas) e, sempre por último, a pergunta geral.
const questions = (d, s) => [
  ...(d.survey.questions[s] || []).filter((x) => x.active).sort(byOrder),
  { ...d.survey.general, active: true, required: true, order: 999999 }, // sempre presente, obrigatória e por último
];
// Só os campos editáveis de uma pergunta de setor são aceitos do cliente (nunca id, usage, deletedAt etc.).
const pickQuestion = (b) => Object.fromEntries(["title", "helpText", "type", "scaleMax", "options", "labels", "required", "stage", "order", "active"].filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));
// Título repetido no mesmo setor (ignora a própria pergunta e as arquivadas).
const dupTitle = (list, title, exceptId) => list.some((x) => x.id !== exceptId && !x.deletedAt && String(x.title).trim().toLowerCase() === String(title).trim().toLowerCase());
const valid = (x) =>
  x &&
  typeof x.title === "string" &&
  x.title.trim() &&
  x.title.length <= 200 &&
  ["faces", "numeric", "choice", "yesno", "text"].includes(x.type) &&
  (x.type !== "choice" || (Array.isArray(x.options) && x.options.filter((o) => String(o).trim()).length >= 2));
const analytics = (d, rows) => {
  const ratings = Array.from({ length: 10 }, (_, i) => i + 1).map((r) => ({
    label: String(r),
    value: rows.filter((x) => x.rating === r).length,
    percent: rows.length
      ? Math.round(
          (rows.filter((x) => x.rating === r).length / rows.length) * 100,
        )
      : 0,
  }));
  const group = (key, average = false) =>
    Object.entries(
      rows.reduce((a, x) => {
        let label =
          key === "sector"
            ? (d.sectors.find((s) => s.slug === x.sectorSlug) || {}).name
            : x[key] || "Sem equipe";
        a[label] ??= { count: 0, score: 0 };
        a[label].count++;
        a[label].score += x.rating;
        return a;
      }, {}),
    ).map(([label, x]) => ({
      label,
      value: average ? Math.round((x.score / x.count / 10) * 100) : x.count,
      percent: Math.round((x.score / x.count / 10) * 100),
    }));
  // Mais de 31 dias distintos: a evolução é agrupada por semana (começando na segunda) para a tendência ficar legível.
  const weekly = new Set(rows.map((x) => dayOf(d, x.createdAt))).size > 31;
  const bucket = (k) => {
    if (!weekly) return k;
    const t = new Date(k + "T12:00:00Z");
    t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
    return t.toISOString().slice(0, 10);
  };
  const days = Object.entries(
    rows.reduce((a, x) => {
      let k = bucket(dayOf(d, x.createdAt));
      a[k] ??= { count: 0, score: 0 };
      a[k].count++;
      a[k].score += x.rating;
      return a;
    }, {}),
  )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, x]) => ({
      label: label.slice(5),
      value: Math.round((x.score / x.count / 10) * 100),
    }));
  // NPS por dia (promotores 9–10, detratores 1–6) para a evolução do NPS.
  const npsDays = Object.entries(rows.reduce((a, x) => { (a[bucket(dayOf(d, x.createdAt))] ||= []).push(x.rating); return a; }, {}))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, r]) => ({ label: label.slice(5), value: Math.round(((r.filter((n) => n >= 9).length - r.filter((n) => n <= 6).length) / r.length) * 100), count: r.length }));
  const statusOrder = ["novo", "em análise", "em andamento", "respondida", "concluída"], man = rows.filter((x) => x.manifestationType);
  const bySectorAll = group("sector", true).filter((x) => x.label).sort((a, b) => b.percent - a.percent);
  return {
    ratings,
    npsTrend: npsDays,
    trendUnit: weekly ? "semana" : "dia",
    nps: rows.length ? summary(rows, d.survey.general).nps : null,
    types: ["reclamacao", "elogio", "sugestao", "solicitacao"].map((t) => ({ label: t, value: man.filter((x) => x.manifestationType === t).length })),
    statuses: statusOrder.map((s) => ({ label: s, value: man.filter((x) => x.status === s).length })),
    bestSectors: bySectorAll.filter((x) => x.percent >= 70).slice(0, 3),
    attentionSectors: [...bySectorAll].reverse().filter((x) => x.percent < 70).slice(0, 3),
    bySector: group("sector", true),
    byShift: shiftIds(d, rows).map((label) => {
      let x = rows.filter((r) => r.shift === label);
      return {
        label,
        name: shiftName(d, label),
        count: x.length,
        value: x.length
          ? Math.round(
              (x.reduce((a, r) => a + r.rating, 0) / x.length / 10) * 100,
            )
          : 0,
      };
    }),
    byTeam: group("team", true),
    trend: days,
  };
};
http
  .createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"),
      p = u.pathname,
      q = Object.fromEntries(u.searchParams);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Content-Security-Policy", CSP);
    const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "");
    q.from = day(q.from);
    q.to = day(q.to);
    // CORS: só para as origens listadas em CORS_ORIGINS. O token vai em "Authorization" (sem cookies), então não há credenciais.
    const origin = req.headers.origin, corsOk = !!origin && CORS_ORIGINS.includes(origin);
    if (origin) res.setHeader("Vary", "Origin");
    if (corsOk) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Expose-Headers", "Content-Disposition"); // nome do arquivo nos downloads de PDF, Excel e CSV
    }
    if (req.method === "OPTIONS" && origin) {
      // Pré-voo (preflight) do navegador.
      if (!corsOk) return send(res, 403, { error: "Origem não permitida." });
      res.writeHead(204, { "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS", "Access-Control-Allow-Headers": "Authorization,Content-Type", "Access-Control-Max-Age": "600" });
      return res.end();
    }
    // Rota de saúde (para o Render e para monitoramento): não exige login e não expõe dados.
    if (p === "/health") return send(res, 200, apiInfo());
    // Documentação interativa (Swagger UI): página, especificação OpenAPI e arquivos estáticos em public/api-docs (parte do backend).
    if (p === "/api-docs" || p === "/api-docs/")
      return fs.readFile(path.join(API_DOCS_DIR, "index.html"), "utf8", (e, html) => {
        // O link "Voltar ao sistema" aponta para o frontend (FRONTEND_URL) ou, no modo único, para /login; sem frontend conhecido, some.
        const back = FRONTEND_URL ? FRONTEND_URL + "/login" : SERVE_FRONTEND ? "/login" : "";
        res.writeHead(e ? 500 : 200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
        res.end(e ? "Documentação indisponível." : html.replace(/<a href="__FRONTEND_LOGIN__">[^<]*<\/a>/, back ? `<a href="${back}">Voltar ao sistema</a>` : ""));
      });
    if (p === "/api-docs/openapi.json") return send(res, 200, buildSpec());
    if (p.startsWith("/api-docs/")) {
      const rel = p.slice("/api-docs/".length), target = path.join(API_DOCS_DIR, rel);
      if (rel.includes("..") || !target.startsWith(API_DOCS_DIR + path.sep)) { res.writeHead(400); return res.end(); }
      return fs.readFile(target, (e, c) => {
        if (e) { res.writeHead(404); return res.end("Não encontrado"); }
        res.writeHead(200, { "Content-Type": MIME[path.extname(target)] || "application/octet-stream", "Cache-Control": "no-cache" });
        res.end(c);
      });
    }
    if (p === "/api/blackboard") {
      let d = read(),
        rows = d.responses,
        average = rows.length
          ? rows.reduce((n, x) => n + x.rating, 0) / rows.length
          : 0;
      return send(res, 200, {
        total: rows.length,
        average: +average.toFixed(1),
        positive: rows.length
          ? Math.round(
              (rows.filter(
                (x) => x.rating >= (d.survey.general.positiveLimit || 8),
              ).length /
                rows.length) *
                100,
            )
          : 0,
        limits: { critical: d.survey.general.criticalLimit, positive: d.survey.general.positiveLimit },
        ...analytics(d, rows),
      });
    }
    if (p === "/api/sectors")
      return send(
        res,
        200,
        read().sectors.filter((x) => x.active !== false),
      );
    if (p === "/api/survey" && req.method === "GET") {
      let d = read(),
        s = d.sectors.find((x) => x.slug === q.sector);
      if (!s) return send(res, 404, { error: "Setor não encontrado." });
      if (s.active === false)
        return send(res, 410, {
          error: "Esta pesquisa está temporariamente indisponível.",
        });
      let term = d.terms?.sectors?.[q.sector] || d.terms?.global,
        imageTerm =
          d.imageTerms?.sectors?.[q.sector] || d.imageTerms?.global || null;
      return send(res, 200, {
        questions: questions(d, q.sector),
        term,
        imageTerm,
        attendance: cfg(d).attendance,
        professional: cfg(d).professional.enabled
          ? { enabled: true, options: (d.professionals || []).filter((p) => p.active !== false && (!(p.sectorSlugs || []).length || p.sectorSlugs.includes(q.sector))).map((p) => ({ id: p.id, name: p.name })) }
          : { enabled: false, options: [] },
      });
    }
    if (p === "/api/login" && req.method === "POST") {
      const key = "login:" + clientIp(req);
      if (auth.blocked(key, 8)) return send(res, 429, { error: "Muitas tentativas. Aguarde alguns minutos e tente novamente." });
      let b = await body(req), d = read(), email = String(b.email || "").trim().toLowerCase(),
        x = d.users.find((a) => String(a.email).toLowerCase() === email);
      const ok = x ? auth.verifyPassword(b.password, x.password) : (auth.verifyPassword(b.password, DUMMY_HASH), false);
      if (!x || x.active === false || !ok) {
        auth.hit(key, 8, 15 * 60 * 1000);
        return send(res, 401, { error: "E-mail ou senha inválidos." });
      }
      auth.clear(key);
      if (!auth.isHashed(x.password)) { x.password = auth.hashPassword(b.password); save(d); }
      return send(res, 200, { token: auth.signToken({ id: x.id }), user: pubUser(x) });
    }
    if (p === "/api/responses" && req.method === "POST") {
      if (auth.hit("resp:" + clientIp(req), +process.env.RATE_RESPONSES || 60, 10 * 60 * 1000))
        return send(res, 429, { error: "Muitas respostas em pouco tempo. Tente novamente em alguns minutos." });
      let peek = await body(req),
        d = read(),
        sector = d.sectors.find((s) => s.slug === peek.sectorSlug);
      if (!sector || sector.active === false)
        return send(res, 410, {
          error: "Esta pesquisa está temporariamente indisponível.",
        });
      req.bodyCache = peek;
    }
    if (p === "/api/responses" && req.method === "POST") {
      let b = await body(req),
        d = read(),
        list = questions(d, b.sectorSlug),
        got = b.answers || [],
        answers = [];
      if (!b.privacy || !list.length)
        return send(res, 400, { error: "Pesquisa ou consentimento inválido." });
      for (let x of list) {
        const a = got.find((z) => z && z.questionId === x.id), v = Q.validateAnswer(x, a && a.value);
        // O valor é conferido conforme o tipo da pergunta (nota dentro da escala, alternativa existente, Sim/Não, texto...).
        if (v.error) return send(res, 400, { error: `Resposta inválida em: ${x.title}` });
        if (v.empty) {
          if (x.required) return send(res, 400, { error: `Responda: ${x.title}` });
          continue;
        }
        answers.push({ questionId: x.id, value: v.value, snapshot: JSON.parse(JSON.stringify(x)) });
      }
      let rating = Number(
        answers.find((x) => x.questionId === "general")?.value,
      );
      if (!Number.isInteger(rating) || rating < 1 || rating > 10)
        return send(res, 400, {
          error: "A avaliação geral de 1 a 10 é obrigatória.",
        });
      let imageTerm =
        d.imageTerms?.sectors?.[b.sectorSlug] || d.imageTerms?.global || null;
      let prof = {};
      if (cfg(d).professional.enabled && b.professionalId) {
        const pr = (d.professionals || []).find((p) => p.id === b.professionalId && p.active !== false && (!(p.sectorSlugs || []).length || p.sectorSlugs.includes(b.sectorSlug)));
        if (!pr) return send(res, 400, { error: "Profissional inválido para este setor." });
        prof = { professionalId: pr.id, professionalName: pr.name };
      }
      let x = {
        id: Date.now(),
        rating,
        sectorSlug: b.sectorSlug,
        manifestationType: MANIFESTATION_TYPES.includes(b.manifestationType) ? b.manifestationType : null,
        message: String(b.message || "").slice(0, 1200),
        anonymous: !!b.anonymous,
        phone: b.anonymous ? "" : b.phone || "",
        privacy: true,
        imageConsent: !!b.imageConsent,
        imageTermVersion: imageTerm?.version || null,
        ...prof,
        attendanceType: cfg(d).attendance.enabled && ATTENDANCE_TYPES.includes(b.attendanceType) ? b.attendanceType : null,
        shift: T.shiftAt(new Date(), cfg(d)),
        team: d.teams[T.parts(new Date(), cfg(d).timezone).dom % d.teams.length],
        status: "novo",
        createdAt: new Date().toISOString(),
        answers,
      };
      d.responses.unshift(x);
      save(d);
      return send(res, 201, { ok: true, id: x.id });
    }
    let me = user(req);
    if (p.startsWith("/api/")) {
      if (!me) return send(res, 401, { error: "Acesso não autorizado." });
      let d = read();
      d.terms = d.terms || {
        global: {
          id: "term-global",
          text: "Sua participação é voluntária. Você pode responder anonimamente.",
          active: true,
          version: 1,
        },
        sectors: {},
      };
      d.imageTerms = d.imageTerms || {
        global: {
          id: "image-global",
          text: "Autorização opcional de uso de imagem.",
          active: false,
          version: 1,
          attachment: null,
        },
        sectors: {},
      };
      let im = p.match(/^\/api\/admin\/image-terms(?:\/([^/]+))?$/);
      if (im) {
        if (!admin(me))
          return send(res, 403, {
            error: "Somente Admin Total administra direito de imagem.",
          });
        let key = im[1] || "global",
          old =
            key === "global"
              ? d.imageTerms.global
              : d.imageTerms.sectors[key] || d.imageTerms.global;
        if (req.method === "GET")
          return send(res, 200, {
            term: old,
            inherited: key !== "global" && !d.imageTerms.sectors[key],
          });
        if (["PUT", "POST", "PATCH"].includes(req.method)) {
          let b = await body(req),
            attachment = b.attachment
              ? {
                  name: String(b.attachment.name || ""),
                  type: String(b.attachment.type || ""),
                  uploadedAt: new Date().toISOString(),
                }
              : old.attachment,
            term = {
              ...old,
              ...b,
              attachment,
              id: "image-" + key,
              version: (old.version || 0) + 1,
              updatedAt: new Date().toISOString(),
            };
          if (key === "global") d.imageTerms.global = term;
          else d.imageTerms.sectors[key] = term;
          audit(d, me, "edit_image_term", key);
          save(d);
          return send(res, 200, { term });
        }
      }
      if (p === "/api/admin/sectors") {
        if (!admin(me))
          return send(res, 403, {
            error: "Somente Admin Total administra setores.",
          });
        if (req.method === "GET") return send(res, 200, d.sectors);
        let b = await body(req);
        if (req.method === "POST") {
          let slug = String(b.slug || "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/(^-|-$)/g, "");
          if (!slug || slug === "general" || d.sectors.some((s) => s.slug === slug))
            return send(res, 400, { error: "Slug inválido ou já utilizado." });
          let s = {
            id: Date.now(),
            slug,
            name: String(b.name || "").trim(),
            description: String(b.description || ""),
            active: true,
            createdAt: new Date().toISOString(),
          };
          if (!s.name) return send(res, 400, { error: "Nome é obrigatório." });
          d.sectors.push(s);
          d.survey.questions[slug] = [];
          audit(d, me, "create_sector", slug);
          save(d);
          return send(res, 201, { sector: s, publicUrl: "/pesquisa/" + slug });
        }
      }
      let sm = p.match(/^\/api\/admin\/sectors\/([^/]+)$/);
      if (sm) {
        if (!admin(me))
          return send(res, 403, {
            error: "Somente Admin Total administra setores.",
          });
        let s = d.sectors.find((x) => x.slug === sm[1]);
        if (!s) return send(res, 404, { error: "Setor não encontrado." });
        if (["PUT", "PATCH"].includes(req.method)) {
          let b = await body(req);
          Object.assign(s, {
            name: b.name ?? s.name,
            description: b.description ?? s.description,
            active: b.active ?? s.active,
          });
          audit(d, me, "edit_sector", s.slug);
          save(d);
          return send(res, 200, { sector: s });
        }
        if (req.method === "DELETE") {
          s.active = false;
          s.deletedAt = new Date().toISOString();
          audit(d, me, "deactivate_sector", s.slug);
          save(d);
          return send(res, 200, { sector: s });
        }
      }
      let tm = p.match(/^\/api\/admin\/terms(?:\/([^/]+))?$/);
      if (tm) {
        if (!admin(me))
          return send(res, 403, {
            error: "Somente Admin Total administra termos.",
          });
        let key = tm[1] || "global";
        if (req.method === "GET")
          return send(res, 200, {
            term:
              key === "global"
                ? d.terms.global
                : d.terms.sectors[key] || d.terms.global,
            inherited: key !== "global" && !d.terms.sectors[key],
          });
        if (["PUT", "POST", "PATCH"].includes(req.method)) {
          let b = await body(req),
            old =
              key === "global"
                ? d.terms.global
                : d.terms.sectors[key] || d.terms.global,
            term = {
              ...old,
              ...b,
              id: "term-" + key,
              version: (old.version || 0) + 1,
              updatedAt: new Date().toISOString(),
            };
          if (key === "global") d.terms.global = term;
          else d.terms.sectors[key] = term;
          audit(d, me, "edit_term", key);
          save(d);
          return send(res, 200, { term });
        }
      }
      if (p === "/api/questions/general") {
        if (req.method === "GET")
          return send(res, 200, {
            question: d.survey.general,
            editable: admin(me),
          });
        if (["PUT", "PATCH"].includes(req.method)) {
          if (!admin(me))
            return send(res, 403, {
              error: "Somente Admin Total pode alterar a pergunta geral.",
            });
          let b = await body(req),
            x = {
              ...d.survey.general,
              ...b,
              id: "general",
              scope: "global",
              required: true,
              active: true, // não pode ser desativada
              deletedAt: undefined,
              order: 999999,
              type: "numeric",
              scaleMax: 10,
              version: d.survey.general.version + 1,
            };
          if (!valid(x))
            return send(res, 400, { error: "Pergunta geral inválida." });
          d.survey.general = x;
          audit(d, me, "edit_general_question", "general");
          save(d);
          return send(res, 200, { question: x });
        }
      }
      let m = p.match(/^\/api\/questions\/([^/]+)(?:\/([^/]+))?$/);
      if (m) {
        let slug = m[1],
          id = m[2];
        // O Admin Total administra as perguntas de qualquer setor; o Gestor só as do próprio setor. Nunca há perguntas compartilhadas:
        // cada pergunta pertence a um único setor. A pergunta geral (1 a 10) é separada e não passa por esta rota.
        if (!manager(me, slug) && !admin(me)) return send(res, 403, { error: "Sem permissão para este setor." });
        if (!d.sectors.some((s) => s.slug === slug)) return send(res, 404, { error: "Setor não encontrado." });
        let list = d.survey.questions[slug] || [];
        if (!id && req.method === "GET")
          return send(res, 200, { questions: list.map((x) => ({ ...x, usage: used(d, x.id) })) });
        if (!id && req.method === "POST") {
          let b = await body(req);
          // Os campos mudam conforme o tipo: alternativas só em escolha única/múltipla; escala só em nota numérica.
          const nq = Q.normalize(pickQuestion(b)), err = Q.check(nq);
          if (err) return send(res, 400, { error: err });
          if (dupTitle(list, nq.title)) return send(res, 400, { error: "Este setor já tem uma pergunta com esse título." });
          let x = {
            ...nq,
            id: "q-" + Date.now() + "-" + Math.random().toString(36).slice(2, 5),
            order: Number.isFinite(b.order) ? b.order : Math.max(0, ...list.map((z) => z.order || 0)) + 1,
            version: 1,
            labels: Array.isArray(b.labels) ? b.labels : [],
          };
          list.push(x);
          d.survey.questions[slug] = list;
          audit(d, me, "create_sector_question", x.id);
          save(d);
          return send(res, 201, { question: x });
        }
        let i = list.findIndex((x) => x.id === id);
        if (i < 0) return send(res, 404, { error: "Pergunta não encontrada." });
        if (["PUT", "PATCH"].includes(req.method)) {
          let b = await body(req), x;
          const old = list[i], inUse = used(d, id);
          if (b.restore === true) {
            // Restaurar uma pergunta arquivada: volta a ficar ativa na pesquisa do setor.
            if (!old.deletedAt) return send(res, 400, { error: "Esta pergunta não está arquivada." });
            if (dupTitle(list, old.title, id)) return send(res, 400, { error: "Este setor já tem outra pergunta com esse título." });
            x = { ...old, active: true, version: old.version + 1 };
            delete x.deletedAt;
          } else {
            if (old.deletedAt) return send(res, 400, { error: "Pergunta arquivada: restaure-a antes de editar." });
            const base = old.type === "numeric" && !old.scaleMax ? { ...old, scaleMax: 5 } : old, nq = Q.normalize(pickQuestion(b), base), err = Q.check(nq);
            if (err) return send(res, 400, { error: err });
            if (dupTitle(list, nq.title, id)) return send(res, 400, { error: "Este setor já tem uma pergunta com esse título." });
            // Com respostas já gravadas, o formato não muda (evita misturar escalas e alternativas diferentes).
            if (inUse && nq.type !== old.type) return send(res, 400, { error: "Esta pergunta já foi respondida; o tipo não pode mudar. Crie uma nova pergunta." });
            if (inUse && nq.type === "numeric" && nq.scaleMax !== base.scaleMax) return send(res, 400, { error: "Esta pergunta já foi respondida; a escala não pode mudar. Crie uma nova pergunta." });
            if (inUse && ["choice", "multiple"].includes(nq.type) && (old.options || []).some((o) => !nq.options.includes(o)))
              return send(res, 400, { error: "Esta pergunta já foi respondida; as alternativas existentes não podem ser removidas ou renomeadas. Você pode adicionar novas ou desativar a pergunta." });
            x = { ...old, ...nq, id, version: old.version + 1 };
          }
          list[i] = x;
          audit(d, me, "edit_sector_question", id);
          save(d);
          return send(res, 200, { question: x });
        }
        if (req.method === "DELETE") {
          if (used(d, id)) {
            list[i] = { ...list[i], active: false, deletedAt: new Date().toISOString() };
            audit(d, me, "archive_sector_question", id);
            save(d);
            return send(res, 200, { mode: "archived", responses: used(d, id) });
          }
          list.splice(i, 1);
          audit(d, me, "delete_sector_question", id);
          save(d);
          res.writeHead(204);
          return res.end();
        }
      }
      const inPeriod = (x) => {
        if (!q.from && !q.to) return true;
        const k = dayOf(d, x.createdAt);
        return (!q.from || k >= q.from) && (!q.to || k <= q.to);
      };
      const scoped = (period = true) =>
        d.responses.filter(
          (x) =>
            (!q.sector || x.sectorSlug === q.sector) && (!q.shift || x.shift === q.shift) && (!q.team || x.team === q.team) &&
            (!q.type || x.manifestationType === q.type) && (!q.status || x.status === q.status) && (!q.attendance || x.attendanceType === q.attendance) &&
            (!q.search || String(x.message || "").toLowerCase().includes(String(q.search).toLowerCase().slice(0, 80))) &&
            (me.role !== "ADMIN_SETOR" || (me.sectorSlugs || []).includes(x.sectorSlug)) && (!period || inPeriod(x)),
        );
      let rows = scoped();
      const canSee = me.role === "SUPER_ADMIN" || me.role === "OUVIDORIA";
      const qctx = () => ({ sectors: d.sectors, questions: d.survey.questions, fmt: (iso) => stamp(d, iso), shiftName: (id) => shiftName(d, id) });
      // Resultados por pergunta (por setor), com os mesmos filtros e o mesmo escopo de perfil do dashboard e dos relatórios.
      if (p === "/api/question-results" && req.method === "GET") return send(res, 200, Q.results(rows, qctx()));
      if (p === "/api/dashboard") {
        if (me.role === "OUVIDORIA") return send(res, 403, { error: "O perfil Ouvidoria não acessa o dashboard." });
        let avg = rows.length
          ? rows.reduce((a, x) => a + x.rating, 0) / rows.length
          : 0;
        return send(res, 200, {
          total: rows.length,
          average: +avg.toFixed(1),
          positive: rows.length
            ? Math.round(
                (rows.filter(
                  (x) => x.rating >= (d.survey.general.positiveLimit || 8),
                ).length /
                  rows.length) *
                  100,
              )
            : 0,
          critical: rows.filter(
            (x) => x.rating <= d.survey.general.criticalLimit,
          ).length,
          manifestations: rows.filter((x) => x.manifestationType).length,
          ...analytics(d, rows),
        });
      }
      // Identificação do relatório (obrigatória na tela, no PDF, no Excel e no CSV).
      const sectorNameOf = (slug) => (d.sectors.find((s) => s.slug === slug) || {}).name || slug;
      const periodLabel = q.from || q.to ? `${q.from ? q.from.split("-").reverse().join("/") : "início"} a ${q.to ? q.to.split("-").reverse().join("/") : "hoje"}` : "Todo o período";
      const sectorsLabel = q.sector ? sectorNameOf(q.sector) : me.role === "ADMIN_SETOR" ? d.sectors.filter((s) => (me.sectorSlugs || []).includes(s.slug)).map((s) => s.name).join(", ") : "Todos os setores";
      const REPORT_TITLE = "Relatório de Satisfação do Paciente";
      // Linhas do relatório: telefone só para Ouvidoria e Admin Total; profissional só se o recurso estiver ativo.
      const dataTable = () => {
        const now = new Date().toISOString(), prof = canSee && cfg(d).professional.enabled, who = `${me.name} (${ROLE_LABEL[me.role] || me.role})`, scope = q.shift ? shiftName(d, q.shift) : "Todos os expedientes";
        const head = ["Data e hora", "Setor", "Expediente", "Equipe", "Nota", "Tipo", "Status", "Tipo de atendimento", "Mensagem", ...(canSee ? ["Telefone"] : []), ...(prof ? ["Profissional"] : []), "Relatório", "Período do relatório", "Setor do relatório", "Expediente do relatório", "Tipo de atendimento do relatório", "Gerado por", "Gerado em"];
        const lines = rows.map((x) => [stamp(d, x.createdAt), sectorNameOf(x.sectorSlug), shiftName(d, x.shift), x.team, x.rating, x.manifestationType || "", x.status, x.attendanceType || "", x.message, ...(canSee ? [x.phone] : []), ...(prof ? [x.professionalName || ""] : []), REPORT_TITLE, periodLabel, sectorsLabel, scope, q.attendance || "Todos os tipos", who, stamp(d, now)]);
        return { head, lines };
      };
      if (p === "/api/export") {
        const cell = (v) => {
          v = String(v ?? "");
          if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
          return '"' + v.replace(/"/g, '""') + '"';
        }, t = dataTable(), head = t.head.map(cell).join(","), lines = t.lines.map((l) => l.map(cell).join(","));
        audit(d, me, "export_data", `${rows.length} linhas`);
        save(d);
        res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="avaliacoes.csv"' });
        return res.end("\ufeff" + [head, ...lines].join("\r\n"));
      }
      if (p === "/api/manifestations" && req.method === "GET")
        return send(res, 200, rows.filter((x) => x.manifestationType).map((x) => (canSee ? x : { ...x, phone: "", notes: undefined, professionalId: undefined, professionalName: undefined })));
      const mm = p.match(/^\/api\/manifestations\/(\d+)$/);
      if (mm && req.method === "PATCH") {
        if (!canSee) return send(res, 403, { error: "Somente Ouvidoria ou Admin Total altera manifestações." });
        const x = d.responses.find((r) => r.id === +mm[1] && r.manifestationType);
        if (!x) return send(res, 404, { error: "Manifestação não encontrada." });
        const b = await body(req);
        const at = new Date().toISOString(), note = String(b.note || "").trim(), reply = String(b.reply || "").trim(), action = String(b.action || "").trim();
        if (b.status !== undefined && !STATUS.includes(b.status)) return send(res, 400, { error: "Status inválido." });
        // Só conclui com providência ou justificativa registrada (agora ou antes).
        const hasProvision = (x.notes || []).some((n) => ["providência", "resposta"].includes(n.kind));
        if (b.status === "concluída" && !hasProvision && !action && !reply)
          return send(res, 400, { error: "Para concluir, registre a providência adotada ou a justificativa." });
        const move = (to) => { (x.notes ||= []).push({ by: me.name, kind: "status", text: `${x.status} → ${to}`, createdAt: at }); x.status = to; };
        if (b.status !== undefined && b.status !== x.status) move(b.status);
        else if (reply && b.status === undefined && ["novo", "em análise", "em andamento"].includes(x.status)) move("respondida"); // responder sem escolher status = respondida
        if (action) (x.notes ||= []).push({ by: me.name, kind: "providência", text: action.slice(0, 1000), createdAt: at });
        if (note) (x.notes ||= []).push({ by: me.name, kind: "observação", text: note.slice(0, 1000), createdAt: at });
        if (reply) (x.notes ||= []).push({ by: me.name, kind: "resposta", text: reply.slice(0, 1000), createdAt: at });
        if (x.status === "concluída") x.resolvedAt ||= at; else delete x.resolvedAt;
        x.updatedAt = at;
        audit(d, me, "update_manifestation", String(x.id));
        save(d);
        return send(res, 200, { manifestation: x });
      }
      const rp = p.match(/^\/api\/report(?:\.(pdf|xlsx))?$/);
      if (rp) {
        if (q.shift && !shiftIds(d, d.responses).includes(q.shift)) return send(res, 400, { error: "Expediente inválido." });
        if (q.attendance && !ATTENDANCE_TYPES.includes(q.attendance)) return send(res, 400, { error: "Tipo de atendimento inválido." });
        const now = new Date().toISOString(), g = d.survey.general, cur = scoped(true), allowed = d.sectors.filter((s) => me.role !== "ADMIN_SETOR" || (me.sectorSlugs || []).includes(s.slug));
        let previous = null, previousPeriod = null;
        if (q.from && q.to) {
          const DAY = 86400000, a = Date.parse(q.from), len = Math.round((Date.parse(q.to) - a) / DAY) + 1;
          const pf = new Date(a - len * DAY).toISOString().slice(0, 10), pt = new Date(a - DAY).toISOString().slice(0, 10);
          previousPeriod = { from: pf, to: pt };
          previous = summary(scoped(false).filter((x) => dayOf(d, x.createdAt) >= pf && dayOf(d, x.createdAt) <= pt), g);
        }
        const an = analytics(d, cur), withMsg = cur.filter((x) => x.message && x.manifestationType);
        const rep = {
          hospital: { name: process.env.HOSPITAL_NAME || "Fundação Hospitalar Dr. Oswaldo Diesel", app: "HospyTalk", tagline: "Sistema de Experiência e Satisfação do Paciente" },
          title: REPORT_TITLE, periodLabel, sectorsLabel, attendanceLabel: q.attendance || "Todos os tipos", typeLabel: q.type || null,
          types: an.types, statuses: an.statuses, npsTrend: an.npsTrend, questionResults: Q.results(cur, qctx()),
          comments: withMsg.slice(0, 40).map((x) => ({ date: stamp(d, x.createdAt), sector: sectorNameOf(x.sectorSlug), shift: shiftName(d, x.shift), type: x.manifestationType, status: x.status, text: x.message })), commentsMore: withMsg.length > 40 ? withMsg.length : 0,
          note: "Indicadores calculados a partir das avaliações registradas no HospyTalk, projeto acadêmico em demonstração. Satisfação = média da pergunta geral (1 a 10). NPS = % de notas 9-10 menos % de notas 1-6. Equipes e expedientes são contexto de análise, nunca responsabilização individual. Telefones não constam neste relatório.",
          from: q.from || null, to: q.to || null, previousPeriod, previous, current: summary(cur, g),
          generatedAt: now, generatedAtLocal: stamp(d, now), timezone: cfg(d).timezone, generatedBy: { id: me.id, name: me.name, role: me.role, roleLabel: ROLE_LABEL[me.role] || me.role },
          shift: q.shift || null, shiftLabel: q.shift ? shiftName(d, q.shift) : "Todos os expedientes", shifts: cfg(d).shifts,
          limits: { critical: g.criticalLimit, positive: g.positiveLimit },
          bySector: allowed.map((s) => ({ slug: s.slug, name: s.name, ...summary(cur.filter((x) => x.sectorSlug === s.slug), g) })),
          byShift: shiftIds(d, cur).map((label) => ({ label, name: shiftName(d, label), ...summary(cur.filter((x) => x.shift === label), g) })),
          trend: an.trend,
        };
        if (!rp[1]) return send(res, 200, rep);
        // PDF e Excel gerados pelo próprio servidor (sem bibliotecas), com a mesma identificação do relatório.
        audit(d, me, rp[1] === "pdf" ? "export_pdf" : "export_xlsx", `${cur.length} avaliações`);
        save(d);
        const day = now.slice(0, 10), file = `hospytalk-relatorio-${day}.${rp[1]}`;
        const out = rp[1] === "pdf" ? report.buildReportPdf(rep) : buildXlsx(report.xlsxSheets(rep, dataTable()));
        res.writeHead(200, { "Content-Type": rp[1] === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${file}"`, "Cache-Control": "no-store" });
        return res.end(out);
      }
      if (p === "/api/me" && req.method === "GET")
        return send(res, 200, { ...me, sectors: d.sectors.filter((s) => (me.sectorSlugs || []).includes(s.slug)).map((s) => ({ slug: s.slug, name: s.name })) });
      if (p === "/api/me/password" && req.method === "PATCH") {
        const b = await body(req), x = d.users.find((a) => a.id === me.id), key = "pw:" + me.id;
        if (auth.blocked(key, 8)) return send(res, 429, { error: "Muitas tentativas. Aguarde alguns minutos." });
        if (!auth.verifyPassword(b.current, x.password)) { auth.hit(key, 8, 15 * 60 * 1000); return send(res, 400, { error: "Senha atual incorreta." }); }
        const next = String(b.next || "");
        if (next.length < 8) return send(res, 400, { error: "A nova senha deve ter pelo menos 8 caracteres." });
        if (next === String(b.current)) return send(res, 400, { error: "A nova senha deve ser diferente da atual." });
        x.password = auth.hashPassword(next);
        audit(d, me, "change_own_password", String(me.id));
        save(d);
        return send(res, 200, { ok: true });
      }
      if (p === "/api/admin/audit" && req.method === "GET") {
        if (!admin(me)) return send(res, 403, { error: "Somente Admin Total vê a auditoria." });
        return send(res, 200, d.auditLogs.slice(-100).reverse().map((l) => ({ ...l, user: (d.users.find((x) => x.id === l.userId) || {}).name || "—" })));
      }
      if (p === "/api/settings" && req.method === "GET")
        return send(res, 200, { ...cfg(d), generalLimits: { critical: d.survey.general.criticalLimit, positive: d.survey.general.positiveLimit } });
      if (p === "/api/admin/settings" && req.method === "PUT") {
        if (!admin(me)) return send(res, 403, { error: "Somente Admin Total altera as configurações." });
        const r = T.validateSettings(await body(req), d.responses.map((x) => x.shift), cfg(d));
        if (r.error) return send(res, 400, { error: r.error });
        d.settings = { ...(d.settings || {}), ...r.value };
        audit(d, me, "edit_settings", "settings");
        save(d);
        return send(res, 200, cfg(d));
      }
      const pm = p.match(/^\/api\/admin\/professionals(?:\/([^/]+))?$/);
      if (pm) {
        if (!admin(me)) return send(res, 403, { error: "Somente Admin Total administra profissionais." });
        d.professionals ||= [];
        const slugs = (v) => (Array.isArray(v) ? v : []).filter((s) => d.sectors.some((x) => x.slug === s)), uses = (id) => d.responses.filter((r) => r.professionalId === id).length;
        const okName = (n) => n.length >= 2 && n.length <= 80;
        if (req.method === "GET" && !pm[1]) return send(res, 200, d.professionals.map((x) => ({ ...x, usage: uses(x.id) })));
        if (req.method === "POST" && !pm[1]) {
          const b = await body(req), name = String(b.name || "").trim();
          if (!okName(name)) return send(res, 400, { error: "Informe o nome (de 2 a 80 caracteres)." });
          if (d.professionals.some((x) => x.active !== false && x.name.toLowerCase() === name.toLowerCase())) return send(res, 400, { error: "Já existe um profissional ativo com este nome." });
          const x = { id: "p-" + Date.now(), name, active: true, sectorSlugs: slugs(b.sectorSlugs) };
          d.professionals.push(x);
          audit(d, me, "create_professional", x.id);
          save(d);
          return send(res, 201, { professional: x });
        }
        const i = d.professionals.findIndex((x) => x.id === pm[1]);
        if (i < 0) return send(res, 404, { error: "Profissional não encontrado." });
        if (req.method === "PATCH") {
          const b = await body(req), x = { ...d.professionals[i] };
          if (b.name !== undefined) { x.name = String(b.name).trim(); if (!okName(x.name)) return send(res, 400, { error: "Informe o nome (de 2 a 80 caracteres)." }); }
          if (typeof b.active === "boolean") x.active = b.active;
          if (b.sectorSlugs !== undefined) x.sectorSlugs = slugs(b.sectorSlugs);
          d.professionals[i] = x;
          audit(d, me, "edit_professional", x.id);
          save(d);
          return send(res, 200, { professional: x });
        }
        if (req.method === "DELETE") {
          if (uses(pm[1])) {
            d.professionals[i] = { ...d.professionals[i], active: false, archivedAt: new Date().toISOString() };
            audit(d, me, "archive_professional", pm[1]);
            save(d);
            return send(res, 200, { mode: "archived" });
          }
          d.professionals.splice(i, 1);
          audit(d, me, "delete_professional", pm[1]);
          save(d);
          res.writeHead(204);
          return res.end();
        }
      }
      const qo = p.match(/^\/api\/question-order\/([^/]+)$/);
      if (qo && req.method === "PUT") {
        const key = qo[1], list = d.survey.questions[key] || [];
        if (!manager(me, key) && !admin(me)) return send(res, 403, { error: "Sem permissão para reordenar estas perguntas." });
        const ids = (await body(req)).ids;
        if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some((id) => !list.some((x) => x.id === id))) return send(res, 400, { error: "Ordem inválida." });
        ids.forEach((id, n) => { list.find((x) => x.id === id).order = n + 1; });
        audit(d, me, "reorder_questions", key);
        save(d);
        return send(res, 200, { questions: [...list].sort(byOrder) });
      }
      const um = p.match(/^\/api\/admin\/users(?:\/(\d+))?$/);
      if (um) {
        if (!admin(me)) return send(res, 403, { error: "Somente Admin Total administra usuários." });
        if (req.method === "GET" && !um[1]) return send(res, 200, d.users.map(pubUser));
        const b = await body(req), pw = String(b.password || ""), mail = (v) => String(v || "").trim().toLowerCase();
        const slugs = (v) => (Array.isArray(v) ? v : []).filter((s) => d.sectors.some((x) => x.slug === s));
        const activeAdmins = (list) => list.filter((x) => x.role === "SUPER_ADMIN" && x.active !== false).length;
        if (req.method === "POST" && !um[1]) {
          if (!String(b.name || "").trim()) return send(res, 400, { error: "Nome é obrigatório." });
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail(b.email))) return send(res, 400, { error: "E-mail inválido." });
          if (d.users.some((x) => mail(x.email) === mail(b.email))) return send(res, 400, { error: "Já existe um usuário com este e-mail." });
          if (!ROLES.includes(b.role)) return send(res, 400, { error: "Perfil inválido." });
          if (pw.length < 8) return send(res, 400, { error: "A senha deve ter pelo menos 8 caracteres." });
          const sl = b.role === "ADMIN_SETOR" ? slugs(b.sectorSlugs) : [];
          if (b.role === "ADMIN_SETOR" && !sl.length) return send(res, 400, { error: "Gestor de setor precisa de ao menos um setor." });
          const x = { id: Math.max(0, ...d.users.map((a) => a.id)) + 1, name: String(b.name).trim(), email: mail(b.email), password: auth.hashPassword(pw), role: b.role, sectorSlugs: sl, active: true };
          d.users.push(x);
          audit(d, me, "create_user", String(x.id));
          save(d);
          return send(res, 201, { user: pubUser(x) });
        }
        const x = um[1] && d.users.find((a) => a.id === +um[1]);
        if (!x) return send(res, 404, { error: "Usuário não encontrado." });
        if (req.method === "PATCH") {
          const role = b.role ?? x.role, active = b.active ?? x.active !== false;
          if (x.id === me.id && (role !== x.role || active === false)) return send(res, 400, { error: "Você não pode alterar o próprio perfil ou desativar a própria conta." });
          if (!ROLES.includes(role)) return send(res, 400, { error: "Perfil inválido." });
          if (b.email !== undefined) {
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail(b.email))) return send(res, 400, { error: "E-mail inválido." });
            if (d.users.some((a) => a.id !== x.id && mail(a.email) === mail(b.email))) return send(res, 400, { error: "Já existe um usuário com este e-mail." });
          }
          if (b.name !== undefined && !String(b.name).trim()) return send(res, 400, { error: "Nome é obrigatório." });
          if (b.password !== undefined && b.password !== "" && pw.length < 8) return send(res, 400, { error: "A senha deve ter pelo menos 8 caracteres." });
          const sl = role === "ADMIN_SETOR" ? slugs(b.sectorSlugs ?? x.sectorSlugs) : [];
          if (role === "ADMIN_SETOR" && !sl.length) return send(res, 400, { error: "Gestor de setor precisa de ao menos um setor." });
          const after = d.users.map((a) => (a.id === x.id ? { ...a, role, active } : a));
          if (!activeAdmins(after)) return send(res, 400, { error: "Deve existir ao menos um Admin Total ativo." });
          Object.assign(x, { name: b.name !== undefined ? String(b.name).trim() : x.name, email: b.email !== undefined ? mail(b.email) : x.email, role, active, sectorSlugs: sl });
          if (b.password) x.password = auth.hashPassword(pw);
          audit(d, me, b.password ? "edit_user_reset_password" : "edit_user", String(x.id));
          save(d);
          return send(res, 200, { user: pubUser(x) });
        }
      }
      return send(res, 404, { error: "Endpoint não encontrado" });
    }
    // Modo só API (frontend hospedado em outro lugar): sem arquivos estáticos nem rotas de tela.
    if (!SERVE_FRONTEND) return p === "/" ? send(res, 200, apiInfo()) : send(res, 404, { error: "Endpoint não encontrado." });
    let file = p === "/" ? "/index.html" : p;
    const root = FRONTEND_DIR, target = path.join(root, file);
    // Só o que o navegador precisa é público (nada de scripts, testes ou package.json da pasta do frontend).
    if (path.extname(file) && !["index.html", "config.js", "css", "js", "img"].includes(file.replace(/^\/+/, "").split("/")[0])) { res.writeHead(404); return res.end("Não encontrado"); }
    if (file.includes("..") || !target.startsWith(root + path.sep)) {
      res.writeHead(400);
      return res.end();
    }
    const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".txt": "text/plain; charset=utf-8" };
    fs.readFile(target, (e, c) => {
      if (e && !path.extname(file))
        return fs.readFile(path.join(root, "index.html"), (_, html) => {
          res.writeHead(200, { "Content-Type": types[".html"], "Cache-Control": "no-cache" });
          res.end(html);
        });
      if (e) {
        res.writeHead(404);
        return res.end("Não encontrado");
      }
      res.writeHead(200, { "Content-Type": types[path.extname(target)] || "application/octet-stream", "Cache-Control": "no-cache" });
      res.end(c);
    });
  })
  .listen(process.env.PORT || 3000, () =>
    console.log(
      `HospyTalk em http://localhost:${process.env.PORT || 3000}`,
    ),
  );
