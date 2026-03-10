import type { OllamaConfig } from "./ollama";

export const OLLAMA_BASE_URL = "http://127.0.0.1:11434";

export const smallModelConfig: OllamaConfig = {
  baseUrl: OLLAMA_BASE_URL,
  model: "qwen3.5:9b",
  timeoutMs: 120_000,
  noThink: true,
};

export const largeModelConfig: OllamaConfig = {
  baseUrl: OLLAMA_BASE_URL,
  model: "qwen2.5:14b",
  timeoutMs: 180_000,
};
