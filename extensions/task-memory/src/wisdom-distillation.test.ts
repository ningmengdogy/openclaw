import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDatabase } from "./db";
import { writeProgress } from "./progress-extraction";
import { createProject } from "./project-identification";
import { largeModelConfig } from "./test-utils";
import {
  getWisdomByProject,
  searchWisdom,
  upsertWisdom,
  distillWisdom,
  distillAllProjects,
} from "./wisdom-distillation";

describe("wisdom CRUD", () => {
  let db: DatabaseSync;
  let tmpDir: string;
  let projectId: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "task-memory-test-"));
    db = initDatabase(join(tmpDir, "test.sqlite"));
    const p = createProject(db, { name: "TestProject", firstMentionedAt: "2026-03-07" });
    projectId = p.id;
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("inserts new wisdom", () => {
    const w = upsertWisdom(db, {
      projectId,
      wisdomType: "lesson",
      title: "FTS5 trigram for Chinese",
      description: "Use trigram tokenizer for Chinese substring matching",
      confidence: 0.7,
      sourceProgressIds: [1, 2],
    });

    expect(w.id).toBeGreaterThan(0);
    expect(w.wisdomType).toBe("lesson");
    expect(w.title).toBe("FTS5 trigram for Chinese");
    expect(w.occurrenceCount).toBe(1);
    expect(w.confidence).toBe(0.7);
  });

  it("upserts existing wisdom: bumps count and merges IDs", () => {
    upsertWisdom(db, {
      projectId,
      wisdomType: "lesson",
      title: "Same Title",
      description: "First version",
      confidence: 0.5,
      sourceProgressIds: [1],
    });

    const updated = upsertWisdom(db, {
      projectId,
      wisdomType: "lesson",
      title: "Same Title",
      description: "Updated version",
      confidence: 0.8,
      sourceProgressIds: [2, 3],
    });

    expect(updated.occurrenceCount).toBe(2);
    expect(updated.confidence).toBe(0.8);
    expect(updated.description).toBe("Updated version");
    expect(updated.sourceProgressIds).toEqual([1, 2, 3]);
  });

  it("getWisdomByProject returns sorted by confidence", () => {
    upsertWisdom(db, {
      projectId,
      wisdomType: "pattern",
      title: "Low confidence",
      description: "Low",
      confidence: 0.3,
      sourceProgressIds: [],
    });
    upsertWisdom(db, {
      projectId,
      wisdomType: "insight",
      title: "High confidence",
      description: "High",
      confidence: 0.9,
      sourceProgressIds: [],
    });

    const results = getWisdomByProject(db, projectId);
    expect(results.length).toBe(2);
    expect(results[0].title).toBe("High confidence");
    expect(results[1].title).toBe("Low confidence");
  });

  it("getWisdomByProject filters active only", () => {
    upsertWisdom(db, {
      projectId,
      wisdomType: "lesson",
      title: "Active one",
      description: "active",
      confidence: 0.5,
      sourceProgressIds: [],
    });

    // Archive one
    db.prepare(
      "INSERT INTO project_wisdom (project_id, wisdom_type, title, description, status) VALUES (?, 'lesson', 'Archived', 'old', 'archived')",
    ).run(projectId);

    const active = getWisdomByProject(db, projectId, { onlyActive: true });
    expect(active.length).toBe(1);
    expect(active[0].title).toBe("Active one");

    const all = getWisdomByProject(db, projectId);
    expect(all.length).toBe(2);
  });

  it("searchWisdom via FTS (3+ chars)", () => {
    upsertWisdom(db, {
      projectId,
      wisdomType: "constraint",
      title: "SQLite WAL mode required",
      description: "Worker threads need WAL for concurrent access",
      confidence: 0.8,
      sourceProgressIds: [],
    });
    upsertWisdom(db, {
      projectId,
      wisdomType: "lesson",
      title: "Unrelated topic",
      description: "Something else entirely",
      confidence: 0.5,
      sourceProgressIds: [],
    });

    const results = searchWisdom(db, "WAL");
    expect(results.length).toBe(1);
    expect(results[0].title).toBe("SQLite WAL mode required");
  });

  it("searchWisdom via LIKE (<3 chars)", () => {
    upsertWisdom(db, {
      projectId,
      wisdomType: "insight",
      title: "DB设计原则",
      description: "数据库设计应优先考虑读性能",
      confidence: 0.6,
      sourceProgressIds: [],
    });

    const results = searchWisdom(db, "DB");
    expect(results.length).toBe(1);
    expect(results[0].title).toBe("DB设计原则");
  });
});

describe("distillWisdom (no LLM)", () => {
  let db: DatabaseSync;
  let tmpDir: string;
  let projectId: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "task-memory-test-"));
    db = initDatabase(join(tmpDir, "test.sqlite"));
    const p = createProject(db, { name: "WisdomTest", firstMentionedAt: "2026-03-07" });
    projectId = p.id;
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns empty when no undistilled progress", async () => {
    const result = await distillWisdom({
      db,
      projectId,
      projectName: "WisdomTest",
      ollamaConfig: { baseUrl: "http://127.0.0.1:99999", model: "fake", timeoutMs: 1000 },
    });

    expect(result.created).toBe(0);
    expect(result.updated).toBe(0);
    expect(result.progressIdsDistilled).toEqual([]);
  });

  it("distillAllProjects handles empty project list", async () => {
    // No active projects with undistilled progress
    const result = await distillAllProjects({
      db,
      ollamaConfig: { baseUrl: "http://127.0.0.1:99999", model: "fake", timeoutMs: 1000 },
    });

    expect(result.totalCreated).toBe(0);
    expect(result.totalUpdated).toBe(0);
  });
});

describe("distillWisdom (live 14b)", () => {
  let db: DatabaseSync;
  let tmpDir: string;
  let projectId: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "task-memory-test-"));
    db = initDatabase(join(tmpDir, "test.sqlite"));
    const p = createProject(db, { name: "任务记忆插件", firstMentionedAt: "2026-03-07" });
    projectId = p.id;
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("extracts wisdom from progress records", async () => {
    // Seed progress records with lessons learned
    writeProgress(db, {
      projectId,
      sessionId: "s1",
      workDone: "设计了FTS5搜索，默认tokenizer不支持中文子串，改用trigram",
      discovery: "trigram tokenizer需要3+字符，2字符降级到LIKE",
      nextActions: "写搜索测试",
    });
    writeProgress(db, {
      projectId,
      sessionId: "s2",
      workDone: "实现了extractJSON，先数组后对象的正则顺序会导致嵌套JSON误匹配",
      discovery: "改为按index排序，优先最外层结构",
      nextActions: "处理更多边界情况",
    });
    writeProgress(db, {
      projectId,
      sessionId: "s3",
      workDone: "接入Qwen 3.5:9b，发现是thinking model，response字段为空",
      discovery: "输出在thinking字段，需要/no_think前缀和足够的num_predict",
      nextActions: "更新ollamaGenerateJSON支持双字段提取",
    });

    const result = await distillWisdom({
      db,
      projectId,
      projectName: "任务记忆插件",
      ollamaConfig: largeModelConfig,
    });

    expect(result.progressIdsDistilled.length).toBe(3);
    // LLM should extract at least one wisdom item from these rich records
    expect(result.created).toBeGreaterThanOrEqual(1);

    // Verify wisdom is in DB
    const wisdom = getWisdomByProject(db, projectId);
    expect(wisdom.length).toBeGreaterThanOrEqual(1);
    expect(wisdom[0].title).toBeTruthy();
    expect(wisdom[0].description).toBeTruthy();

    // Verify progress is marked distilled
    const undistilled = db
      .prepare(
        "SELECT COUNT(*) as cnt FROM project_progress WHERE project_id = ? AND distilled = 0",
      )
      .get(projectId) as any;
    expect(undistilled.cnt).toBe(0);
  }, 240_000);
});
