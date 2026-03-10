import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDatabase } from "./db";

describe("db initialization", () => {
  let dbPath: string;
  let tmpDir: string;
  let db: DatabaseSync;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "task-memory-test-"));
    dbPath = join(tmpDir, "test.sqlite");
    db = initDatabase(dbPath);
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("creates all tables", () => {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as Array<{ name: string }>;
    const names = tables.map((t) => t.name);
    expect(names).toContain("projects");
    expect(names).toContain("project_progress");
    expect(names).toContain("project_wisdom");
    expect(names).toContain("facts");
    expect(names).toContain("next_steps");
    expect(names).toContain("rebirth_packages");
  });

  it("enables WAL mode", () => {
    const result = db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
    expect(result.journal_mode).toBe("wal");
  });

  it("sets busy_timeout", () => {
    const result = db.prepare("PRAGMA busy_timeout").get() as { timeout: number };
    expect(result.timeout).toBe(5000);
  });

  it("creates FTS tables", () => {
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%_fts%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    const names = tables.map((t) => t.name);
    expect(names).toContain("project_progress_fts");
    expect(names).toContain("project_wisdom_fts");
    expect(names).toContain("facts_fts");
  });

  it("inserts a project", () => {
    db.prepare(`
      INSERT INTO projects (id, name, first_mentioned_at, last_active_at)
      VALUES ('proj-001', 'Test Project', datetime('now'), datetime('now'))
    `).run();
    const row = db.prepare("SELECT * FROM projects WHERE id = 'proj-001'").get() as any;
    expect(row.name).toBe("Test Project");
    expect(row.status).toBe("active");
  });

  it("inserts progress and syncs FTS", () => {
    db.prepare(`
      INSERT INTO projects (id, name, first_mentioned_at, last_active_at)
      VALUES ('proj-001', 'Test', datetime('now'), datetime('now'))
    `).run();
    db.prepare(`
      INSERT INTO project_progress (project_id, session_id, work_done, next_actions, significance)
      VALUES ('proj-001', 'sess-1', 'Implemented login flow', 'Add tests', 0.8)
    `).run();

    // FTS search
    const results = db
      .prepare("SELECT rowid FROM project_progress_fts WHERE project_progress_fts MATCH 'login'")
      .all();
    expect(results.length).toBe(1);
  });

  it("updates progress and syncs FTS", () => {
    db.prepare(`
      INSERT INTO projects (id, name, first_mentioned_at, last_active_at)
      VALUES ('proj-001', 'Test', datetime('now'), datetime('now'))
    `).run();
    db.prepare(`
      INSERT INTO project_progress (project_id, session_id, work_done, next_actions, significance)
      VALUES ('proj-001', 'sess-1', 'Old work', 'Old next', 0.5)
    `).run();

    // Update work_done and next_actions together
    db.prepare(
      "UPDATE project_progress SET work_done = 'Refactored auth module', next_actions = 'Deploy' WHERE id = 1",
    ).run();

    // Old unique term gone (next_actions was also updated so 'Old' is fully removed)
    const oldResults = db
      .prepare("SELECT rowid FROM project_progress_fts WHERE project_progress_fts MATCH 'Old'")
      .all();
    expect(oldResults.length).toBe(0);

    // New term found
    const newResults = db
      .prepare(
        "SELECT rowid FROM project_progress_fts WHERE project_progress_fts MATCH 'Refactored'",
      )
      .all();
    expect(newResults.length).toBe(1);
  });

  it("inserts and upserts facts with FTS sync", () => {
    db.prepare(`
      INSERT INTO facts (fact_type, subject, predicate, value, confidence)
      VALUES ('decision', 'API框架', '选用', 'Express', 0.9)
    `).run();

    // FTS search
    let results = db.prepare("SELECT rowid FROM facts_fts WHERE facts_fts MATCH 'Express'").all();
    expect(results.length).toBe(1);

    // Upsert (update value)
    db.prepare(`
      INSERT INTO facts (fact_type, subject, predicate, value, confidence)
      VALUES ('decision', 'API框架', '选用', 'Fastify', 0.95)
      ON CONFLICT(subject, predicate) DO UPDATE SET
        value = excluded.value,
        confidence = excluded.confidence,
        updated_at = datetime('now')
    `).run();

    // Old value gone from FTS
    results = db.prepare("SELECT rowid FROM facts_fts WHERE facts_fts MATCH 'Express'").all();
    expect(results.length).toBe(0);

    // New value in FTS
    results = db.prepare("SELECT rowid FROM facts_fts WHERE facts_fts MATCH 'Fastify'").all();
    expect(results.length).toBe(1);
  });

  it("enforces facts UNIQUE(subject, predicate)", () => {
    db.prepare(`
      INSERT INTO facts (fact_type, subject, predicate, value)
      VALUES ('assertion', 'sky', 'color', 'blue')
    `).run();

    // Duplicate without ON CONFLICT should fail
    expect(() => {
      db.prepare(`
        INSERT INTO facts (fact_type, subject, predicate, value)
        VALUES ('assertion', 'sky', 'color', 'red')
      `).run();
    }).toThrow();
  });

  it("is idempotent (can init twice)", () => {
    // Second init on same path should not throw
    const db2 = initDatabase(dbPath);
    const tables = db2
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = 'projects'")
      .all();
    expect(tables.length).toBe(1);
    db2.close();
  });
});
