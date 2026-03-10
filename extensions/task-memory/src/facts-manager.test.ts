import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDatabase } from "./db";
import { upsertFact, getFact, getFactsByType, searchFacts } from "./facts-manager";

describe("facts-manager", () => {
  let db: DatabaseSync;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "task-memory-test-"));
    db = initDatabase(join(tmpDir, "test.sqlite"));
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("upserts a new fact and retrieves it", () => {
    const fact = upsertFact(db, {
      factType: "decision",
      subject: "API框架",
      predicate: "选用",
      value: "Express",
      confidence: 0.9,
    });
    expect(fact.subject).toBe("API框架");
    expect(fact.value).toBe("Express");
    expect(fact.confidence).toBe(0.9);
    expect(fact.pinned).toBe(false);
  });

  it("upserts existing fact (updates value)", () => {
    upsertFact(db, {
      factType: "decision",
      subject: "API框架",
      predicate: "选用",
      value: "Express",
    });
    const updated = upsertFact(db, {
      factType: "decision",
      subject: "API框架",
      predicate: "选用",
      value: "Fastify",
      confidence: 0.95,
    });
    expect(updated.value).toBe("Fastify");
    expect(updated.confidence).toBe(0.95);
  });

  it("pinned fact stays pinned on upsert", () => {
    upsertFact(db, {
      factType: "assertion",
      subject: "生日",
      predicate: "日期",
      value: "1月1日",
      pinned: true,
    });
    const updated = upsertFact(db, {
      factType: "assertion",
      subject: "生日",
      predicate: "日期",
      value: "1月2日",
      pinned: false,
    });
    expect(updated.pinned).toBe(true);
    expect(updated.value).toBe("1月2日");
  });

  it("getFact returns null for missing", () => {
    const result = getFact(db, "nonexistent", "nope");
    expect(result).toBeNull();
  });

  it("getFactsByType filters correctly", () => {
    upsertFact(db, { factType: "date", subject: "deadline", predicate: "is", value: "2026-04-01" });
    upsertFact(db, { factType: "person", subject: "PM", predicate: "name", value: "Alice" });
    upsertFact(db, { factType: "date", subject: "launch", predicate: "is", value: "2026-05-01" });

    const dates = getFactsByType(db, "date");
    expect(dates.length).toBe(2);
    expect(dates.every((f) => f.factType === "date")).toBe(true);
  });

  it("searchFacts finds by FTS", () => {
    upsertFact(db, {
      factType: "decision",
      subject: "数据库",
      predicate: "选用",
      value: "PostgreSQL",
    });
    upsertFact(db, { factType: "decision", subject: "缓存", predicate: "选用", value: "Redis" });

    const results = searchFacts(db, "PostgreSQL");
    expect(results.length).toBe(1);
    expect(results[0].subject).toBe("数据库");
  });

  it("searchFacts finds Chinese substring (3+ chars via trigram)", () => {
    upsertFact(db, {
      factType: "assertion",
      subject: "项目截止日期",
      predicate: "是",
      value: "下周五",
    });

    const results = searchFacts(db, "截止日");
    expect(results.length).toBe(1);
  });

  it("searchFacts finds Chinese 2-char query via LIKE fallback", () => {
    upsertFact(db, {
      factType: "assertion",
      subject: "项目截止日期",
      predicate: "是",
      value: "下周五",
    });

    const results = searchFacts(db, "截止");
    expect(results.length).toBe(1);
  });
});
