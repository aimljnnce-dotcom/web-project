const crypto = require("node:crypto");
const { COOKIE_NAME, getCookie, httpError, setSessionCookie } = require("./http");

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

function hashPassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey.toString("hex"));
    });
  });
}

function hashPasswordSync(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function seedPasswordRecord(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return { salt, passwordHash: hashPasswordSync(password, salt) };
}

function hashSessionToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function publicUser(user, role) {
  return role === "police"
    ? { id: user.id, name: user.name, email: user.email, policeId: user.police_id, station: user.station, role }
    : { id: user.id, name: user.name, email: user.email, phone: user.phone, role };
}

function enforceLimit(rateLimits, key, limit, windowMs, message) {
  const now = Date.now();
  const attempts = (rateLimits.get(key) || []).filter(time => now - time < windowMs);
  if (attempts.length >= limit) throw httpError(429, message);
  attempts.push(now);
  rateLimits.set(key, attempts);
}

function cleanupExpiredState(db, rateLimits) {
  const now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
  db.prepare("DELETE FROM password_reset_codes WHERE expires_at <= ?").run(now);
  for (const [key, attempts] of rateLimits) {
    const recent = attempts.filter(time => now - time < 15 * 60 * 1000);
    if (recent.length) rateLimits.set(key, recent);
    else rateLimits.delete(key);
  }
}

function createSession(db, response, user) {
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(token);
  const now = new Date();
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, role, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(tokenHash, user.id, user.role, now.getTime() + SESSION_TTL_MS, now.toISOString());
  setSessionCookie(response, token, SESSION_TTL_MS);
  return token;
}

function getSessionUser(request, db) {
  const token = getCookie(request, COOKIE_NAME);
  if (!token) return null;
  const tokenHash = hashSessionToken(token);
  const session = db.prepare("SELECT token_hash, user_id, role, expires_at FROM sessions WHERE token_hash = ?").get(tokenHash);
  if (!session || session.expires_at <= Date.now()) {
    if (session) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  const row = session.role === "police"
    ? db.prepare("SELECT id, police_id, name, email, station FROM police_officers WHERE id = ? AND active = 1").get(session.user_id)
    : db.prepare("SELECT id, name, email, phone FROM citizens WHERE id = ?").get(session.user_id);
  if (!row) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  return publicUser(row, session.role);
}

function deleteSession(request, db) {
  const token = getCookie(request, COOKIE_NAME);
  if (!token) return;
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashSessionToken(token));
}

function revokeSessions(db, userId) {
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

function requireRole(user, role) {
  if (!user) throw httpError(401, "Please sign in to continue.");
  if (user.role !== role) throw httpError(403, "You are not authorized to perform this action.");
  return user;
}

module.exports = {
  SESSION_TTL_MS,
  cleanupExpiredState,
  createSession,
  deleteSession,
  enforceLimit,
  getSessionUser,
  hashPassword,
  hashPasswordSync,
  publicUser,
  requireRole,
  revokeSessions,
  seedPasswordRecord
};
