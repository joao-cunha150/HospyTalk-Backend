// Autenticação: token assinado (HMAC-SHA256), senhas com scrypt e limitador de tentativas. Sem dependências externas.
const crypto = require("crypto"),
  fs = require("fs"),
  path = require("path");

let secretCache;
function secret() {
  if (secretCache) return secretCache;
  const env = process.env.JWT_SECRET;
  if (env && env.length >= 16 && env !== "troque-esta-chave-em-producao") return (secretCache = env);
  const file = path.join(__dirname, "..", ".jwt_secret");
  try {
    secretCache = fs.readFileSync(file, "utf8").trim();
  } catch {
    secretCache = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(file, secretCache, { mode: 0o600 });
  }
  return secretCache;
}
const mac = (body) => crypto.createHmac("sha256", secret()).update(body).digest("base64url");
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function signToken(payload, ttlSeconds = 12 * 3600) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString("base64url");
  return body + "." + mac(body);
}
function verifyToken(token) {
  try {
    const [body, sig] = String(token || "").split(".");
    if (!body || !sig || !safeEq(sig, mac(body))) return null;
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    return p.exp > Date.now() / 1000 ? p : null;
  } catch {
    return null;
  }
}

const isHashed = (s) => typeof s === "string" && s.startsWith("scrypt$");
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return "scrypt$" + salt.toString("hex") + "$" + crypto.scryptSync(String(pw), salt, 64).toString("hex");
}
// Aceita senha antiga em texto puro (migrada para hash no primeiro login bem-sucedido).
function verifyPassword(pw, stored) {
  if (isHashed(stored)) {
    const [, salt, hash] = stored.split("$");
    return safeEq(crypto.scryptSync(String(pw ?? ""), Buffer.from(salt, "hex"), 64).toString("hex"), hash);
  }
  return typeof stored === "string" && safeEq(pw ?? "", stored);
}

const buckets = new Map();
function hit(key, limit, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) b = { n: 0, reset: now + windowMs };
  b.n++;
  buckets.set(key, b);
  return b.n > limit;
}
const blocked = (key, limit) => {
  const b = buckets.get(key);
  return !!b && b.reset > Date.now() && b.n >= limit;
};
const clear = (key) => buckets.delete(key);
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 60000).unref();

module.exports = { signToken, verifyToken, hashPassword, verifyPassword, isHashed, hit, blocked, clear };
