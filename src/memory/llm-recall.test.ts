import { describe, expect, it } from "vitest";
import { mergeHybridAndLlmResults, DEFAULT_LLM_RECALL_CONFIG } from "./llm-recall.js";

// ── parseSelectedIndices (tested indirectly via mergeHybridAndLlmResults) ──

describe("mergeHybridAndLlmResults", () => {
  const makeResult = (path: string, startLine: number, score: number) => ({
    path,
    startLine,
    endLine: startLine + 10,
    score,
    source: "memory" as const,
    snippet: `snippet for ${path}`,
  });

  it("returns hybrid results unchanged when no LLM indices", () => {
    const hybrid = [makeResult("a.md", 1, 0.8), makeResult("b.md", 1, 0.6)];
    const result = mergeHybridAndLlmResults({
      hybridResults: hybrid,
      llmSelectedIndices: [],
      candidatePool: hybrid,
      maxResults: 6,
    });
    expect(result).toHaveLength(2);
    expect(result[0].path).toBe("a.md");
    expect(result[0].score).toBe(0.8);
  });

  it("boosts score for LLM-confirmed hybrid results", () => {
    const hybrid = [makeResult("a.md", 1, 0.5), makeResult("b.md", 1, 0.4)];
    const result = mergeHybridAndLlmResults({
      hybridResults: hybrid,
      llmSelectedIndices: [0], // LLM confirms a.md
      candidatePool: hybrid,
      maxResults: 6,
    });
    expect(result[0].path).toBe("a.md");
    expect(result[0].score).toBe(0.65); // 0.5 + 0.15 boost
  });

  it("adds LLM-only results not in hybrid", () => {
    const hybrid = [makeResult("a.md", 1, 0.8)];
    const pool = [makeResult("a.md", 1, 0.8), makeResult("c.md", 1, 0.3)];
    const result = mergeHybridAndLlmResults({
      hybridResults: hybrid,
      llmSelectedIndices: [1], // LLM picks c.md which hybrid didn't return
      candidatePool: pool,
      maxResults: 6,
    });
    expect(result).toHaveLength(2);
    expect(result.find((r) => r.path === "c.md")).toBeDefined();
    expect(result.find((r) => r.path === "c.md")!.score).toBe(0.4); // base score
  });

  it("respects maxResults limit", () => {
    const hybrid = [
      makeResult("a.md", 1, 0.9),
      makeResult("b.md", 1, 0.8),
      makeResult("c.md", 1, 0.7),
    ];
    const result = mergeHybridAndLlmResults({
      hybridResults: hybrid,
      llmSelectedIndices: [],
      candidatePool: hybrid,
      maxResults: 2,
    });
    expect(result).toHaveLength(2);
  });

  it("ignores out-of-range LLM indices", () => {
    const hybrid = [makeResult("a.md", 1, 0.8)];
    const result = mergeHybridAndLlmResults({
      hybridResults: hybrid,
      llmSelectedIndices: [-1, 999],
      candidatePool: hybrid,
      maxResults: 6,
    });
    expect(result).toHaveLength(1);
    expect(result[0].score).toBe(0.8); // unchanged
  });

  it("caps boosted score at 1.0", () => {
    const hybrid = [makeResult("a.md", 1, 0.95)];
    const result = mergeHybridAndLlmResults({
      hybridResults: hybrid,
      llmSelectedIndices: [0],
      candidatePool: hybrid,
      maxResults: 6,
    });
    expect(result[0].score).toBe(1.0); // 0.95 + 0.15 capped
  });

  it("reorders results when LLM boosts a lower-scored item above others", () => {
    const hybrid = [makeResult("a.md", 1, 0.7), makeResult("b.md", 1, 0.65)];
    const result = mergeHybridAndLlmResults({
      hybridResults: hybrid,
      llmSelectedIndices: [1], // LLM boosts b.md: 0.65 + 0.15 = 0.80 > a.md 0.70
      candidatePool: hybrid,
      maxResults: 6,
    });
    expect(result[0].path).toBe("b.md");
    expect(result[0].score).toBe(0.8);
  });
});

describe("DEFAULT_LLM_RECALL_CONFIG", () => {
  it("has sensible defaults", () => {
    expect(DEFAULT_LLM_RECALL_CONFIG.enabled).toBe(false);
    expect(DEFAULT_LLM_RECALL_CONFIG.timeoutMs).toBe(15000);
    expect(DEFAULT_LLM_RECALL_CONFIG.numPredict).toBe(128);
    expect(DEFAULT_LLM_RECALL_CONFIG.maxSelect).toBe(8);
    expect(DEFAULT_LLM_RECALL_CONFIG.model).toBe("qwen3.5:9b");
  });
});
