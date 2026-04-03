import { describe, expect, it } from "vitest";
import { tokenize, jaccardSimilarity, textSimilarity } from "./mmr.js";

describe("tokenize", () => {
  it("extracts Latin tokens", () => {
    const tokens = tokenize("hello world test_var");
    expect(tokens.has("hello")).toBe(true);
    expect(tokens.has("world")).toBe(true);
    expect(tokens.has("test_var")).toBe(true);
  });

  it("extracts CJK characters and bigrams", () => {
    const tokens = tokenize("数据库优化");
    expect(tokens.has("数")).toBe(true);
    expect(tokens.has("库")).toBe(true);
    expect(tokens.has("数据")).toBe(true);
    expect(tokens.has("据库")).toBe(true);
    expect(tokens.has("优化")).toBe(true);
  });

  it("handles mixed Latin and CJK", () => {
    const tokens = tokenize("API 数据库 performance");
    expect(tokens.has("api")).toBe(true);
    expect(tokens.has("performance")).toBe(true);
    expect(tokens.has("数据")).toBe(true);
  });

  it("extracts Korean characters and bigrams", () => {
    const tokens = tokenize("데이터베이스");
    expect(tokens.has("데")).toBe(true);
    expect(tokens.has("데이")).toBe(true);
  });

  it("extracts Japanese Kanji bigrams", () => {
    const tokens = tokenize("最適化");
    expect(tokens.has("最適")).toBe(true);
    expect(tokens.has("適化")).toBe(true);
  });

  it("returns empty set for empty string", () => {
    expect(tokenize("").size).toBe(0);
  });
});

describe("jaccardSimilarity", () => {
  it("returns 1 for identical sets", () => {
    const s = new Set(["a", "b"]);
    expect(jaccardSimilarity(s, s)).toBe(1);
  });

  it("returns 0 for disjoint sets", () => {
    expect(jaccardSimilarity(new Set(["a"]), new Set(["b"]))).toBe(0);
  });

  it("computes correct overlap ratio", () => {
    const a = new Set(["a", "b", "c"]);
    const b = new Set(["b", "c", "d"]);
    expect(jaccardSimilarity(a, b)).toBe(0.5);
  });
});

describe("textSimilarity with CJK", () => {
  it("detects similarity between Chinese texts sharing bigrams", () => {
    const sim = textSimilarity("数据库优化方案", "数据库性能优化");
    expect(sim).toBeGreaterThan(0);
  });

  it("returns 0 for completely different Chinese texts", () => {
    const sim = textSimilarity("天气预报", "软件工程");
    expect(sim).toBe(0);
  });

  it("detects similarity in mixed Latin + CJK", () => {
    const sim = textSimilarity("API 数据库 优化", "数据库 API 性能");
    expect(sim).toBeGreaterThan(0.2);
  });
});
