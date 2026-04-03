import { describe, expect, it } from "vitest";
import { parseEmbedding, serializeEmbedding } from "./internal.js";

describe("serializeEmbedding + parseEmbedding (binary)", () => {
  it("roundtrips small embedding", () => {
    const orig = [0.123, -0.456, 0.789];
    const binary = serializeEmbedding(orig);
    const back = parseEmbedding(binary);
    expect(back.length).toBe(3);
    for (let i = 0; i < orig.length; i++) {
      expect(back[i]).toBeCloseTo(orig[i], 4);
    }
  });

  it("roundtrips 768-dim embedding", () => {
    const orig = Array.from({ length: 768 }, (_, i) => Math.sin(i) * 0.5);
    const binary = serializeEmbedding(orig);
    const back = parseEmbedding(binary);
    expect(back.length).toBe(768);
    for (let i = 0; i < orig.length; i++) {
      expect(back[i]).toBeCloseTo(orig[i], 4);
    }
  });

  it("binary is ~50% smaller than JSON for 768-dim", () => {
    const orig = Array.from({ length: 768 }, () => Math.random() * 2 - 1);
    const binary = serializeEmbedding(orig);
    const json = JSON.stringify(orig);
    expect(binary.byteLength).toBeLessThan(json.length * 0.6);
  });
});

describe("parseEmbedding — legacy JSON format", () => {
  it("parses JSON string", () => {
    const result = parseEmbedding("[0.1, -0.2, 0.3]");
    expect(result).toEqual([0.1, -0.2, 0.3]);
  });

  it("returns [] for empty string", () => {
    expect(parseEmbedding("")).toEqual([]);
  });

  it("returns [] for invalid JSON", () => {
    expect(parseEmbedding("not-json")).toEqual([]);
  });

  it("returns [] for empty buffer", () => {
    expect(parseEmbedding(Buffer.alloc(0))).toEqual([]);
  });
});
