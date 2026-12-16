const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { openDatabase } = require("./database");
const {
  clearSessionCookie,
  enforceSameOrigin,
  httpError,
  readJson,
  sendJson
} = require("./src/utils/http");
const {
  normalizeEmail,
  normalizePhone,
  safeEqual,
  text,
  validEmail,
  validPhone
} = require("./src/utils/validation");
const {
  cleanupExpiredState,
  createSession,
  deleteSession,
  enforceLimit,
  getSessionUser,
  hashPassword,
  publicUser,
  requireRole,
  revokeSessions,
  seedPasswordRecord
} = require("./src/utils/auth");
const { listAuditLogs, writeAudit } = require("./src/services/audit");
const {
  CASE_STATUSES,
  createMissingCase,
  findCases,
  getCaseById,
  getPoliceMetrics,
  getPublicCaseById,
  listPublicCases,
  updateCaseOfficer,
  updateCaseStatus,
  verifyCase
} = require("./src/services/cases");
const {
  FOUND_STATUSES,
  createFoundReport,
  linkFoundReportToCase,
  listFoundReports,
  listPublicFoundReports,
  updateFoundReportStatus
} = require("./src/services/foundReports");
const {
  TIP_STATUSES,
  createCaseTip,
  listCaseTips,
  updateTipStatus
} = require("./src/services/tips");
const { listAllCandidateMatches } = require("./src/services/matching");

function loadEnvFile() {
  try {
    const contents = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
    for (const line of contents.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (match && !Object.hasOwn(process.env, match[1])) {
        process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

loadEnvFile();

const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
const USERS_FILE = path.join(DATA_DIR, "citizens.json");
const DATABASE_FILE = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(DATA_DIR, "findhope.sqlite");

const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/script.js": ["script.js", "text/javascript; charset=utf-8"],
  "/js/api.js": ["js/api.js", "text/javascript; charset=utf-8"],
  "/js/poster.js": ["js/poster.js", "text/javascript; charset=utf-8"],
  "/js/citizen.js": ["js/citizen.js", "text/javascript; charset=utf-8"],
  "/js/police.js": ["js/police.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/case-status.css": ["case-status.css", "text/css; charset=utf-8"]
};

const DEMO_POLICE_ACCOUNTS = [
  { policeId: "FH-POLICE-01", email: "police01@example.com", password: "police01", station: "Demo Police Station 01" },
  { policeId: "FH-POLICE-02", email: "police02@example.com", password: "police02", station: "Demo Police Station 02" },
  { policeId: "FH-POLICE-03", email: "police03@example.com", password: "police03", station: "Demo Police Station 03" },
  { policeId: "FH-POLICE-04", email: "police04@example.com", password: "police04", station: "Demo Police Station 04" },
  { policeId: "FH-POLICE-05", email: "police05@example.com", password: "police05", station: "Demo Police Station 05" },
  { policeId: "FH-POLICE-06", email: "police06@example.com", password: "police06", station: "Demo Police Station 06" },
  { policeId: "FH-POLICE-07", email: "police07@example.com", password: "police07", station: "Demo Police Station 07" },
  { policeId: "FH-POLICE-08", email: "police08@example.com", password: "police08", station: "Demo Police Station 08" },
  { policeId: "FH-POLICE-09", email: "police09@example.com", password: "police09", station: "Demo Police Station 09" },
  { policeId: "FH-POLICE-10", email: "police10@example.com", password: "police10", station: "Demo Police Station 10" }
];

async function initializeDatabase(databasePath = DATABASE_FILE, usersFile = USERS_FILE) {
  const db = openDatabase(databasePath);
  const insertCitizen = db.prepare(`
    INSERT OR IGNORE INTO citizens (id, name, email, phone, password_salt, password_hash, created_at)
    VALUES (@id, @name, @email, @phone, @salt, @passwordHash, @createdAt)
  `);

  let legacyCitizens = [];
  try {
    legacyCitizens = JSON.parse(await fsp.readFile(usersFile, "utf8"));
    if (!Array.isArray(legacyCitizens)) throw new Error("Citizen data must be a JSON array.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const initialize = db.transaction(() => {
    for (const user of legacyCitizens) {
      if (!user || !user.id || !user.name || !validEmail(user.email) || !validPhone(user.phone) ||
          !user.salt || !user.passwordHash) continue;
      insertCitizen.run({
        id: user.id,
        name: user.name,
        email: normalizeEmail(user.email),
        phone: normalizePhone(user.phone),
        salt: user.salt,
        passwordHash: user.passwordHash,
        createdAt: user.createdAt || new Date().toISOString()
      });
    }

    if (!db.prepare("SELECT 1 FROM citizens WHERE email = ?").get("citizen@example.com")) {
      const credentials = seedPasswordRecord("citizen123");
      insertCitizen.run({
        id: "demo-citizen",
        name: "Demo Citizen",
        email: "citizen@example.com",
        phone: "+919000000000",
        salt: credentials.salt,
        passwordHash: credentials.passwordHash,
        createdAt: new Date().toISOString()
      });
    }

    const insertOfficer = db.prepare(`
      INSERT OR IGNORE INTO police_officers
        (id, police_id, name, email, station, password_salt, password_hash)
      VALUES (@id, @policeId, @name, @email, @station, @salt, @passwordHash)
    `);
    const findOfficer = db.prepare("SELECT 1 FROM police_officers WHERE police_id = ?");
    for (const account of DEMO_POLICE_ACCOUNTS) {
      if (findOfficer.get(account.policeId)) continue;
      const credentials = seedPasswordRecord(account.password);
      insertOfficer.run({
        id: account.policeId,
        policeId: account.policeId,
        name: `Demo Officer ${account.policeId.slice(-2)}`,
        email: account.email,
        station: account.station,
        salt: credentials.salt,
        passwordHash: credentials.passwordHash
      });
    }
  });

  initialize();
  return db;
}

function hashResetCode(citizenId, code) {
  return crypto.createHash("sha256").update(`${citizenId}:${code}`).digest("hex");
}

function buildServer(db) {
  if (!db) throw new Error("A database connection is required.");
  const rateLimits = new Map();

  async function handleApi(request, response, pathname, parsedUrl) {
    const method = request.method;
    const ip = request.socket.remoteAddress || "unknown";

    if (pathname === "/api/session" && method === "GET") {
      const user = getSessionUser(request, db);
      return sendJson(response, 200, { ok: true, user });
    }

    if (pathname === "/api/public/reports" && method === "GET") {
      return sendJson(response, 200, { ok: true, reports: listPublicCases(db) });
    }

    if (pathname === "/api/public/found-reports" && method === "GET") {
      return sendJson(response, 200, { ok: true, reports: listPublicFoundReports(db) });
    }

    if (pathname === "/api/public/stats" && method === "GET") {
      const caseSummary = db.prepare(`
        SELECT
          COUNT(*) AS total_missing,
          SUM(CASE WHEN verified = 1 AND current_status NOT IN ('Person Found', 'Case Closed') THEN 1 ELSE 0 END) AS active_missing,
          SUM(CASE WHEN verified = 0 THEN 1 ELSE 0 END) AS awaiting_verification,
          SUM(CASE WHEN current_status IN ('Person Found', 'Case Closed') THEN 1 ELSE 0 END) AS resolved_cases
        FROM cases
      `).get();
      const foundSummary = db.prepare(`
        SELECT
          COUNT(*) AS total_found,
          SUM(CASE WHEN verified_public = 1 AND status NOT IN ('Matched to case', 'Resolved') THEN 1 ELSE 0 END) AS public_found
        FROM found_reports
      `).get();
      return sendJson(response, 200, {
        ok: true,
        stats: {
          totalMissing: Number(caseSummary?.total_missing || 0),
          activeMissing: Number(caseSummary?.active_missing || 0),
          awaitingVerification: Number(caseSummary?.awaiting_verification || 0),
          resolvedCases: Number(caseSummary?.resolved_cases || 0),
          totalFound: Number(foundSummary?.total_found || 0),
          publicFound: Number(foundSummary?.public_found || 0)
        }
      });
    }

    const publicReportMatch = pathname.match(/^\/api\/public\/reports\/([^/]+)$/);
    if (publicReportMatch && method === "GET") {
      const caseId = decodeURIComponent(publicReportMatch[1]);
      const report = getPublicCaseById(db, caseId);
      if (!report) throw httpError(404, "This case is not available in the public directory.");
      return sendJson(response, 200, { ok: true, report });
    }

    const publicTipMatch = pathname.match(/^\/api\/public\/reports\/([^/]+)\/tips$/);
    if (publicTipMatch && method === "POST") {
      enforceSameOrigin(request);
      enforceLimit(rateLimits, `${ip}:tips`, 10, 15 * 60 * 1000, "Too many sighting tips submitted. Please wait before submitting another.");
      const body = await readJson(request);
      const caseId = decodeURIComponent(publicTipMatch[1]);
      const sessionUser = getSessionUser(request, db);
      const created = createCaseTip(db, caseId, sessionUser, ip, body);
      return sendJson(response, 201, { ok: true, ...created });
    }

    if (pathname === "/api/citizens/register" && method === "POST") {
      const body = await readJson(request);
      enforceLimit(rateLimits, ip, 10, 15 * 60 * 1000, "Too many registration attempts. Try again later.");
      const name = text(body.name, "Name", 80, true);
      const email = normalizeEmail(body.email);
      const phone = normalizePhone(body.phone);
      if (!validEmail(email) || !validPhone(phone)) {
        throw httpError(400, "Enter a valid email and phone number in international format (for example, +919876543210).");
      }
      if (typeof body.password !== "string" || body.password.length < 8 || body.password.length > 128) {
        throw httpError(400, "Password must be between 8 and 128 characters.");
      }
      const salt = crypto.randomBytes(16).toString("hex");
      const passwordHash = await hashPassword(body.password, salt);
      const user = { id: crypto.randomUUID(), name, email, phone, salt, passwordHash, createdAt: new Date().toISOString() };
      try {
        db.prepare(`
          INSERT INTO citizens (id, name, email, phone, password_salt, password_hash, created_at)
          VALUES (@id, @name, @email, @phone, @salt, @passwordHash, @createdAt)
        `).run(user);
      } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
          throw httpError(409, "An account already exists with this email or phone number.");
        }
        throw error;
      }
      return sendJson(response, 201, { ok: true, user: publicUser(user, "citizen") });
    }

    if (pathname === "/api/citizens/login" && method === "POST") {
      const body = await readJson(request);
      const email = normalizeEmail(body.email);
      enforceLimit(rateLimits, `${ip}:${email}`, 10, 15 * 60 * 1000, "Too many login attempts. Try again later.");
      enforceLimit(rateLimits, ip, 30, 15 * 60 * 1000, "Too many login attempts from this connection. Try again later.");
      const user = db.prepare("SELECT id, name, email, phone, password_salt, password_hash FROM citizens WHERE email = ?").get(email);
      const valid = user && typeof body.password === "string" &&
        safeEqual(Buffer.from(await hashPassword(body.password, user.password_salt), "hex"), Buffer.from(user.password_hash, "hex"));
      if (!valid) throw httpError(401, "Email or password is incorrect.");
      const result = publicUser(user, "citizen");
      createSession(db, response, result);
      return sendJson(response, 200, { ok: true, user: result });
    }

    if (pathname === "/api/police/login" && method === "POST") {
      const body = await readJson(request);
      const email = normalizeEmail(body.email);
      const policeId = typeof body.policeId === "string" ? body.policeId.trim().toUpperCase() : "";
      enforceLimit(rateLimits, `${ip}:${email}:police`, 10, 15 * 60 * 1000, "Too many login attempts. Try again later.");
      enforceLimit(rateLimits, ip, 30, 15 * 60 * 1000, "Too many login attempts from this connection. Try again later.");
      const user = db.prepare(`
        SELECT id, police_id, name, email, station, password_salt, password_hash
        FROM police_officers WHERE email = ? AND police_id = ? AND active = 1
      `).get(email, policeId);
      const valid = user && typeof body.password === "string" &&
        safeEqual(Buffer.from(await hashPassword(body.password, user.password_salt), "hex"), Buffer.from(user.password_hash, "hex"));
      if (!valid) throw httpError(401, "Police email, ID, or password is incorrect.");
      const result = publicUser(user, "police");
      createSession(db, response, result);
      return sendJson(response, 200, { ok: true, user: result });
    }

    if (pathname === "/api/citizens/request-password-reset" && method === "POST") {
      const body = await readJson(request);
      const email = normalizeEmail(body.email);
      const phone = normalizePhone(body.phone);
      enforceLimit(rateLimits, `${ip}:${email}:reset-request`, 5, 15 * 60 * 1000, "Too many reset code requests. Try again later.");
      enforceLimit(rateLimits, `${ip}:reset-request`, 20, 15 * 60 * 1000, "Too many requests from this connection. Try again later.");
      if (!validEmail(email) || !validPhone(phone)) {
        throw httpError(400, "Enter a valid email and registered mobile number in international format (for example, +919876543210).");
      }
      const user = db.prepare("SELECT id, email, phone FROM citizens WHERE email = ? AND phone = ?").get(email, phone);
      if (!user) throw httpError(404, "No citizen account matches that email and mobile number.");

      const code = String(crypto.randomInt(100000, 1000000));
      const codeHash = hashResetCode(user.id, code);
      const now = new Date();
      const nowIso = now.toISOString();
      const expiresAt = now.getTime() + 10 * 60 * 1000;

      db.transaction(() => {
        db.prepare("UPDATE password_reset_codes SET used_at = ? WHERE citizen_id = ? AND used_at IS NULL").run(nowIso, user.id);
        db.prepare(`
          INSERT INTO password_reset_codes (id, citizen_id, code_hash, expires_at, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(crypto.randomUUID(), user.id, codeHash, expiresAt, nowIso);
        writeAudit(db, "citizen", user.id, "auth.password_reset_requested", "citizen", user.id, { email }, nowIso);
      })();

      console.log(`[FindHope Demo OTP] Citizen password reset code for ${email} (${phone}): ${code}`);
      return sendJson(response, 200, { ok: true, demoCode: code, expiresInSeconds: 600 });
    }

    if (pathname === "/api/citizens/reset-password" && method === "POST") {
      const body = await readJson(request);
      const email = normalizeEmail(body.email);
      const phone = normalizePhone(body.phone);
      const code = typeof body.code === "string" ? body.code.trim() : "";
      enforceLimit(rateLimits, `${ip}:${email}:reset-verify`, 10, 15 * 60 * 1000, "Too many password reset attempts. Try again later.");
      enforceLimit(rateLimits, `${ip}:reset-verify`, 30, 15 * 60 * 1000, "Too many requests from this connection. Try again later.");
      if (!validEmail(email) || !validPhone(phone)) {
        throw httpError(400, "Enter a valid email and registered mobile number.");
      }
      if (!/^\d{6}$/.test(code)) {
        throw httpError(400, "Enter the 6-digit verification code.");
      }
      if (typeof body.newPassword !== "string" || body.newPassword.length < 8 || body.newPassword.length > 128) {
        throw httpError(400, "Password must be between 8 and 128 characters.");
      }
      const user = db.prepare("SELECT id, email FROM citizens WHERE email = ? AND phone = ?").get(email, phone);
      if (!user) throw httpError(401, "Account details or verification code are incorrect.");

      const now = Date.now();
      const resetRow = db.prepare(`
        SELECT id, code_hash, attempts
        FROM password_reset_codes
        WHERE citizen_id = ? AND used_at IS NULL AND expires_at > ?
        ORDER BY created_at DESC
        LIMIT 1
      `).get(user.id, now);
      if (!resetRow) throw httpError(401, "Verification code is invalid or expired. Request a new code.");
      if (resetRow.attempts >= 5) throw httpError(429, "Too many incorrect attempts. Request a new verification code.");

      const valid = safeEqual(Buffer.from(hashResetCode(user.id, code), "hex"), Buffer.from(resetRow.code_hash, "hex"));
      if (!valid) {
        db.prepare("UPDATE password_reset_codes SET attempts = attempts + 1 WHERE id = ?").run(resetRow.id);
        throw httpError(401, "Invalid verification code.");
      }

      const salt = crypto.randomBytes(16).toString("hex");
      const passwordHash = await hashPassword(body.newPassword, salt);
      const nowIso = new Date(now).toISOString();
      db.transaction(() => {
        db.prepare("UPDATE password_reset_codes SET used_at = ? WHERE id = ?").run(nowIso, resetRow.id);
        db.prepare("UPDATE citizens SET password_salt = ?, password_hash = ? WHERE id = ?").run(salt, passwordHash, user.id);
        revokeSessions(db, user.id);
        writeAudit(db, "citizen", user.id, "auth.password_reset", "citizen", user.id, { email }, nowIso);
      })();
      return sendJson(response, 200, { ok: true });
    }

    if ((pathname === "/api/citizens/change-password" || pathname === "/api/police/change-password") && method === "POST") {
      const body = await readJson(request);
      const email = normalizeEmail(body.email);
      enforceLimit(rateLimits, `${ip}:${email}:password-change`, 10, 15 * 60 * 1000, "Too many password-change attempts. Try again later.");
      enforceLimit(rateLimits, ip, 30, 15 * 60 * 1000, "Too many requests from this connection. Try again later.");
      if (typeof body.newPassword !== "string" || body.newPassword.length < 8 || body.newPassword.length > 128) {
        throw httpError(400, "Password must be between 8 and 128 characters.");
      }
      const isCitizen = pathname === "/api/citizens/change-password";
      let user;
      if (isCitizen) {
        user = db.prepare("SELECT id, password_salt, password_hash FROM citizens WHERE email = ?").get(email);
      } else {
        const policeId = typeof body.policeId === "string" ? body.policeId.trim().toUpperCase() : "";
        user = db.prepare(`
          SELECT id, password_salt, password_hash FROM police_officers
          WHERE email = ? AND police_id = ? AND active = 1
        `).get(email, policeId);
      }
      const valid = user && typeof body.currentPassword === "string" &&
        safeEqual(Buffer.from(await hashPassword(body.currentPassword, user.password_salt), "hex"), Buffer.from(user.password_hash, "hex"));
      if (!valid) throw httpError(401, "Account details or current password are incorrect.");
      const salt = crypto.randomBytes(16).toString("hex");
      const passwordHash = await hashPassword(body.newPassword, salt);
      const table = isCitizen ? "citizens" : "police_officers";
      const role = isCitizen ? "citizen" : "police";
      db.transaction(() => {
        db.prepare(`UPDATE ${table} SET password_salt = ?, password_hash = ? WHERE id = ?`).run(salt, passwordHash, user.id);
        revokeSessions(db, user.id);
        writeAudit(db, role, user.id, "auth.password_changed", role, user.id, { email });
      })();
      return sendJson(response, 200, { ok: true });
    }

    if (pathname.startsWith("/api/") && !["GET", "POST"].includes(method)) {
      return sendJson(response, 405, { error: "Method not allowed." });
    }

    const user = getSessionUser(request, db);
    if (!user) throw httpError(401, "Please sign in to continue.");
    enforceSameOrigin(request);

    if (pathname === "/api/public/closed-reports") {
      requireRole(user, "police");
      return sendJson(response, 404, { error: "Use GET /api/cases?status=Case%20Closed to access closed cases." });
    }

    if (pathname === "/api/logout" && method === "POST") {
      await readJson(request);
      deleteSession(request, db);
      clearSessionCookie(response);
      return sendJson(response, 200, { ok: true });
    }

    if (pathname === "/api/cases" && method === "POST") {
      requireRole(user, "citizen");
      const body = await readJson(request);
      const created = createMissingCase(db, user, body);
      return sendJson(response, 201, { ok: true, ...created });
    }

    if (pathname === "/api/cases" && method === "GET") {
      const query = parsedUrl.searchParams;
      const caseId = text(query.get("caseId") || "", "Case ID", 40);
      const search = text(query.get("q") || "", "Search", 120);
      const status = text(query.get("status") || "", "Status", 40);
      const includeClosed = user.role === "police" && query.get("includeClosed") === "1";
      if (status && !CASE_STATUSES.includes(status)) throw httpError(400, "Choose a valid case status.");
      const cases = findCases(db, user, { caseId, search, status, includeClosed });
      return sendJson(response, 200, { ok: true, cases });
    }

    const singleCaseMatch = pathname.match(/^\/api\/cases\/([^/]+)$/);
    if (singleCaseMatch && method === "GET") {
      const caseId = decodeURIComponent(singleCaseMatch[1]);
      const record = getCaseById(db, user, caseId);
      if (!record) throw httpError(404, "Case not found.");
      if (user.role === "police") {
        record.tips = listCaseTips(db, { caseId });
        record.candidateMatches = record.currentStatus === "Case Closed"
          ? []
          : listAllCandidateMatches(db, { caseId, limit: 10 });
      }
      return sendJson(response, 200, { ok: true, case: record });
    }

    if (pathname === "/api/notifications" && method === "GET") {
      requireRole(user, "citizen");
      const notifications = db.prepare(`
        SELECT notifications.id, cases.case_id AS caseId, notifications.message,
          notifications.status, notifications.created_at AS createdAt, notifications.read_at AS readAt
        FROM notifications
        JOIN cases ON cases.id = notifications.case_id
        WHERE notifications.citizen_id = ?
        ORDER BY notifications.created_at DESC, notifications.id DESC
        LIMIT 100
      `).all(user.id);
      return sendJson(response, 200, { ok: true, notifications });
    }

    if (pathname === "/api/notifications/read" && method === "POST") {
      requireRole(user, "citizen");
      await readJson(request);
      const now = new Date().toISOString();
      db.prepare("UPDATE notifications SET read_at = ? WHERE citizen_id = ? AND read_at IS NULL").run(now, user.id);
      return sendJson(response, 200, { ok: true });
    }

    const verifyMatch = pathname.match(/^\/api\/cases\/([^/]+)\/verify$/);
    if (verifyMatch && method === "POST") {
      requireRole(user, "police");
      const body = await readJson(request);
      const caseId = decodeURIComponent(verifyMatch[1]);
      return sendJson(response, 200, { ok: true, case: verifyCase(db, caseId, user, body) });
    }

    const officerMatch = pathname.match(/^\/api\/cases\/([^/]+)\/officer$/);
    if (officerMatch && method === "POST") {
      requireRole(user, "police");
      const body = await readJson(request);
      const caseId = decodeURIComponent(officerMatch[1]);
      return sendJson(response, 200, { ok: true, case: updateCaseOfficer(db, caseId, user, body) });
    }

    const statusMatch = pathname.match(/^\/api\/cases\/([^/]+)\/status$/);
    if (statusMatch && method === "POST") {
      requireRole(user, "police");
      const body = await readJson(request);
      const caseId = decodeURIComponent(statusMatch[1]);
      return sendJson(response, 200, { ok: true, case: updateCaseStatus(db, caseId, user, body) });
    }

    if (pathname === "/api/found-reports" && method === "POST") {
      requireRole(user, "citizen");
      const body = await readJson(request);
      const report = createFoundReport(db, user, body);
      return sendJson(response, 201, { ok: true, report });
    }

    if (pathname === "/api/found-reports" && method === "GET") {
      const query = parsedUrl.searchParams;
      const status = text(query.get("status") || "", "Status", 40);
      const search = text(query.get("q") || "", "Search", 120);
      if (status && !FOUND_STATUSES.includes(status)) throw httpError(400, "Choose a valid found-report status.");
      const reports = listFoundReports(db, user, { status, search });
      return sendJson(response, 200, { ok: true, reports });
    }

    const foundStatusMatch = pathname.match(/^\/api\/found-reports\/([^/]+)\/status$/);
    if (foundStatusMatch && method === "POST") {
      requireRole(user, "police");
      const body = await readJson(request);
      const reportId = decodeURIComponent(foundStatusMatch[1]);
      return sendJson(response, 200, { ok: true, report: updateFoundReportStatus(db, reportId, user, body) });
    }

    const foundLinkMatch = pathname.match(/^\/api\/found-reports\/([^/]+)\/link$/);
    if (foundLinkMatch && method === "POST") {
      requireRole(user, "police");
      const body = await readJson(request);
      const reportId = decodeURIComponent(foundLinkMatch[1]);
      return sendJson(response, 200, { ok: true, report: linkFoundReportToCase(db, reportId, user, body) });
    }

    if (pathname === "/api/police/dashboard" && method === "GET") {
      requireRole(user, "police");
      return sendJson(response, 200, { ok: true, metrics: getPoliceMetrics(db) });
    }

    if (pathname === "/api/police/matches" && method === "GET") {
      requireRole(user, "police");
      const query = parsedUrl.searchParams;
      const caseId = text(query.get("caseId") || "", "Case ID", 40);
      const reportId = text(query.get("reportId") || "", "Report ID", 40);
      return sendJson(response, 200, { ok: true, matches: listAllCandidateMatches(db, { caseId, reportId }) });
    }

    if (pathname === "/api/tips" && method === "GET") {
      requireRole(user, "police");
      const query = parsedUrl.searchParams;
      const caseId = text(query.get("caseId") || "", "Case ID", 40);
      const status = text(query.get("status") || "", "Tip status", 40);
      if (status && !TIP_STATUSES.includes(status)) throw httpError(400, "Choose a valid tip status.");
      return sendJson(response, 200, { ok: true, tips: listCaseTips(db, { caseId, status }) });
    }

    const tipStatusMatch = pathname.match(/^\/api\/tips\/([^/]+)\/status$/);
    if (tipStatusMatch && method === "POST") {
      requireRole(user, "police");
      const body = await readJson(request);
      const tipId = decodeURIComponent(tipStatusMatch[1]);
      return sendJson(response, 200, { ok: true, tip: updateTipStatus(db, tipId, user, body) });
    }

    if (pathname === "/api/audit-log" && method === "GET") {
      requireRole(user, "police");
      const query = parsedUrl.searchParams;
      const action = text(query.get("action") || "", "Action", 80);
      const search = text(query.get("q") || "", "Search", 120);
      const limit = Number(query.get("limit")) || 100;
      return sendJson(response, 200, { ok: true, entries: listAuditLogs(db, { action, search, limit }) });
    }

    return sendJson(response, 404, { error: "Endpoint not found." });
  }

  return http.createServer(async (request, response) => {
    try {
      cleanupExpiredState(db, rateLimits);
      const parsedUrl = new URL(request.url, "http://localhost");
      const pathname = parsedUrl.pathname;
      if (pathname.startsWith("/api/")) return await handleApi(request, response, pathname, parsedUrl);
      const asset = STATIC_FILES[pathname];
      if (!asset || (request.method !== "GET" && request.method !== "HEAD")) {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        return response.end("Not found");
      }
      const contents = await fsp.readFile(path.join(ROOT, asset[0]));
      response.writeHead(200, {
        "Content-Type": asset[1],
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin"
      });
      response.end(request.method === "HEAD" ? undefined : contents);
    } catch (error) {
      if (error.status) return sendJson(response, error.status, { error: error.message });
      console.error("Request failed:", error.message);
      if (!response.headersSent) sendJson(response, 500, { error: "The server could not complete the request." });
      else response.destroy();
    }
  });
}

async function startServer() {
  const db = await initializeDatabase();
  const server = buildServer(db);
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => console.log(`FindHope is running at http://localhost:${port}`));
  return server;
}

if (require.main === module) {
  startServer().catch(error => {
    console.error("Unable to start FindHope:", error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  buildServer,
  initializeDatabase,
  startServer
};
