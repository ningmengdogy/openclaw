import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
/**
 * Seed task-memory database from existing workspace memory files.
 * Run: bun extensions/task-memory/scripts/seed-from-existing.ts
 */
import { DatabaseSync } from "node:sqlite";
import { initDatabase } from "../src/db.js";
import { upsertFact } from "../src/facts-manager.js";
import { writeProgress } from "../src/progress-extraction.js";
import { createProject, getActiveProjects } from "../src/project-identification.js";
import { upsertWisdom } from "../src/wisdom-distillation.js";

const DB_PATH = join(process.env.HOME!, ".openclaw", "task-memory", "db.sqlite");
const WORKSPACE_MEMORY = join(process.env.HOME!, ".openclaw", "workspace", "memory");

const db = initDatabase(DB_PATH);

// Check current state
const existingProjects = getActiveProjects(db);
console.log(`Current DB: ${existingProjects.length} projects`);

// ── 1. Create projects from known context ────────────────────

const projectSeeds = [
  {
    name: "OpenClaw",
    aliases: ["openclaw", "数字分身"],
    description: "OpenClaw 数字分身代理系统 — 多通道、多模型、插件化的 AI 助手平台",
    firstMentionedAt: "2026-03-05",
  },
  {
    name: "Task Memory Plugin",
    aliases: ["task-memory", "任务记忆插件", "任务记忆"],
    description: "OpenClaw 任务记忆插件 — 跨会话项目追踪、经验沉淀、Context Rebirth",
    firstMentionedAt: "2026-03-07",
  },
  {
    name: "Voice-to-Text Skill",
    aliases: ["voice_to_text", "语音转文字", "recorder"],
    description: "基于 Whisper + 千问 API 的音频转录和角色分析技能",
    firstMentionedAt: "2026-03-06",
  },
  {
    name: "Elon Agent Setup",
    aliases: ["elon", "agent-setup"],
    description: "OpenClaw Agent 'Elon' 的初始配置 — 模型选择、工具启用、权限配置",
    firstMentionedAt: "2026-03-05",
  },
];

const projects: Record<string, string> = {}; // name -> id

for (const seed of projectSeeds) {
  const existing = existingProjects.find(
    (p) => p.name === seed.name || p.aliases.some((a) => seed.aliases.includes(a)),
  );
  if (existing) {
    projects[seed.name] = existing.id;
    console.log(`  skip: "${seed.name}" already exists (${existing.id})`);
    continue;
  }
  const p = createProject(db, seed);
  projects[seed.name] = p.id;
  console.log(`  created: "${seed.name}" (${p.id})`);
}

// ── 2. Import progress from workspace memory sessions ────────

const sessionFiles = readdirSync(WORKSPACE_MEMORY)
  .filter((f) => f.endsWith(".md"))
  .sort();

console.log(`\nWorkspace memory files: ${sessionFiles.length}`);

for (const file of sessionFiles) {
  const content = readFileSync(join(WORKSPACE_MEMORY, file), "utf-8");

  // Extract session metadata
  const sessionIdMatch = content.match(/Session ID:\s*(\S+)/);
  const sessionId = sessionIdMatch?.[1] ?? file.replace(".md", "");
  const dateMatch = file.match(/^(\d{4}-\d{2}-\d{2})/);
  const date = dateMatch?.[1] ?? "2026-03-05";

  // Classify which project this session belongs to
  const lc = content.toLowerCase();

  if (
    lc.includes("voice") ||
    lc.includes("whisper") ||
    lc.includes("转录") ||
    lc.includes("audio_transcriber")
  ) {
    writeProgress(db, {
      projectId: projects["Voice-to-Text Skill"],
      sessionId,
      workDone: extractWorkDone(content, "voice-to-text"),
      nextActions: "继续完善语音转文字功能",
      significance: 0.6,
    });
    console.log(`  ${file} → Voice-to-Text Skill`);
  } else if (
    lc.includes("enable-file") ||
    lc.includes("wake-up") ||
    lc.includes("你是谁") ||
    lc.includes("identity")
  ) {
    writeProgress(db, {
      projectId: projects["Elon Agent Setup"],
      sessionId,
      workDone: extractWorkDone(content, "agent-setup"),
      nextActions: "持续优化 Agent 配置",
      significance: 0.4,
    });
    console.log(`  ${file} → Elon Agent Setup`);
  } else if (lc.includes("timeout") || lc.includes("401") || lc.includes("400")) {
    // Error/troubleshooting sessions → OpenClaw project
    writeProgress(db, {
      projectId: projects["OpenClaw"],
      sessionId,
      workDone: extractWorkDone(content, "troubleshooting"),
      nextActions: "监控服务稳定性",
      significance: 0.3,
    });
    console.log(`  ${file} → OpenClaw (troubleshooting)`);
  } else if (content.length > 100) {
    writeProgress(db, {
      projectId: projects["OpenClaw"],
      sessionId,
      workDone: extractWorkDone(content, "general"),
      nextActions: "继续使用",
      significance: 0.2,
    });
    console.log(`  ${file} → OpenClaw (general)`);
  } else {
    console.log(`  ${file} → skipped (too short)`);
  }
}

// ── 3. Import facts from known context ───────────────────────

const facts = [
  {
    factType: "person" as const,
    subject: "Haydn Gao",
    predicate: "is",
    value: "OpenClaw 的 owner/boss",
  },
  {
    factType: "person" as const,
    subject: "Elon",
    predicate: "is",
    value: "OpenClaw Agent 的名字和人格",
  },
  {
    factType: "decision" as const,
    subject: "OpenClaw Agent 默认模型",
    predicate: "is",
    value: "volcengine-plan/doubao-seed-code",
  },
  {
    factType: "decision" as const,
    subject: "Task Memory 小模型",
    predicate: "is",
    value: "qwen3.5:9b (Q4_K_M, thinking model)",
  },
  {
    factType: "decision" as const,
    subject: "Task Memory 大模型",
    predicate: "is",
    value: "qwen2.5:14b (Q4_K_M, 蒸馏用)",
  },
  {
    factType: "assertion" as const,
    subject: "OLLAMA_KEEP_ALIVE",
    predicate: "set_to",
    value: "60s (减少双模型 VRAM 驻留)",
  },
  {
    factType: "number" as const,
    subject: "Mac 硬件",
    predicate: "is",
    value: "Apple M4, 32GB 统一内存, 10核 GPU",
  },
  {
    factType: "assertion" as const,
    subject: "Ollama GPU offload",
    predicate: "is",
    value: "100% Metal GPU (size_vram == size)",
  },
  {
    factType: "decision" as const,
    subject: "FTS5 中文搜索",
    predicate: "uses",
    value: "trigram tokenizer + LIKE 降级 (<3 chars)",
  },
  {
    factType: "decision" as const,
    subject: "SQLite 并发",
    predicate: "uses",
    value: "WAL 模式 + busy_timeout 5000ms",
  },
  {
    factType: "assertion" as const,
    subject: "OpenClaw 插件安装",
    predicate: "method",
    value: "openclaw plugins install -l ./extensions/<name>",
  },
  {
    factType: "assertion" as const,
    subject: "OpenClaw 工作空间",
    predicate: "path",
    value: "~/.openclaw/workspace/",
  },
  {
    factType: "assertion" as const,
    subject: "语音转文字程序",
    predicate: "path",
    value: "/Users/gavin/AI/recorder/audio_transcriber.py",
  },
];

console.log(`\nSeeding ${facts.length} facts...`);
for (const f of facts) {
  upsertFact(db, f);
  console.log(`  fact: ${f.subject} ${f.predicate} = ${f.value.slice(0, 40)}`);
}

// ── 4. Import wisdom from engineering notes ──────────────────

const wisdomItems = [
  {
    projectId: projects["Task Memory Plugin"],
    wisdomType: "constraint",
    title: "DatabaseSync 不可跨线程共享",
    description:
      "node:sqlite 的 DatabaseSync 是 C++ binding，不可 postMessage。每个 worker thread 必须 new DatabaseSync(path) 开独立连接，配合 WAL 模式使用。",
    confidence: 0.9,
  },
  {
    projectId: projects["Task Memory Plugin"],
    wisdomType: "lesson",
    title: "FTS5 默认 tokenizer 不支持中文子串",
    description:
      "默认 tokenizer 把整个中文片段当一个 token。解决方案：tokenize='trigram case_sensitive 1'，3+ 字符子串匹配。2 字符以下降级 LIKE。代价是索引体积较大，但对任务记忆数据量级可接受。",
    confidence: 0.9,
  },
  {
    projectId: projects["Task Memory Plugin"],
    wisdomType: "lesson",
    title: "Qwen 3.5:9b 是 thinking model",
    description:
      "实际输出可能在 thinking 字段而非 response。需要：(1) ollamaGenerateJSON 从两个字段提取 JSON；(2) /no_think 前缀减少 thinking 开销；(3) num_predict >= 512；(4) timeoutMs >= 120s。",
    confidence: 0.9,
  },
  {
    projectId: projects["Task Memory Plugin"],
    wisdomType: "pattern",
    title: "extractJSON 按 index 排序取最外层",
    description:
      '不能固定先数组后对象，因为 {"key": []} 中的 [] 会被先匹配。改为用正则 match 的 index 排序，先出现的（最外层）优先尝试 JSON.parse。',
    confidence: 0.85,
  },
  {
    projectId: projects["Task Memory Plugin"],
    wisdomType: "constraint",
    title: "ORDER BY datetime('now') 同秒不稳定",
    description:
      "同一秒内多次 INSERT 时 datetime('now') 值相同，排序不确定。应使用 ORDER BY id DESC（AUTOINCREMENT 保证单调递增）。",
    confidence: 0.85,
  },
  {
    projectId: projects["Task Memory Plugin"],
    wisdomType: "pattern",
    title: "LLM 调用全部 graceful degradation",
    description:
      "所有 Ollama 调用都包在 try/catch 中，失败时返回空结果或降级到规则匹配。这样即使本地模型不可用，插件核心功能（数据存取、TASK_STATE 组装）仍然正常工作。",
    confidence: 0.8,
  },
  {
    projectId: projects["OpenClaw"],
    wisdomType: "insight",
    title: "插件不用 kind:memory 排他 slot",
    description:
      "OpenClaw 的 kind:'memory' 是排他性 slot（memory-core / memory-lancedb 二选一）。任务记忆是独立关注点，应该作为普通插件与对话记忆共存，不占用 memory slot。",
    confidence: 0.9,
  },
];

console.log(`\nSeeding ${wisdomItems.length} wisdom items...`);
for (const w of wisdomItems) {
  upsertWisdom(db, { ...w, sourceProgressIds: [] });
  console.log(`  wisdom: [${w.wisdomType}] ${w.title}`);
}

db.close();
console.log("\nDone! Database seeded.");

// ── Helpers ──────────────────────────────────────────────────

function extractWorkDone(content: string, category: string): string {
  // Extract a meaningful summary from session content
  const lines = content.split("\n").filter((l) => l.startsWith("assistant:"));
  if (lines.length === 0) return `${category} session`;

  // Take the most substantive assistant message
  const sorted = lines.sort((a, b) => b.length - a.length);
  const best = sorted[0].replace("assistant: ", "").trim();
  if (best.length > 120) return best.slice(0, 117) + "...";
  return best || `${category} session`;
}
