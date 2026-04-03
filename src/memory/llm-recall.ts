/**
 * LLM-based memory recall via local Ollama.
 *
 * Complements hybrid search (BM25 + vector) with semantic understanding.
 * Runs in parallel with hybrid search; if Ollama is unavailable or times out,
 * hybrid results are used alone — zero degradation.
 *
 * Inspired by Claude Code's findRelevantMemories.ts (Sonnet side-query),
 * but uses local Ollama instead of API calls → zero token cost.
 */

import { createSubsystemLogger } from "../logging/subsystem.js";

const log = createSubsystemLogger("memory");

const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";
const DEFAULT_OLLAMA_MODEL = "qwen3.5:9b";
const DEFAULT_TIMEOUT_MS = 15_000; // 15s — hybrid search covers if this times out
const DEFAULT_NUM_PREDICT = 128;
const DEFAULT_MAX_SELECT = 8;

export interface LlmRecallConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  numPredict: number;
  maxSelect: number;
}

export const DEFAULT_LLM_RECALL_CONFIG: LlmRecallConfig = {
  enabled: false,
  baseUrl: DEFAULT_OLLAMA_BASE_URL,
  model: DEFAULT_OLLAMA_MODEL,
  timeoutMs: DEFAULT_TIMEOUT_MS,
  numPredict: DEFAULT_NUM_PREDICT,
  maxSelect: DEFAULT_MAX_SELECT,
};

export interface MemoryManifestEntry {
  filename: string;
  description: string | null;
  source: string;
  path: string;
  startLine: number;
  endLine: number;
  snippet: string;
}

/**
 * Ask local Ollama to select the most relevant memory chunks for a query.
 *
 * Returns indices into the provided entries array, or empty on any failure.
 * Designed to be called via Promise.allSettled alongside hybrid search.
 */
export async function llmRecallSelect(params: {
  query: string;
  entries: MemoryManifestEntry[];
  config: LlmRecallConfig;
}): Promise<number[]> {
  const { query, entries, config } = params;

  if (!config.enabled || entries.length === 0) {
    return [];
  }

  // Build compact manifest: index + path + first 80 chars of snippet
  const manifest = entries
    .map((e, i) => {
      const desc = e.description
        ? e.description.slice(0, 80)
        : e.snippet.slice(0, 80).replace(/\n/g, " ");
      return `${i}. ${e.path}:${e.startLine}: ${desc}`;
    })
    .join("\n");

  const prompt = `从以下记忆列表中选择与查询最相关的${config.maxSelect}条，只返回JSON。

查询：${query}

记忆列表：
${manifest}

返回：{"selected":[0,2,5]}（数字是序号）`;

  try {
    const result = await ollamaChatWithTimeout({
      baseUrl: config.baseUrl,
      model: config.model,
      prompt,
      numPredict: config.numPredict,
      timeoutMs: config.timeoutMs,
    });

    return parseSelectedIndices(result, entries.length);
  } catch (err) {
    log.debug(
      `llm-recall failed (non-blocking): ${err instanceof Error ? err.message : String(err)}`,
    );
    return [];
  }
}

/**
 * Merge hybrid search results with LLM recall selections.
 *
 * - Hybrid results form the baseline (always present)
 * - LLM-selected entries get a score boost if already in hybrid results
 * - LLM-only entries (not in hybrid) are appended with a default score
 * - Final list is deduped and sorted by score
 */
export function mergeHybridAndLlmResults<
  T extends { path: string; startLine: number; endLine: number; score: number; source: string },
>(params: {
  hybridResults: T[];
  llmSelectedIndices: number[];
  candidatePool: T[];
  maxResults: number;
}): T[] {
  const { hybridResults, llmSelectedIndices, candidatePool, maxResults } = params;

  if (llmSelectedIndices.length === 0) {
    return hybridResults.slice(0, maxResults);
  }

  const LLM_BOOST = 0.15; // Score boost for LLM-confirmed results
  const LLM_BASE_SCORE = 0.4; // Base score for LLM-only results (not in hybrid)

  // Build key → result map from hybrid
  const resultMap = new Map<string, T>();
  for (const r of hybridResults) {
    const key = `${r.source}:${r.path}:${r.startLine}:${r.endLine}`;
    resultMap.set(key, { ...r });
  }

  // Process LLM selections
  const llmSelected = new Set(llmSelectedIndices);
  for (const idx of llmSelected) {
    if (idx < 0 || idx >= candidatePool.length) {
      continue;
    }
    const entry = candidatePool[idx];
    const key = `${entry.source}:${entry.path}:${entry.startLine}:${entry.endLine}`;
    const existing = resultMap.get(key);
    if (existing) {
      // Boost score — both hybrid and LLM agree this is relevant
      existing.score = Math.min(1.0, existing.score + LLM_BOOST);
    } else {
      // LLM found something hybrid missed
      resultMap.set(key, { ...entry, score: LLM_BASE_SCORE });
    }
  }

  return [...resultMap.values()].toSorted((a, b) => b.score - a.score).slice(0, maxResults);
}

// ── Internal helpers ────────────────────────────────────────

async function ollamaChatWithTimeout(params: {
  baseUrl: string;
  model: string;
  prompt: string;
  numPredict: number;
  timeoutMs: number;
}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  try {
    const response = await fetch(`${params.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: params.model,
        messages: [{ role: "user", content: params.prompt }],
        stream: false,
        think: false,
        options: {
          num_predict: params.numPredict,
          temperature: 0.1,
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Ollama HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      message?: { content?: string };
    };
    return data.message?.content ?? "";
  } finally {
    clearTimeout(timer);
  }
}

function parseSelectedIndices(raw: string, maxIndex: number): number[] {
  // Extract JSON from response (may be wrapped in ```json ... ```)
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return [];
  }

  try {
    const parsed = JSON.parse(jsonMatch[0]) as { selected?: unknown };
    if (!Array.isArray(parsed.selected)) {
      return [];
    }

    return parsed.selected
      .filter((v: unknown): v is number => typeof v === "number" && Number.isInteger(v))
      .filter((idx) => idx >= 0 && idx < maxIndex);
  } catch {
    return [];
  }
}
