import { readFileSync, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { assembleContextSnippet, rebuildTaskState } from "./src/context-assembly.js";
import {
  ContextMonitor,
  executeRebirth,
  getSessionPackages,
  triggerDistillation,
} from "./src/context-rebirth.js";
import { initDatabase } from "./src/db.js";
import { upsertFact } from "./src/facts-manager.js";
import {
  runNightlyConsolidation,
  shouldRunConsolidation,
  markConsolidationRan,
} from "./src/nightly-consolidation.js";
import type { OllamaConfig } from "./src/ollama.js";
import { writeProgress } from "./src/progress-extraction.js";
import { getActiveProjects, createProject } from "./src/project-identification.js";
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

// Proactive distillation: trigger every 30 min if enough new content
const DISTILL_INTERVAL_MS = 30 * 60 * 1000;
const MIN_MESSAGES_FOR_DISTILL = 3; // at least 3 assistant outputs

/**
 * Resolve workspace name from hook ctx.
 * ctx.workspaceDir is the absolute path (e.g. "/Users/x/.openclaw/workspace-watse-control").
 * Returns the basename (e.g. "workspace-watse-control"), or fallback to "workspace".
 */
function resolveWorkspace(ctx: { workspaceDir?: string }): string {
  if (ctx.workspaceDir) {
    return basename(ctx.workspaceDir);
  }
  return "workspace";
}

/**
 * Extract plain text from session messages (unknown[] from hook events).
 * When onlyConversation is true, only extract user/assistant messages
 * (skips system injections like TASK_STATE, bootstrap, etc.).
 */
function extractTextFromMessages(messages: unknown[], onlyConversation = false): string {
  const texts: string[] = [];
  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    const m = msg as Record<string, unknown>;
    if (onlyConversation && m.role !== "user" && m.role !== "assistant") continue;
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
    const db = initDatabase(cfg.dbPath);

    const smallModelConfig: OllamaConfig = {
      baseUrl: cfg.ollamaBaseUrl,
      model: cfg.smallModel,
      timeoutMs: 600_000, // 10min: qwen3.5 thinks before responding, needs more time
      noThink: true,
    };

    const largeModelConfig: OllamaConfig = {
      baseUrl: cfg.ollamaBaseUrl,
      model: cfg.largeModel,
      timeoutMs: 180_000,
    };

    // Per-session state, keyed by sessionId.
    // The plugin is a singleton shared across all agents — we must track state per session.
    interface SessionState {
      workspace: string;
      agentId: string;
      monitor: ContextMonitor | null;
      messages: string[];
      sessionConversation: string | null; // cached full conversation from session file
      lastDistillAt: number; // epoch ms of last distillation
      distilledMessageCount: number; // messages.length at last distillation
      distillBusy: boolean; // prevent concurrent distillation
    }
    const sessions = new Map<string, SessionState>();
    // Fallback "current" sessionId for hooks that don't receive sessionId (e.g. after_compaction)
    let currentSessionId: string | null = null;

    // Global Ollama lock: only one inference at a time (model can't handle concurrent requests well)
    let ollamaBusy = false;
    let ollamaBusyResolve: (() => void) | null = null;

    /** Wait for ollamaBusy to become false, with a timeout. Returns true if lock acquired. */
    function waitForOllamaLock(timeoutMs: number): Promise<boolean> {
      if (!ollamaBusy) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        const prevResolve = ollamaBusyResolve;
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(false);
          }
        }, timeoutMs);
        ollamaBusyResolve = () => {
          prevResolve?.();
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(true);
          }
        };
      });
    }

    function releaseOllamaLock(): void {
      ollamaBusy = false;
      if (ollamaBusyResolve) {
        const r = ollamaBusyResolve;
        ollamaBusyResolve = null;
        r();
      }
    }

    function getSession(sessionId: string): SessionState {
      let s = sessions.get(sessionId);
      if (!s) {
        s = {
          workspace: "workspace",
          agentId: "",
          monitor: null,
          messages: [],
          sessionConversation: null,
          lastDistillAt: 0,
          distilledMessageCount: 0,
          distillBusy: false,
        };
        sessions.set(sessionId, s);
      }
      return s;
    }

    /**
     * Read conversation text from the session JSONL file.
     * Returns user+assistant messages as a single string.
     * Used when sess.messages is empty (cold start after restart).
     */
    function readSessionConversation(agentId: string, sessionId: string): string | null {
      const sessionFile = join(
        homedir(),
        ".openclaw",
        "agents",
        agentId,
        "sessions",
        `${sessionId}.jsonl`,
      );
      if (!existsSync(sessionFile)) return null;

      try {
        const lines = readFileSync(sessionFile, "utf-8").split("\n");
        const parts: string[] = [];
        for (const line of lines) {
          if (!line.trim()) continue;
          const obj = JSON.parse(line);
          if (obj.type !== "message") continue;
          const msg = obj.message;
          if (!msg || (msg.role !== "user" && msg.role !== "assistant")) continue;
          const content = msg.content;
          let text = "";
          if (typeof content === "string") {
            text = content;
          } else if (Array.isArray(content)) {
            text = content
              .filter((p: any) => p?.type === "text" && p.text)
              .map((p: any) => p.text)
              .join(" ");
          }
          if (text.trim()) {
            parts.push(`${msg.role}: ${text}`);
          }
        }
        return parts.length > 0 ? parts.join("\n") : null;
      } catch {
        return null;
      }
    }

    api.logger.info(`task-memory: initialized (db: ${cfg.dbPath})`);

    // ── Register tools: task_memory_search, task_memory_get ───
    // Tools get ctx.workspaceDir at call time; for now pass undefined (searches all workspaces)
    api.registerTool(
      () => [
        createTaskMemorySearchTool(db, undefined as any),
        createTaskMemoryGetTool(db, undefined as any),
      ],
      { names: ["task_memory_search", "task_memory_get"] },
    );

    // ── before_agent_start: inject TASK_STATE overview ──────────
    api.on(
      "before_agent_start",
      async (event: { prompt: string }, ctx: { sessionId?: string; workspaceDir?: string }) => {
        if (!event.prompt || event.prompt.length < 5) return;

        const workspace = resolveWorkspace(ctx);
        const sessionId = ctx.sessionId ?? `sess-${Date.now()}`;

        // Initialize per-session state (preserve monitor + messages across agent runs)
        const sess = getSession(sessionId);
        sess.workspace = workspace;
        currentSessionId = sessionId;
        try {
          const snippet = assembleContextSnippet(db, 1, undefined, workspace);
          if (!snippet) return;

          api.logger.info?.(
            `task-memory: injecting TASK_STATE (ws: ${workspace}, dir: ${ctx.workspaceDir ?? "undefined"})`,
          );
          return { prependContext: `<task-state>\n${snippet}\n</task-state>` };
        } catch (err) {
          api.logger.warn?.(`task-memory: before_agent_start failed: ${String(err)}`);
        }
      },
    );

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
        ctx: { sessionId?: string; workspaceDir?: string; agentId?: string },
      ) => {
        const sessionId = ctx.sessionId ?? currentSessionId ?? `sess-${Date.now()}`;
        const sess = getSession(sessionId);
        // Cache workspace and agentId from ctx
        if (ctx.workspaceDir) sess.workspace = resolveWorkspace(ctx);
        if (ctx.agentId) sess.agentId = ctx.agentId;

        // Accumulate messages for distillation segments
        if (event.assistantTexts) {
          for (const text of event.assistantTexts) {
            sess.messages.push(`assistant: ${text}`);
          }
        }

        // ── Proactive distillation: time-based, independent of compaction ──
        // For large context windows (e.g. 272k), compaction may never fire.
        // Distill every 30 min if there's enough new content since last distill.
        const now = Date.now();
        const newMessages = sess.messages.length - sess.distilledMessageCount;
        const hasEnoughNewContent = newMessages >= MIN_MESSAGES_FOR_DISTILL;
        const intervalElapsed = now - sess.lastDistillAt >= DISTILL_INTERVAL_MS;
        if (hasEnoughNewContent && intervalElapsed && !sess.distillBusy && !ollamaBusy) {
          sess.distillBusy = true;
          ollamaBusy = true;
          const workspace = sess.workspace;
          // Use full session conversation when in-memory messages are sparse
          let capturedMessages = sess.messages.join("\n");
          if (capturedMessages.length < 2000 && sess.agentId) {
            if (!sess.sessionConversation) {
              sess.sessionConversation = readSessionConversation(sess.agentId, sessionId);
            }
            if (sess.sessionConversation) {
              capturedMessages = sess.sessionConversation + "\n" + capturedMessages;
            }
          }
          const distilledCount = sess.messages.length;

          // Fire-and-forget: don't block llm_output
          void (async () => {
            try {
              const projects = getActiveProjects(db, workspace);
              await triggerDistillation({
                db,
                sessionId,
                triggerPct: 50, // proactive pass
                conversationSegment: capturedMessages,
                previousSummary: sess.monitor?.lastSummary,
                existingProjects: projects.map((p) => ({
                  id: p.id,
                  name: p.name,
                  aliases: p.aliases,
                  status: p.status,
                })),
                ollamaConfig: smallModelConfig, // 9b: already loaded, no model swap needed
              });

              sess.lastDistillAt = Date.now();
              sess.distilledMessageCount = distilledCount;

              // Rebuild TASK_STATE after proactive distillation
              const taskStatePath = join(homedir(), ".openclaw", workspace, "TASK_STATE.md");
              rebuildTaskState(db, taskStatePath, 2000, workspace);

              api.logger.info?.(
                `task-memory: proactive distillation done (ws: ${workspace}, msgs: ${distilledCount})`,
              );
            } catch (err) {
              api.logger.warn?.(`task-memory: proactive distillation failed: ${String(err)}`);
            } finally {
              sess.distillBusy = false;
              releaseOllamaLock();
            }
          })();
        }

        // ── Context monitor: threshold-based distillation (30%/60%) ──
        if (ollamaBusy) return; // another distillation in progress
        const assistantUsage = (event.lastAssistant as any)?.usage;
        if (!assistantUsage) return;

        const contextTokens = calculateContextTokens(assistantUsage);
        if (contextTokens <= 0) return;

        if (!sess.monitor) {
          const projects = getActiveProjects(db, sess.workspace);
          sess.monitor = new ContextMonitor(
            sessionId,
            cfg.dbPath,
            smallModelConfig, // 9b: already in VRAM, avoids model swap + timeout
            projects.map((p) => ({
              id: p.id,
              name: p.name,
              aliases: p.aliases,
              status: p.status,
            })),
            api.logger,
          );
        }

        // Use full session conversation (from file) when available, not just post-restart messages.
        // This solves the cold-start problem: after restart, sess.messages is empty but the
        // session file has the full conversation history needed for meaningful distillation.
        let allText = sess.messages.join("\n");
        if (allText.length < 2000 && sess.agentId) {
          if (!sess.sessionConversation) {
            sess.sessionConversation = readSessionConversation(sess.agentId, sessionId);
          }
          if (sess.sessionConversation) {
            allText = sess.sessionConversation + "\n" + allText;
          }
        }
        const pct = (contextTokens / cfg.contextWindow) * 100;

        ollamaBusy = true;
        let triggered: boolean;
        try {
          triggered = await sess.monitor.checkAndTrigger({
            contextTokensUsed: contextTokens,
            contextWindow: cfg.contextWindow,
            getConversationSegment: (fromPct: number, toPct: number) => {
              const startIdx = Math.floor((fromPct / 100) * allText.length);
              const endIdx = Math.floor((toPct / 100) * allText.length);
              return allText.slice(startIdx, endIdx);
            },
          });
        } finally {
          releaseOllamaLock();
        }

        if (triggered) {
          // Rebuild TASK_STATE after successful distillation
          try {
            const taskStatePath = join(homedir(), ".openclaw", sess.workspace, "TASK_STATE.md");
            rebuildTaskState(db, taskStatePath, 2000, sess.workspace);
          } catch (err) {
            api.logger.info?.(
              `task-memory: TASK_STATE rebuild after distillation failed: ${String(err)}`,
            );
          }
        }
        const newMsgsForCompaction = sess.messages.length - sess.distilledMessageCount;
        if (
          triggered &&
          pct >= 60 &&
          sess.monitor.lastSummary &&
          newMsgsForCompaction >= MIN_MESSAGES_FOR_DISTILL
        ) {
          api.logger.info?.("task-memory: requesting compaction with distillation results");
          void api.requestCompaction({
            sessionId,
            customInstructions: [
              "以下是经过语义分析的对话精华，请以此为基础生成摘要，丢弃工具调用的原始输出，只保留结论性信息：",
              sess.monitor.lastSummary,
            ].join("\n"),
          });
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
        ctx: { sessionId?: string; sessionKey?: string; workspaceDir?: string },
      ) => {
        // Resolve sessionId — before_compaction may only get sessionKey from the system
        const sessionId = ctx.sessionId ?? currentSessionId ?? `sess-${Date.now()}`;
        const sess = sessions.get(sessionId);
        // Workspace: prefer ctx.workspaceDir if provided, else use cached from before_agent_start
        const workspace = ctx.workspaceDir
          ? resolveWorkspace(ctx)
          : (sess?.workspace ?? "workspace");
        const taskStatePath = join(homedir(), ".openclaw", workspace, "TASK_STATE.md");

        api.logger.info?.(
          `task-memory: before_compaction (ws: ${workspace}, sessionId: ${sessionId}, cached: ${sess ? "yes" : "no"})`,
        );

        // ── Guard: skip if no meaningful new conversation ──
        // 1. No session or no messages → no activity this session
        // 2. Not enough new messages since last distillation
        // 3. Less than 30 min since last distillation (prevents rapid-fire on idle agent restarts)
        const newMsgCount = sess ? sess.messages.length - sess.distilledMessageCount : 0;
        const timeSinceLastDistill = sess ? Date.now() - sess.lastDistillAt : Infinity;
        if (
          !sess ||
          sess.messages.length === 0 ||
          (newMsgCount < MIN_MESSAGES_FOR_DISTILL && timeSinceLastDistill < DISTILL_INTERVAL_MS)
        ) {
          api.logger.info?.(
            `task-memory: skipping compaction distillation (msgs: ${sess?.messages.length ?? 0}, new: ${newMsgCount}, interval: ${Math.round(timeSinceLastDistill / 1000)}s)`,
          );
          return;
        }

        // ── Pass 3: final distillation using full pre-compaction messages ──
        // Wait up to 30s for any in-flight Ollama call to finish (e.g. proactive distillation).
        // Pass 3 is the most critical — skipping it loses the final context segment.
        if (ollamaBusy) {
          api.logger.info?.(
            "task-memory: waiting for ollama lock before compaction distillation...",
          );
          const acquired = await waitForOllamaLock(30_000);
          if (!acquired) {
            api.logger.warn?.(
              "task-memory: ollama lock timeout; proceeding with compaction distillation anyway",
            );
          }
        }
        ollamaBusy = true;
        try {
          const conversationText = event.messages
            ? extractTextFromMessages(event.messages)
            : sess.messages.join("\n");

          if (conversationText.length > 100) {
            // Extract the segment from 60% onward (pass 3 covers the tail)
            const segmentStart = Math.floor(conversationText.length * 0.6);
            const segment = conversationText.slice(segmentStart);

            const projects = getActiveProjects(db, workspace);
            await triggerDistillation({
              db,
              sessionId,
              triggerPct: 90,
              conversationSegment: segment,
              previousSummary: sess.monitor?.lastSummary,
              existingProjects: projects.map((p) => ({
                id: p.id,
                name: p.name,
                aliases: p.aliases,
                status: p.status,
              })),
              ollamaConfig: smallModelConfig, // 9b: already in VRAM, avoids timeout
            });

            sess.lastDistillAt = Date.now();
            sess.distilledMessageCount = sess.messages.length;
            api.logger.info?.("task-memory: compaction-time distillation (pass 3) done");
          }
        } catch (err) {
          api.logger.warn?.(`task-memory: compaction-time distillation failed: ${String(err)}`);
        }

        // ── Execute Rebirth: merge all packages → handover text ──
        let handoverContext = "";
        try {
          const result = await executeRebirth({
            db,
            sessionId,
            taskStatePath,
            mergeModelConfig: smallModelConfig,
          });

          handoverContext = result.handoverContext || "";
          if (handoverContext) {
            api.logger.info?.(
              `task-memory: Context Rebirth executed, handover: ${handoverContext.length} chars`,
            );
          }
        } catch (err) {
          api.logger.warn?.(`task-memory: Context Rebirth failed: ${String(err)}`);
        } finally {
          releaseOllamaLock();
        }

        // ── Create missing projects from distillation task_changes ──
        // Distillation may identify new projects (e.g. "每日招标信息汇报系统") that
        // don't exist in the projects table yet. Create them so TASK_STATE is populated.
        try {
          const packages = getSessionPackages(db, sessionId);
          for (const pkg of packages) {
            if (!pkg.task_changes) continue;
            const changes = JSON.parse(pkg.task_changes) as Array<{ project_name?: string }>;
            for (const tc of changes) {
              if (!tc.project_name) continue;
              const nameLower = tc.project_name.toLowerCase();
              const existing = getActiveProjects(db, workspace).find(
                (p) =>
                  p.name.toLowerCase() === nameLower ||
                  p.aliases.some((a: string) => a.toLowerCase() === nameLower),
              );
              if (!existing) {
                createProject(db, {
                  name: tc.project_name,
                  firstMentionedAt: new Date().toISOString().slice(0, 10),
                  workspace,
                });
                api.logger.info?.(
                  `task-memory: auto-created project "${tc.project_name}" from distillation task_changes`,
                );
              }
            }
          }
        } catch (err) {
          api.logger.warn?.(
            `task-memory: project creation from task_changes failed: ${String(err)}`,
          );
        }

        // ── Rebuild TASK_STATE and append handover context ──
        try {
          rebuildTaskState(db, taskStatePath, 2000, workspace);
          // Append handover context so the next before_agent_start injects it
          if (handoverContext) {
            const { appendFileSync } = await import("node:fs");
            appendFileSync(taskStatePath, `\n\n## 上次会话交接\n${handoverContext}\n`, "utf-8");
            api.logger.info?.("task-memory: handover context appended to TASK_STATE.md");
          }
        } catch (err) {
          api.logger.warn?.(`task-memory: TASK_STATE rebuild failed: ${String(err)}`);
        }
      },
    );

    // ── after_compaction: reset for fresh distillation cycle ──
    // IMPORTANT: Do NOT null out sess.monitor here — transform_context needs it
    // to inject distillation summaries into the new context window. Only reset
    // the triggered thresholds so the monitor can fire again for the next cycle.
    api.on("after_compaction", async (_event: unknown, ctx: { sessionId?: string }) => {
      const sessionId = ctx.sessionId ?? currentSessionId;
      if (sessionId) {
        const sess = sessions.get(sessionId);
        if (sess) {
          sess.messages = [];
          sess.distilledMessageCount = 0;
          // Keep monitor alive (transform_context reads packages via sessionId)
          // but allow it to re-trigger at 30%/60% in the new cycle
        }
      }
      api.logger.info?.(
        "task-memory: compaction cycle reset (monitor preserved for transform_context)",
      );
    });

    // ── transform_context: replace old messages with distillation summaries ──
    api.on("transform_context", (event: { messages: unknown[]; contextWindowTokens: number }) => {
      try {
        const messages = event.messages as Array<Record<string, unknown>>;
        if (!messages || messages.length < 10) return; // Too few messages to bother

        // Find the latest session's distillation packages
        const sessionId = currentSessionId;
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
      async (
        event: { messages: unknown[]; success: boolean },
        ctx: { sessionId?: string; workspaceDir?: string },
      ) => {
        if (!event.success || !event.messages || event.messages.length === 0) return;

        try {
          const sessionId = ctx.sessionId ?? `sess-${Date.now()}`;
          const sess = sessions.get(sessionId);
          const workspace = ctx.workspaceDir
            ? resolveWorkspace(ctx)
            : (sess?.workspace ?? "workspace");

          const transcript = extractTextFromMessages(event.messages);
          if (transcript.length === 0) return;

          // Run signal classification (async, best-effort)
          const projects = getActiveProjects(db, workspace);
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
              workspace,
            });
          }

          // Write task signals as progress and update completion status
          for (const t of signals.taskSignals) {
            let project = projects.find(
              (p) =>
                p.name.toLowerCase() === t.projectName.toLowerCase() ||
                p.aliases.some((a: string) => a.toLowerCase() === t.projectName.toLowerCase()),
            );

            // Auto-create project if not found
            if (!project && t.projectName) {
              project = createProject(db, {
                name: t.projectName,
                firstMentionedAt: new Date().toISOString().slice(0, 10),
                workspace,
              });
              // Refresh projects list so subsequent signals can match
              projects.push(project);
              api.logger.info?.(
                `task-memory: auto-created project "${t.projectName}" in ${workspace}`,
              );
            }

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
          // Delay session cleanup: before_compaction may still need this session state.
          // Schedule deletion after 60s to give compaction hooks time to run.
          setTimeout(() => {
            sessions.delete(sessionId);
          }, 60_000);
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
      if (ollamaBusy) return;
      lastWisdomDistill = now;
      ollamaBusy = true;

      try {
        const result = await distillAllProjects({
          db,
          ollamaConfig: smallModelConfig, // 9b: already in VRAM, avoids timeout
          logger: api.logger,
        });

        if (result.totalCreated > 0 || result.totalUpdated > 0) {
          api.logger.info?.(
            `task-memory: wisdom heartbeat: ${result.totalCreated} new, ${result.totalUpdated} updated across ${result.projectsProcessed} projects`,
          );
        }
      } catch (err) {
        api.logger.warn?.(`task-memory: wisdom heartbeat failed: ${String(err)}`);
      } finally {
        releaseOllamaLock();
      }
    });

    // ── heartbeat: nightly memory consolidation (/dream) ────────
    api.on("heartbeat", async () => {
      if (!shouldRunConsolidation()) return;
      if (ollamaBusy) return;

      ollamaBusy = true;
      markConsolidationRan();

      try {
        // Run for all workspaces that have memory directories
        const openclawDir = join(homedir(), ".openclaw");
        const workspaceDirs = readdirSync(openclawDir)
          .filter((d) => d.startsWith("workspace") && existsSync(join(openclawDir, d, "memory")))
          .map((d) => join(openclawDir, d));

        for (const wsDir of workspaceDirs) {
          try {
            const result = await runNightlyConsolidation({
              db,
              workspaceDir: wsDir,
              ollamaConfig: smallModelConfig,
              logger: api.logger,
            });
            if (result.dailySummaryUpdated || result.memoryMdUpdated) {
              api.logger.info?.(
                `nightly consolidation (${basename(wsDir)}): ` +
                  `${result.sessionLogsProcessed} logs consolidated, ` +
                  `MEMORY.md ${result.memoryMdUpdated ? "updated" : "unchanged"}, ` +
                  `cleaned ${result.cleanedSessionLogs + result.cleanedRebirthPackages + result.cleanedToolResults} old entries`,
              );
            }
          } catch (err) {
            api.logger.warn?.(`nightly consolidation (${basename(wsDir)}) failed: ${String(err)}`);
          }
        }
      } catch (err) {
        api.logger.warn?.(`nightly consolidation failed: ${String(err)}`);
      } finally {
        releaseOllamaLock();
      }
    });

    // ── Service lifecycle ───────────────────────────────────────
    api.registerService({
      id: "task-memory",
      start: async () => {
        // Start the memory visualization UI server
        const { startUIServer } = await import("./ui/server.js");
        await startUIServer(db, { logger: api.logger });
        api.logger.info("task-memory: service started");
      },
      stop: async () => {
        const { stopUIServer } = await import("./ui/server.js");
        await stopUIServer();
        db.close();
        api.logger.info("task-memory: service stopped");
      },
    });
  },
};

export default taskMemoryPlugin;
