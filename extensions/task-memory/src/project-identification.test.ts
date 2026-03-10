import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDatabase } from "./db";
import {
  createProject,
  getProjectById,
  getActiveProjects,
  touchProject,
  updateProjectStatus,
  identifyProjectsByRules,
  identifyProjects,
} from "./project-identification";

describe("project-identification", () => {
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

  it("creates a project with correct defaults", () => {
    const p = createProject(db, {
      name: "OpenClaw Task Memory",
      aliases: ["task-memory", "任务记忆"],
      firstMentionedAt: "2026-03-07T00:00:00",
    });
    expect(p.name).toBe("OpenClaw Task Memory");
    expect(p.aliases).toEqual(["task-memory", "任务记忆"]);
    expect(p.status).toBe("active");
    expect(p.totalSessions).toBe(0);
    expect(p.id).toMatch(/^proj-\d+-[a-f0-9]{8}$/);
  });

  it("getProjectById returns the project", () => {
    const created = createProject(db, { name: "Test", firstMentionedAt: "2026-01-01" });
    const found = getProjectById(db, created.id);
    expect(found).not.toBeNull();
    expect(found!.name).toBe("Test");
  });

  it("getProjectById returns null for missing", () => {
    expect(getProjectById(db, "proj-nonexistent")).toBeNull();
  });

  it("getActiveProjects filters by status", () => {
    createProject(db, { name: "Active1", firstMentionedAt: "2026-01-01" });
    const p2 = createProject(db, { name: "Paused1", firstMentionedAt: "2026-01-01" });
    updateProjectStatus(db, p2.id, "paused");

    const active = getActiveProjects(db);
    expect(active.length).toBe(1);
    expect(active[0].name).toBe("Active1");
  });

  it("touchProject increments sessions and updates timestamp", () => {
    const p = createProject(db, { name: "Touch Test", firstMentionedAt: "2026-01-01" });
    touchProject(db, p.id);
    touchProject(db, p.id);

    const updated = getProjectById(db, p.id)!;
    expect(updated.totalSessions).toBe(2);
  });

  it("identifyProjectsByRules matches name", () => {
    const p1 = createProject(db, { name: "TaskMemory", firstMentionedAt: "2026-01-01" });
    const p2 = createProject(db, { name: "WebUI", firstMentionedAt: "2026-01-01" });
    const projects = [p1, p2];

    const found = identifyProjectsByRules("我们继续做TaskMemory的工作", projects);
    expect(found.length).toBe(1);
    expect(found[0].project.name).toBe("TaskMemory");
    expect(found[0].isNew).toBe(false);
  });

  it("identifyProjectsByRules matches aliases", () => {
    const p = createProject(db, {
      name: "OpenClaw Task Memory",
      aliases: ["任务记忆"],
      firstMentionedAt: "2026-01-01",
    });

    const found = identifyProjectsByRules("今天继续任务记忆的开发", [p]);
    expect(found.length).toBe(1);
  });

  it("identifyProjectsByRules is case-insensitive", () => {
    const p = createProject(db, { name: "WebUI", firstMentionedAt: "2026-01-01" });
    const found = identifyProjectsByRules("let's work on webui today", [p]);
    expect(found.length).toBe(1);
  });

  it("identifyProjectsByRules returns empty for no match", () => {
    const p = createProject(db, { name: "Backend", firstMentionedAt: "2026-01-01" });
    const found = identifyProjectsByRules("今天天气不错", [p]);
    expect(found.length).toBe(0);
  });

  it("enforces unique project names", () => {
    createProject(db, { name: "Unique", firstMentionedAt: "2026-01-01" });
    expect(() => {
      createProject(db, { name: "Unique", firstMentionedAt: "2026-01-02" });
    }).toThrow();
  });
});

describe("identifyProjects (live 9b)", () => {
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

  const ollamaConfig = {
    baseUrl: "http://127.0.0.1:11434",
    model: "qwen3.5:9b",
    timeoutMs: 60_000,
    noThink: true,
  };

  it("identifies existing project from transcript", async () => {
    const p = createProject(db, {
      name: "TaskMemory插件",
      aliases: ["任务记忆"],
      firstMentionedAt: "2026-01-01",
    });

    const results = await identifyProjects({
      transcript: "我们继续做任务记忆插件的开发，今天要完成数据库层",
      existingProjects: [p],
      db,
      ollamaConfig,
    });

    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].isNew).toBe(false);
    expect(results[0].project.id).toBe(p.id);
  }, 90_000);

  it("falls back to rules when Ollama is unavailable", async () => {
    const p = createProject(db, {
      name: "WebUI",
      firstMentionedAt: "2026-01-01",
    });

    const results = await identifyProjects({
      transcript: "WebUI needs a new landing page",
      existingProjects: [p],
      db,
      ollamaConfig: { ...ollamaConfig, baseUrl: "http://127.0.0.1:99999" },
    });

    expect(results.length).toBe(1);
    expect(results[0].project.name).toBe("WebUI");
  }, 10_000);
});
