import { mkdtempSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { buildTaskStateContent } from "./src/context-assembly.js";
import { initDatabase } from "./src/db.js";
import { writeProgress } from "./src/progress-extraction.js";
import { createProject } from "./src/project-identification.js";

describe("plugin index", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "task-memory-test-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("registers plugin and creates database", async () => {
    const dbPath = join(tmpDir, "plugin-test", "db.sqlite");
    const hooks: Record<string, Function> = {};
    const api = {
      pluginConfig: { dbPath, ollamaBaseUrl: "http://127.0.0.1:11434" },
      logger: { info: vi.fn(), warn: vi.fn() },
      on: (name: string, fn: Function) => {
        hooks[name] = fn;
      },
      registerService: vi.fn(),
      registerTool: vi.fn(),
    };

    const plugin = (await import("./index.js")).default;
    plugin.register(api);

    expect(existsSync(dbPath)).toBe(true);
    expect(hooks["before_agent_start"]).toBeDefined();
    expect(hooks["agent_end"]).toBeDefined();
    expect(api.registerService).toHaveBeenCalledWith(
      expect.objectContaining({ id: "task-memory" }),
    );
  });

  it("before_agent_start injects TASK_STATE", async () => {
    const dbPath = join(tmpDir, "inject-test", "db.sqlite");
    const hooks: Record<string, Function> = {};
    const api = {
      pluginConfig: { dbPath, workspace: "test-ws" },
      logger: { info: vi.fn(), warn: vi.fn() },
      on: (name: string, fn: Function) => {
        hooks[name] = fn;
      },
      registerService: vi.fn(),
      registerTool: vi.fn(),
    };

    const plugin = (await import("./index.js")).default;
    plugin.register(api);

    // Seed some data directly — workspace must match plugin config
    const db = new DatabaseSync(dbPath);
    const p = createProject(db, {
      name: "InjectTest",
      firstMentionedAt: "2026-03-07",
      workspace: "test-ws",
    });
    writeProgress(db, {
      projectId: p.id,
      sessionId: "s1",
      workDone: "Built caching layer",
      nextActions: "Write benchmarks",
    });
    db.close();

    const result = await hooks["before_agent_start"]({ prompt: "Continue working" });
    expect(result).toBeDefined();
    expect(result.prependContext).toContain("<task-state>");
    expect(result.prependContext).toContain("InjectTest");
  });

  it("before_agent_start skips for short prompts", async () => {
    const dbPath = join(tmpDir, "skip-test", "db.sqlite");
    const hooks: Record<string, Function> = {};
    const api = {
      pluginConfig: { dbPath },
      logger: { info: vi.fn(), warn: vi.fn() },
      on: (name: string, fn: Function) => {
        hooks[name] = fn;
      },
      registerService: vi.fn(),
      registerTool: vi.fn(),
    };

    const plugin = (await import("./index.js")).default;
    plugin.register(api);

    const result = await hooks["before_agent_start"]({ prompt: "hi" });
    expect(result).toBeUndefined();
  });

  it("registers all required hooks including after_compaction", async () => {
    const dbPath = join(tmpDir, "hooks-test", "db.sqlite");
    const hooks: Record<string, Function> = {};
    const api = {
      pluginConfig: { dbPath },
      logger: { info: vi.fn(), warn: vi.fn() },
      on: (name: string, fn: Function) => {
        hooks[name] = fn;
      },
      registerService: vi.fn(),
      registerTool: vi.fn(),
    };

    const plugin = (await import("./index.js")).default;
    plugin.register(api);

    expect(hooks["llm_output"]).toBeDefined();
    expect(hooks["before_compaction"]).toBeDefined();
    expect(hooks["after_compaction"]).toBeDefined();
    expect(hooks["heartbeat"]).toBeDefined();
  });

  it("before_compaction rebuilds TASK_STATE.md", async () => {
    const dbPath = join(tmpDir, "db.sqlite");
    // taskStatePath = ~/.openclaw/{workspace}/TASK_STATE.md
    // We use a workspace name that maps to a known writable dir
    const homePath = require("node:os").homedir();
    const wsName = `task-memory-test-${Date.now()}`;
    const wsDir = join(homePath, ".openclaw", wsName);
    const hooks: Record<string, Function> = {};
    const api = {
      pluginConfig: { dbPath, workspace: wsName },
      logger: { info: vi.fn(), warn: vi.fn() },
      on: (name: string, fn: Function) => {
        hooks[name] = fn;
      },
      registerService: vi.fn(),
      registerTool: vi.fn(),
    };

    mkdirSync(wsDir, { recursive: true });

    const plugin = (await import("./index.js")).default;
    plugin.register(api);

    // Seed data with matching workspace
    const db = new DatabaseSync(dbPath);
    const p = createProject(db, {
      name: "CompactionTest",
      firstMentionedAt: "2026-03-07",
      workspace: wsName,
    });
    writeProgress(db, {
      projectId: p.id,
      sessionId: "s1",
      workDone: "Pre-compaction work",
      nextActions: "Post-compaction plan",
    });
    db.close();

    // Trigger before_compaction
    await hooks["before_compaction"](
      { messageCount: 10, messages: [] },
      { sessionId: "sess-compact" },
    );

    // TASK_STATE.md should exist
    const taskStatePath = join(wsDir, "TASK_STATE.md");
    try {
      expect(existsSync(taskStatePath)).toBe(true);
    } finally {
      // Clean up
      rmSync(wsDir, { recursive: true, force: true });
    }
  });

  it("after_compaction resets session state", async () => {
    const dbPath = join(tmpDir, "reset-test", "db.sqlite");
    const hooks: Record<string, Function> = {};
    const logInfo = vi.fn();
    const api = {
      pluginConfig: { dbPath },
      logger: { info: logInfo, warn: vi.fn() },
      on: (name: string, fn: Function) => {
        hooks[name] = fn;
      },
      registerService: vi.fn(),
      registerTool: vi.fn(),
    };

    const plugin = (await import("./index.js")).default;
    plugin.register(api);

    await hooks["after_compaction"]();
    expect(logInfo).toHaveBeenCalledWith("task-memory: monitor reset after compaction");
  });

  it("llm_output ignores events without lastAssistant usage", async () => {
    const dbPath = join(tmpDir, "no-usage-test", "db.sqlite");
    const hooks: Record<string, Function> = {};
    const api = {
      pluginConfig: { dbPath },
      logger: { info: vi.fn(), warn: vi.fn() },
      on: (name: string, fn: Function) => {
        hooks[name] = fn;
      },
      registerService: vi.fn(),
      registerTool: vi.fn(),
    };

    const plugin = (await import("./index.js")).default;
    plugin.register(api);

    // Should not throw when lastAssistant has no usage
    await hooks["llm_output"](
      {
        sessionId: "sess-1",
        assistantTexts: ["hello"],
        lastAssistant: { role: "assistant", content: [] },
      },
      { sessionId: "sess-1" },
    );

    // Should not throw when lastAssistant is missing entirely
    await hooks["llm_output"](
      {
        sessionId: "sess-1",
        assistantTexts: ["hello"],
      },
      { sessionId: "sess-1" },
    );
  });
});
