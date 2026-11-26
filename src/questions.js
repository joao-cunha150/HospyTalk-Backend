// Perguntas flexíveis: tipos, validação do cadastro, validação das respostas e resultados por pergunta (relatórios).
// Tipos guardados (`type`): faces (nota 1–5 com carinhas), numeric (nota 1–5 ou 1–10 em `scaleMax`), yesno, choice (escolha única),
// multiple (múltipla escolha) e text. A pergunta geral é sempre numeric de 1 a 10 e fica fora destas regras de cadastro.
const TYPES = ["numeric", "faces", "yesno", "choice", "multiple", "text"];
const WITH_OPTIONS = ["choice", "multiple"];
const MAX_OPTIONS = 12, MAX_OPTION_LEN = 80, MAX_TEXT = 1000;
const TYPE_LABEL = { faces: "Nota de 1 a 5 (carinhas)", numeric: "Nota numérica", yesno: "Sim ou não", choice: "Escolha única", multiple: "Múltipla escolha", text: "Texto livre" };
const typeLabel = (q) => (q.type === "numeric" ? `Nota de 1 a ${q.scaleMax || 5}` : TYPE_LABEL[q.type] || q.type);

const cleanOptions = (o) => (Array.isArray(o) ? o : []).map((x) => String(x ?? "").trim()).filter(Boolean);

// Normaliza uma pergunta de setor (campos coerentes com o tipo). `base` traz os valores atuais em uma edição.
function normalize(x, base = {}) {
  const type = x.type ?? base.type, q = { ...base, ...x, type };
  q.title = String(q.title ?? "").trim();
  q.helpText = String(q.helpText ?? "").trim().slice(0, 300);
  q.required = !!q.required;
  q.active = q.active !== false;
  q.options = WITH_OPTIONS.includes(type) ? cleanOptions(q.options) : [];
  if (type === "numeric") q.scaleMax = [5, 10].includes(+q.scaleMax) ? +q.scaleMax : base.scaleMax || 10;
  else if (type === "faces") q.scaleMax = 5;
  else delete q.scaleMax;
  return q;
}
// Devolve uma mensagem de erro (string) ou "" se a pergunta é válida.
function check(q) {
  if (!q.title) return "Informe o texto da pergunta.";
  if (q.title.length > 200) return "O texto da pergunta pode ter no máximo 200 caracteres.";
  if (!TYPES.includes(q.type)) return "Tipo de pergunta inválido.";
  if (WITH_OPTIONS.includes(q.type)) {
    if (q.options.length < 2) return "Informe ao menos duas alternativas.";
    if (q.options.length > MAX_OPTIONS) return `Use no máximo ${MAX_OPTIONS} alternativas.`;
    if (q.options.some((o) => o.length > MAX_OPTION_LEN)) return `Cada alternativa pode ter no máximo ${MAX_OPTION_LEN} caracteres.`;
    if (new Set(q.options.map((o) => o.toLowerCase())).size !== q.options.length) return "As alternativas não podem se repetir.";
  }
  return "";
}

// Valida a resposta de uma pergunta. { empty:true } = sem resposta; { error:true } = inválida; { value } = valor normalizado.
function validateAnswer(q, v) {
  if (v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length)) return { empty: true };
  const num = (max) => { if (typeof v !== "number" && typeof v !== "string") return { error: true }; const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= max ? { value: n } : { error: true }; };
  switch (q.type) {
    case "faces": return num(5);
    case "numeric": return num(q.scaleMax || 5);
    case "yesno": return v === "Sim" || v === "Não" ? { value: v } : { error: true };
    case "choice": { const s = typeof v === "string" || typeof v === "number" ? String(v) : null; return s !== null && (q.options || []).map(String).includes(s) ? { value: s } : { error: true }; }
    case "multiple": {
      const opts = (q.options || []).map(String);
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !opts.includes(x)) || new Set(v).size !== v.length) return { error: true };
      return { value: v };
    }
    case "text": { if (typeof v !== "string") return { error: true }; const t = v.trim().slice(0, MAX_TEXT); return t ? { value: t } : { empty: true }; }
    default: return { error: true };
  }
}

// Resultados por pergunta (por setor), a partir das respostas filtradas. Só usa os valores guardados com o snapshot da época,
// então perguntas editadas, desativadas ou arquivadas continuam ligadas ao histórico. Texto nunca vira nota.
// ctx: { sectors, questions (d.survey.questions), fmt(iso), shiftName(id) }
function results(rows, ctx) {
  const sorted = [...rows].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const bySector = new Map();
  for (const r of sorted) {
    for (const a of r.answers || []) {
      if (a.questionId === "general" || !a.snapshot) continue; // a pergunta geral alimenta os indicadores gerais e o NPS
      const sec = bySector.get(r.sectorSlug) || bySector.set(r.sectorSlug, new Map()).get(r.sectorSlug);
      let e = sec.get(a.questionId);
      if (!e) { e = { id: a.questionId, snap: a.snapshot, answered: 0, values: [], texts: [] }; sec.set(a.questionId, e); } // 1ª vez = snapshot mais recente
      const v = validateAnswer(a.snapshot, a.value);
      if (v.error || v.empty) continue;
      e.answered++;
      if (a.snapshot.type === "text") { if (e.texts.length < 100) e.texts.push({ date: ctx.fmt(r.createdAt), shift: ctx.shiftName(r.shift), text: String(v.value).slice(0, 500) }); }
      else e.values.push(v.value);
    }
  }
  const pct = (n, t) => (t ? Math.round((n / t) * 100) : 0);
  const out = [];
  for (const [slug, qs] of bySector) {
    const sector = ctx.sectors.find((s) => s.slug === slug), current = ctx.questions[slug] || [];
    const list = [...qs.values()].map((e) => {
      const s = e.snap, cur = current.find((c) => c.id === e.id), base = { id: e.id, title: s.title, type: s.type, typeLabel: typeLabel(s), scaleMax: s.scaleMax || (s.type === "faces" ? 5 : undefined), required: !!s.required, answered: e.answered, status: !cur ? "removida" : cur.deletedAt ? "arquivada" : cur.active ? "ativa" : "inativa", order: cur ? cur.order : 9999 };
      if (["faces", "numeric"].includes(s.type)) {
        const max = s.type === "faces" ? 5 : s.scaleMax || 5, dist = Array.from({ length: max }, (_, i) => ({ label: String(i + 1), count: e.values.filter((x) => x === i + 1).length }));
        return { ...base, average: e.values.length ? +(e.values.reduce((a, b) => a + b, 0) / e.values.length).toFixed(1) : null, distribution: dist.map((d) => ({ ...d, percent: pct(d.count, e.values.length) })) };
      }
      if (s.type === "yesno") { const sim = e.values.filter((x) => x === "Sim").length; return { ...base, distribution: [{ label: "Sim", count: sim, percent: pct(sim, e.values.length) }, { label: "Não", count: e.values.length - sim, percent: pct(e.values.length - sim, e.values.length) }] }; }
      if (WITH_OPTIONS.includes(s.type)) {
        const flat = s.type === "multiple" ? e.values.flat() : e.values, labels = [...(s.options || []).map(String), ...new Set(flat.filter((x) => !(s.options || []).map(String).includes(x)))];
        return { ...base, selections: flat.length, distribution: labels.map((l) => { const c = flat.filter((x) => x === l).length; return { label: l, count: c, percent: pct(c, e.answered) }; }) }; // % sobre quem respondeu
      }
      return { ...base, texts: e.texts }; // texto livre: consultável, sem nota nem média
    });
    list.sort((a, b) => a.order - b.order);
    out.push({ slug, name: sector ? sector.name : slug, questions: list });
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  return { sectors: out };
}

// Resumo em uma linha (PDF, Excel e relatórios).
function summary(q) {
  if (q.type === "text") return `${q.answered} resposta(s) escrita(s)`;
  if (!q.answered) return "Sem respostas";
  if (q.average != null) return `Média ${String(q.average).replace(".", ",")} de ${q.scaleMax || q.distribution.length}`;
  const top = [...q.distribution].sort((a, b) => b.count - a.count)[0];
  return q.type === "yesno" ? `Sim ${q.distribution[0].percent}% · Não ${q.distribution[1].percent}%` : `Mais citada: ${top.label} (${top.percent}%)`;
}
module.exports = { TYPES, TYPE_LABEL, typeLabel, normalize, check, validateAnswer, results, summary, MAX_OPTIONS };
