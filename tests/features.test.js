const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { buildServer, initializeDatabase } = require("../server");

const VALID_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2cAAAAASUVORK5CYII=";

let dbPath;
let noLegacyPath;
let db;
let server;
let baseUrl;
let temporaryDirectory;

before(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "findhope-features-test-"));
  dbPath = path.join(temporaryDirectory, "features.sqlite");
  noLegacyPath = path.join(temporaryDirectory, "no-legacy-citizens.json");
  db = await initializeDatabase(dbPath, noLegacyPath);
  server = buildServer(db);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) db.close();
  if (temporaryDirectory) await fs.rm(temporaryDirectory, { recursive: true, force: true });
});

async function request(pathname, { method = "GET", payload, cookie, base = baseUrl } = {}) {
  const headers = { Origin: base };
  if (payload !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload)
  });
  const contentType = response.headers.get("content-type") || "";
  let result = {};
  if (response.status !== 204 && contentType.includes("application/json")) {
    result = await response.json();
  }
  return {
    response,
    result,
    cookie: response.headers.get("set-cookie")?.split(";")[0] || cookie
  };
}

async function login(payload, role = "citizen", base = baseUrl) {
  const result = await request(`/api/${role === "police" ? "police" : "citizens"}/login`, {
    method: "POST",
    payload,
    base
  });
  assert.equal(result.response.status, 200, result.result.error);
  assert.ok(result.cookie);
  return result.cookie;
}

test("sessions persist across server restarts and police password changes survive re-initialization", async () => {
  const citizenCookie = await login({ email: "citizen@example.com", password: "citizen123" });

  // Simulate full server + database restart on the same SQLite file
  await new Promise(resolve => server.close(resolve));
  db.close();

  const changeTempDb = await initializeDatabase(dbPath, noLegacyPath);
  db = changeTempDb;
  server = buildServer(db);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const resumed = await request("/api/session", { cookie: citizenCookie });
  assert.equal(resumed.response.status, 200);
  assert.equal(resumed.result.user.email, "citizen@example.com");

  // Change password for police02 and verify it survives initializeDatabase()
  const changed = await request("/api/police/change-password", {
    method: "POST",
    payload: {
      email: "police02@example.com",
      policeId: "FH-POLICE-02",
      currentPassword: "police02",
      newPassword: "StrongPolicePassword2026"
    }
  });
  assert.equal(changed.response.status, 200);

  await new Promise(resolve => server.close(resolve));
  db.close();
  db = await initializeDatabase(dbPath, noLegacyPath);
  server = buildServer(db);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const oldLogin = await request("/api/police/login", {
    method: "POST",
    payload: { email: "police02@example.com", policeId: "FH-POLICE-02", password: "police02" }
  });
  assert.equal(oldLogin.response.status, 401);

  const newLogin = await login({
    email: "police02@example.com",
    policeId: "FH-POLICE-02",
    password: "StrongPolicePassword2026"
  }, "police");
  assert.ok(newLogin);
});

test("found reports, candidate matching, public sighting tips, metrics, and audit log work end-to-end", async () => {
  const citizenCookie = await login({ email: "citizen@example.com", password: "citizen123" });
  const policeCookie = await login({
    email: "police01@example.com",
    policeId: "FH-POLICE-01",
    password: "police01"
  }, "police");

  // Create a missing-person case
  const missingCreated = await request("/api/cases", {
    method: "POST",
    cookie: citizenCookie,
    payload: {
      name: "Asha Rao",
      age: "24",
      gender: "Female",
      height: "162",
      weight: "54",
      build: "Slim",
      marks: "Small mole near left eyebrow",
      languages: "Kannada, English",
      photo: VALID_PNG,
      date: "2026-12-01",
      time: "17:30",
      location: "Indiranagar Metro Station, Bengaluru",
      clothing: "Red scarf and dark blue denim jacket",
      belongings: "Canvas tote bag",
      circumstances: "Was returning from office",
      relation: "Sister",
      station: "Indiranagar PS",
      complaint: "",
      policeNotes: "Prefers Kannada"
    }
  });
  assert.equal(missingCreated.response.status, 201);
  const caseId = missingCreated.result.caseId;

  // Tips cannot be submitted before police verification
  const tipBeforeVerify = await request(`/api/public/reports/${caseId}/tips`, {
    method: "POST",
    payload: {
      sightingLocation: "MG Road",
      sightingDateTime: "2026-12-02T10:00",
      description: "Unverified test tip"
    }
  });
  assert.equal(tipBeforeVerify.response.status, 404);

  // Police verifies case
  const verified = await request(`/api/cases/${caseId}/verify`, {
    method: "POST",
    cookie: policeCookie,
    payload: {}
  });
  assert.equal(verified.response.status, 200);

  // Public sighting tip works without authentication
  const tipCreated = await request(`/api/public/reports/${caseId}/tips`, {
    method: "POST",
    payload: {
      sightingLocation: "Domlur Flyover Bus Stop, Bengaluru",
      sightingDateTime: "2026-12-02T11:15",
      description: "Saw someone wearing a red scarf waiting near the eastbound bus shelter.",
      reporterName: "Helpful Commuter",
      reporterContact: "+919800001122"
    }
  });
  assert.equal(tipCreated.response.status, 201);
  assert.match(tipCreated.result.tipId, /^TIP-\d{4}-\d{3}$/);

  // Public endpoint never exposes tips or complainant contact details
  const publicCase = await request(`/api/public/reports/${caseId}`);
  assert.equal(publicCase.response.status, 200);
  assert.equal("tips" in publicCase.result.report, false);
  assert.equal("reporterPhone" in publicCase.result.report, false);

  // Citizens cannot read /api/tips or /api/police/matches or /api/audit-log
  assert.equal((await request("/api/tips", { cookie: citizenCookie })).response.status, 403);
  assert.equal((await request("/api/police/matches", { cookie: citizenCookie })).response.status, 403);
  assert.equal((await request("/api/audit-log", { cookie: citizenCookie })).response.status, 403);

  // Found-person reports in SQLite (unauthenticated blocked; police creation blocked)
  assert.equal((await request("/api/found-reports", { method: "POST", payload: {} })).response.status, 401);
  assert.equal((await request("/api/found-reports", { method: "POST", cookie: policeCookie, payload: {} })).response.status, 403);

  const matchingFound = await request("/api/found-reports", {
    method: "POST",
    cookie: citizenCookie,
    payload: {
      age: "25",
      gender: "Female",
      height: "160",
      clothing: "Red scarf and blue jacket",
      location: "Indiranagar 100ft Road, Bengaluru",
      dateTime: "2026-12-02T14:00",
      phone: "+919811112233",
      notes: "Seemed disoriented near Indiranagar Metro",
      photo: VALID_PNG
    }
  });
  assert.equal(matchingFound.response.status, 201);
  const matchingReportId = matchingFound.result.report.reportId;
  assert.match(matchingReportId, /^FND-\d{4}-\d{3}$/);

  const nonMatchingFound = await request("/api/found-reports", {
    method: "POST",
    cookie: citizenCookie,
    payload: {
      age: "72",
      gender: "Male",
      height: "175",
      clothing: "White kurta",
      location: "Dadar Station, Mumbai",
      dateTime: "2026-12-02T15:00",
      phone: "+919822223344",
      notes: "Elderly gentleman asking for directions"
    }
  });
  assert.equal(nonMatchingFound.response.status, 201);
  const nonMatchingReportId = nonMatchingFound.result.report.reportId;

  // Public found reports initially empty until police enable public summary
  assert.equal((await request("/api/public/found-reports")).result.reports.length, 0);

  // Police enables public summary on matchingFound
  const foundUpdated = await request(`/api/found-reports/${matchingReportId}/status`, {
    method: "POST",
    cookie: policeCookie,
    payload: {
      status: "Under review",
      verifiedPublic: true,
      policeRemarks: "Checking CCTV near Indiranagar."
    }
  });
  assert.equal(foundUpdated.response.status, 200);
  const publicFound = await request("/api/public/found-reports");
  assert.equal(publicFound.result.reports.length, 1);
  assert.equal(publicFound.result.reports[0].reportId, matchingReportId);
  assert.equal("reporterPhone" in publicFound.result.reports[0], false);
  assert.equal("photo" in publicFound.result.reports[0], false);

  // Candidate matching ranks matchingFound against caseId and excludes nonMatchingFound
  const matchesRes = await request("/api/police/matches", { cookie: policeCookie });
  assert.equal(matchesRes.response.status, 200);
  assert.ok(matchesRes.result.matches.some(m => m.caseId === caseId && m.reportId === matchingReportId && m.score >= 60));
  assert.equal(matchesRes.result.matches.some(m => m.caseId === caseId && m.reportId === nonMatchingReportId), false);

  // Police views full case detail including tips and candidateMatches
  const policeCaseDetail = await request(`/api/cases/${caseId}`, { cookie: policeCookie });
  assert.equal(policeCaseDetail.response.status, 200);
  assert.equal(policeCaseDetail.result.case.tips.length, 1);
  assert.equal(policeCaseDetail.result.case.tips[0].tipId, tipCreated.result.tipId);
  assert.ok(policeCaseDetail.result.case.candidateMatches.length >= 1);

  // Police updates tip status
  const tipUpdated = await request(`/api/tips/${tipCreated.result.tipId}/status`, {
    method: "POST",
    cookie: policeCookie,
    payload: { status: "Reviewed", policeNotes: "Patrol dispatched to Domlur shelter." }
  });
  assert.equal(tipUpdated.response.status, 200);
  assert.equal(tipUpdated.result.tip.status, "Reviewed");

  // Backwards transition to Report Submitted is rejected
  const backwards = await request(`/api/cases/${caseId}/status`, {
    method: "POST",
    cookie: policeCookie,
    payload: { status: "Report Submitted", remarks: "Invalid" }
  });
  assert.equal(backwards.response.status, 409);

  // Police links matchingFound to caseId and marks Person Found
  const linked = await request(`/api/found-reports/${matchingReportId}/link`, {
    method: "POST",
    cookie: policeCookie,
    payload: {
      caseId,
      remarks: "Family confirmed identity at Indiranagar station.",
      markPersonFound: true
    }
  });
  assert.equal(linked.response.status, 200);
  assert.equal(linked.result.report.status, "Matched to case");
  assert.equal(linked.result.report.matchedCaseId, caseId);

  // Public found reports no longer shows matched report; owning citizen sees Person Found update
  assert.equal((await request("/api/public/found-reports")).result.reports.length, 0);
  const citizenCaseCheck = await request(`/api/cases/${caseId}`, { cookie: citizenCookie });
  assert.equal(citizenCaseCheck.result.case.currentStatus, "Person Found");

  // Close case and verify police can still open closed case via /api/cases/:caseId and dashboard metrics reflect it
  const closed = await request(`/api/cases/${caseId}/status`, {
    method: "POST",
    cookie: policeCookie,
    payload: { status: "Case Closed", remarks: "Reunited safely and case closed." }
  });
  assert.equal(closed.response.status, 200);

  const closedDetail = await request(`/api/cases/${caseId}`, { cookie: policeCookie });
  assert.equal(closedDetail.response.status, 200);
  assert.equal(closedDetail.result.case.currentStatus, "Case Closed");

  const metricsRes = await request("/api/police/dashboard", { cookie: policeCookie });
  assert.equal(metricsRes.response.status, 200);
  assert.equal(metricsRes.result.metrics.closedCases, 1);
  assert.equal(metricsRes.result.metrics.foundReports, 1); // nonMatchingFound remains open

  // Audit log contains recorded actions
  const auditRes = await request(`/api/audit-log?q=${encodeURIComponent(caseId)}`, { cookie: policeCookie });
  assert.equal(auditRes.response.status, 200);
  const actions = auditRes.result.entries.map(entry => entry.action);
  assert.ok(actions.includes("case.created"));
  assert.ok(actions.includes("case.verified"));
  assert.ok(actions.includes("case.tip_submitted"));
  assert.ok(actions.includes("case.tip_updated"));
  assert.ok(actions.includes("found_report.matched"));
  assert.ok(actions.includes("case.status_updated"));
});

test("police can edit handling officer name/station, citizen sees it, and public stats stay accurate", async () => {
  const citizenCookie = await login({ email: "citizen@example.com", password: "citizen123" });
  const policeCookie = await login({
    email: "police01@example.com",
    policeId: "FH-POLICE-01",
    password: "police01"
  }, "police");

  const initialStats = (await request("/api/public/stats")).result.stats;

  // Create a new case
  const created = await request("/api/cases", {
    method: "POST",
    cookie: citizenCookie,
    payload: {
      name: "Kiran Verma",
      age: "31",
      gender: "Male",
      photo: VALID_PNG,
      date: "2026-12-08",
      location: "Koramangala, Bengaluru"
    }
  });
  assert.equal(created.response.status, 201);
  const caseId = created.result.caseId;

  const afterSubmitStats = (await request("/api/public/stats")).result.stats;
  assert.equal(afterSubmitStats.totalMissing, initialStats.totalMissing + 1);
  assert.equal(afterSubmitStats.awaitingVerification, initialStats.awaitingVerification + 1);

  // Verify the case
  const verified = await request(`/api/cases/${caseId}/verify`, {
    method: "POST",
    cookie: policeCookie,
    payload: {}
  });
  assert.equal(verified.response.status, 200);

  const afterVerifyStats = (await request("/api/public/stats")).result.stats;
  assert.equal(afterVerifyStats.activeMissing, initialStats.activeMissing + 1);
  assert.equal(afterVerifyStats.awaitingVerification, initialStats.awaitingVerification);

  // Citizens cannot edit handling officer
  const citizenForbidden = await request(`/api/cases/${caseId}/officer`, {
    method: "POST",
    cookie: citizenCookie,
    payload: { officerName: "Unauthorized Edit" }
  });
  assert.equal(citizenForbidden.response.status, 403);

  // Empty officer name is rejected
  const emptyOfficer = await request(`/api/cases/${caseId}/officer`, {
    method: "POST",
    cookie: policeCookie,
    payload: { officerName: "   " }
  });
  assert.equal(emptyOfficer.response.status, 400);

  // Police updates handling officer name & station
  const updatedOfficer = await request(`/api/cases/${caseId}/officer`, {
    method: "POST",
    cookie: policeCookie,
    payload: {
      officerName: "Inspector Meera Nair",
      station: "Koramangala Police Station"
    }
  });
  assert.equal(updatedOfficer.response.status, 200);
  assert.equal(updatedOfficer.result.case.assignedOfficer.name, "Inspector Meera Nair");
  assert.equal(updatedOfficer.result.case.assignedStation, "Koramangala Police Station");

  // Subsequent status update without officerName preserves custom handling officer name
  const statusUpdate = await request(`/api/cases/${caseId}/status`, {
    method: "POST",
    cookie: policeCookie,
    payload: { status: "FIR Registered", remarks: "FIR logged by Inspector Meera Nair." }
  });
  assert.equal(statusUpdate.response.status, 200);
  assert.equal(statusUpdate.result.case.assignedOfficer.name, "Inspector Meera Nair");

  // Citizen sees the edited handling officer name & station in Track My Case
  const citizenCase = await request(`/api/cases/${caseId}`, { cookie: citizenCookie });
  assert.equal(citizenCase.response.status, 200);
  assert.equal(citizenCase.result.case.assignedOfficer.name, "Inspector Meera Nair");
  assert.equal(citizenCase.result.case.assignedStation, "Koramangala Police Station");

  const notifications = await request("/api/notifications", { cookie: citizenCookie });
  assert.ok(notifications.result.notifications.some(item => item.caseId === caseId && /Inspector Meera Nair/.test(item.message)));

  // Mark Person Found & Case Closed -> resolvedCases count increases
  await request(`/api/cases/${caseId}/status`, {
    method: "POST",
    cookie: policeCookie,
    payload: { status: "Person Found", remarks: "Located safely." }
  });
  await request(`/api/cases/${caseId}/status`, {
    method: "POST",
    cookie: policeCookie,
    payload: { status: "Case Closed", remarks: "Case closed after verification." }
  });

  const finalStats = (await request("/api/public/stats")).result.stats;
  assert.equal(finalStats.resolvedCases, initialStats.resolvedCases + 1);
  assert.equal(finalStats.activeMissing, initialStats.activeMissing);

  // Closed case handling officer can still be corrected/updated by police and reflected to citizen
  const closedEdit = await request(`/api/cases/${caseId}/officer`, {
    method: "POST",
    cookie: policeCookie,
    payload: { officerName: "Inspector Vikram Rao", station: "Central Archive Desk" }
  });
  assert.equal(closedEdit.response.status, 200);
  assert.equal(closedEdit.result.case.assignedOfficer.name, "Inspector Vikram Rao");
  const citizenClosedCheck = await request(`/api/cases/${caseId}`, { cookie: citizenCookie });
  assert.equal(citizenClosedCheck.result.case.assignedOfficer.name, "Inspector Vikram Rao");
  assert.equal(citizenClosedCheck.result.case.assignedStation, "Central Archive Desk");

  // Found report handling officer can also be updated and seen by citizen
  const foundCreate = await request("/api/found-reports", {
    method: "POST",
    cookie: citizenCookie,
    payload: {
      age: "40",
      location: "BTM Layout, Bengaluru",
      dateTime: "2026-12-12T10:00",
      phone: "+919855556666"
    }
  });
  assert.equal(foundCreate.response.status, 201);
  const fndId = foundCreate.result.report.reportId;
  const foundOfficerSave = await request(`/api/found-reports/${fndId}/status`, {
    method: "POST",
    cookie: policeCookie,
    payload: { status: "Under review", officerName: "Sub-Inspector Kavya" }
  });
  assert.equal(foundOfficerSave.response.status, 200);
  assert.equal(foundOfficerSave.result.report.assignedOfficer.name, "Sub-Inspector Kavya");
  const citizenFoundList = await request("/api/found-reports", { cookie: citizenCookie });
  const matchedFound = citizenFoundList.result.reports.find(r => r.reportId === fndId);
  assert.equal(matchedFound.assignedOfficer.name, "Sub-Inspector Kavya");
});

test("citizen can reset password via simulated 6-digit OTP without current password", async () => {
  // Register a dedicated citizen for reset test
  const reg = await request("/api/citizens/register", {
    method: "POST",
    payload: {
      name: "Reset Test Citizen",
      email: "reset-citizen@example.com",
      phone: "+919844445555",
      password: "InitialPass123"
    }
  });
  assert.equal(reg.response.status, 201);
  const existingCookie = await login({ email: "reset-citizen@example.com", password: "InitialPass123" });

  // Mismatched phone is rejected
  const mismatched = await request("/api/citizens/request-password-reset", {
    method: "POST",
    payload: { email: "reset-citizen@example.com", phone: "+919800000000" }
  });
  assert.equal(mismatched.response.status, 404);

  // Request valid 6-digit demo OTP
  const otpReq = await request("/api/citizens/request-password-reset", {
    method: "POST",
    payload: { email: "reset-citizen@example.com", phone: "+919844445555" }
  });
  assert.equal(otpReq.response.status, 200);
  assert.match(otpReq.result.demoCode, /^\d{6}$/);

  // Wrong OTP code fails
  const wrongCode = otpReq.result.demoCode === "000000" ? "111111" : "000000";
  const badAttempt = await request("/api/citizens/reset-password", {
    method: "POST",
    payload: {
      email: "reset-citizen@example.com",
      phone: "+919844445555",
      code: wrongCode,
      newPassword: "UpdatedPass456"
    }
  });
  assert.equal(badAttempt.response.status, 401);

  // Valid OTP updates password without requiring currentPassword
  const resetOk = await request("/api/citizens/reset-password", {
    method: "POST",
    payload: {
      email: "reset-citizen@example.com",
      phone: "+919844445555",
      code: otpReq.result.demoCode,
      newPassword: "UpdatedPass456"
    }
  });
  assert.equal(resetOk.response.status, 200);

  // Existing session was revoked
  const oldSession = await request("/api/session", { cookie: existingCookie });
  assert.equal(oldSession.result.user, null);

  // Reusing the same OTP fails
  const reuse = await request("/api/citizens/reset-password", {
    method: "POST",
    payload: {
      email: "reset-citizen@example.com",
      phone: "+919844445555",
      code: otpReq.result.demoCode,
      newPassword: "AnotherPass789"
    }
  });
  assert.equal(reuse.response.status, 401);

  // Old password fails; new password succeeds
  const oldPassLogin = await request("/api/citizens/login", {
    method: "POST",
    payload: { email: "reset-citizen@example.com", password: "InitialPass123" }
  });
  assert.equal(oldPassLogin.response.status, 401);

  const newPassLogin = await login({ email: "reset-citizen@example.com", password: "UpdatedPass456" });
  assert.ok(newPassLogin);

  // Police password change still requires current password
  const policeWithoutCurrent = await request("/api/police/change-password", {
    method: "POST",
    payload: {
      email: "police01@example.com",
      policeId: "FH-POLICE-01",
      currentPassword: "",
      newPassword: "AttemptBypass99"
    }
  });
  assert.equal(policeWithoutCurrent.response.status, 401);
});

test("all static frontend assets are served with expected headers", async () => {
  for (const asset of ["/", "/style.css", "/case-status.css", "/js/api.js", "/js/poster.js", "/js/citizen.js", "/js/police.js", "/script.js"]) {
    const response = await fetch(`${baseUrl}${asset}`);
    assert.equal(response.status, 200, `Expected 200 for ${asset}`);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
  }
});
