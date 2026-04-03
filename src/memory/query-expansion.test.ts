import { describe, expect, it } from "vitest";
import { extractKeywords } from "./query-expansion.js";

describe("extractKeywords — Chinese dictionary segmentation", () => {
  it("segments '数据库优化方案' into dictionary words", () => {
    const kw = extractKeywords("数据库优化方案");
    expect(kw).toContain("数据库优化");
  });

  it("segments '招标信息汇报系统'", () => {
    const kw = extractKeywords("招标信息汇报系统");
    expect(kw).toContain("招标信息");
  });

  it("segments '垃圾焚烧发电自动控制'", () => {
    const kw = extractKeywords("垃圾焚烧发电自动控制");
    expect(kw).toContain("垃圾焚烧");
    expect(kw).toContain("自动控制");
  });

  it("segments '连接池配置超时问题'", () => {
    const kw = extractKeywords("连接池配置超时问题");
    expect(kw).toContain("连接池");
    expect(kw).toContain("配置");
    expect(kw).toContain("超时");
  });

  it("produces bigrams for words longer than 2 chars", () => {
    const kw = extractKeywords("数据库优化");
    expect(kw).toContain("数据库优化");
    expect(kw).toContain("数据");
    expect(kw).toContain("据库");
  });

  it("handles mixed Latin and Chinese", () => {
    const kw = extractKeywords("API 数据库 performance");
    expect(kw).toContain("api");
    expect(kw).toContain("数据库");
    expect(kw).toContain("performance");
  });

  it("filters Chinese stop words", () => {
    const kw = extractKeywords("我们的数据库");
    expect(kw).not.toContain("我们");
    expect(kw).not.toContain("的");
    expect(kw).toContain("数据库");
  });
});
