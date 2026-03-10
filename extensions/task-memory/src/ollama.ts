/**
 * Ollama HTTP client for local model inference.
 * Zero dependencies — uses native fetch.
 */

export interface OllamaConfig {
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  /** Prepend /no_think to reduce thinking overhead on thinking models */
  noThink?: boolean;
}

export interface OllamaGenerateResult {
  response: string;
  thinking?: string;
  totalDuration?: number;
}

/**
 * Call Ollama /api/generate endpoint.
 */
export async function ollamaGenerate(
  config: OllamaConfig,
  prompt: string,
  options?: { temperature?: number; numPredict?: number },
): Promise<OllamaGenerateResult> {
  const timeoutMs = config.timeoutMs ?? 60_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const finalPrompt = config.noThink ? `/no_think\n${prompt}` : prompt;
    const res = await fetch(`${config.baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: config.model,
        prompt: finalPrompt,
        stream: false,
        options: {
          temperature: options?.temperature ?? 0.1,
          num_predict: options?.numPredict ?? 2048,
        },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Ollama HTTP ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as {
      response: string;
      thinking?: string;
      total_duration?: number;
    };
    // Some models (e.g. Qwen 3.5) are thinking models — the useful output
    // may be in `response` or we may need to extract JSON from `thinking`.
    // Prefer `response` when non-empty.
    return {
      response: data.response || "",
      thinking: data.thinking,
      totalDuration: data.total_duration,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Call Ollama and parse the response as JSON.
 * Extracts JSON from model output (handles markdown fences, preamble text, etc).
 */
export async function ollamaGenerateJSON<T>(
  config: OllamaConfig,
  prompt: string,
  options?: { temperature?: number; numPredict?: number },
): Promise<T> {
  const result = await ollamaGenerate(config, prompt, {
    numPredict: options?.numPredict ?? 2048,
    temperature: options?.temperature,
  });

  // Try response first, then fall back to thinking (for thinking models)
  if (result.response) {
    try {
      return extractJSON<T>(result.response);
    } catch {
      // Fall through to thinking
    }
  }
  if (result.thinking) {
    try {
      return extractJSON<T>(result.thinking);
    } catch {
      // Fall through
    }
  }

  throw new Error(
    `Failed to extract JSON from Ollama output. response=${result.response.slice(0, 100)}, thinking=${result.thinking?.slice(0, 100)}`,
  );
}

/**
 * Extract JSON object or array from raw LLM output.
 * Handles: ```json fences, preamble text, trailing text.
 */
export function extractJSON<T>(raw: string): T {
  // Strip markdown code fences
  let text = raw.replace(/```(?:json)?\s*/gi, "").replace(/```\s*/g, "");
  text = text.trim();

  // Try parsing the entire text first
  try {
    return JSON.parse(text) as T;
  } catch {
    // Fall through
  }

  // Find the outermost JSON structure by earliest start position
  const arrMatch = text.match(/\[[\s\S]*\]/);
  const objMatch = text.match(/\{[\s\S]*\}/);

  // Try the one that starts first (outermost structure)
  const candidates: Array<{ match: string; index: number }> = [];
  if (arrMatch?.index != null) candidates.push({ match: arrMatch[0], index: arrMatch.index });
  if (objMatch?.index != null) candidates.push({ match: objMatch[0], index: objMatch.index });
  candidates.sort((a, b) => a.index - b.index);

  for (const { match } of candidates) {
    try {
      return JSON.parse(match) as T;
    } catch {
      // Try next candidate
    }
  }

  throw new Error(`Failed to extract JSON from LLM output: ${raw.slice(0, 200)}`);
}
