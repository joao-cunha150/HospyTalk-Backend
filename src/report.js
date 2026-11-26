// Relatório institucional: PDF e planilhas (Excel) a partir do mesmo objeto `rep` usado na tela. Sem dependências.
const { Doc } = require("./pdf");
const QS = require("./questions");
const RED = [0.647, 0.122, 0.169], RED2 = [0.784, 0.239, 0.282], INK = [0.149, 0.196, 0.22], MUTED = [0.4, 0.45, 0.49], LINE = [0.86, 0.87, 0.89], BG = [0.957, 0.961, 0.969], WHITE = [1, 1, 1], GREEN = [0.18, 0.49, 0.2], AMBER = [0.9, 0.55, 0.05];
const TYPE_LABEL = { elogio: "Elogio", sugestao: "Sugestão", reclamacao: "Reclamação", solicitacao: "Solicitação" };
const cap = (s) => String(s || "").charAt(0).toUpperCase() + String(s || "").slice(1);
const dec = (n) => String(n).replace(".", ",");

function buildReportPdf(rep) {
  const doc = new Doc(), M = doc.M, CW = doc.PW - 2 * M, H = rep.hospital, c = rep.current;
  doc.rect(0, 0, doc.PW, 82, { fill: RED });
  doc.text(M, 40, H.app.toUpperCase(), { size: 22, bold: true, color: WHITE });
  doc.text(M, 56, H.tagline, { size: 8.5, color: WHITE });
  doc.text(M, 36, H.name, { size: 10, bold: true, color: WHITE, align: "right", width: CW });
  doc.text(M, 52, "Relatório institucional", { size: 8.5, color: WHITE, align: "right", width: CW });
  doc.y = 106;
  doc.text(M, doc.y, rep.title, { size: 16, bold: true }); doc.y += 16;
  doc.text(M, doc.y, `Período analisado: ${rep.periodLabel}`, { size: 10, color: MUTED }); doc.y += 14;
  // Identificação obrigatória: nome, período, setor, expediente, responsável e data/hora da geração.
  const idRows = [["Relatório", rep.title], ["Período analisado", rep.periodLabel], ["Setor", rep.sectorsLabel], ["Expediente", rep.shiftLabel], ["Tipo de atendimento", rep.attendanceLabel], ["Gerado por", `${rep.generatedBy.name} (${rep.generatedBy.roleLabel})`], ["Data e horário da geração", `${rep.generatedAtLocal} (${rep.timezone})`]];
  const bh = idRows.length * 14 + 14;
  doc.rect(M, doc.y, CW, bh, { fill: BG, stroke: LINE });
  idRows.forEach(([k, v], i) => { const y = doc.y + 16 + i * 14; doc.text(M + 10, y, k, { size: 8.5, color: MUTED }); doc.text(M + 140, y, doc.fit(v, CW - 150, 9.5, true), { size: 9.5, bold: true }); });
  doc.y += bh + 16;
  if (!c.total) { doc.text(M, doc.y + 10, "Não há avaliações para os filtros selecionados.", { size: 11, color: MUTED }); return doc.build(footer); }
  const man = c.manifestations, mTotal = man.reclamacao + man.elogio + man.sugestao + (man.solicitacao || 0);
  const kpis = [["Avaliações", String(c.total), `${mTotal} manifestações`], ["Satisfação média", `${dec(c.average)}/10`, `${c.satisfaction}% de satisfação`], ["NPS", c.nps ? String(c.nps.value) : "-", c.nps ? `${c.nps.promoters} promotores · ${c.nps.detractors} detratores` : "Sem respostas"], ["Críticas", String(c.critical), `Positivas: ${c.positive}%`]];
  const kw = (CW - 3 * 10) / 4;
  kpis.forEach(([l, v, s], i) => { const x = M + i * (kw + 10); doc.rect(x, doc.y, kw, 62, { fill: WHITE, stroke: LINE }); doc.rect(x, doc.y, 3, 62, { fill: RED }); doc.text(x + 12, doc.y + 16, l, { size: 8.5, color: MUTED }); doc.text(x + 12, doc.y + 40, v, { size: 20, bold: true, color: i === 1 ? RED : INK }); doc.text(x + 12, doc.y + 55, doc.fit(s, kw - 18, 7.5, false), { size: 7.5, color: MUTED }); });
  doc.y += 82;
  const table = (title, head, rows, widths) => {
    doc.ensure(40 + Math.min(rows.length, 3) * 16);
    doc.text(M, doc.y, title, { size: 11, bold: true }); doc.y += 8;
    const draw = () => { doc.rect(M, doc.y, CW, 18, { fill: RED }); let x = M; head.forEach((h, i) => { doc.text(x + 6, doc.y + 12, h, { size: 8, bold: true, color: WHITE, align: i ? "right" : "left", width: widths[i] - 12 }); x += widths[i]; }); doc.y += 18; };
    draw();
    rows.forEach((r, ri) => { if (doc.ensure(18)) draw(); if (ri % 2) doc.rect(M, doc.y, CW, 16, { fill: BG }); let x = M; r.forEach((v, i) => { doc.text(x + 6, doc.y + 11, doc.fit(v, widths[i] - 12, 8.5, false), { size: 8.5, align: i ? "right" : "left", width: widths[i] - 12 }); x += widths[i]; }); doc.y += 16; });
    doc.line(M, doc.y, M + CW, doc.y); doc.y += 18;
  };
  const w6 = [CW - 5 * 66, 66, 66, 66, 66, 66], head6 = (n) => [n, "Avaliações", "Média", "Satisf.", "NPS", "Críticas"];
  const rowOf = (s) => [s.name, s.total, dec(s.average), s.satisfaction + "%", s.nps ? s.nps.value : "-", s.critical];
  table("Desempenho por setor", head6("Setor"), rep.bySector.filter((s) => s.total).map(rowOf), w6);
  table(rep.shift ? "Resultado do expediente" : "Comparativo por expediente", head6("Expediente"), rep.byShift.filter((s) => !rep.shift || s.label === rep.shift).map((s) => (s.total ? rowOf(s) : [s.name, 0, "-", "-", "-", "-"])), w6);
  if (rep.trend.length > 1) {
    doc.ensure(150);
    doc.text(M, doc.y, "Evolução da satisfação (% por dia)", { size: 11, bold: true }); doc.y += 10;
    const pts = rep.trend.slice(-40), ch = 90, bw = CW / pts.length;
    doc.rect(M, doc.y, CW, ch, { fill: BG });
    [0, 50, 100].forEach((g) => { const y = doc.y + ch - (ch * g) / 100; doc.line(M, y, M + CW, y, LINE, 0.4); doc.text(M + 2, y - 2, g + "%", { size: 6.5, color: MUTED }); });
    pts.forEach((p, i) => { const h = Math.max((ch * p.value) / 100, 1); doc.rect(M + i * bw + bw * 0.15, doc.y + ch - h, bw * 0.7, h, { fill: p.value >= 70 ? GREEN : p.value >= 60 ? AMBER : RED2 }); });
    const f = pts[0].label.split("-").reverse().join("/"), l = pts.at(-1).label.split("-").reverse().join("/");
    doc.text(M, doc.y + ch + 11, f, { size: 7.5, color: MUTED }); doc.text(M, doc.y + ch + 11, l, { size: 7.5, color: MUTED, align: "right", width: CW });
    doc.y += ch + 28;
  }
  table("Manifestações por classificação", ["Classificação", "Quantidade"], rep.types.map((t) => [TYPE_LABEL[t.label] || t.label, t.value]), [CW - 90, 90]);
  table("Manifestações por status", ["Status", "Quantidade"], rep.statuses.map((s) => [cap(s.label), s.value]), [CW - 90, 90]);
  // Resultados por pergunta: notas viram média/distribuição, escolhas viram distribuição por alternativa e texto só é contado.
  for (const sec of (rep.questionResults || { sectors: [] }).sectors)
    table(`Resultados por pergunta · ${sec.name}`, ["Pergunta", "Formato", "Respostas", "Resultado"], sec.questions.map((q) => [q.title + (q.status !== "ativa" ? ` (${q.status})` : ""), q.typeLabel, q.answered, QS.summary(q)]), [CW - 360, 120, 60, 180]);
  if (rep.comments) {
    doc.ensure(50);
    doc.text(M, doc.y, "Comentários e manifestações", { size: 11, bold: true }); doc.y += 6;
    if (!rep.comments.length) { doc.y += 12; doc.text(M, doc.y, "Nenhum comentário registrado no período.", { size: 9, color: MUTED }); doc.y += 16; }
    rep.comments.forEach((cm) => {
      const lines = doc.wrap(cm.text, CW - 20, 9, false).slice(0, 4);
      doc.ensure(34 + lines.length * 12); doc.y += 8;
      doc.rect(M, doc.y, 3, 20 + lines.length * 12, { fill: RED2 });
      doc.text(M + 10, doc.y + 11, `${cm.date} - ${cm.sector} - ${cm.shift} - ${TYPE_LABEL[cm.type] || cm.type} - ${cap(cm.status)}`, { size: 8, bold: true, color: MUTED });
      lines.forEach((ln, i) => doc.text(M + 10, doc.y + 24 + i * 12, ln, { size: 9 }));
      doc.y += 22 + lines.length * 12;
    });
    if (rep.commentsMore) { doc.y += 8; doc.text(M, doc.y, `Exibindo ${rep.comments.length} de ${rep.commentsMore} comentários. O restante está no Excel/CSV.`, { size: 8.5, color: MUTED }); doc.y += 12; }
  }
  doc.ensure(40); doc.y += 6;
  doc.wrap(rep.note, CW, 7.5, false).forEach((ln) => { doc.text(M, doc.y, ln, { size: 7.5, color: MUTED }); doc.y += 10; });
  return doc.build(footer);
  function footer() { return { left: `${H.app} - ${H.name} - Gerado por ${rep.generatedBy.name} em ${rep.generatedAtLocal}` }; }
}

// Planilhas do Excel (.xlsx): "Resumo" (com identificação do relatório) e "Avaliações" (linhas com os mesmos filtros).
function xlsxSheets(rep, table) {
  const { head, lines } = table, c = rep.current, B = (v) => ({ v, s: 2 }), Hd = (v) => ({ v, s: 1 }), pct = (v) => (v == null ? "" : v + "%");
  const resumo = [
    [{ v: `${rep.hospital.app} - ${rep.title}`, s: 3 }], [rep.hospital.tagline], [rep.hospital.name], [],
    [B("Nome do relatório"), rep.title], [B("Período analisado"), rep.periodLabel], [B("Setor"), rep.sectorsLabel], [B("Expediente"), rep.shiftLabel], [B("Tipo de atendimento"), rep.attendanceLabel],
    [B("Gerado por"), `${rep.generatedBy.name} (${rep.generatedBy.roleLabel})`], [B("Data e horário da geração"), `${rep.generatedAtLocal} (${rep.timezone})`], [],
    [Hd("Indicador"), Hd("Valor")],
    ["Avaliações", c.total], ["Média da satisfação (1-10)", c.average], ["Satisfação (%)", pct(c.satisfaction)], ["NPS", c.nps ? c.nps.value : ""], ["Promotores (9-10)", c.nps ? c.nps.promoters : ""], ["Neutros (7-8)", c.nps ? c.nps.passives : ""], ["Detratores (1-6)", c.nps ? c.nps.detractors : ""], ["Avaliações críticas", c.critical], [],
    [Hd("Setor"), Hd("Avaliações"), Hd("Média 1-10"), Hd("Satisfação"), Hd("NPS"), Hd("Críticas")],
    ...rep.bySector.filter((r) => r.total).map((r) => [r.name, r.total, r.average, pct(r.satisfaction), r.nps ? r.nps.value : "", r.critical]), [],
    [Hd("Expediente"), Hd("Avaliações"), Hd("Média 1-10"), Hd("Satisfação"), Hd("NPS"), Hd("Críticas")],
    ...rep.byShift.filter((r) => r.total).map((r) => [r.name, r.total, r.average, pct(r.satisfaction), r.nps ? r.nps.value : "", r.critical]), [],
    [Hd("Classificação"), Hd("Quantidade")], ...rep.types.map((t) => [TYPE_LABEL[t.label] || t.label, t.value]), [],
    [Hd("Status"), Hd("Quantidade")], ...rep.statuses.map((s) => [cap(s.label), s.value]), [],
    [{ v: rep.note, s: 4 }],
  ];
  const secs = (rep.questionResults || { sectors: [] }).sectors, sheets = [
    { name: "Resumo", rows: resumo, widths: [38, 30, 14, 14, 10, 10], merges: [`A${resumo.length}:F${resumo.length}`] },
    { name: "Avaliações", rows: [head.map(Hd), ...lines], widths: head.map((h) => (h === "Mensagem" ? 60 : h === "Data e hora" ? 18 : h.length > 22 ? 28 : 18)), freeze: 1 },
  ];
  // Uma linha por pergunta (separadas por setor) e, à parte, as respostas escritas (nunca transformadas em nota).
  if (secs.some((s) => s.questions.length)) {
    const dist = (q) => (q.distribution || []).map((x) => `${x.label}: ${x.count} (${x.percent}%)`).join("; ");
    sheets.push({ name: "Perguntas", rows: [["Setor", "Pergunta", "Formato", "Situação da pergunta", "Respostas", "Resultado", "Distribuição"].map(Hd), ...secs.flatMap((s) => s.questions.map((q) => [s.name, q.title, q.typeLabel, cap(q.status), q.answered, QS.summary(q), dist(q)]))], widths: [24, 50, 24, 20, 12, 30, 70], freeze: 1 });
    const texts = secs.flatMap((s) => s.questions.filter((q) => q.type === "text").flatMap((q) => (q.texts || []).map((t) => [t.date, s.name, t.shift, q.title, t.text])));
    if (texts.length) sheets.push({ name: "Respostas em texto", rows: [["Data e hora", "Setor", "Expediente", "Pergunta", "Resposta"].map(Hd), ...texts], widths: [18, 24, 14, 40, 80], freeze: 1 });
  }
  return sheets;
}
module.exports = { buildReportPdf, xlsxSheets, TYPE_LABEL };
