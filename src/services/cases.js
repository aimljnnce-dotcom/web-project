const crypto = require("node:crypto");
const { httpError } = require("../utils/http");
const { nextSequentialCode } = require("../utils/codes");
const { boundedInteger, text, validDate, validateGender, validatePhoto } = require("../utils/validation");
const { writeAudit } = require("./audit");

const CASE_STATUSES = [
  "Report Submitted",
  "Under Verification",
  "FIR Registered",
  "Investigation Started",
  "Person Found",
  "Case Closed"
];

const ALLOWED_TRANSITIONS = {
  "Under Verification": ["Under Verification", "FIR Registered", "Investigation Started", "Person Found"],
  "FIR Registered": ["FIR Registered", "Investigation Started", "Person Found"],
  "Investigation Started": ["Investigation Started", "Person Found"],
  "Person Found": ["Person Found", "Investigation Started", "Case Closed"],
  "Case Closed": []
};

const CASE_SELECT = `
  SELECT cases.id AS internal_id, cases.case_id, cases.missing_person_id,
    cases.citizen_id, cases.assigned_officer_id, cases.assigned_officer_name, cases.assigned_station,
    cases.current_status, cases.current_remarks, cases.verified, cases.created_at, cases.updated_at,
    missing_persons.name, missing_persons.age, missing_persons.gender,
    missing_persons.height, missing_persons.weight, missing_persons.build,
    missing_persons.identification_marks, missing_persons.languages, missing_persons.photo,
    missing_persons.last_seen_date, missing_persons.last_seen_time, missing_persons.location,
    missing_persons.clothing, missing_persons.belongings, missing_persons.circumstances,
    missing_persons.reporter_name, missing_persons.reporter_relation,
    missing_persons.reporter_phone, missing_persons.reporter_email,
    missing_persons.police_station_contacted, missing_persons.complaint_reference,
    missing_persons.police_notes, citizens.name AS citizen_name,
    police_officers.name AS assigned_officer_name_join,
    police_officers.police_id AS assigned_police_id
  FROM cases
  JOIN missing_persons ON missing_persons.id = cases.missing_person_id
  JOIN citizens ON citizens.id = cases.citizen_id
  LEFT JOIN police_officers ON police_officers.id = cases.assigned_officer_id
`;

function writeHistory(db, options) {
  db.prepare(`
    INSERT INTO case_status_history
      (case_id, status, remarks, actor_type, actor_id, officer_id, citizen_id,
       officer_name, officer_police_id, police_station, created_at)
    VALUES
      (@caseId, @status, @remarks, @actorType, @actorId, @officerId, @citizenId,
       @officerName, @officerPoliceId, @policeStation, @createdAt)
  `).run(options);
}

function writeNotification(db, citizenId, caseId, status, message, timestamp) {
  db.prepare(`
    INSERT INTO notifications (citizen_id, case_id, message, status, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(citizenId, caseId, message, status, timestamp);
}

function caseHistory(db, internalId) {
  return db.prepare(`
    SELECT history.status, history.remarks, history.actor_type, history.created_at,
      history.officer_name, history.officer_police_id, history.police_station,
      citizens.name AS citizen_name
    FROM case_status_history AS history
    LEFT JOIN citizens ON citizens.id = history.citizen_id
    WHERE history.case_id = ?
    ORDER BY history.created_at ASC, history.id ASC
  `).all(internalId).map(entry => ({
    status: entry.status,
    remarks: entry.remarks,
    actorType: entry.actor_type,
    actorName: entry.actor_type === "police" ? entry.officer_name : (entry.citizen_name || "Citizen"),
    policeId: entry.officer_police_id,
    policeStation: entry.police_station,
    createdAt: entry.created_at
  }));
}

function allowedNextStatuses(currentStatus, verified) {
  if (!verified) return [];
  return ALLOWED_TRANSITIONS[currentStatus] || [];
}

function serializeCase(db, row, role) {
  const fullHistory = caseHistory(db, row.internal_id);
  const resolvedOfficerName = row.assigned_officer_name || row.assigned_officer_name_join || "";
  const result = {
    caseId: row.case_id,
    missingPersonId: row.missing_person_id,
    citizenId: row.citizen_id,
    personName: row.name,
    age: row.age,
    gender: row.gender,
    height: row.height,
    weight: row.weight,
    build: row.build,
    identificationMarks: row.identification_marks,
    languages: row.languages,
    photo: row.photo,
    lastSeenDate: row.last_seen_date,
    lastSeenTime: row.last_seen_time,
    location: row.location,
    clothing: row.clothing,
    belongings: row.belongings,
    circumstances: row.circumstances,
    reporterName: row.reporter_name,
    reporterRelation: row.reporter_relation,
    currentStatus: row.current_status,
    currentRemarks: row.current_remarks,
    verified: Boolean(row.verified),
    assignedStation: row.assigned_station,
    assignedOfficer: (resolvedOfficerName || row.assigned_officer_id) ? {
      name: resolvedOfficerName || "Assigned Officer",
      policeId: row.assigned_police_id || ""
    } : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    history: fullHistory
  };

  if (role === "police") {
    result.citizenName = row.citizen_name;
    result.reporterPhone = row.reporter_phone;
    result.reporterEmail = row.reporter_email;
    result.policeStationContacted = row.police_station_contacted;
    result.complaintReference = row.complaint_reference;
    result.policeNotes = row.police_notes;
    result.allowedTransitions = allowedNextStatuses(row.current_status, Boolean(row.verified));
  }
  return result;
}

function serializePublicCase(row) {
  return {
    caseId: row.case_id,
    personName: row.name,
    age: row.age,
    gender: row.gender,
    height: row.height,
    build: row.build,
    identificationMarks: row.identification_marks,
    languages: row.languages,
    photo: row.photo,
    lastSeenDate: row.last_seen_date,
    lastSeenTime: row.last_seen_time,
    location: row.location,
    clothing: row.clothing,
    assignedStation: row.assigned_station,
    currentStatus: row.current_status,
    verified: true,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function getCaseRow(db, caseId) {
  return db.prepare(`${CASE_SELECT} WHERE cases.case_id = ?`).get(caseId);
}

function createMissingCase(db, citizen, body) {
  const name = text(body.name, "Person's name", 100, true);
  const age = boundedInteger(body.age, "Age", 0, 120, true);
  const height = boundedInteger(body.height, "Height", 30, 250);
  const weight = boundedInteger(body.weight, "Weight", 1, 300);
  const gender = validateGender(body.gender);
  const lastSeenDate = text(body.date, "Last-seen date", 10, true);
  if (!validDate(lastSeenDate)) throw httpError(400, "Enter a valid last-seen date.");
  const lastSeenTime = text(body.time, "Last-seen time", 5);
  if (lastSeenTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(lastSeenTime)) {
    throw httpError(400, "Enter a valid last-seen time.");
  }
  const location = text(body.location, "Last-seen location", 250, true);
  const reporterRelation = text(body.relation, "Relationship", 80);
  const policeStation = text(body.station, "Police station", 120);
  const complaintReference = text(body.complaint, "Complaint reference", 100);
  const policeNotes = text(body.policeNotes, "Police notes", 2000);
  const image = validatePhoto(body.photo, { required: true });

  const id = crypto.randomUUID();
  const caseId = nextSequentialCode(db, "cases", "case_id", "FH");
  const now = new Date().toISOString();
  const status = "Report Submitted";

  const create = db.transaction(() => {
    db.prepare(`
      INSERT INTO missing_persons
        (id, citizen_id, name, age, gender, height, weight, build, identification_marks,
         languages, photo, last_seen_date, last_seen_time, location, clothing, belongings,
         circumstances, reporter_name, reporter_relation, reporter_phone, reporter_email,
         police_station_contacted, complaint_reference, police_notes, created_at)
      VALUES
        (@id, @citizenId, @name, @age, @gender, @height, @weight, @build, @marks,
         @languages, @photo, @date, @time, @location, @clothing, @belongings,
         @circumstances, @reporterName, @relation, @reporterPhone, @reporterEmail,
         @station, @complaint, @policeNotes, @createdAt)
    `).run({
      id,
      citizenId: citizen.id,
      name,
      age,
      gender,
      height,
      weight,
      build: text(body.build, "Build", 120),
      marks: text(body.marks, "Identification marks", 250),
      languages: text(body.languages, "Languages", 150),
      photo: image,
      date: lastSeenDate,
      time: lastSeenTime,
      location,
      clothing: text(body.clothing, "Clothing", 250),
      belongings: text(body.belongings, "Belongings", 250),
      circumstances: text(body.circumstances, "Circumstances", 2000),
      reporterName: citizen.name,
      relation: reporterRelation,
      reporterPhone: citizen.phone,
      reporterEmail: citizen.email,
      station: policeStation,
      complaint: complaintReference,
      policeNotes,
      createdAt: now
    });

    const caseInternalId = crypto.randomUUID();
    db.prepare(`
      INSERT INTO cases
        (id, case_id, missing_person_id, citizen_id, current_status, current_remarks, verified, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'Report submitted and awaiting police verification.', 0, ?, ?)
    `).run(caseInternalId, caseId, id, citizen.id, status, now, now);

    writeHistory(db, {
      caseId: caseInternalId,
      status,
      remarks: "Report submitted and awaiting police verification.",
      actorType: "citizen",
      actorId: citizen.id,
      officerId: null,
      citizenId: citizen.id,
      officerName: "",
      officerPoliceId: "",
      policeStation: "",
      createdAt: now
    });
    writeNotification(db, citizen.id, caseInternalId, status, `Case ${caseId} was submitted and is awaiting police verification.`, now);
    writeAudit(db, "citizen", citizen.id, "case.created", "case", caseInternalId, { caseId, personName: name }, now);
  });

  try {
    create();
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
      throw httpError(401, "Your account could not be verified. Please sign in again.");
    }
    throw error;
  }
  return { caseId };
}

function findCases(db, user, query) {
  const where = [];
  const values = [];
  if (user.role === "citizen") {
    where.push("cases.citizen_id = ?");
    values.push(user.id);
    if (query.caseId) {
      where.push("cases.case_id = ?");
      values.push(query.caseId);
    }
  } else if (query.search) {
    where.push("(instr(lower(cases.case_id), lower(?)) > 0 OR instr(lower(missing_persons.name), lower(?)) > 0 OR instr(lower(missing_persons.location), lower(?)) > 0)");
    values.push(query.search, query.search, query.search);
  }
  if (user.role === "police") {
    if (query.status) {
      where.push("cases.current_status = ?");
      values.push(query.status);
    } else if (!query.includeClosed) {
      where.push("cases.current_status != 'Case Closed'");
    }
  }
  const sql = `${CASE_SELECT}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY cases.updated_at DESC`;
  return db.prepare(sql).all(...values).map(row => serializeCase(db, row, user.role));
}

function getCaseById(db, user, caseId) {
  const row = getCaseRow(db, caseId);
  if (!row) return null;
  if (user.role === "citizen" && row.citizen_id !== user.id) return null;
  return serializeCase(db, row, user.role);
}

function listPublicCases(db) {
  return db.prepare(`
    ${CASE_SELECT}
    WHERE cases.verified = 1 AND cases.current_status NOT IN ('Person Found', 'Case Closed')
    ORDER BY cases.updated_at DESC
  `).all().map(serializePublicCase);
}

function getPublicCaseById(db, caseId) {
  const row = db.prepare(`
    ${CASE_SELECT}
    WHERE cases.case_id = ? AND cases.verified = 1 AND cases.current_status NOT IN ('Person Found', 'Case Closed')
  `).get(caseId);
  return row ? serializePublicCase(row) : null;
}

function notifyStatusChange(db, row, status, remarks, officer, timestamp) {
  const message = remarks
    ? `Case ${row.case_id} status changed to ${status}. Police update: ${remarks}`
    : `Case ${row.case_id} status changed to ${status}.`;
  writeNotification(db, row.citizen_id, row.internal_id, status, message, timestamp);
  writeHistory(db, {
    caseId: row.internal_id,
    status,
    remarks,
    actorType: "police",
    actorId: officer.id,
    officerId: officer.id,
    citizenId: null,
    officerName: officer.name,
    officerPoliceId: officer.policeId,
    policeStation: officer.station,
    createdAt: timestamp
  });
  writeAudit(db, "police", officer.id, "case.status_updated", "case", row.internal_id, {
    caseId: row.case_id,
    status,
    remarks
  }, timestamp);
}

function verifyCase(db, caseId, officer, body = {}) {
  const existing = getCaseRow(db, caseId);
  if (!existing) throw httpError(404, "Case not found.");
  if (existing.verified) throw httpError(409, "This case has already been verified.");
  const officerName = text(body.officerName, "Handling officer name", 100) || existing.assigned_officer_name || officer.name;
  const station = text(body.station, "Assigned station", 120) || existing.assigned_station || officer.station;
  const assignedOfficerId = existing.assigned_officer_id || officer.id;
  const timestamp = new Date().toISOString();

  db.transaction(() => {
    db.prepare(`
      UPDATE cases
      SET verified = 1, current_status = 'Under Verification',
        current_remarks = 'Report verified and assigned for investigation.',
        assigned_officer_id = ?, assigned_officer_name = ?, assigned_station = ?, updated_at = ?
      WHERE id = ?
    `).run(assignedOfficerId, officerName, station, timestamp, existing.internal_id);
    const row = getCaseRow(db, caseId);
    notifyStatusChange(db, row, "Under Verification", "Report verified and assigned for investigation.", {
      ...officer,
      name: officerName,
      station
    }, timestamp);
    writeAudit(db, "police", officer.id, "case.verified", "case", existing.internal_id, {
      caseId: existing.case_id,
      officerName,
      station
    }, timestamp);
  })();

  return serializeCase(db, getCaseRow(db, caseId), "police");
}

function updateCaseOfficer(db, caseId, officer, body) {
  const officerName = text(body.officerName, "Handling officer name", 100, true);
  const stationInput = text(body.station, "Assigned station", 120);
  const existing = getCaseRow(db, caseId);
  if (!existing) throw httpError(404, "Case not found.");

  const resolvedStation = stationInput || existing.assigned_station || officer.station;
  const resolvedOfficerId = existing.assigned_officer_id || officer.id;
  const timestamp = new Date().toISOString();

  db.transaction(() => {
    db.prepare(`
      UPDATE cases
      SET assigned_officer_id = ?, assigned_officer_name = ?, assigned_station = ?, updated_at = ?
      WHERE id = ?
    `).run(resolvedOfficerId, officerName, resolvedStation, timestamp, existing.internal_id);

    writeAudit(db, "police", officer.id, "case.officer_updated", "case", existing.internal_id, {
      caseId: existing.case_id,
      officerName,
      station: resolvedStation
    }, timestamp);

    const stationSuffix = resolvedStation ? ` (${resolvedStation})` : "";
    writeNotification(
      db,
      existing.citizen_id,
      existing.internal_id,
      existing.current_status,
      `Case ${existing.case_id} handling officer updated to ${officerName}${stationSuffix}.`,
      timestamp
    );
  })();

  return serializeCase(db, getCaseRow(db, caseId), "police");
}

function applyCaseStatusTransition(db, existing, officer, status, remarks, timestamp, options = {}) {
  if (!CASE_STATUSES.includes(status)) throw httpError(400, "Choose a valid case status.");
  if (!existing.verified) throw httpError(409, "Verify the report before updating its case status.");
  if (existing.current_status === "Case Closed") throw httpError(409, "This case is already closed.");
  if (status === "Case Closed" && existing.current_status !== "Person Found") {
    throw httpError(409, "Mark the person as found and review the case before closing it.");
  }
  if (status === "Case Closed" && !remarks) {
    throw httpError(400, "Enter the police closure remarks before closing this case.");
  }
  const allowed = allowedNextStatuses(existing.current_status, Boolean(existing.verified));
  if (!allowed.includes(status)) {
    throw httpError(409, `Cannot change case status from "${existing.current_status}" to "${status}".`);
  }

  const customOfficerName = text(options.officerName, "Handling officer name", 100);
  const customStation = text(options.station, "Assigned station", 120);
  const resolvedOfficerName = customOfficerName || existing.assigned_officer_name || officer.name;
  const resolvedStation = customStation || existing.assigned_station || officer.station;
  const resolvedOfficerId = existing.assigned_officer_id || officer.id;

  db.prepare(`
    UPDATE cases
    SET current_status = ?, current_remarks = ?, assigned_officer_id = ?, assigned_officer_name = ?, assigned_station = ?, updated_at = ?
    WHERE id = ?
  `).run(status, remarks, resolvedOfficerId, resolvedOfficerName, resolvedStation, timestamp, existing.internal_id);
  const row = getCaseRow(db, existing.case_id);
  notifyStatusChange(db, row, status, remarks, {
    ...officer,
    name: resolvedOfficerName,
    station: resolvedStation
  }, timestamp);
  return row;
}

function updateCaseStatus(db, caseId, officer, body) {
  const status = text(body.status, "Status", 40, true);
  if (!CASE_STATUSES.includes(status)) throw httpError(400, "Choose a valid case status.");
  const remarks = text(body.remarks, "Investigation remarks", 2000);
  const officerName = text(body.officerName, "Handling officer name", 100);
  const station = text(body.station, "Assigned station", 120);
  const existing = getCaseRow(db, caseId);
  if (!existing) throw httpError(404, "Case not found.");
  const timestamp = new Date().toISOString();

  db.transaction(() => {
    applyCaseStatusTransition(db, existing, officer, status, remarks, timestamp, { officerName, station });
  })();

  return serializeCase(db, getCaseRow(db, caseId), "police");
}

function getPoliceMetrics(db) {
  const caseStats = db.prepare(`
    SELECT
      SUM(CASE WHEN verified = 0 THEN 1 ELSE 0 END) AS awaiting_verification,
      SUM(CASE WHEN verified = 1 AND current_status != 'Case Closed' THEN 1 ELSE 0 END) AS active_cases,
      SUM(CASE WHEN current_status = 'Person Found' THEN 1 ELSE 0 END) AS person_found,
      SUM(CASE WHEN current_status = 'Case Closed' THEN 1 ELSE 0 END) AS closed_cases
    FROM cases
  `).get();
  const foundStats = db.prepare(`
    SELECT COUNT(*) AS open_found
    FROM found_reports
    WHERE status NOT IN ('Matched to case', 'Resolved')
  `).get();
  const tipStats = db.prepare(`
    SELECT COUNT(*) AS new_tips
    FROM case_tips
    WHERE status IN ('New', 'Follow-up Required')
  `).get();

  return {
    awaitingVerification: Number(caseStats?.awaiting_verification || 0),
    activeCases: Number(caseStats?.active_cases || 0),
    personFound: Number(caseStats?.person_found || 0),
    closedCases: Number(caseStats?.closed_cases || 0),
    foundReports: Number(foundStats?.open_found || 0),
    openTips: Number(tipStats?.new_tips || 0)
  };
}

module.exports = {
  ALLOWED_TRANSITIONS,
  CASE_STATUSES,
  allowedNextStatuses,
  applyCaseStatusTransition,
  createMissingCase,
  findCases,
  getCaseById,
  getCaseRow,
  getPoliceMetrics,
  getPublicCaseById,
  listPublicCases,
  serializeCase,
  updateCaseOfficer,
  updateCaseStatus,
  verifyCase
};
