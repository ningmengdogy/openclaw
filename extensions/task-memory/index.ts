import { homedir } from "node:os";
import { join } from "node:path";
import { assembleContextSnippet, rebuildTaskState } from "./src/context-assembly.js";
import {
  ContextMonitor,
  executeRebirth,
  getSessionPackages,
  triggerDistillation,
} from "./src/context-rebirth.js";
import { initDatabase } from "./src/db.js";
import { upsertFact } from "./src/facts-manager.js";
import type { OllamaConfig } from "./src/ollama.js";
import { writeProgress } from "./src/progress-extraction.js";
import { getActiveProjects } from "./src/project-identification.js";
import { classifyTopicSignals } from "./src/signal-classifier.js";
import { createTaskMemorySearchTool, createTaskMemoryGetTool } from "./src/tools.js";
import type { TaskMemoryConfig } from "./src/types.js";
import { distillAllProjects } from "./src/wisdom-distillation.js";

const DEFAULTS: Required<TaskMemoryConfig> = {
  dbPath: join(homedir(), ".openclaw", "task-memory", "db.sqlite"),
  ollamaBaseUrl: "http://127.0.0.1:11434",
  smallModel: "qwen3.5:9b",
  largeModel: "qwen2.5:14b",
  workspace: "",
  contextWindow: 256_000,
};

/**
 * Detect workspace name from the OpenClaw workspace directory path.
 * e.g. "~/.openclaw/workspace-watse-control" → "workspace-watse-control"
 *      "~/.openclaw/workspace" → "workspace"
 */
function detectWorkspace(api: any): string {
  // Try api.source path (plugin install location may contain workspace dir)
  // Fallback: scan process.env or cwd for workspace hints
  try {
    const cwd = process.cwd();
    const match = cwd.match(/\.openclaw\/(workspace[-\w]*)/);
    if (match) return match[1];
  } catch {
    /* ignore */
  }
  return "workspace";
}

/**
 * Extract plain text from session messages (unknown[] from hook events).
 */
function extractTextFromMessages(messages: unknown[]): string {
  const texts: string[] = [];
  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    const m = msg as Record<string, unknown>;
    if (typeof m.content === "string") {
      texts.push(`${m.role}: ${m.content}`);
    } else if (Array.isArray(m.content)) {
      for (const block of m.content) {
        if (block && typeof block === "object" && "text" in block) {
          texts.push(`${m.role}: ${(block as any).text}`);
        }
      }
    }
  }
  return texts.join("\n");
}

/**
 * Calculate context tokens from a single LLM call's assistant usage.
 * Mirrors the SDK's calculateContextTokens() formula.
 */
function calculateContextTokens(usage: Record<string, unknown>): number {
  if (typeof usage.totalTokens === "number" && usage.totalTokens > 0) {
    return usage.totalTokens;
  }
  return (
    (typeof usage.input === "number" ? usage.input : 0) +
    (typeof usage.output === "number" ? usage.output : 0) +
    (typeof usage.cacheRead === "number" ? usage.cacheRead : 0) +
    (typeof usage.cacheWrite === "number" ? usage.cacheWrite : 0)
  );
}

const taskMemoryPlugin = {
  id: "task-memory",
  name: "Task Memory",
  description: "Project tracking, progress, wisdom, facts, and Context Rebirth",

  register(api: any) {
    const cfg: Required<TaskMemoryConfig> = { ...DEFAULTS, ...api.pluginConfig };
    if (!cfg.workspace) cfg.workspace = detectWorkspace(api);
    const db = initDatabase(cfg.dbPath);
    const taskStatePath = join(homedir(), ".openclaw", cfg.workspace, "TASK_STATE.md");

    const smallModelConfig: OllamaConfig = {
      baseUrl: cfg.ollamaBaseUrl,
      model: cfg.smallModel,
      timeoutMs: 120_000,
      noThink: true,
    };

    const largeModelConfig: OllamaConfig = {
      baseUrl: cfg.ollamaBaseUrl,
      model: cfg.largeModel,
      timeoutMs: 180_000,
    };

    // Per-session state (reset on agent start and after compaction)
    let contextMonitor: ContextMonitor | null = null;
    let sessionMessages: string[] = [];

    api.logger.info(`task-memory: initialized (db: ${cfg.dbPath})`);

    // ── Register tools: task_memory_search, task_memory_get ───
    api.registerTool(
      () => [
        createTaskMemorySearchTool(db, cfg.workspace),
        createTaskMemoryGetTool(db, cfg.workspace),
      ],
      { names: ["task_memory_search", "task_memory_get"] },
    );

    // ── before_agent_start: inject TASK_STATE overview ──────────
    api.on("before_agent_start", async (event: { prompt: string }) => {
      if (!event.prompt || event.prompt.length < 5) return;

      // Reset per-session state
      sessionMessages = [];
      contextMonitor = null;

      try {
        const snippet = assembleContextSnippet(db, 1, undefined, cfg.workspace);
        if (!snippet) return;

        api.logger.info?.("task-memory: injecting TASK_STATE into context");
        return { prependContext: `<task-state>\n${snippet}\n</task-state>` };
      } catch (err) {
        api.logger.warn?.(`task-memory: before_agent_start failed: ${String(err)}`);
      }
    });

    // ── llm_output: track context usage for proactive distillation ──
    api.on(
      "llm_output",
      async (
        event: {
          sessionId: string;
          assistantTexts: string[];
          lastAssistant?: Record<string, unknown>;
          usage?: Record<string, unknown>;
        },
        ctx: { sessionId?: string },
      ) => {
        // Accumulate messages for distillation segments
        if (event.assistantTexts) {
          for (const text of event.assistantTexts) {
            sessionMessages.push(`assistant: ${text}`);
          }
        }

        // Extract per-call context tokens from lastAssistant.usage
        // (same data source as SDK's shouldCompact)
        const assistantUsage = (event.lastAssistant as any)?.usage;
        if (!assistantUsage) return;

        const contextTokens = calculateContextTokens(assistantUsage);
        if (contextTokens <= 0) return;

        // Initialize context monitor on first output with usage info
        if (!contextMonitor && ctx.sessionId) {
          const projects = getActiveProjects(db);
          contextMonitor = new ContextMonitor(
            ctx.sessionId,
            cfg.dbPath,
            largeModelConfig,
            projects.map((p) => ({
              id: p.id,
              name: p.name,
              aliases: p.aliases,
              status: p.status,
            })),
            api.logger,
          );
        }

        // Check 30% / 60% thresholds (90% is handled by before_compaction)
        if (contextMonitor) {
          const allText = sessionMessages.join("\n");
          const pct = (contextTokens / cfg.contextWindow) * 100;

          const triggered = await contextMonitor.checkAndTrigger({
            contextTokensUsed: contextTokens,
            contextWindow: cfg.contextWindow,
            getConversationSegment: (fromPct: number, toPct: number) => {
              const startIdx = Math.floor((fromPct / 100) * allText.length);
              const endIdx = Math.floor((toPct / 100) * allText.length);
              return allText.slice(startIdx, endIdx);
            },
          });

          // After 60% distillation, request compaction with distillation results
          // so the compaction summary is guided by our semantic analysis.
          if (triggered && pct >= 60 && ctx.sessionId && contextMonitor.lastSummary) {
            api.logger.info?.("task-memory: requesting compaction with distillation results");
            void api.requestCompaction({
              sessionId: ctx.sessionId,
              customInstructions: [
                "以下是经过语义分析的对话精华，请以此为基础生成摘要，丢弃工具调用的原始输出，只保留结论性信息：",
                contextMonitor.lastSummary,
              ].join("\n"),
            });
          }
        }
      },
    );

    // ── before_compaction: final distillation pass + Rebirth ────────
    api.on(
      "before_compaction",
      async (
        event: {
          messageCount: number;
          compactingCount?: number;
          tokenCount?: number;
          messages?: unknown[];
          sessionFile?: string;
        },
        ctx: { sessionId?: string },
      ) => {
        const sessionId = ctx.sessionId ?? `sess-${Date.now()}`;

        // ── Pass 3: final distillation using full pre-compaction messages ──
        // This replaces the old 90% threshold — runs at the exact moment the
        // system triggers compaction, with the complete conversation available.
        try {
          const conversationText = event.messages
            ? extractTextFromMessages(event.messages)
            : sessionMessages.join("\n");

          if (conversationText.length > 100) {
            // Extract the segment from 60% onward (pass 3 covers the tail)
            const segmentStart = Math.floor(conversationText.length * 0.6);
            const segment = conversationText.slice(segmentStart);

            const projects = getActiveProjects(db);
            await triggerDistillation({
              db,
              sessionId,
              triggerPct: 90,
              conversationSegment: segment,
              previousSummary: contextMonitor?.lastSummary,
              existingProjects: projects.map((p) => ({
                id: p.id,
                name: p.name,
                aliases: p.aliases,
                status: p.status,
              })),
              ollamaConfig: largeModelConfig,
            });

            api.logger.info?.("task-memory: compaction-time distillation (pass 3) done");
          }
        } catch (err) {
          api.logger.warn?.(`task-memory: compaction-time distillation failed: ${String(err)}`);
        }

        // ── Execute Rebirth: merge all packages → handover text ──
        try {
          const result = await executeRebirth({
            db,
            sessionId,
            taskStatePath,
            mergeModelConfig: smallModelConfig,
          });

          if (result.handoverContext) {
            api.logger.info?.(
              `task-memory: Context Rebirth executed, handover: ${result.handoverContext.length} chars`,
            );
          }
        } catch (err) {
          api.logger.warn?.(`task-memory: Context Rebirth failed: ${String(err)}`);
        }

        // ── Always rebuild TASK_STATE before compaction ──
        try {
          rebuildTaskState(db, taskStatePath, 2000, cfg.workspace);
        } catch (err) {
          api.logger.warn?.(`task-memory: TASK_STATE rebuild failed: ${String(err)}`);
        }
      },
    );

    // ── after_compaction: reset monitor for fresh distillation cycle ──
    api.on("after_compaction", async () => {
      contextMonitor = null;
      sessionMessages = [];
      api.logger.info?.("task-memory: monitor reset after compaction");
    });

    // ── transform_context: replace old messages with distillation summaries ──
    api.on("transform_context", (event: { messages: unknown[]; contextWindowTokens: number }) => {
      try {
        const messages = event.messages as Array<Record<string, unknown>>;
        if (!messages || messages.length < 10) return; // Too few messages to bother

        // Find the latest session's distillation packages
        const sessionId = contextMonitor?.sessionId;
        if (!sessionId) return;

        const packages = getSessionPackages(db, sessionId);
        if (packages.length === 0) return;

        // Build merged summary from distillation results
        const summaryParts: string[] = [];
        for (const pkg of packages) {
          if (pkg.core_conclusions) summaryParts.push(pkg.core_conclusions);
        }
        const lastPkg = packages[packages.length - 1];
        if (lastPkg.current_topic) {
          summaryParts.push(`Current topic: ${lastPkg.current_topic}`);
        }
        const summary = summaryParts.join("\n");
        if (!summary) return;

        // Strategy: keep first message (system prompt) + last N messages (recent turns),
        // replace everything in between with the distillation summary.
        const keepLastCount = 8; // ~4 recent turns (user+assistant pairs)
        if (messages.length <= keepLastCount + 2) return;

        const firstMessage = messages[0];
        const recentMessages = messages.slice(-keepLastCount);

        // Also compact old tool results in the "middle" section that we're replacing
        const summaryMessage = {
          role: "user",
          content: [
            {
              type: "text",
              text: `<distillation-summary>\nThe following is a distilled summary of the earlier conversation (${messages.length - keepLastCount - 1} messages compressed):\n\n${summary}\n</distillation-summary>`,
            },
          ],
        };

        api.logger.info?.(
          `task-memory: transform_context replacing ${messages.length - keepLastCount - 1} old messages with distillation summary (${summary.length} chars)`,
        );

        return {
          messages: [firstMessage, summaryMessage, ...recentMessages],
        };
      } catch (err) {
        api.logger.warn?.(`task-memory: transform_context failed: ${String(err)}`);
        return undefined;
      }
    });

    // ── agent_end: extract signals and write to SQLite ──────────
    api.on(
      "agent_end",
      async (event: { messages: unknown[]; success: boolean }, ctx: { sessionId?: string }) => {
        if (!event.success || !event.messages || event.messages.length === 0) return;

        try {
          const sessionId = ctx.sessionId ?? `sess-${Date.now()}`;

          const transcript = extractTextFromMessages(event.messages);
          if (transcript.length === 0) return;

          // Run signal classification (async, best-effort)
          const projects = getActiveProjects(db);
          const signals = await classifyTopicSignals({
            topicContent: transcript.slice(-3000),
            existingProjects: projects,
            ollamaConfig: smallModelConfig,
          });

          // Write fact signals
          for (const f of signals.factSignals) {
            upsertFact(db, {
              factType: f.factType,
              subject: f.subject,
              predicate: f.predicate,
              value: f.value,
              sessionId,
              workspace: cfg.workspace,
            });
          }

          // Write task signals as progress and update completion status
          for (const t of signals.taskSignals) {
            const project = projects.find(
              (p) =>
                p.name.toLowerCase() === t.projectName.toLowerCase() ||
                p.aliases.some((a: string) => a.toLowerCase() === t.projectName.toLowerCase()),
            );
            if (project) {
              if (t.signalType === "completion") {
                // Mark matching next_steps as done
                db.prepare(
                  `UPDATE next_steps SET status = 'done', completed_at = datetime('now')
                   WHERE project_id = ? AND status = 'pending'`,
                ).run(project.id);
                // Update project status to completed
                db.prepare(
                  `UPDATE projects SET status = 'completed', updated_at = datetime('now')
                   WHERE id = ?`,
                ).run(project.id);
                writeProgress(db, {
                  projectId: project.id,
                  sessionId,
                  workDone: t.description,
                  nextActions: "",
                  significance: 0.9,
                });
              } else {
                writeProgress(db, {
                  projectId: project.id,
                  sessionId,
                  workDone: t.description,
                  nextActions: t.description,
                  significance: 0.5,
                });
              }
            }
          }

          if (signals.taskSignals.length > 0 || signals.factSignals.length > 0) {
            api.logger.info?.(
              `task-memory: extracted ${signals.taskSignals.length} task + ${signals.factSignals.length} fact signals`,
            );
          }
        } catch (err) {
          api.logger.warn?.(`task-memory: agent_end signal extraction failed: ${String(err)}`);
        }
      },
    );

    // ── heartbeat: periodic wisdom distillation ─────────────────
    let lastWisdomDistill = 0;
    const WISDOM_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours

    api.on("heartbeat", async () => {
      const now = Date.now();
      if (now - lastWisdomDistill < WISDOM_INTERVAL_MS) return;
      lastWisdomDistill = now;

      try {
        const result = await distillAllProjects({
          db,
          ollamaConfig: largeModelConfig,
          logger: api.logger,
        });

        if (result.totalCreated > 0 || result.totalUpdated > 0) {
          api.logger.info?.(
            `task-memory: wisdom heartbeat: ${result.totalCreated} new, ${result.totalUpdated} updated across ${result.projectsProcessed} projects`,
          );
        }
      } catch (err) {
        api.logger.warn?.(`task-memory: wisdom heartbeat failed: ${String(err)}`);
      }
    });

    // ── Service lifecycle ───────────────────────────────────────
    api.registerService({
      id: "task-memory",
      start: () => {
        api.logger.info("task-memory: service started");
      },
      stop: () => {
        db.close();
        api.logger.info("task-memory: service stopped");
      },
    });
  },
};

export default taskMemoryPlugin;
