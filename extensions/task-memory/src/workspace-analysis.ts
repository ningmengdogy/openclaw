/**
 * Utilities for analyzing workspace memory files and importing into task-memory.
 * Used by seed scripts and the workspace-analysis skill.
 */

/**
 * Filter out low-value session files that don't contain meaningful content.
 * Returns true if the file is worth analyzing.
 */
export function isSessionWorthAnalyzing(content: string): boolean {
  // Strip metadata (headers, JSON blocks, timestamps)
  const stripped = content
    .replace(/```json[\s\S]*?```/g, "")
    .replace(/^#.*$/gm, "")
    .replace(/^-\s*\*\*.*$/gm, "")
    .replace(/^\s*$/gm, "")
    .trim();

  // Too short = no real conversation happened
  if (stripped.length < 100) return false;

  // Count substantive lines (not just metadata/system messages)
  const lines = stripped.split("\n").filter((l) => l.trim().length > 10);
  if (lines.length < 3) return false;

  return true;
}

/**
 * Detect if a memory file is a summary/overview document (vs a session log).
 * Summary docs overlap with session logs and should be used for context, not as separate progress entries.
 */
export function isSummaryDocument(filename: string, content: string): boolean {
  const summaryIndicators = [
    "project-overview",
    "final-report",
    "pending-analysis",
    "overview",
    "summary",
  ];

  if (summaryIndicators.some((s) => filename.toLowerCase().includes(s))) return true;

  // Documents with multiple "phase" sections and completion percentages are typically summaries
  const phaseCount = (content.match(/阶段\d|Phase \d|Stage \d/gi) || []).length;
  const completionCount = (content.match(/\d+%\s*(完成|complete)/gi) || []).length;
  if (phaseCount >= 3 && completionCount >= 2) return true;

  return false;
}

/**
 * Classify a fact as stable (domain knowledge, decisions, people) or snapshot (stats, metrics).
 * Stable facts should be pinned; snapshot facts get lower confidence.
 */
export function classifyFactStability(
  factType: string,
  subject: string,
): { pinned: boolean; confidenceAdjust: number } {
  // Snapshot: numbers that change over time (code lines, completion rates, counts)
  const snapshotPatterns = [
    /total code/i,
    /code lines/i,
    /completion/i,
    /automation rate/i,
    /\bcount\b/i,
    /statistics/i,
  ];

  if (factType === "number" && snapshotPatterns.some((p) => p.test(subject))) {
    return { pinned: false, confidenceAdjust: -0.2 };
  }

  // Stable: domain rules, decisions, people, paths
  if (factType === "person" || factType === "decision") {
    return { pinned: true, confidenceAdjust: 0 };
  }

  // Default: moderately stable
  return { pinned: false, confidenceAdjust: 0 };
}
