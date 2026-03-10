import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  triggerDistillation,
  getSessionPackages,
  executeRebirth,
  ContextMonitor,
} from "./context-rebirth";
import { initDatabase } from "./db";
import { largeModelConfig, smallModelConfig } from "./test-utils";

const testProjects = [
  { id: "proj-1", name: "任务记忆插件", aliases: ["task-memory"], status: "active" },
];

describe("triggerDistillation (in-process, live 14b)", () => {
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

  it("runs 30% distillation and stores package", async () => {
    const pkgId = await triggerDistillation({
      db,
      sessionId: "sess-rebirth-1",
      triggerPct: 30,
      conversationSegment: `\
用户：开始设计数据库表结构
助手：好，我建了projects、progress、facts三张表`,
      existingProjects: testProjects,
      ollamaConfig: largeModelConfig,
    });

    expect(pkgId).toBeGreaterThan(0);

    const packages = getSessionPackages(db, "sess-rebirth-1");
    expect(packages.length).toBe(1);
    expect(packages[0].trigger_pct).toBe(30);
    expect(packages[0].core_conclusions).toBeTruthy();
  }, 240_000);
});

describe("executeRebirth (live 9b merge)", () => {
  let db: DatabaseSync;
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "task-memory-test-"));
    dbPath = join(tmpDir, "test.sqlite");
    db = initDatabase(dbPath);
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("merges packages and rebuilds TASK_STATE.md", async () => {
    // Simulate three distillation passes by inserting packages directly
    db.prepare(`
      INSERT INTO rebirth_packages (session_id, trigger_pct, core_conclusions, task_changes, fact_updates, current_topic)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run("sess-rb", 30, "设计了数据库三张表", "[]", "[]", "数据库设计");

    db.prepare(`
      INSERT INTO rebirth_packages (session_id, trigger_pct, core_conclusions, task_changes, fact_updates, current_topic)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run("sess-rb", 60, "实现了CRUD和FTS搜索", "[]", "[]", "CRUD实现");

    db.prepare(`
      INSERT INTO rebirth_packages (session_id, trigger_pct, core_conclusions, task_changes, fact_updates, current_topic)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run("sess-rb", 90, "集成了Ollama本地模型", "[]", "[]", "模型集成");

    const taskStatePath = join(tmpDir, "TASK_STATE.md");

    const result = await executeRebirth({
      db,
      sessionId: "sess-rb",
      taskStatePath,
      mergeModelConfig: smallModelConfig,
    });

    expect(result.handoverContext).toBeTruthy();
    expect(result.handoverContext.length).toBeGreaterThan(0);
    expect(result.taskStateUpdated).toBe(true);
    expect(existsSync(taskStatePath)).toBe(true);
  }, 180_000);

  it("returns empty for session with no packages", async () => {
    const result = await executeRebirth({
      db,
      sessionId: "nonexistent",
      taskStatePath: join(tmpDir, "TASK_STATE.md"),
      mergeModelConfig: smallModelConfig,
    });

    expect(result.handoverContext).toBe("");
    expect(result.taskStateUpdated).toBe(false);
  });

  it("falls back to concatenation when 9b merge fails", async () => {
    db.prepare(`
      INSERT INTO rebirth_packages (session_id, trigger_pct, core_conclusions, task_changes, fact_updates, current_topic)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run("sess-fallback", 30, "结论A", "[]", "[]", "话题A");
    db.prepare(`
      INSERT INTO rebirth_packages (session_id, trigger_pct, core_conclusions, task_changes, fact_updates, current_topic)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run("sess-fallback", 60, "结论B", "[]", "[]", "话题B");

    const result = await executeRebirth({
      db,
      sessionId: "sess-fallback",
      taskStatePath: join(tmpDir, "TASK_STATE.md"),
      mergeModelConfig: { ...smallModelConfig, baseUrl: "http://127.0.0.1:99999" },
    });

    expect(result.handoverContext).toContain("结论A");
    expect(result.handoverContext).toContain("结论B");
    expect(result.taskStateUpdated).toBe(true);
  });
});

describe("ContextMonitor", () => {
  it("tracks triggered percentages", () => {
    const monitor = new ContextMonitor(
      "sess-1",
      "/tmp/fake.sqlite",
      largeModelConfig,
      testProjects,
    );

    expect(monitor.triggeredPcts.size).toBe(0);
  });

  it("does not trigger below 30%", async () => {
    const monitor = new ContextMonitor(
      "sess-1",
      "/tmp/fake.sqlite",
      largeModelConfig,
      testProjects,
    );

    const triggered = await monitor.checkAndTrigger({
      contextTokensUsed: 2000,
      contextWindow: 10000,
      getConversationSegment: () => "",
    });

    expect(triggered).toBe(false);
  });

  it("only monitors 30% and 60% (not 90%)", async () => {
    const monitor = new ContextMonitor(
      "sess-1",
      "/tmp/fake.sqlite",
      // Use unreachable URL so distillation fails fast (we only check threshold logic)
      { ...largeModelConfig, baseUrl: "http://127.0.0.1:99999", timeoutMs: 1000 },
      testProjects,
    );

    // At 95% usage — should only trigger 60% (highest non-90 threshold)
    const triggered = await monitor.checkAndTrigger({
      contextTokensUsed: 9500,
      contextWindow: 10000,
      getConversationSegment: () => "test segment",
    });

    // Should have triggered (60% was crossed)
    expect(triggered).toBe(true);
    // 30 was also crossed but 60 takes priority; 90 should NOT be in the set
    expect(monitor.triggeredPcts.has(60)).toBe(true);
    expect(monitor.triggeredPcts.has(90)).toBe(false);
  });

  it("exposes lastSummary after distillation", () => {
    const monitor = new ContextMonitor(
      "sess-1",
      "/tmp/fake.sqlite",
      largeModelConfig,
      testProjects,
    );

    expect(monitor.lastSummary).toBeUndefined();
  });
});
