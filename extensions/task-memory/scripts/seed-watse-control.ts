/**
 * Seed task-memory database from workspace-watse-control memory files.
 * Run: npx tsx extensions/task-memory/scripts/seed-watse-control.ts
 *
 * Analysis done by Claude (LLM), not keyword matching.
 */
import { join } from "node:path";
import { initDatabase } from "../src/db.js";
import { upsertFact } from "../src/facts-manager.js";
import { writeProgress } from "../src/progress-extraction.js";
import { createProject, getActiveProjects } from "../src/project-identification.js";
import { upsertWisdom } from "../src/wisdom-distillation.js";

const DB_PATH = join(process.env.HOME!, ".openclaw", "task-memory", "db.sqlite");
const db = initDatabase(DB_PATH);

// Check if this project already exists
const existing = getActiveProjects(db);
if (
  existing.some(
    (p) => p.name === "Waste Incineration AI Control" || p.aliases.includes("waste-ai-control"),
  )
) {
  console.log("Project 'Waste Incineration AI Control' already exists. Skipping.");
  db.close();
  process.exit(0);
}

// ── 1. Project ──

const project = createProject(db, {
  name: "Waste Incineration AI Control",
  aliases: ["waste-ai-control", "watse-control", "Peter"],
  description:
    "Waste incineration furnace intelligent control system targeting 95% automation rate. 3-phase implementation: foundation, scenario expansion, intelligent upgrade. Agent: Peter.",
  objectives: [
    "Achieve 95% automation rate for furnace temperature control",
    "Build shadow mode -> closed-loop control pipeline",
    "6-scenario classification with rule+learning hybrid",
    "Episode-based action recording and readback evaluation",
  ],
  firstMentionedAt: "2026-02-27",
});
console.log(`Created project: ${project.name} (${project.id})`);

// ── 2. Progress records (6 meaningful sessions) ──

// Session 1: 2026-02-27 - Research and literature review
writeProgress(db, {
  projectId: project.id,
  sessionId: "watse-2026-02-27-research",
  workDone:
    "TASK-001 research phase: (1) Located project at /Users/gavin/AI/waste-ai-control. (2) Built document index from 35,763 files -> filtered to 589 candidates (27 high-priority). (3) First-round external search: ~40 papers/patents on MPC, event-triggered control, multi-variable AI control. (4) Read 8 core documents including README, world model principles, field SOP, decision core. (5) Mapped 20 core papers + 5 patents to 4 system modules. (6) Created 90-day roadmap: 70%->80%->90%->95% automation.",
  discovery:
    "Few papers have both 'top journal + closed-loop control + industrial verification'. Most stop at prediction layer (furnace temp/O2/NOx soft sensing). MPC framework directly applicable (simplified version). Project already has mature architecture: world model + episode verification + LLM review + threshold mechanism.",
  nextActions:
    "Start Phase 1 implementation; complete data quality audit; deploy monitoring dashboard",
  significance: 0.9,
  artifacts: [
    "research/waste-ai-control-doc-index.md",
    "research/external-mapping.md",
    "research/control-strategy-roadmap.md",
    "research/final-report.md",
  ],
});
console.log("Progress: research phase");

// Session 2: 2026-03-01 (Phase 1 completion)
writeProgress(db, {
  projectId: project.id,
  sessionId: "watse-2026-03-01-phase1",
  workDone:
    "Phase 1 (Foundation) 100% complete in 45min. 8 subtasks: (1) Data quality audit: 97.0/100 A+. (2) Data quality scoring system: 378-line Python, 4 dimensions (completeness/continuity/validity/consistency). (3) Monitoring dashboard design: 5 core metrics, 4-level alerting. (4) Temp-drop detection v2: 415-line Python, real-time + state machine debounce. (5) Hardened 'reduce secondary air first' rule. (6) Shadow mode deployment: 350-line Python, suggest-only. (7) Episode auto-recorder: 520-line Python, auto-create + readback scoring. (8) Labeling guide with 6 scenarios, 8 actions, 15 fields.",
  discovery:
    "Secondary air zero values (79.5%) are normal business logic (air turned off when combustion is poor), not sensor failure. CO data completely unavailable (equipment not in use) - use O2 as substitute. datetime JSON serialization requires auto ISO-string conversion. Module imports need importlib dynamic loading for path issues.",
  blockers: "CO monitoring equipment not in service - must use O2 as combustion quality proxy",
  nextActions:
    "Start Phase 2 scenario expansion; begin 50-case labeling (requires user participation); run shadow mode 7x24h",
  significance: 0.9,
  keyData: { codeLines: 3190, systems: 3, dataQualityScore: 97.0 },
});
console.log("Progress: Phase 1 completion");

// Session 3: 2026-03-01-stage2 (Phase 2 completion)
writeProgress(db, {
  projectId: project.id,
  sessionId: "watse-2026-03-01-phase2",
  workDone:
    "Phase 2 (Scenario Expansion) 100% complete in 30min. 8 subtasks: (1) Scenario classifier framework: 460-line Python, 6 scenarios (thick/thin/skewed/draft-anomaly/low-LHV/other), confidence 70-95%. (2-5) Scenario-specific configs with prioritized action sequences. (6) Candidate action ranker: 380-line Python, Episode-success-rate learning + composite scoring (base 60% + learning 40%). (7) Episode readback automation: 270-line Python, background thread scheduling. (8) Labeling data manager: 360-line Python, CSV import/export + quality check.",
  discovery:
    "Initial skewed-furnace (偏炉) classification accuracy was only 20% - adding priority conflict resolution mechanism raised it to 86%. YAML safe_load fails with '---' multi-document separators - must use single document. When Episode samples are insufficient, fallback to config-based priority scoring ensures reasonable action ranking.",
  nextActions:
    "Start Phase 3 intelligent upgrade; launch shadow mode long-term run; begin 50-case labeling",
  significance: 0.85,
  keyData: {
    codeLines: 2470,
    systems: 5,
    scenarioPriority: "skewed > draft-anomaly > thick > thin > low-LHV",
    actionScoringWeights: "base 60% + learning 40%",
  },
});
console.log("Progress: Phase 2 completion");

// Session 4: 2026-03-01-stage3-progress (Phase 3 partial)
writeProgress(db, {
  projectId: project.id,
  sessionId: "watse-2026-03-01-phase3",
  workDone:
    "Phase 3 (Intelligent Upgrade) 33%->83% progress. Completed: (1) Candidate case extraction: 270-line Python, extracted 1,059 temp-drop segments from 648,001 rows of historical data, generated 50 candidate cases with 10 feature dimensions. (2) Monitoring dashboard API: 380-line FastAPI, 10 HTTP endpoints + 2 WebSocket endpoints, integrated scenario classifier and temp-drop detector. (3) React frontend: ~1,200 lines, 5 monitoring card components, ECharts trend charts, WebSocket real-time communication. (4) Integration tests: 330 lines, 6/6 passing. (5) Technical documentation: 250 lines.",
  discovery:
    "648,001 rows of historical DCS data contains 1,059 identifiable temp-drop segments - rich enough for training. FastAPI + WebSocket provides sub-100ms latency for real-time monitoring.",
  blockers:
    "Shadow mode 7x24h long-term run not yet started; 50 candidate cases need manual labeling; real DCS data connection pending",
  nextActions:
    "Launch shadow mode long-term run; complete manual labeling of 50 cases; connect real DCS data; field deployment verification",
  significance: 0.8,
  keyData: {
    totalCodeLines: 7900,
    totalSystems: 11,
    automationRate: "80% (target: 95%)",
    completionRate: "94%",
  },
});
console.log("Progress: Phase 3 progress");

// Session 5: 2026-03-02 (Heartbeat check)
writeProgress(db, {
  projectId: project.id,
  sessionId: "watse-2026-03-02-heartbeat",
  workDone:
    "Heartbeat check: HEARTBEAT.md empty (no pending tasks). TASK-004 status: in progress. SUB-001 (shadow mode long-term run) still pending. No urgent items.",
  nextActions: "User needs to confirm shadow mode launch; continue 50-case labeling",
  significance: 0.2,
});
console.log("Progress: heartbeat check");

// Session 6: 2026-03-06-ai-identity (Discord interaction)
writeProgress(db, {
  projectId: project.id,
  sessionId: "224770ba-4bbb-43c1-b811-cd737ca92150",
  workDone:
    "Discord interaction: user 'Ashen' (ningmeng1807) asked 'which AI are you' on the watse agent Discord channel.",
  nextActions: "Monitor Discord channel activity",
  significance: 0.1,
});
console.log("Progress: Discord interaction");

// ── 3. Facts ──

const facts = [
  // People
  {
    factType: "person" as const,
    subject: "Peter",
    predicate: "is",
    value: "OpenClaw Agent for waste control workspace, AI automation control specialist",
  },
  {
    factType: "person" as const,
    subject: "Ashen (ningmeng1807)",
    predicate: "interacted_via",
    value: "Discord channel for watse agent, asked 'which AI'",
  },

  // Domain knowledge - O2 rules
  {
    factType: "decision" as const,
    subject: "O2 combustion quality rule",
    predicate: "thresholds",
    value: "~3% = good combustion, 3-5% = acceptable, >5% = alarm (check air leak)",
  },
  {
    factType: "assertion" as const,
    subject: "CO monitoring",
    predicate: "status",
    value: "Equipment not in use, data unavailable. Use O2 as substitute for combustion quality",
  },

  // Domain knowledge - secondary air
  {
    factType: "decision" as const,
    subject: "Temp-drop first action",
    predicate: "is",
    value: "Reduce/stop secondary air immediately (remove cooling factor)",
  },
  {
    factType: "assertion" as const,
    subject: "Secondary air zero values",
    predicate: "explanation",
    value: "79.5% zero rate is normal - air turned off when combustion is poor, not sensor failure",
  },

  // Domain knowledge - bed pressure
  {
    factType: "decision" as const,
    subject: "Bed pressure thresholds",
    predicate: "values",
    value: "<550Pa thin (collapse risk), 552-891Pa normal, >891Pa thick, >1050Pa severe thick",
  },

  // Scenario classification
  {
    factType: "decision" as const,
    subject: "Scenario priority order",
    predicate: "is",
    value: "Skewed furnace > Draft anomaly > Thick bed > Thin bed > Low LHV",
  },
  {
    factType: "decision" as const,
    subject: "Action scoring weights",
    predicate: "is",
    value:
      "Base score 60% + Learning score 40% (ensures reasonable ranking when samples insufficient)",
  },

  // Project stats
  {
    factType: "number" as const,
    subject: "Waste control total code",
    predicate: "is",
    value: "7,900 lines Python + React, 11 systems, 94% completion",
  },
  {
    factType: "number" as const,
    subject: "Historical DCS data",
    predicate: "contains",
    value: "648,001 rows, 1,059 temp-drop segments identified, 50 candidate cases extracted",
  },
  {
    factType: "number" as const,
    subject: "Data quality score",
    predicate: "is",
    value: "97.0/100 (A+), 4 dimensions: completeness/continuity/validity/consistency",
  },
  {
    factType: "number" as const,
    subject: "Current automation rate",
    predicate: "is",
    value: "80% (target: 95%)",
  },

  // Tech stack
  {
    factType: "assertion" as const,
    subject: "Waste control tech stack",
    predicate: "is",
    value: "Python + FastAPI + React + ECharts + SQLite + WebSocket",
  },
  {
    factType: "assertion" as const,
    subject: "Waste control project dir",
    predicate: "path",
    value: "/Users/gavin/AI/waste-ai-control (backup: /Volumes/Extreme SSD/AI/waste-ai-control)",
  },

  // Architecture
  {
    factType: "decision" as const,
    subject: "Control mode",
    predicate: "is",
    value:
      "Shadow mode (suggest only, don't execute) -> closed-loop (future, with permission levels L0/L1/L2)",
  },
  {
    factType: "decision" as const,
    subject: "Automation roadmap",
    predicate: "phases",
    value:
      "Phase 1: 70->80% (foundation), Phase 2: 80->90% (scenario), Phase 3: 90->95% (intelligent)",
  },
];

console.log(`\nSeeding ${facts.length} facts...`);
for (const f of facts) {
  upsertFact(db, f);
  console.log(`  fact: ${f.subject} ${f.predicate} = ${f.value.slice(0, 55)}`);
}

// ── 4. Wisdom ──

const wisdomItems = [
  {
    projectId: project.id,
    wisdomType: "pattern",
    title: "Business rules first, then code",
    description:
      "In waste control: always confirm business rules with field operators before writing code. Example: O2 thresholds, secondary air logic, bed pressure ranges were all confirmed before implementation. This prevented rework and ensured system decisions match real-world operations.",
    confidence: 0.95,
  },
  {
    projectId: project.id,
    wisdomType: "pattern",
    title: "Shadow mode before closed-loop for safety-critical systems",
    description:
      "For industrial control systems, always deploy in shadow mode first (suggest-only, no execution). Use Episode mechanism to record all suggestions and their outcomes. Only transition to closed-loop after sufficient verification. This is both a safety requirement and a trust-building process.",
    confidence: 0.95,
  },
  {
    projectId: project.id,
    wisdomType: "lesson",
    title: "Rules + Learning hybrid with graceful degradation",
    description:
      "Action ranking uses base score (from config rules) 60% + learning score (from Episode success rate) 40%. When samples are insufficient, base score dominates, ensuring reasonable behavior even with no training data. As data accumulates, learning score gradually takes over.",
    confidence: 0.9,
  },
  {
    projectId: project.id,
    wisdomType: "lesson",
    title: "Priority conflict resolution for multi-scenario classification",
    description:
      "When multiple scenarios score similarly, explicit priority ordering resolves ambiguity. Priority: skewed furnace > draft anomaly > thick bed > thin bed > low LHV (based on feature distinctiveness and safety relevance). Without this, skewed furnace was misclassified as low-LHV at 80% error rate.",
    confidence: 0.9,
  },
  {
    projectId: project.id,
    wisdomType: "constraint",
    title: "CO data unavailable, use O2 as substitute",
    description:
      "CO monitoring equipment is not in service. O2 serves as proxy for combustion quality: ~3% good, >5% alarm. This is a site-specific constraint that affects all combustion quality assessment logic.",
    confidence: 0.95,
  },
  {
    projectId: project.id,
    wisdomType: "insight",
    title: "Secondary air zero values are business logic, not data quality issues",
    description:
      "79.5% zero values in secondary air flow compensation initially looks like bad data. But in waste incineration, secondary air is turned off when combustion is poor. This is correct operational behavior, not sensor failure. Always validate 'anomalous' data patterns with domain experts before treating them as data quality issues.",
    confidence: 0.9,
  },
  {
    projectId: project.id,
    wisdomType: "pattern",
    title: "Incremental verification: test each subtask immediately",
    description:
      "In all 3 phases, every subtask was tested immediately after completion before moving to the next. This caught issues like YAML multi-document separator errors and datetime serialization failures early, preventing cascading bugs.",
    confidence: 0.85,
  },
  {
    projectId: project.id,
    wisdomType: "lesson",
    title: "Build document index before deep reading",
    description:
      "With 35,763 files in the project, building a prioritized index first (using keyword matching + multi-dimension scoring) reduced candidates to 589. High-priority docs (27) were read first for core understanding. This pattern applies to any large codebase analysis.",
    confidence: 0.85,
  },
  {
    projectId: project.id,
    wisdomType: "pattern",
    title: "Config-driven scenario architecture for field tuning",
    description:
      "Scene-specific configurations (thresholds, action sequences, safety constraints) are stored in YAML, separate from code. This allows field engineers to adjust parameters without touching code, and supports hot-update for real-time tuning.",
    confidence: 0.85,
  },
];

console.log(`\nSeeding ${wisdomItems.length} wisdom items...`);
for (const w of wisdomItems) {
  upsertWisdom(db, { ...w, sourceProgressIds: [] });
  console.log(`  wisdom: [${w.wisdomType}] ${w.title}`);
}

db.close();
console.log("\nDone! Waste control workspace seeded.");
console.log("  1 project, 6 progress records, 17 facts, 9 wisdom items");
