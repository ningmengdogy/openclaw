// ── Project ─────────────────────────────────────────────────

export type ProjectStatus = "active" | "paused" | "completed" | "archived";

export interface Project {
  id: string;
  name: string;
  aliases: string[];
  status: ProjectStatus;
  description?: string;
  objectives: string[];
  ownerId?: string;
  firstMentionedAt: string;
  lastActiveAt: string;
  totalSessions: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectInput {
  name: string;
  aliases?: string[];
  description?: string;
  objectives?: string[];
  ownerId?: string;
  firstMentionedAt: string;
  workspace?: string;
}

// ── Project Progress (episodic memory) ──────────────────────

export interface ProjectProgress {
  id: number;
  projectId: string;
  sessionId: string;
  workDone: string;
  discovery?: string;
  blockers?: string;
  nextActions: string;
  significance: number;
  keyData?: Record<string, unknown>;
  artifacts?: string[];
  distilled: boolean;
  createdAt: string;
}

export interface ProjectProgressInput {
  projectId: string;
  sessionId: string;
  workDone: string;
  discovery?: string;
  blockers?: string;
  nextActions: string;
  significance?: number;
  keyData?: Record<string, unknown>;
  artifacts?: string[];
}

// ── Project Wisdom (procedural memory) ──────────────────────

type WisdomType = "lesson" | "pattern" | "constraint" | "insight" | "resource";
type WisdomStatus = "active" | "archived";

export interface ProjectWisdom {
  id: number;
  projectId?: string;
  wisdomType: WisdomType;
  title: string;
  description: string;
  confidence: number;
  occurrenceCount: number;
  sourceProgressIds?: number[];
  injectionCount: number;
  lastInjectedAt?: string;
  status: WisdomStatus;
  createdAt: string;
  lastConfirmedAt: string;
}

// ── Facts (semantic memory) ─────────────────────────────────

export type FactType =
  | "date"
  | "location"
  | "person"
  | "number"
  | "decision"
  | "assertion"
  | "other";

export interface Fact {
  id: number;
  factType: FactType;
  subject: string;
  predicate: string;
  value: string;
  context?: string;
  projectId?: string;
  sessionId?: string;
  confidence: number;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FactInput {
  factType: FactType;
  subject: string;
  predicate: string;
  value: string;
  context?: string;
  projectId?: string;
  sessionId?: string;
  confidence?: number;
  pinned?: boolean;
}

// ── Next Steps ──────────────────────────────────────────────

type NextStepPriority = "high" | "medium" | "low";
type NextStepStatus = "pending" | "in_progress" | "done" | "cancelled";

export interface NextStep {
  id: number;
  projectId?: string;
  description: string;
  priority: NextStepPriority;
  status: NextStepStatus;
  sourceSessionId?: string;
  createdAt: string;
  completedAt?: string;
}

// ── Context Rebirth ─────────────────────────────────────────

export type DistillTrigger = 30 | 60 | 90;

export interface RebirthPackage {
  id: number;
  sessionId: string;
  triggerPct: DistillTrigger;
  coreConclusions?: string;
  taskChanges?: TaskChange[];
  factUpdates?: FactInput[];
  currentTopic?: string;
  finalPackage?: string;
  createdAt: string;
}

interface TaskChange {
  projectId: string;
  projectName: string;
  changeType: "status" | "progress" | "blocker" | "completion";
  description: string;
}

export interface RawWisdomExtraction {
  wisdom_type: string;
  title: string;
  description: string;
  confidence: number;
  is_update: boolean;
  update_id: number | null;
}

// ── Plugin Config ───────────────────────────────────────────

export interface TaskMemoryConfig {
  dbPath?: string;
  ollamaBaseUrl?: string;
  smallModel?: string;
  largeModel?: string;
  workspace?: string;
  /** Context window size in tokens for distillation threshold calculation. */
  contextWindow?: number;
}

export interface FactInputWithWorkspace extends FactInput {
  workspace?: string;
}
