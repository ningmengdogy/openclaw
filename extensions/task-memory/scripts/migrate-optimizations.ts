/**
 * One-time migration: apply optimization fixes to existing seeded data.
 * 1. Pin stable facts, lower confidence on snapshot facts
 * 2. Move cross-project wisdom to global (project_id = NULL)
 * Run: npx tsx extensions/task-memory/scripts/migrate-optimizations.ts
 */
import { join } from "node:path";
import { initDatabase } from "../src/db.js";

const DB_PATH = join(process.env.HOME!, ".openclaw", "task-memory", "db.sqlite");
const db = initDatabase(DB_PATH); // triggers migration if needed

// ── 1. Pin stable facts ──

// People and decisions are stable domain knowledge
const pinStable = db.prepare(`
  UPDATE facts SET pinned = 1
  WHERE fact_type IN ('person', 'decision')
    AND pinned = 0
`);
const pinResult = pinStable.run();
console.log(`Pinned ${pinResult.changes} stable facts (person + decision)`);

// Domain-specific assertions that won't change
const pinDomain = db.prepare(`
  UPDATE facts SET pinned = 1
  WHERE fact_type = 'assertion'
    AND (subject LIKE '%rule%' OR subject LIKE '%threshold%' OR subject LIKE '%path%'
         OR subject LIKE '%workspace%' OR subject LIKE '%status%')
    AND pinned = 0
`);
const pinDomainResult = pinDomain.run();
console.log(`Pinned ${pinDomainResult.changes} stable assertion facts`);

// Lower confidence on snapshot/metric facts
const lowerSnapshot = db.prepare(`
  UPDATE facts SET confidence = 0.5
  WHERE fact_type = 'number'
    AND (subject LIKE '%total code%' OR subject LIKE '%automation rate%'
         OR subject LIKE '%data quality%' OR subject LIKE '%Historical DCS%')
    AND confidence > 0.5
`);
const lowerResult = lowerSnapshot.run();
console.log(`Lowered confidence on ${lowerResult.changes} snapshot facts`);

// ── 2. Move cross-project wisdom to global ──

const globalWisdomTitles = [
  "Business rules first, then code",
  "Incremental verification: test each subtask immediately",
  "Build document index before deep reading",
  "Agent may hallucinate missing capabilities",
];

for (const title of globalWisdomTitles) {
  const row = db
    .prepare("SELECT id, project_id FROM project_wisdom WHERE title = ?")
    .get(title) as any;
  if (row && row.project_id !== null) {
    db.prepare("UPDATE project_wisdom SET project_id = NULL WHERE id = ?").run(row.id);
    console.log(`  Globalized: "${title}"`);
  } else if (!row) {
    console.log(`  Not found: "${title}"`);
  } else {
    console.log(`  Already global: "${title}"`);
  }
}

// ── 3. Remove low-value progress records ──

const lowValue = db
  .prepare(`
  SELECT id, work_done FROM project_progress
  WHERE significance <= 0.1
    OR (LENGTH(work_done) < 50 AND significance <= 0.2)
`)
  .all() as any[];

if (lowValue.length > 0) {
  const ids = lowValue.map((r: any) => r.id);
  db.prepare(`DELETE FROM project_progress WHERE id IN (${ids.join(",")})`).run();
  console.log(`\nRemoved ${lowValue.length} low-value progress records:`);
  for (const r of lowValue) {
    console.log(`  id=${r.id}: ${r.work_done.slice(0, 60)}...`);
  }
} else {
  console.log("\nNo low-value progress records to remove");
}

// ── Summary ──

const stats = {
  projects: (db.prepare("SELECT COUNT(*) as c FROM projects").get() as any).c,
  progress: (db.prepare("SELECT COUNT(*) as c FROM project_progress").get() as any).c,
  facts: (db.prepare("SELECT COUNT(*) as c FROM facts").get() as any).c,
  pinnedFacts: (db.prepare("SELECT COUNT(*) as c FROM facts WHERE pinned = 1").get() as any).c,
  wisdom: (db.prepare("SELECT COUNT(*) as c FROM project_wisdom").get() as any).c,
  globalWisdom: (
    db.prepare("SELECT COUNT(*) as c FROM project_wisdom WHERE project_id IS NULL").get() as any
  ).c,
};

console.log("\n=== Final DB State ===");
console.log(`  Projects: ${stats.projects}`);
console.log(`  Progress: ${stats.progress}`);
console.log(`  Facts: ${stats.facts} (${stats.pinnedFacts} pinned)`);
console.log(`  Wisdom: ${stats.wisdom} (${stats.globalWisdom} global)`);

db.close();
console.log("\nDone!");
