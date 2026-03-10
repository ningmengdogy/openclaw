import { existsSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  estimateTokens,
  buildTaskStateContent,
  rebuildTaskState,
  assembleContextSnippet,
} from "./context-assembly";
import { initDatabase } from "./db";
import { writeProgress } from "./progress-extraction";
import { createProject } from "./project-identification";

describe("estimateTokens", () => {
  it("estimates English text", () => {
    // ~100 English chars ≈ 25 tokens
    const text = "a".repeat(100);
    expect(estimateTokens(text)).toBe(25);
  });

  it("estimates Chinese text", () => {
    // 100 CJK chars ≈ 60 tokens
    const text = "中".repeat(100);
    expect(estimateTokens(text)).toBe(60);
  });

  it("estimates mixed text", () => {
    const text = "Hello世界Test测试";
    const tokens = estimateTokens(text);
    expect(tokens).toBeGreaterThan(0);
    expect(tokens).toBeLessThan(20);
  });
});

describe("buildTaskStateContent", () => {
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

  it("generates content with no data", () => {
    const content = buildTaskStateContent(db);
    expect(content).toContain("# TASK_STATE");
    expect(content).toContain("活跃项目：0个");
    expect(content).toContain("待办：0条");
  });

  it("includes active projects", () => {
    const p = createProject(db, { name: "TestProject", firstMentionedAt: "2026-03-07" });
    writeProgress(db, {
      projectId: p.id,
      sessionId: "s1",
      workDone: "Built the database layer",
      nextActions: "Write tests",
      significance: 0.8,
    });

    const content = buildTaskStateContent(db);
    expect(content).toContain("TestProject");
    expect(content).toContain("Built the database layer");
    expect(content).toContain("Write tests");
  });

  it("includes pending next steps", () => {
    const p = createProject(db, { name: "Proj1", firstMentionedAt: "2026-03-07" });
    writeProgress(db, {
      projectId: p.id,
      sessionId: "s1",
      workDone: "Init",
      nextActions: "Deploy to staging；Run integration tests",
    });

    const content = buildTaskStateContent(db);
    expect(content).toContain("Deploy to staging");
    expect(content).toContain("Run integration tests");
  });

  it("respects token budget", () => {
    // Create many projects to exceed budget
    for (let i = 0; i < 30; i++) {
      const p = createProject(db, { name: `Project${i}`, firstMentionedAt: "2026-03-07" });
      writeProgress(db, {
        projectId: p.id,
        sessionId: "s1",
        workDone: `Did work on project ${i} with lots of detail that takes up space`,
        nextActions: `Next steps for project ${i} also quite long description`,
        significance: 0.5,
      });
    }

    const content = buildTaskStateContent(db, 500);
    const tokens = estimateTokens(content);
    // Should be within budget (500 * 0.9 = 450)
    expect(tokens).toBeLessThanOrEqual(500);
    expect(content).toContain("已省略");
  });

  it("shows completed projects", () => {
    const p = createProject(db, { name: "DoneProject", firstMentionedAt: "2026-03-07" });
    writeProgress(db, {
      projectId: p.id,
      sessionId: "s1",
      workDone: "Final release shipped",
      nextActions: "None",
    });
    db.prepare("UPDATE projects SET status = 'completed' WHERE id = ?").run(p.id);

    const content = buildTaskStateContent(db);
    expect(content).toContain("DoneProject");
    expect(content).toContain("Final release shipped");
  });
});

describe("rebuildTaskState", () => {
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

  it("writes TASK_STATE.md to disk", () => {
    const outPath = join(tmpDir, "TASK_STATE.md");
    rebuildTaskState(db, outPath);
    expect(existsSync(outPath)).toBe(true);
    const content = readFileSync(outPath, "utf-8");
    expect(content).toContain("# TASK_STATE");
  });
});

describe("assembleContextSnippet", () => {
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

  it("phase 1 returns short overview", () => {
    const p = createProject(db, { name: "Overview", firstMentionedAt: "2026-03-07" });
    writeProgress(db, { projectId: p.id, sessionId: "s1", workDone: "Work", nextActions: "Next" });

    const snippet = assembleContextSnippet(db, 1);
    expect(snippet).toContain("TASK_STATE");
    const tokens = estimateTokens(snippet);
    expect(tokens).toBeLessThanOrEqual(300);
  });

  it("phase 2 returns project detail", () => {
    const p = createProject(db, { name: "DetailProject", firstMentionedAt: "2026-03-07" });
    writeProgress(db, {
      projectId: p.id,
      sessionId: "s1",
      workDone: "Implemented caching layer",
      discovery: "Redis is faster than Memcached",
      nextActions: "Add eviction policy",
      significance: 0.9,
    });

    const snippet = assembleContextSnippet(db, 2, p.id);
    expect(snippet).toContain("DetailProject");
    expect(snippet).toContain("Implemented caching layer");
    expect(snippet).toContain("Redis is faster");
  });

  it("phase 2 returns empty for unknown project", () => {
    const snippet = assembleContextSnippet(db, 2, "proj-nonexistent");
    expect(snippet).toBe("");
  });
});
