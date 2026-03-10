import { describe, it, expect } from "vitest";
import { extractJSON, ollamaGenerate } from "./ollama";

describe("extractJSON", () => {
  it("parses clean JSON object", () => {
    const result = extractJSON<{ a: number }>('{"a": 1}');
    expect(result).toEqual({ a: 1 });
  });

  it("parses clean JSON array", () => {
    const result = extractJSON<number[]>("[1, 2, 3]");
    expect(result).toEqual([1, 2, 3]);
  });

  it("extracts JSON from markdown fence", () => {
    const raw = '```json\n{"key": "value"}\n```';
    expect(extractJSON(raw)).toEqual({ key: "value" });
  });

  it("extracts JSON from preamble text", () => {
    const raw = 'Here is the result:\n\n{"identified": []}';
    expect(extractJSON(raw)).toEqual({ identified: [] });
  });

  it("extracts JSON object with trailing text", () => {
    const raw = '{"a": 1}\n\nHope this helps!';
    expect(extractJSON(raw)).toEqual({ a: 1 });
  });

  it("extracts nested JSON", () => {
    const raw = '```json\n{"items": [{"name": "test", "value": 42}]}\n```';
    const result = extractJSON<{ items: Array<{ name: string; value: number }> }>(raw);
    expect(result.items[0].name).toBe("test");
  });

  it("extracts array from mixed output", () => {
    const raw = 'Analysis complete.\n[{"type": "lesson", "title": "Test"}]\nDone.';
    const result = extractJSON<Array<{ type: string }>>(raw);
    expect(result[0].type).toBe("lesson");
  });

  it("throws on non-JSON", () => {
    expect(() => extractJSON("no json here")).toThrow("Failed to extract JSON");
  });

  it("handles empty JSON object", () => {
    expect(extractJSON("{}")).toEqual({});
  });

  it("handles JSON with Chinese content", () => {
    const raw = '{"subject": "项目截止日", "value": "下周五"}';
    const result = extractJSON<{ subject: string }>(raw);
    expect(result.subject).toBe("项目截止日");
  });
});

describe("ollamaGenerate (live)", () => {
  it("calls local Ollama and gets a response", async () => {
    const result = await ollamaGenerate(
      { baseUrl: "http://127.0.0.1:11434", model: "qwen3.5:9b", timeoutMs: 60_000, noThink: true },
      'Respond with exactly: {"ok": true}\nOnly output JSON, nothing else.',
      { temperature: 0, numPredict: 512 },
    );
    // Qwen 3.5 is a thinking model — response may be in response or thinking
    const text = result.response || result.thinking || "";
    expect(text.length).toBeGreaterThan(0);
    const parsed = extractJSON<{ ok: boolean }>(text);
    expect(parsed.ok).toBe(true);
  }, 60_000);
});
