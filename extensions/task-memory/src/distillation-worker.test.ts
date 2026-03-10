import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDatabase } from "./db";
import { runDistillation, distillAndStore } from "./distillation-worker";
import { largeModelConfig } from "./test-utils";

describe("runDistillation (live 14b)", () => {
  it("extracts structured data from first pass (30%)", async () => {
    const result = await runDistillation({
      ollamaConfig: largeModelConfig,
      triggerPct: 30,
      conversationSegment: `\
用户：我们开始做任务记忆插件。数据库用SQLite，用FTS5做全文检索。
助手：好的，我来设计表结构。projects表存项目，progress表存进展，facts表存事实。
用户：facts表要支持UPSERT，相同subject+predicate只保留最新值。截止日期是3月15号。
助手：明白，我用ON CONFLICT实现UPSERT。`,
      existingProjects: [
        { id: "proj-1", name: "任务记忆插件", aliases: ["task-memory"], status: "active" },
      ],
    });

    expect(result.coreConclusions).toBeTruthy();
    expect(result.currentTopic).toBeTruthy();
    // taskChanges and factUpdates are JSON strings
    const taskChanges = JSON.parse(result.taskChanges);
    const factUpdates = JSON.parse(result.factUpdates);
    expect(Array.isArray(taskChanges)).toBe(true);
    expect(Array.isArray(factUpdates)).toBe(true);
  }, 240_000);

  it("handles incremental pass (60%)", async () => {
    const result = await runDistillation({
      ollamaConfig: largeModelConfig,
      triggerPct: 60,
      conversationSegment: `\
用户：FTS5的trigram tokenizer可以支持中文子串匹配，但查询最少要3个字符。
助手：2字符以下的查询降级用LIKE兜底。
用户：好方案。另外我们改用qwen2.5:14b做蒸馏，不用qwen3.5:9b了。`,
      previousSummary:
        "数据库用SQLite+FTS5。表结构已设计。截止日期3月15号。蒸馏模型原定qwen3.5:9b。",
      existingProjects: [
        { id: "proj-1", name: "任务记忆插件", aliases: ["task-memory"], status: "active" },
      ],
    });

    expect(result.coreConclusions).toBeTruthy();
  }, 240_000);
});

describe("distillAndStore", () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "task-memory-test-"));
    dbPath = join(tmpDir, "test.sqlite");
    initDatabase(dbPath).close();
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("stores distillation result in rebirth_packages", async () => {
    const packageId = await distillAndStore({
      type: "distill",
      dbPath,
      ollamaConfig: largeModelConfig,
      sessionId: "sess-test-1",
      triggerPct: 30,
      conversationSegment: `\
用户：开始设计API网关，用Express框架。
助手：好的，我先搭建路由结构。`,
      existingProjects: [{ id: "proj-2", name: "API网关", aliases: [], status: "active" }],
    });

    expect(packageId).toBeGreaterThan(0);

    // Verify in DB
    const db = new DatabaseSync(dbPath);
    const row = db.prepare("SELECT * FROM rebirth_packages WHERE id = ?").get(packageId) as any;
    db.close();

    expect(row).toBeTruthy();
    expect(row.session_id).toBe("sess-test-1");
    expect(row.trigger_pct).toBe(30);
    expect(row.core_conclusions).toBeTruthy();
  }, 240_000);
});
