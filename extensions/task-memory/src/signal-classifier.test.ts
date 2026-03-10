import { describe, it, expect } from "vitest";
import { detectTopicBoundary, classifyTopicSignals } from "./signal-classifier";

const ollamaConfig = {
  baseUrl: "http://127.0.0.1:11434",
  model: "qwen3.5:9b",
  timeoutMs: 120_000,
  noThink: true,
};

describe("detectTopicBoundary (live 9b)", () => {
  it("detects a topic boundary when conclusion language is used", async () => {
    const result = await detectTopicBoundary({
      recentTurns: [
        { role: "user", content: "数据库表结构怎么设计？" },
        {
          role: "assistant",
          content: "建议用5张表：projects, progress, wisdom, facts, next_steps",
        },
        { role: "user", content: "好，就这样。接下来聊聊前端的事" },
      ],
      ollamaConfig,
    });

    expect(result.boundaryDetected).toBe(true);
    expect(result.topicCompleted).toBeTruthy();
  }, 90_000);

  it("detects no boundary in ongoing discussion", async () => {
    const result = await detectTopicBoundary({
      recentTurns: [
        { role: "user", content: "FTS5怎么支持中文？" },
        { role: "assistant", content: "可以用trigram tokenizer" },
        { role: "user", content: "trigram最少要3个字符对吧？2个字怎么办？" },
      ],
      ollamaConfig,
    });

    expect(result.boundaryDetected).toBe(false);
  }, 90_000);

  it("returns safe default when Ollama is unavailable", async () => {
    const result = await detectTopicBoundary({
      recentTurns: [{ role: "user", content: "test" }],
      ollamaConfig: { ...ollamaConfig, baseUrl: "http://127.0.0.1:99999" },
    });

    expect(result.boundaryDetected).toBe(false);
    expect(result.signals).toEqual([]);
  }, 10_000);
});

describe("classifyTopicSignals (live 9b)", () => {
  it("classifies task and fact signals from a topic", async () => {
    const result = await classifyTopicSignals({
      topicContent:
        "用户：数据库决定用SQLite，截止日期是3月15号。认证模块搞定了，下一步要做API网关。",
      existingProjects: [
        {
          id: "proj-1",
          name: "API系统",
          aliases: ["API网关"],
          status: "active",
          objectives: [],
          firstMentionedAt: "2026-01-01",
          lastActiveAt: "2026-03-01",
          totalSessions: 5,
          createdAt: "2026-01-01",
          updatedAt: "2026-03-01",
        },
      ],
      ollamaConfig,
    });

    // LLM output is non-deterministic; expect at least one signal of either type
    const totalSignals = result.taskSignals.length + result.factSignals.length;
    expect(totalSignals).toBeGreaterThanOrEqual(1);
  }, 180_000);

  it("returns empty for casual chat", async () => {
    const result = await classifyTopicSignals({
      topicContent: "用户：今天天气真不错。助手：是啊，春天来了。",
      existingProjects: [],
      ollamaConfig,
    });

    expect(result.taskSignals.length).toBe(0);
    expect(result.factSignals.length).toBe(0);
  }, 180_000);
});
