const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

function migrateAuditLogCheckConstraint(db) {
  const auditMeta = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'").get();
  if (!auditMeta || auditMeta.sql.includes("'public'")) return;

  db.transaction(() => {
    db.exec(`
      CREATE TABLE audit_log_next (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor_type TEXT NOT NULL CHECK (actor_type IN ('citizen', 'police', 'system', 'public')),
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      INSERT INTO audit_log_next (id, actor_type, actor_id, action, entity_type, entity_id, details, created_at)
      SELECT id, actor_type, actor_id, action, entity_type, entity_id, details, created_at FROM audit_log;
      DROP TABLE audit_log;
      ALTER TABLE audit_log_next RENAME TO audit_log;
      CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC, id DESC);
    `);
  })();
}

function migrateLegacyCaseIds(db) {
  const shortIdPattern = /^FH-\d{4}-\d{3}$/;
  const legacyCases = db.prepare(
    "SELECT id, case_id, created_at FROM cases WHERE case_id NOT GLOB 'FH-????-???' ORDER BY created_at ASC, id ASC"
  ).all();
  if (!legacyCases.length) return;

  db.transaction(() => {
    const updateCaseId = db.prepare("UPDATE cases SET case_id = ? WHERE id = ?");
    const usedByYear = new Map();
    for (const row of db.prepare("SELECT case_id FROM cases").all()) {
      if (!shortIdPattern.test(row.case_id)) continue;
      const match = row.case_id.match(/^FH-(\d{4})-(\d{3})$/);
      if (!match) continue;
      const numbers = usedByYear.get(match[1]) || new Set();
      numbers.add(Number(match[2]));
      usedByYear.set(match[1], numbers);
    }

    for (const row of legacyCases) {
      const year = String(row.created_at).slice(0, 4);
      const numbers = usedByYear.get(year) || new Set();
      let number = 1;
      while (numbers.has(number)) number += 1;
      numbers.add(number);
      usedByYear.set(year, numbers);
      const newId = `FH-${year}-${String(number).padStart(3, "0")}`;
      updateCaseId.run(newId, row.id);

      db.prepare("UPDATE notifications SET message = replace(message, ?, ?) WHERE message LIKE ?")
        .run(row.case_id, newId, `%${row.case_id}%`);
      db.prepare("UPDATE audit_log SET details = replace(details, ?, ?) WHERE details LIKE ?")
        .run(row.case_id, newId, `%${row.case_id}%`);
    }
  })();
}

function openDatabase(databasePath) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new Database(databasePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8"));

  const caseColumns = db.pragma("table_info(cases)");
  if (!caseColumns.some(column => column.name === "current_remarks")) {
    db.exec("ALTER TABLE cases ADD COLUMN current_remarks TEXT NOT NULL DEFAULT ''");
  }
  if (!caseColumns.some(column => column.name === "assigned_officer_name")) {
    db.exec("ALTER TABLE cases ADD COLUMN assigned_officer_name TEXT NOT NULL DEFAULT ''");
  }
  db.exec(`
    UPDATE cases
    SET assigned_officer_name = COALESCE(
      (SELECT name FROM police_officers WHERE police_officers.id = cases.assigned_officer_id),
      ''
    )
    WHERE assigned_officer_id IS NOT NULL AND assigned_officer_name = ''
  `);

  const foundColumns = db.pragma("table_info(found_reports)");
  if (!foundColumns.some(column => column.name === "assigned_officer_name")) {
    db.exec("ALTER TABLE found_reports ADD COLUMN assigned_officer_name TEXT NOT NULL DEFAULT ''");
  }
  db.exec(`
    UPDATE found_reports
    SET assigned_officer_name = COALESCE(
      (SELECT name FROM police_officers WHERE police_officers.id = found_reports.assigned_officer_id),
      ''
    )
    WHERE assigned_officer_id IS NOT NULL AND assigned_officer_name = ''
  `);

  migrateAuditLogCheckConstraint(db);
  migrateLegacyCaseIds(db);
  return db;
}

module.exports = { openDatabase };
