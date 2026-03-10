import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const DDL = `
-- WAL mode for concurrent read/write (worker_threads safe)
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

-- ═══════════════════════════════════════════════
-- Projects
-- ═══════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS projects (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL UNIQUE,
  aliases           TEXT NOT NULL DEFAULT '[]',
  status            TEXT NOT NULL DEFAULT 'active',
  description       TEXT,
  objectives        TEXT NOT NULL DEFAULT '[]',
  owner_id          TEXT,
  workspace         TEXT,
  first_mentioned_at TEXT NOT NULL,
  last_active_at    TEXT NOT NULL,
  total_sessions    INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);
CREATE INDEX IF NOT EXISTS idx_projects_last_active ON projects(last_active_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_workspace ON projects(workspace);

-- ═══════════════════════════════════════════════
-- Project Progress (episodic memory)
-- ═══════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS project_progress (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id      TEXT NOT NULL REFERENCES projects(id),
  session_id      TEXT NOT NULL,
  work_done       TEXT NOT NULL,
  discovery       TEXT,
  blockers        TEXT,
  next_actions    TEXT,
  significance    REAL NOT NULL DEFAULT 0.5,
  key_data        TEXT,
  artifacts       TEXT,
  distilled       INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_progress_project ON project_progress(project_id);
CREATE INDEX IF NOT EXISTS idx_progress_session ON project_progress(session_id);
CREATE INDEX IF NOT EXISTS idx_progress_distilled ON project_progress(distilled);
CREATE INDEX IF NOT EXISTS idx_progress_significance ON project_progress(significance DESC);

-- ═══════════════════════════════════════════════
-- Project Wisdom (procedural memory)
-- ═══════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS project_wisdom (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id        TEXT REFERENCES projects(id),
  wisdom_type       TEXT NOT NULL,
  title             TEXT NOT NULL,
  description       TEXT NOT NULL,
  confidence        REAL NOT NULL DEFAULT 0.5,
  occurrence_count  INTEGER NOT NULL DEFAULT 1,
  source_progress_ids TEXT,
  injection_count   INTEGER NOT NULL DEFAULT 0,
  last_injected_at  TEXT,
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  last_confirmed_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(project_id, title)
);

CREATE INDEX IF NOT EXISTS idx_wisdom_project ON project_wisdom(project_id);
CREATE INDEX IF NOT EXISTS idx_wisdom_type ON project_wisdom(wisdom_type);
CREATE INDEX IF NOT EXISTS idx_wisdom_confidence ON project_wisdom(confidence DESC);

-- ═══════════════════════════════════════════════
-- Facts (semantic memory)
-- ═══════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS facts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  fact_type       TEXT NOT NULL,
  subject         TEXT NOT NULL,
  predicate       TEXT NOT NULL,
  value           TEXT NOT NULL,
  context         TEXT,
  project_id      TEXT REFERENCES projects(id),
  session_id      TEXT,
  confidence      REAL NOT NULL DEFAULT 0.8,
  pinned          INTEGER NOT NULL DEFAULT 0,
  workspace       TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(subject, predicate)
);

CREATE INDEX IF NOT EXISTS idx_facts_type ON facts(fact_type);
CREATE INDEX IF NOT EXISTS idx_facts_subject ON facts(subject);
CREATE INDEX IF NOT EXISTS idx_facts_project ON facts(project_id);
CREATE INDEX IF NOT EXISTS idx_facts_pinned ON facts(pinned);
CREATE INDEX IF NOT EXISTS idx_facts_workspace ON facts(workspace);

-- ═══════════════════════════════════════════════
-- Next Steps
-- ═══════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS next_steps (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id      TEXT REFERENCES projects(id),
  description     TEXT NOT NULL,
  priority        TEXT NOT NULL DEFAULT 'medium',
  status          TEXT NOT NULL DEFAULT 'pending',
  source_session_id TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_nextsteps_project ON next_steps(project_id);
CREATE INDEX IF NOT EXISTS idx_nextsteps_status ON next_steps(status);

-- ═══════════════════════════════════════════════
-- Context Rebirth packages
-- ═══════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS rebirth_packages (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id      TEXT NOT NULL,
  trigger_pct     INTEGER NOT NULL,
  core_conclusions  TEXT,
  task_changes      TEXT,
  fact_updates      TEXT,
  current_topic     TEXT,
  final_package     TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_rebirth_session ON rebirth_packages(session_id);

-- ═══════════════════════════════════════════════
-- FTS5 full-text search
-- ═══════════════════════════════════════════════
CREATE VIRTUAL TABLE IF NOT EXISTS project_progress_fts USING fts5(
  work_done, discovery, blockers, next_actions, key_data,
  content='project_progress', content_rowid='id',
  tokenize='trigram case_sensitive 1'
);

CREATE VIRTUAL TABLE IF NOT EXISTS project_wisdom_fts USING fts5(
  title, description,
  content='project_wisdom', content_rowid='id',
  tokenize='trigram case_sensitive 1'
);

CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(
  subject, predicate, value, context,
  content='facts', content_rowid='id',
  tokenize='trigram case_sensitive 1'
);
`;

// Triggers must be created separately (IF NOT EXISTS not supported for triggers in all SQLite versions)
const TRIGGERS = `
-- progress FTS triggers
DROP TRIGGER IF EXISTS progress_fts_insert;
CREATE TRIGGER progress_fts_insert AFTER INSERT ON project_progress BEGIN
  INSERT INTO project_progress_fts(rowid, work_done, discovery, blockers, next_actions, key_data)
  VALUES (new.id, new.work_done, new.discovery, new.blockers, new.next_actions, new.key_data);
END;

DROP TRIGGER IF EXISTS progress_fts_delete;
CREATE TRIGGER progress_fts_delete BEFORE DELETE ON project_progress BEGIN
  INSERT INTO project_progress_fts(project_progress_fts, rowid, work_done, discovery, blockers, next_actions, key_data)
  VALUES ('delete', old.id, old.work_done, old.discovery, old.blockers, old.next_actions, old.key_data);
END;

DROP TRIGGER IF EXISTS progress_fts_update;
CREATE TRIGGER progress_fts_update AFTER UPDATE ON project_progress BEGIN
  INSERT INTO project_progress_fts(project_progress_fts, rowid, work_done, discovery, blockers, next_actions, key_data)
  VALUES ('delete', old.id, old.work_done, old.discovery, old.blockers, old.next_actions, old.key_data);
  INSERT INTO project_progress_fts(rowid, work_done, discovery, blockers, next_actions, key_data)
  VALUES (new.id, new.work_done, new.discovery, new.blockers, new.next_actions, new.key_data);
END;

-- wisdom FTS triggers
DROP TRIGGER IF EXISTS wisdom_fts_insert;
CREATE TRIGGER wisdom_fts_insert AFTER INSERT ON project_wisdom BEGIN
  INSERT INTO project_wisdom_fts(rowid, title, description)
  VALUES (new.id, new.title, new.description);
END;

DROP TRIGGER IF EXISTS wisdom_fts_delete;
CREATE TRIGGER wisdom_fts_delete BEFORE DELETE ON project_wisdom BEGIN
  INSERT INTO project_wisdom_fts(project_wisdom_fts, rowid, title, description)
  VALUES ('delete', old.id, old.title, old.description);
END;

DROP TRIGGER IF EXISTS wisdom_fts_update;
CREATE TRIGGER wisdom_fts_update AFTER UPDATE ON project_wisdom BEGIN
  INSERT INTO project_wisdom_fts(project_wisdom_fts, rowid, title, description)
  VALUES ('delete', old.id, old.title, old.description);
  INSERT INTO project_wisdom_fts(rowid, title, description)
  VALUES (new.id, new.title, new.description);
END;

-- facts FTS triggers
DROP TRIGGER IF EXISTS facts_fts_insert;
CREATE TRIGGER facts_fts_insert AFTER INSERT ON facts BEGIN
  INSERT INTO facts_fts(rowid, subject, predicate, value, context)
  VALUES (new.id, new.subject, new.predicate, new.value, new.context);
END;

DROP TRIGGER IF EXISTS facts_fts_delete;
CREATE TRIGGER facts_fts_delete BEFORE DELETE ON facts BEGIN
  INSERT INTO facts_fts(facts_fts, rowid, subject, predicate, value, context)
  VALUES ('delete', old.id, old.subject, old.predicate, old.value, old.context);
END;

DROP TRIGGER IF EXISTS facts_fts_update;
CREATE TRIGGER facts_fts_update AFTER UPDATE ON facts BEGIN
  INSERT INTO facts_fts(facts_fts, rowid, subject, predicate, value, context)
  VALUES ('delete', old.id, old.subject, old.predicate, old.value, old.context);
  INSERT INTO facts_fts(rowid, subject, predicate, value, context)
  VALUES (new.id, new.subject, new.predicate, new.value, new.context);
END;
`;

// Migration: allow global wisdom (NULL project_id) in existing DBs
function migrateWisdomNullable(db: DatabaseSync): void {
  const cols = db.prepare("PRAGMA table_info(project_wisdom)").all() as any[];
  const projCol = cols.find((c: any) => c.name === "project_id");
  if (!projCol || projCol.notnull !== 1) return; // already nullable or table missing

  db.exec(`
    CREATE TABLE project_wisdom_v2 (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id        TEXT REFERENCES projects(id),
      wisdom_type       TEXT NOT NULL,
      title             TEXT NOT NULL,
      description       TEXT NOT NULL,
      confidence        REAL NOT NULL DEFAULT 0.5,
      occurrence_count  INTEGER NOT NULL DEFAULT 1,
      source_progress_ids TEXT,
      injection_count   INTEGER NOT NULL DEFAULT 0,
      last_injected_at  TEXT,
      status            TEXT NOT NULL DEFAULT 'active',
      created_at        TEXT NOT NULL DEFAULT (datetime('now')),
      last_confirmed_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(project_id, title)
    );
    INSERT INTO project_wisdom_v2 SELECT * FROM project_wisdom;
    DROP TABLE project_wisdom;
    ALTER TABLE project_wisdom_v2 RENAME TO project_wisdom;
    CREATE INDEX IF NOT EXISTS idx_wisdom_project ON project_wisdom(project_id);
    CREATE INDEX IF NOT EXISTS idx_wisdom_type ON project_wisdom(wisdom_type);
    CREATE INDEX IF NOT EXISTS idx_wisdom_confidence ON project_wisdom(confidence DESC);
  `);
}

// Migration: add workspace column to projects and facts
function migrateWorkspaceColumns(db: DatabaseSync): void {
  const projCols = db.prepare("PRAGMA table_info(projects)").all() as any[];
  if (!projCols.some((c: any) => c.name === "workspace")) {
    db.exec(`ALTER TABLE projects ADD COLUMN workspace TEXT`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_projects_workspace ON projects(workspace)`);
  }
  const factCols = db.prepare("PRAGMA table_info(facts)").all() as any[];
  if (!factCols.some((c: any) => c.name === "workspace")) {
    db.exec(`ALTER TABLE facts ADD COLUMN workspace TEXT`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_facts_workspace ON facts(workspace)`);
  }
}

export function initDatabase(dbPath: string): DatabaseSync {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(DDL);
  migrateWisdomNullable(db);
  migrateWorkspaceColumns(db);
  db.exec(TRIGGERS);
  return db;
}
