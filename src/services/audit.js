function writeAudit(db, actorType, actorId, action, entityType, entityId, details, timestamp = new Date().toISOString()) {
  db.prepare(`
    INSERT INTO audit_log (actor_type, actor_id, action, entity_type, entity_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(actorType, actorId, action, entityType, entityId, JSON.stringify(details || {}), timestamp);
}

function safeParseJson(value) {
  try {
    return JSON.parse(value || "{}");
  } catch {
    return {};
  }
}

function listAuditLogs(db, { action = "", search = "", limit = 100 } = {}) {
  const where = [];
  const values = [];
  if (action) {
    where.push("audit.action = ?");
    values.push(action);
  }
  if (search) {
    where.push("(instr(lower(audit.action), lower(?)) > 0 OR instr(lower(audit.details), lower(?)) > 0 OR instr(lower(audit.entity_type), lower(?)) > 0 OR instr(lower(COALESCE(officers.police_id, citizens.email, audit.actor_id)), lower(?)) > 0)");
    values.push(search, search, search, search);
  }
  const cappedLimit = Math.max(1, Math.min(200, Number(limit) || 100));
  values.push(cappedLimit);

  return db.prepare(`
    SELECT audit.id, audit.actor_type, audit.actor_id, audit.action, audit.entity_type,
      audit.entity_id, audit.details, audit.created_at,
      officers.name AS officer_name, officers.police_id AS officer_police_id,
      citizens.name AS citizen_name, citizens.email AS citizen_email
    FROM audit_log AS audit
    LEFT JOIN police_officers AS officers ON audit.actor_type = 'police' AND officers.id = audit.actor_id
    LEFT JOIN citizens AS citizens ON audit.actor_type = 'citizen' AND citizens.id = audit.actor_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY audit.created_at DESC, audit.id DESC
    LIMIT ?
  `).all(...values).map(row => ({
    id: row.id,
    actorType: row.actor_type,
    actorId: row.actor_id,
    actorLabel: row.actor_type === "police"
      ? `${row.officer_name || "Police"} (${row.officer_police_id || row.actor_id})`
      : row.actor_type === "citizen"
        ? `${row.citizen_name || "Citizen"} (${row.citizen_email || row.actor_id})`
        : row.actor_type === "public"
          ? `Public visitor (${row.actor_id})`
          : `System (${row.actor_id})`,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    details: safeParseJson(row.details),
    createdAt: row.created_at
  }));
}

module.exports = {
  listAuditLogs,
  writeAudit
};
