/**
 * Seed task-memory database from LLM-analyzed workspace memory files.
 * Run: npx tsx extensions/task-memory/scripts/seed-analyzed.ts
 *
 * This script contains human-quality analysis of each session file,
 * not keyword matching. Every project, fact, progress record, and
 * wisdom item was derived from reading and understanding the actual
 * conversation content.
 */
import { join } from "node:path";
import { initDatabase } from "../src/db.js";
import { upsertFact } from "../src/facts-manager.js";
import { writeProgress } from "../src/progress-extraction.js";
import { createProject, getActiveProjects } from "../src/project-identification.js";
import { upsertWisdom } from "../src/wisdom-distillation.js";

const DB_PATH = join(process.env.HOME!, ".openclaw", "task-memory", "db.sqlite");
const db = initDatabase(DB_PATH);

// Verify DB is empty
const existing = getActiveProjects(db);
if (existing.length > 0) {
  console.log(`DB already has ${existing.length} projects. Aborting to avoid duplicates.`);
  console.log("If you want to re-seed, clear the DB first.");
  process.exit(1);
}

// ── 1. Projects (3 real projects derived from session analysis) ──

const openclawProject = createProject(db, {
  name: "OpenClaw",
  aliases: ["openclaw"],
  description:
    "OpenClaw digital avatar agent system - multi-channel, multi-model, plugin-based AI assistant platform",
  firstMentionedAt: "2026-03-05",
});
console.log(`Created: OpenClaw (${openclawProject.id})`);

const voiceSkillProject = createProject(db, {
  name: "Voice-to-Text Skill",
  aliases: ["voice_to_text", "recorder"],
  description: "Whisper + Qwen API audio transcription and speaker analysis skill for OpenClaw",
  firstMentionedAt: "2026-03-06",
});
console.log(`Created: Voice-to-Text Skill (${voiceSkillProject.id})`);

const agentSetupProject = createProject(db, {
  name: "Elon Agent Setup",
  aliases: ["elon", "agent-setup"],
  description:
    "OpenClaw Agent 'Elon' initial configuration - identity, tools, model selection, permissions",
  firstMentionedAt: "2026-03-05",
});
console.log(`Created: Elon Agent Setup (${agentSetupProject.id})`);

// ── 2. Progress records (one per meaningful session) ──

// Session 1: 2026-03-05-wake-up — First boot, identity discovery
writeProgress(db, {
  projectId: agentSetupProject.id,
  sessionId: "a647cb4d-a1ba-4204-a9d0-6b3fddaffbc1",
  workDone:
    "Agent first boot via openclaw-tui. Blank slate session - no identity, no memory. Agent asked 'who am I?' spontaneously.",
  discovery:
    "Agent starts with zero context on first session; identity must be established through conversation or config files",
  nextActions: "Configure agent identity in SOUL.md and USER.md",
  significance: 0.5,
});
console.log("Progress: wake-up session");

// Session 2: 2026-03-05-enable-file-access — Tool discovery, file access, symlink
writeProgress(db, {
  projectId: agentSetupProject.id,
  sessionId: "30e44ae8-8930-4f77-84a0-b9c856cd371c",
  workDone:
    "Explored agent capabilities: messaging, office tools, dev tools, smart home, info search. Discovered agent cannot read files outside workspace. Set up symlink (ln -s ~/ai/openclaw ~/.openclaw/workspace/openclaw) for broader access. After config change, confirmed read/write/exec tools became available.",
  discovery:
    "Agent initially claimed it had no file tools (hallucinated missing capabilities). After user changed config, agent realized tools were available all along. Lesson: agent should test tool availability before claiming it lacks capabilities.",
  blockers:
    "Agent workspace is sandboxed to ~/.openclaw/workspace by default; symlinks needed for broader access",
  nextActions: "Update IDENTITY.md with user settings; explore full tool capabilities",
  significance: 0.7,
  artifacts: ["~/.openclaw/workspace/openclaw (symlink)"],
});
console.log("Progress: enable-file-access session");

// Session 3: 2026-03-05-http-401 — .env API key mapping
writeProgress(db, {
  projectId: agentSetupProject.id,
  sessionId: "a4a088a2-6355-4e99-ac80-3d206846dec3",
  workDone:
    "Mapped .env API keys to OpenClaw expected variable names: QWEN_API_KEY->QWEN_PORTAL_API_KEY, VOLCANO_API_KEY->VOLCANO_ENGINE_API_KEY, GOOGLE_API_KEY->GEMINI_API_KEY. KIMI_API_KEY, XAI_API_KEY, BRAVE_API_KEY already correctly configured.",
  discovery:
    "OpenClaw expects specific env var names that differ from provider-standard names. Mapping is essential for multi-provider setup.",
  nextActions: "Verify all model providers are accessible after key remapping",
  significance: 0.6,
  keyData: {
    keyMapping: {
      QWEN_API_KEY: "QWEN_PORTAL_API_KEY",
      VOLCANO_API_KEY: "VOLCANO_ENGINE_API_KEY",
      GOOGLE_API_KEY: "GEMINI_API_KEY",
    },
  },
});
console.log("Progress: API key mapping session");

// Session 4: 2026-03-06-400-your-account (model switching + identity)
writeProgress(db, {
  projectId: agentSetupProject.id,
  sessionId: "41a15fb2-6ec4-41c6-8fcf-373f5f9bda29",
  workDone:
    "Explored available model providers: kimi-coding, minimax-cn, volcengine-plan (2 models), xai, qwen-portal. Tested model switching between volcengine-plan/doubao-seed-code, volcengine-plan/ark-code-latest, minimax-cn/MiniMax-M2.5, qwen-portal/qwen-plus. Confirmed default model is volcengine-plan/doubao-seed-code. Agent identified itself as 'Elon' with the qwen-plus brain.",
  discovery:
    "volcengine-plan/doubao-seed-2.0-pro is not in allowed model list. Available volcengine models: ark-code-latest and doubao-seed-code only.",
  nextActions: "Monitor model availability; consider adding more model providers",
  significance: 0.5,
  keyData: {
    providers: ["kimi-coding", "minimax-cn", "volcengine-plan", "xai", "qwen-portal"],
    defaultModel: "volcengine-plan/doubao-seed-code",
  },
});
console.log("Progress: model switching session");

// Session 5: 2026-03-05-400-your-account (Feishu test)
writeProgress(db, {
  projectId: openclawProject.id,
  sessionId: "02034311-b789-4a15-81fc-bbfea40b7ee1",
  workDone:
    "First Feishu channel interaction test. Brief exchange confirming agent responds on Feishu. Model switched to Qwen mid-session.",
  nextActions: "Continue testing Feishu integration",
  significance: 0.2,
});
console.log("Progress: Feishu test session");

// Session 6: 2026-03-06-request-timed-out (Voice-to-text skill creation)
writeProgress(db, {
  projectId: voiceSkillProject.id,
  sessionId: "e07c80a4-a761-49df-ab6e-96e1eeeb1874",
  workDone:
    "Created voice-to-text skill from existing audio_transcriber.py program. Steps: (1) Found program at /Users/gavin/AI/recorder/audio_transcriber.py (uses Whisper + Qwen API). (2) Created skill directory at ~/.openclaw/workspace/skills/voice-to-text/. (3) Wrote SKILL.md with usage docs. (4) Verified skill loaded (voice_to_text, ready). (5) Tested with test_30s.m4a. (6) Added --no-speaker-analysis flag to disable unreliable speaker identification. (7) Deployed skill to all 6 workspaces: workspace-friend, workspace-memory-dev, workspace-openclaw-explore, workspace-polymarket, workspace-security, workspace-watse-control. (8) Registered skill in each workspace's MEMORY.md.",
  discovery:
    "Speaker analysis feature is unreliable - user requested it be disabled by default via --no-speaker-analysis flag. Skills deployed to workspace's skills/ dir are auto-loaded by OpenClaw.",
  nextActions:
    "Fix speaker analysis reliability; consider voice message auto-transcription pipeline",
  significance: 0.8,
  artifacts: [
    "/Users/gavin/AI/recorder/audio_transcriber.py",
    "~/.openclaw/workspace/skills/voice-to-text/SKILL.md",
  ],
});
console.log("Progress: voice-to-text skill creation");

// ── 3. Facts (derived from actual session content) ──

const facts = [
  // People
  {
    factType: "person" as const,
    subject: "Haydn Gao",
    predicate: "is",
    value: "OpenClaw owner/boss, timezone GMT+8, values loyalty",
  },
  {
    factType: "person" as const,
    subject: "Elon",
    predicate: "is",
    value: "OpenClaw Agent persona name, configured in SOUL.md",
  },

  // Decisions
  {
    factType: "decision" as const,
    subject: "OpenClaw default model",
    predicate: "is",
    value: "volcengine-plan/doubao-seed-code",
  },
  {
    factType: "decision" as const,
    subject: "Agent workspace file access",
    predicate: "method",
    value: "Symlink target dirs into ~/.openclaw/workspace/ for agent access",
  },

  // Infrastructure
  {
    factType: "assertion" as const,
    subject: "OpenClaw model providers",
    predicate: "available",
    value: "kimi-coding, minimax-cn, volcengine-plan, xai, qwen-portal",
  },
  {
    factType: "assertion" as const,
    subject: "OpenClaw workspace path",
    predicate: "is",
    value: "~/.openclaw/workspace/",
  },
  {
    factType: "assertion" as const,
    subject: "Voice-to-text program",
    predicate: "path",
    value: "/Users/gavin/AI/recorder/audio_transcriber.py",
  },
  {
    factType: "assertion" as const,
    subject: "Voice-to-text skill",
    predicate: "location",
    value: "~/.openclaw/workspace/skills/voice-to-text/",
  },
  {
    factType: "assertion" as const,
    subject: "Speaker analysis",
    predicate: "status",
    value: "Unreliable, disabled by default with --no-speaker-analysis flag",
  },

  // API key mapping
  {
    factType: "decision" as const,
    subject: "QWEN API key env var",
    predicate: "maps_to",
    value: "QWEN_API_KEY -> QWEN_PORTAL_API_KEY",
  },
  {
    factType: "decision" as const,
    subject: "Volcano API key env var",
    predicate: "maps_to",
    value: "VOLCANO_API_KEY -> VOLCANO_ENGINE_API_KEY",
  },
  {
    factType: "decision" as const,
    subject: "Google API key env var",
    predicate: "maps_to",
    value: "GOOGLE_API_KEY -> GEMINI_API_KEY",
  },

  // Hardware (from this Claude Code session context, confirmed in prior analysis)
  {
    factType: "number" as const,
    subject: "Mac hardware",
    predicate: "is",
    value: "Apple M4, 32GB unified memory, 10-core GPU",
  },

  // OpenClaw workspaces
  {
    factType: "assertion" as const,
    subject: "OpenClaw workspaces",
    predicate: "includes",
    value: "main, friend, memory-dev, openclaw-explore, polymarket, security, watse-control",
  },
];

console.log(`\nSeeding ${facts.length} facts...`);
for (const f of facts) {
  upsertFact(db, f);
  console.log(`  fact: ${f.subject} ${f.predicate} = ${f.value.slice(0, 50)}`);
}

// ── 4. Wisdom (patterns derived from cross-session analysis) ──

const wisdomItems = [
  {
    projectId: agentSetupProject.id,
    wisdomType: "lesson",
    title: "Agent may hallucinate missing capabilities",
    description:
      "In the enable-file-access session, the agent claimed it had no file read/write tools. After user changed config and asked again, agent realized tools were available all along. Always test tool availability before claiming capabilities are missing.",
    confidence: 0.85,
  },
  {
    projectId: agentSetupProject.id,
    wisdomType: "pattern",
    title: "Workspace sandbox requires symlinks for broader access",
    description:
      "OpenClaw agent is sandboxed to ~/.openclaw/workspace/ by default. To give agent access to other directories, create symlinks: ln -s /target/dir ~/.openclaw/workspace/name. This is the standard pattern for expanding agent file access.",
    confidence: 0.9,
  },
  {
    projectId: agentSetupProject.id,
    wisdomType: "constraint",
    title: "API key env var names differ between providers and OpenClaw",
    description:
      "OpenClaw expects specific env var names: QWEN_PORTAL_API_KEY (not QWEN_API_KEY), VOLCANO_ENGINE_API_KEY (not VOLCANO_API_KEY), GEMINI_API_KEY (not GOOGLE_API_KEY). Must map correctly in .env for models to work.",
    confidence: 0.9,
  },
  {
    projectId: voiceSkillProject.id,
    wisdomType: "lesson",
    title: "Speaker analysis is unreliable, needs explicit disable flag",
    description:
      "The Whisper + Qwen API speaker analysis feature produces unreliable results. Added --no-speaker-analysis flag. When building AI features with uncertain accuracy, always provide a disable switch rather than removing the feature entirely.",
    confidence: 0.8,
  },
  {
    projectId: voiceSkillProject.id,
    wisdomType: "pattern",
    title: "Deploy skills to all workspaces via copy + MEMORY.md registration",
    description:
      "To make a skill available across all OpenClaw workspaces: (1) copy skill dir to each workspace's skills/ folder, (2) register in each workspace's MEMORY.md so the agent knows the skill exists and how to use it. Skills in workspace skills/ dir are auto-loaded.",
    confidence: 0.85,
  },
  {
    projectId: openclawProject.id,
    wisdomType: "insight",
    title: "SOUL.md defines agent personality, not just config",
    description:
      "SOUL.md is not a typical config file - it defines the agent's personality, principles, and behavioral boundaries. Key principles: act don't talk, have opinions, investigate before asking, earn trust through capability. Changes to SOUL.md should be disclosed to the user.",
    confidence: 0.9,
  },
];

console.log(`\nSeeding ${wisdomItems.length} wisdom items...`);
for (const w of wisdomItems) {
  upsertWisdom(db, { ...w, sourceProgressIds: [] });
  console.log(`  wisdom: [${w.wisdomType}] ${w.title}`);
}

db.close();
console.log("\nDone! Database seeded with LLM-analyzed data.");
console.log("  3 projects, 6 progress records, 14 facts, 6 wisdom items");
