import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initDatabase } from "./db";
import {
  writeProgress,
  getRecentProgress,
  markDistilled,
  searchProgress,
} from "./progress-extraction";
import { createProject } from "./project-identification";

describe("progress-extraction", () => {
  let db: DatabaseSync;
  let tmpDir: string;
  let projectId: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "task-memory-test-"));
    db = initDatabase(join(tmpDir, "test.sqlite"));
    const p = createProject(db, { name: "TestProject", firstMentionedAt: "2026-01-01" });
    projectId = p.id;
  });

  afterEach(() => {
    db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("writes progress and returns it", () => {
    const progress = writeProgress(db, {
      projectId,
      sessionId: "sess-1",
      workDone: "Implemented auth flow",
      discovery: "OAuth2 requires PKCE",
      nextActions: "Add unit tests",
      significance: 0.8,
    });
    expect(progress.workDone).toBe("Implemented auth flow");
    expect(progress.discovery).toBe("OAuth2 requires PKCE");
    expect(progress.significance).toBe(0.8);
    expect(progress.distilled).toBe(false);
  });

  it("auto-generates next_steps from next_actions (semicolons)", () => {
    writeProgress(db, {
      projectId,
      sessionId: "sess-1",
      workDone: "Setup DB",
      nextActions: "写单元测试；部署到staging；通知PM",
    });

    const steps = db
      .prepare("SELECT * FROM next_steps WHERE project_id = ?")
      .all(projectId) as any[];
    expect(steps.length).toBe(3);
    expect(steps[0].description).toBe("写单元测试");
    expect(steps[0].status).toBe("pending");
  });

  it("auto-generates next_steps from numbered list", () => {
    writeProgress(db, {
      projectId,
      sessionId: "sess-1",
      workDone: "Design review",
      nextActions: "1. Fix layout 2. Update colors 3. Ship",
    });

    const steps = db
      .prepare("SELECT * FROM next_steps WHERE project_id = ?")
      .all(projectId) as any[];
    expect(steps.length).toBe(3);
  });

  it("auto-generates single next_step for plain text", () => {
    writeProgress(db, {
      projectId,
      sessionId: "sess-1",
      workDone: "Quick fix",
      nextActions: "Deploy to production",
    });

    const steps = db
      .prepare("SELECT * FROM next_steps WHERE project_id = ?")
      .all(projectId) as any[];
    expect(steps.length).toBe(1);
    expect(steps[0].description).toBe("Deploy to production");
  });

  it("getRecentProgress returns in desc order", () => {
    writeProgress(db, { projectId, sessionId: "s1", workDone: "First", nextActions: "Next1" });
    writeProgress(db, { projectId, sessionId: "s2", workDone: "Second", nextActions: "Next2" });

    const recent = getRecentProgress(db, projectId);
    expect(recent.length).toBe(2);
    expect(recent[0].workDone).toBe("Second");
  });

  it("getRecentProgress filters undistilled", () => {
    const p1 = writeProgress(db, { projectId, sessionId: "s1", workDone: "W1", nextActions: "N1" });
    writeProgress(db, { projectId, sessionId: "s2", workDone: "W2", nextActions: "N2" });

    markDistilled(db, [p1.id]);

    const undistilled = getRecentProgress(db, projectId, { onlyUndistilled: true });
    expect(undistilled.length).toBe(1);
    expect(undistilled[0].workDone).toBe("W2");
  });

  it("searchProgress finds by FTS", () => {
    writeProgress(db, {
      projectId,
      sessionId: "s1",
      workDone: "Refactored authentication module",
      nextActions: "Test",
    });
    writeProgress(db, {
      projectId,
      sessionId: "s2",
      workDone: "Fixed CSS layout",
      nextActions: "Review",
    });

    const results = searchProgress(db, "authentication");
    expect(results.length).toBe(1);
    expect(results[0].workDone).toContain("authentication");
  });

  it("handles keyData and artifacts as JSON", () => {
    const progress = writeProgress(db, {
      projectId,
      sessionId: "s1",
      workDone: "Benchmark",
      nextActions: "Optimize",
      keyData: { latency: 120, rps: 5000 },
      artifacts: ["report.pdf", "chart.png"],
    });

    expect(progress.keyData).toEqual({ latency: 120, rps: 5000 });
    expect(progress.artifacts).toEqual(["report.pdf", "chart.png"]);
  });
});
