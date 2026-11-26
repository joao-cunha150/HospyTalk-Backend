// Gerador de PDF próprio (sem dependências): páginas A4, texto em Helvetica (WinAnsi), retângulos e linhas.
// O conteúdo do relatório institucional está em report.js; aqui fica apenas o "motor" de PDF.
const LINE = [0.86, 0.87, 0.89], MUTED = [0.4, 0.45, 0.49], INK = [0.149, 0.196, 0.22];
// Larguras da Helvetica (AFM, unidades/1000) para ASCII 32..126, usadas para alinhar e quebrar linhas.
const W = "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584".split(" ").map(Number);
const SPECIAL = { "—": "-", "–": "-", "•": "-", "“": '"', "”": '"', "‘": "'", "’": "'", "→": "->", "↑": "+", "↓": "-", "…": "...", "▲": "+", "▼": "-", "≥": ">=", "≤": "<=", "·": "-" };
const clean = (s) => String(s ?? "").replace(/[\r\n\t]+/g, " ").replace(/[^\x20-\x7e\xa0-\xff]/g, (c) => SPECIAL[c] ?? "?");
const tw = (s, size, bold) => { let n = 0; for (const ch of clean(s)) { const c = ch.charCodeAt(0); n += c >= 32 && c <= 126 ? W[c - 32] : W[ch.normalize("NFD").charCodeAt(0) - 32] || 556; } return (n / 1000) * size * (bold ? 1.06 : 1); };
const esc = (s) => clean(s).replace(/[\\()]/g, "\\$&");
const num = (n) => (Math.round(n * 100) / 100).toString();
const col = (c) => c.map(num).join(" ");

class Doc {
  constructor() { this.PW = 595.28; this.PH = 841.89; this.M = 40; this.pages = []; this.y = 0; this.addPage(); }
  addPage() { this.pages.push([]); this.y = this.M; }
  get ops() { return this.pages[this.pages.length - 1]; }
  ensure(h) { if (this.y + h > this.PH - 56) { this.addPage(); this.y = this.M; return true; } return false; }
  rect(x, y, w, h, { fill, stroke, lw = 0.7 } = {}) {
    const o = this.ops, Y = this.PH - y - h;
    if (fill) o.push(`${col(fill)} rg ${num(x)} ${num(Y)} ${num(w)} ${num(h)} re f`);
    if (stroke) o.push(`${col(stroke)} RG ${lw} w ${num(x)} ${num(Y)} ${num(w)} ${num(h)} re S`);
  }
  line(x1, y1, x2, y2, c = LINE, lw = 0.7) { this.ops.push(`${col(c)} RG ${lw} w ${num(x1)} ${num(this.PH - y1)} m ${num(x2)} ${num(this.PH - y2)} l S`); }
  // y = linha de base do texto (medida a partir do topo)
  text(x, y, s, { size = 10, bold = false, color = INK, align = "left", width } = {}) {
    let X = x; const w = tw(s, size, bold);
    if (align === "right" && width != null) X = x + width - w; else if (align === "center" && width != null) X = x + (width - w) / 2;
    this.ops.push(`BT /${bold ? "F2" : "F1"} ${num(size)} Tf ${col(color)} rg ${num(X)} ${num(this.PH - y)} Td (${esc(s)}) Tj ET`);
  }
  fit(s, width, size, bold) { s = clean(s); if (tw(s, size, bold) <= width) return s; while (s.length > 1 && tw(s + "...", size, bold) > width) s = s.slice(0, -1); return s.trimEnd() + "..."; }
  wrap(s, width, size, bold) {
    const out = []; let cur = "";
    for (const word of clean(s).split(" ")) { const t = cur ? cur + " " + word : word; if (tw(t, size, bold) <= width || !cur) cur = t; else { out.push(cur); cur = word; } }
    if (cur) out.push(cur);
    return out.length ? out : [""];
  }
  build(footer) {
    const total = this.pages.length;
    this.pages.forEach((ops, i) => {
      ops.push(`${col(LINE)} RG 0.7 w ${this.M} 40 m ${num(this.PW - this.M)} 40 l S`);
      const f = footer(i + 1, total), Y = 28;
      ops.push(`BT /F1 8 Tf ${col(MUTED)} rg ${this.M} ${Y} Td (${esc(f.left)}) Tj ET`);
      const r = `Página ${i + 1} de ${total}`;
      ops.push(`BT /F1 8 Tf ${col(MUTED)} rg ${num(this.PW - this.M - tw(r, 8))} ${Y} Td (${esc(r)}) Tj ET`);
    });
    const objs = [null, "<< /Type /Catalog /Pages 2 0 R >>", null, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"];
    const kids = [];
    this.pages.forEach((ops) => {
      const content = Buffer.from(ops.join("\n"), "latin1"), cid = objs.length;
      objs.push({ stream: content });
      const pid = objs.length; kids.push(`${pid} 0 R`);
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(this.PW)} ${num(this.PH)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>`);
    });
    objs[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
    const parts = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")], offs = [];
    let pos = parts[0].length;
    for (let i = 1; i < objs.length; i++) {
      offs[i] = pos;
      const o = objs[i], b = typeof o === "string" ? Buffer.from(`${i} 0 obj\n${o}\nendobj\n`, "latin1") : Buffer.concat([Buffer.from(`${i} 0 obj\n<< /Length ${o.stream.length} >>\nstream\n`, "latin1"), o.stream, Buffer.from("\nendstream\nendobj\n", "latin1")]);
      parts.push(b); pos += b.length;
    }
    let xr = `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
    for (let i = 1; i < objs.length; i++) xr += String(offs[i]).padStart(10, "0") + " 00000 n \n";
    xr += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
    parts.push(Buffer.from(xr, "latin1"));
    return Buffer.concat(parts);
  }
}
module.exports = { Doc, tw };
