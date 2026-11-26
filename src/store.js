// Camada de persistência do HospyTalk. O servidor usa apenas read() e save(), síncronos (como sempre foram).
//  - Sem DATABASE_URL: arquivo JSON (data.json ou DATA_FILE), com gravação atômica. Modo local e de demonstração.
//  - Com DATABASE_URL: PostgreSQL é a fonte da verdade. init() carrega o documento do banco para a memória; save() atualiza
//    a memória na hora e grava no banco em fila serializada (a última versão vence), com nova tentativa em caso de falha.
//    Nada é apagado: a tabela só é criada se não existir e o seed só roda se o banco estiver vazio.
const fs = require("fs"), os = require("os"), path = require("path");

const FILE = process.env.DATA_FILE || path.join(__dirname, "..", "data.json");
const DB_URL = process.env.DATABASE_URL || "";
const usePg = !!DB_URL;
let cache = null; // modo PostgreSQL: documento atual (texto JSON)
let pool = null, pending = null, writing = false, lastError = null, version = 0;
const waiters = [];

// Certificado CA do banco (ex.: ca.pem da Aiven), em ordem de prioridade: DATABASE_CA_CERT (texto PEM; "\n" literal é aceito),
// DATABASE_CA_CERT_BASE64 (PEM em base64) ou DATABASE_CA_CERT_FILE (caminho, ex.: Secret File do Render em /etc/secrets/ca.pem).
function loadCa() {
  const e = process.env;
  if (e.DATABASE_CA_CERT) return e.DATABASE_CA_CERT.replace(/\\n/g, "\n");
  if (e.DATABASE_CA_CERT_BASE64) return Buffer.from(e.DATABASE_CA_CERT_BASE64, "base64").toString("utf8");
  if (e.DATABASE_CA_CERT_FILE) return fs.readFileSync(e.DATABASE_CA_CERT_FILE, "utf8");
  return null;
}

function makePool() {
  const { Pool } = require("pg");
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(DB_URL);
  // O pg lê sslmode=... da URL e isso SOBRESCREVE a opção ssl (sslmode=require vira verificação total e falha com CA própria).
  // Por isso os parâmetros de SSL saem da URL e o TLS é configurado só aqui.
  const url = DB_URL.replace(/([?&])(sslmode|sslrootcert|sslcert|sslkey|uselibpqcompat|ssl)=[^&]*&?/gi, "$1").replace(/[?&]$/, "");
  let ssl;
  if (process.env.DATABASE_SSL === "0" || local) ssl = false; // só para PostgreSQL local sem TLS
  else {
    const ca = loadCa();
    if (ca) ssl = { ca, rejectUnauthorized: true };            // recomendado: valida o certificado do servidor com o CA do provedor
    else {
      if (process.env.DATABASE_SSL_STRICT === "1") throw new Error("DATABASE_SSL_STRICT=1 exige o CA do banco (DATABASE_CA_CERT, DATABASE_CA_CERT_BASE64 ou DATABASE_CA_CERT_FILE).");
      ssl = { rejectUnauthorized: false };                     // criptografa, mas não valida o certificado
      console.warn("PostgreSQL: conexão criptografada SEM validar o certificado. Configure DATABASE_CA_CERT para validar.");
    }
  }
  const p = new Pool({ connectionString: url, max: 3, ssl, connectionTimeoutMillis: 15000, idleTimeoutMillis: 30000 });
  p.on("error", (e) => console.error("Conexão ociosa com o PostgreSQL falhou:", e.message)); // não derruba o processo
  return p;
}

// Gera os dados de demonstração iniciais sem tocar em arquivos do projeto.
function generateSeed() {
  const tmp = path.join(os.tmpdir(), `hospytalk-seed-${process.pid}.json`), prev = process.env.DATA_FILE;
  process.env.DATA_FILE = tmp;
  try { require("../seed"); return fs.readFileSync(tmp, "utf8"); }
  finally { if (prev === undefined) delete process.env.DATA_FILE; else process.env.DATA_FILE = prev; fs.rmSync(tmp, { force: true }); }
}

async function init() {
  if (!usePg) { if (!fs.existsSync(FILE)) require("../seed"); return; }
  pool = makePool();
  const c = await pool.connect();
  try {
    await c.query("create table if not exists app_state (id int primary key check (id = 1), doc jsonb not null, version bigint not null default 1, updated_at timestamptz not null default now())");
    await c.query("begin");
    await c.query("select pg_advisory_xact_lock(727001)"); // evita seed duplo se duas instâncias subirem juntas
    let r = await c.query("select doc, version from app_state where id = 1");
    if (!r.rows.length) {
      // Banco vazio: aproveita um data.json existente (migração não destrutiva) ou cria os dados de demonstração.
      const initial = fs.existsSync(FILE) ? fs.readFileSync(FILE, "utf8") : generateSeed();
      JSON.parse(initial);
      await c.query("insert into app_state (id, doc) values (1, $1::jsonb)", [initial]);
      r = await c.query("select doc, version from app_state where id = 1");
      console.log("PostgreSQL: banco vazio, dados iniciais gravados.");
    } else console.log("PostgreSQL: dados existentes carregados.");
    await c.query("commit");
    cache = JSON.stringify(r.rows[0].doc);
    version = Number(r.rows[0].version);
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; }
  finally { c.release(); }
}

const read = () => JSON.parse(usePg ? cache : fs.readFileSync(FILE, "utf8"));

function save(x) {
  if (!usePg) {
    const tmp = FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(x, null, 2));
    fs.renameSync(tmp, FILE);
    return;
  }
  cache = pending = JSON.stringify(x);
  if (!writing) drain();
}

async function drain() {
  writing = true;
  let wait = 1000;
  while (pending) {
    const json = pending;
    try {
      const r = await pool.query("update app_state set doc = $1::jsonb, version = version + 1, updated_at = now() where id = 1 returning version", [json]);
      if (!r.rowCount) throw new Error("linha app_state não encontrada");
      version = Number(r.rows[0].version); lastError = null; wait = 1000;
      if (pending === json) pending = null;
    } catch (e) {
      lastError = e.message;
      console.error(`Falha ao gravar no PostgreSQL (nova tentativa em ${wait / 1000}s):`, e.message);
      await new Promise((ok) => setTimeout(ok, wait));
      wait = Math.min(wait * 2, 30000);
    }
  }
  writing = false;
  waiters.splice(0).forEach((ok) => ok());
}

// Espera as gravações pendentes terminarem (usado no desligamento do servidor).
const flush = (ms = 8000) => (!usePg || (!pending && !writing))
  ? Promise.resolve()
  : Promise.race([new Promise((ok) => waiters.push(ok)), new Promise((ok) => setTimeout(ok, ms))]);
const status = () => ({ mode: usePg ? "postgres" : "file", ok: !lastError, pendingWrites: !!pending });

module.exports = { init, read, save, flush, status, usePg, ready: false };
