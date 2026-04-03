/**
 * Tool Result Externalization
 *
 * When tool results exceed a threshold, write the full content to a file
 * and replace the context entry with a compact reference. The agent can
 * re-read the file if it needs the full content later.
 *
 * This dramatically reduces context usage:
 *   Before: 183 toolResults × 8000 chars = 1.4MB in context
 *   After:  183 references × ~150 chars = 27KB in context
 */

import fs from "node:fs";
import path from "node:path";
import type { AgentMessage } from "@mariozechner/pi-agent-core";
import { createSubsystemLogger } from "../../logging/subsystem.js";

const log = createSubsystemLogger("tool-result-externalize");

/**
 * Minimum tool result size (in chars) to externalize.
 * Smaller results stay inline — the overhead of a file reference isn't worth it.
 */
const EXTERNALIZE_THRESHOLD_CHARS = 1500;

/**
 * Maximum chars to keep as inline summary when externalizing.
 */
const INLINE_SUMMARY_MAX_CHARS = 300;

const TOOL_RESULTS_DIR = "tool-results";

function getToolResultText(msg: AgentMessage): string | null {
  const content = (msg as { content?: unknown }).content;
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return null;
  }
  const parts: string[] = [];
  for (const block of content) {
    if (block && typeof block === "object" && (block as { type?: string }).type === "text") {
      const text = (block as { text?: string }).text;
      if (text) {
        parts.push(text);
      }
    }
  }
  return parts.length > 0 ? parts.join("\n") : null;
}

function isToolResultMessage(msg: AgentMessage): boolean {
  return (msg as { role?: string }).role === "toolResult";
}

function getToolName(msg: AgentMessage): string {
  return (msg as { toolName?: string }).toolName ?? "tool";
}

function getToolCallId(msg: AgentMessage): string {
  return (msg as { toolCallId?: string }).toolCallId ?? "unknown";
}

function buildSummaryLine(text: string): string {
  // Take first meaningful line(s) up to INLINE_SUMMARY_MAX_CHARS
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  let summary = "";
  for (const line of lines) {
    if (summary.length + line.length > INLINE_SUMMARY_MAX_CHARS) {
      if (summary.length === 0) {
        summary = line.slice(0, INLINE_SUMMARY_MAX_CHARS);
      }
      break;
    }
    summary += (summary ? "\n" : "") + line;
  }
  return summary || text.slice(0, INLINE_SUMMARY_MAX_CHARS);
}

function replaceContent(msg: AgentMessage, text: string): AgentMessage {
  const content = (msg as { content?: unknown }).content;
  const replacementContent =
    typeof content === "string" || content === undefined ? text : [{ type: "text", text }];
  const record = msg as unknown as Record<string, unknown>;
  return { ...record, content: replacementContent } as AgentMessage;
}

/**
 * Externalize large tool results to files, replacing context entries with references.
 *
 * Call this in transformContext before the context budget enforcement.
 * Returns the number of externalized results.
 */
export function externalizeToolResults(params: {
  messages: AgentMessage[];
  workspaceDir: string;
  thresholdChars?: number;
}): number {
  const threshold = params.thresholdChars ?? EXTERNALIZE_THRESHOLD_CHARS;
  const outDir = path.join(params.workspaceDir, TOOL_RESULTS_DIR);
  let externalized = 0;

  for (let i = 0; i < params.messages.length; i++) {
    const msg = params.messages[i];
    if (!isToolResultMessage(msg)) {
      continue;
    }

    const text = getToolResultText(msg);
    if (!text || text.length < threshold) {
      continue;
    }

    const toolName = getToolName(msg);
    const callId = getToolCallId(msg);
    const fileName = `${callId}-${toolName}.md`.replace(/[^a-zA-Z0-9._-]/g, "_");
    const filePath = path.join(outDir, fileName);
    const relPath = `${TOOL_RESULTS_DIR}/${fileName}`;

    try {
      // Ensure directory exists
      if (!fs.existsSync(outDir)) {
        fs.mkdirSync(outDir, { recursive: true });
      }

      // Write full content to file
      fs.writeFileSync(filePath, text, "utf-8");

      // Replace context entry with compact reference
      const summary = buildSummaryLine(text);
      const sizeKB = (text.length / 1024).toFixed(1);
      const reference = [
        `[Tool result externalized: ${sizeKB}KB → ${relPath}]`,
        `Preview: ${summary}`,
        `Use read tool to access full content if needed.`,
      ].join("\n");

      params.messages[i] = replaceContent(msg, reference);
      externalized++;
    } catch (err) {
      // Non-fatal: if write fails, keep original content in context
      log.debug(
        `Failed to externalize tool result: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (externalized > 0) {
    log.debug(`Externalized ${externalized} tool results to ${outDir}`);
  }

  return externalized;
}
