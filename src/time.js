// Fuso horário e expedientes. Todas as regras de data/hora do sistema passam por aqui.
const DEFAULT_TZ = "America/Sao_Paulo";
// Cada expediente vale a partir do horário de início até o início do próximo; antes do primeiro, vale o último (madrugada = Noite).
const DEFAULT_SHIFTS = [
  { id: "manhã", label: "Manhã", start: "06:00" },
  { id: "tarde", label: "Tarde", start: "12:00" },
  { id: "noite", label: "Noite", start: "18:00" },
];
const fmts = new Map();
function parts(date, tz) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    fmts.set(tz, f);
  }
  const o = {};
  for (const x of f.formatToParts(new Date(date))) o[x.type] = x.value;
  return { day: `${o.year}-${o.month}-${o.day}`, hm: `${o.hour}:${o.minute}`, dom: +o.day };
}
const localDay = (date, tz) => parts(date, tz).day;
function shiftAt(date, c) {
  const hm = parts(date, c.timezone).hm, list = [...c.shifts].sort((a, b) => a.start.localeCompare(b.start));
  return (list.filter((s) => s.start <= hm).pop() || list.at(-1)).id;
}
const slug = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Valida a configuração enviada pelo Admin Total. usedIds = expedientes já gravados em avaliações (não podem sumir).
function validateSettings(b, usedIds, current) {
  const tz = String(b.timezone ?? current.timezone);
  try { new Intl.DateTimeFormat("pt-BR", { timeZone: tz }); } catch { return { error: "Fuso horário inválido." }; }
  const raw = b.shifts ?? current.shifts;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 8) return { error: "Informe de 1 a 8 expedientes." };
  const shifts = [], ids = new Set(), starts = new Set(), known = new Set(current.shifts.map((s) => s.id));
  for (const s of raw) {
    const label = String(s.label || "").trim(), start = String(s.start || "");
    if (!label || label.length > 30) return { error: "Cada expediente precisa de um nome de até 30 caracteres." };
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) return { error: `Horário de início inválido em "${label}" (use HH:MM).` };
    if (starts.has(start)) return { error: "Dois expedientes não podem começar no mesmo horário." };
    let id = s.id && known.has(s.id) ? s.id : slug(label) || "expediente", n = 2;
    const base = id;
    while (ids.has(id) || (!known.has(id) && (known.has(id) || usedIds.includes(id)))) id = `${base}-${n++}`;
    ids.add(id); starts.add(start); shifts.push({ id, label, start });
  }
  const missing = [...new Set(usedIds)].filter((id) => id && !ids.has(id));
  if (missing.length) {
    const name = (id) => (current.shifts.find((s) => s.id === id) || {}).label || id;
    return { error: `O expediente ${missing.map(name).join(", ")} já tem avaliações e não pode ser removido. Renomeie-o ou ajuste o horário.` };
  }
  const enabled = typeof b.professional?.enabled === "boolean" ? b.professional.enabled : !!current.professional?.enabled;
  const attendance = typeof b.attendance?.enabled === "boolean" ? b.attendance.enabled : current.attendance ? !!current.attendance.enabled : true;
  return { value: { timezone: tz, shifts, professional: { enabled }, attendance: { enabled: attendance } } };
}
module.exports = { DEFAULT_TZ, DEFAULT_SHIFTS, parts, localDay, shiftAt, validateSettings };
