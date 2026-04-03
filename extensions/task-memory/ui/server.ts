import { readFileSync, existsSync, writeFileSync, readdirSync, statSync } from "node:fs";
/**
 * Task Memory UI Server
 *
 * Standalone: npx tsx extensions/task-memory/ui/server.ts
 * Embedded:   import { startUIServer } from "./ui/server.js"
 * Open:       http://localhost:3141
 */
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { initDatabase } from "../src/db.js";

const UI_PORT = Number(process.env.TASK_MEMORY_UI_PORT) || 3141;

// ── Helpers ──

function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify(data));
}

function parseBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        resolve(JSON.parse(body));
      } catch {
        resolve({});
      }
    });
  });
}

function route(
  req: IncomingMessage,
  port: number,
): { path: string; segments: string[]; query: URLSearchParams } {
  const url = new URL(req.url!, `http://localhost:${port}`);
  const segments = url.pathname.split("/").filter(Boolean);
  return { path: url.pathname, segments, query: url.searchParams };
}

// ── API Routes ──

async function handleAPI(
  req: IncomingMessage,
  res: ServerResponse,
  db: DatabaseSync,
  port: number,
) {
  const { segments, query } = route(req, port);
  const method = req.method!;
  const resource = segments[1]; // api/{resource}
  const id = segments[2];

  // CORS preflight
  if (method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    return res.end();
  }

  try {
    // ── Workspaces ──
    if (resource === "workspaces" && method === "GET") {
      // Scan filesystem for all workspace directories
      const openclawDir = join(process.env.HOME!, ".openclaw");
      const fsDirs: string[] = [];
      try {
        for (const entry of readdirSync(openclawDir)) {
          if (entry.startsWith("workspace") && statSync(join(openclawDir, entry)).isDirectory()) {
            fsDirs.push(entry);
          }
        }
      } catch {
        /* ignore */
      }
      // Merge with DB workspaces (in case some only exist in DB)
      const dbRows = db
        .prepare("SELECT DISTINCT workspace FROM projects WHERE workspace IS NOT NULL")
        .all() as any[];
      const all = new Set([...fsDirs, ...dbRows.map((r: any) => r.workspace)]);
      return json(res, [...all].sort());
    }

    // ── Workspace Files ──
    const CONFIG_FILES = [
      "TASK_STATE.md",
      "TASKS.md",
      "AGENTS.md",
      "SOUL.md",
      "USER.md",
      "HEARTBEAT.md",
      "IDENTITY.md",
      "MEMORY.md",
      "PROJECTS.md",
      "TOOLS.md",
    ];
    if (resource === "workspace-files") {
      const wsName = query.get("workspace");
      const wsDir = wsName ? join(process.env.HOME!, ".openclaw", wsName) : "";

      if (method === "GET" && !id) {
        if (!wsName) return json(res, { error: "workspace required" }, 400);
        const files: { name: string; content: string; exists: boolean }[] = [];
        for (const f of CONFIG_FILES) {
          const fp = join(wsDir, f);
          if (existsSync(fp)) {
            files.push({ name: f, content: readFileSync(fp, "utf-8"), exists: true });
          } else {
            files.push({ name: f, content: "", exists: false });
          }
        }
        return json(res, files);
      }

      if (method === "PUT") {
        const body = await parseBody(req);
        const targetWs = body.workspace || wsName;
        if (!targetWs) return json(res, { error: "workspace required" }, 400);
        const targetDir = join(process.env.HOME!, ".openclaw", targetWs);
        if (!body.name || !CONFIG_FILES.includes(body.name))
          return json(res, { error: "invalid file" }, 400);
        const fp = join(targetDir, body.name);
        writeFileSync(fp, body.content ?? "", "utf-8");
        return json(res, { ok: true });
      }
    }

    // workspace filter helper
    const ws = query.get("workspace") || "";
    const wsFilter = ws ? ` AND p.workspace = '${ws.replace(/'/g, "''")}'` : "";
    const wsFilterDirect = ws ? ` AND workspace = '${ws.replace(/'/g, "''")}'` : "";

    // ── Stats ──
    if (resource === "stats" && method === "GET") {
      const pWhere = ws ? `WHERE workspace = '${ws.replace(/'/g, "''")}'` : "";
      const pIds = ws
        ? `SELECT id FROM projects WHERE workspace = '${ws.replace(/'/g, "''")}'`
        : "";
      const inProject = ws ? ` WHERE project_id IN (${pIds})` : "";
      const inProjectAnd = ws ? ` AND project_id IN (${pIds})` : "";
      const factsWhere = ws ? `WHERE workspace = '${ws.replace(/'/g, "''")}'` : "";
      const factsAnd = ws ? ` AND workspace = '${ws.replace(/'/g, "''")}'` : "";
      const stats = {
        projects: (db.prepare(`SELECT COUNT(*) as c FROM projects ${pWhere}`).get() as any).c,
        progress: (
          db.prepare(`SELECT COUNT(*) as c FROM project_progress${inProject}`).get() as any
        ).c,
        facts: (db.prepare(`SELECT COUNT(*) as c FROM facts ${factsWhere}`).get() as any).c,
        pinnedFacts: (
          db.prepare(`SELECT COUNT(*) as c FROM facts WHERE pinned = 1${factsAnd}`).get() as any
        ).c,
        wisdom: (
          db
            .prepare(
              `SELECT COUNT(*) as c FROM project_wisdom WHERE status = 'active'${inProjectAnd}`,
            )
            .get() as any
        ).c,
        globalWisdom: (
          db
            .prepare(
              "SELECT COUNT(*) as c FROM project_wisdom WHERE project_id IS NULL AND status = 'active'",
            )
            .get() as any
        ).c,
      };
      return json(res, stats);
    }

    // ── Projects ──
    if (resource === "projects") {
      if (method === "GET" && !id) {
        const rows = ws
          ? db
              .prepare("SELECT * FROM projects WHERE workspace = ? ORDER BY last_active_at DESC")
              .all(ws)
          : db.prepare("SELECT * FROM projects ORDER BY last_active_at DESC").all();
        return json(res, rows);
      }
      if (method === "PUT" && id) {
        const body = await parseBody(req);
        db.prepare(`
          UPDATE projects SET name = ?, aliases = ?, description = ?, status = ?, objectives = ?, workspace = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(
          body.name,
          body.aliases,
          body.description,
          body.status,
          body.objectives,
          body.workspace || null,
          id,
        );
        return json(res, { ok: true });
      }
      if (method === "DELETE" && id) {
        db.prepare("DELETE FROM next_steps WHERE project_id = ?").run(id);
        db.prepare("DELETE FROM project_progress WHERE project_id = ?").run(id);
        db.prepare("DELETE FROM project_wisdom WHERE project_id = ?").run(id);
        db.prepare("DELETE FROM facts WHERE project_id = ?").run(id);
        db.prepare("DELETE FROM projects WHERE id = ?").run(id);
        return json(res, { ok: true });
      }
    }

    // ── Progress ──
    if (resource === "progress") {
      if (method === "GET" && !id) {
        const projectId = query.get("projectId");
        if (projectId) {
          const rows = db
            .prepare(
              "SELECT pp.*, p.name as project_name FROM project_progress pp JOIN projects p ON pp.project_id = p.id WHERE pp.project_id = ? ORDER BY pp.id DESC",
            )
            .all(projectId);
          return json(res, rows);
        }
        const rows = db
          .prepare(
            `SELECT pp.*, p.name as project_name FROM project_progress pp JOIN projects p ON pp.project_id = p.id WHERE 1=1${wsFilter.replace(/p\./g, "p.")} ORDER BY pp.id DESC`,
          )
          .all();
        return json(res, rows);
      }
      if (method === "PUT" && id) {
        const body = await parseBody(req);
        db.prepare(`
          UPDATE project_progress SET work_done = ?, discovery = ?, blockers = ?, next_actions = ?, significance = ?
          WHERE id = ?
        `).run(
          body.work_done,
          body.discovery || null,
          body.blockers || null,
          body.next_actions,
          body.significance,
          id,
        );
        return json(res, { ok: true });
      }
      if (method === "DELETE" && id) {
        db.prepare("DELETE FROM project_progress WHERE id = ?").run(id);
        return json(res, { ok: true });
      }
    }

    // ── Facts ──
    if (resource === "facts") {
      if (method === "GET" && !id) {
        const rows = ws
          ? db
              .prepare(
                "SELECT * FROM facts WHERE workspace = ? ORDER BY pinned DESC, updated_at DESC",
              )
              .all(ws)
          : db.prepare("SELECT * FROM facts ORDER BY pinned DESC, updated_at DESC").all();
        return json(res, rows);
      }
      if (method === "PUT" && id) {
        const body = await parseBody(req);
        db.prepare(`
          UPDATE facts SET fact_type = ?, subject = ?, predicate = ?, value = ?, context = ?, confidence = ?, pinned = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(
          body.fact_type,
          body.subject,
          body.predicate,
          body.value,
          body.context || null,
          body.confidence,
          body.pinned ? 1 : 0,
          id,
        );
        return json(res, { ok: true });
      }
      if (method === "DELETE" && id) {
        db.prepare("DELETE FROM facts WHERE id = ?").run(id);
        return json(res, { ok: true });
      }
    }

    // ── Wisdom ──
    if (resource === "wisdom") {
      if (method === "GET" && !id) {
        const wsWisdom = ws
          ? ` AND (w.project_id IN (SELECT id FROM projects WHERE workspace = '${ws.replace(/'/g, "''")}') OR w.project_id IS NULL)`
          : "";
        const rows = db
          .prepare(`
          SELECT w.*, p.name as project_name
          FROM project_wisdom w
          LEFT JOIN projects p ON w.project_id = p.id
          WHERE 1=1${wsWisdom}
          ORDER BY w.project_id IS NULL DESC, w.confidence DESC
        `)
          .all();
        return json(res, rows);
      }
      if (method === "PUT" && id) {
        const body = await parseBody(req);
        db.prepare(`
          UPDATE project_wisdom SET wisdom_type = ?, title = ?, description = ?, confidence = ?, status = ?, project_id = ?
          WHERE id = ?
        `).run(
          body.wisdom_type,
          body.title,
          body.description,
          body.confidence,
          body.status,
          body.project_id || null,
          id,
        );
        return json(res, { ok: true });
      }
      if (method === "DELETE" && id) {
        db.prepare("DELETE FROM project_wisdom WHERE id = ?").run(id);
        return json(res, { ok: true });
      }
    }

    json(res, { error: "Not found" }, 404);
  } catch (err) {
    json(res, { error: String(err) }, 500);
  }
}

// ── Embeddable Server ──

let _server: Server | null = null;

export function startUIServer(
  db: DatabaseSync,
  opts?: { port?: number; logger?: { info: (msg: string) => void } },
): Promise<Server> {
  const port = opts?.port ?? UI_PORT;
  const log = opts?.logger ?? console;

  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      const { path } = route(req, port);

      if (path.startsWith("/api/")) {
        return handleAPI(req, res, db, port);
      }

      // Serve the HTML UI
      if (path === "/" || path === "/index.html") {
        const html = readFileSync(join(import.meta.dirname, "index.html"), "utf-8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html);
      }

      res.writeHead(404);
      res.end("Not found");
    });

    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        log.info(`task-memory UI: port ${port} already in use, skipping`);
        resolve(server);
        return;
      }
      reject(err);
    });

    server.listen(port, () => {
      log.info(`task-memory UI: http://localhost:${port}`);
      _server = server;
      resolve(server);
    });
  });
}

export function stopUIServer(): Promise<void> {
  return new Promise((resolve) => {
    if (_server) {
      _server.close(() => resolve());
      _server = null;
    } else {
      resolve();
    }
  });
}

// ── Standalone mode ──

const isStandalone =
  // Node --import tsx / ts-node
  process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js");

if (isStandalone) {
  const DB_PATH = join(process.env.HOME!, ".openclaw", "task-memory", "db.sqlite");
  const db = initDatabase(DB_PATH);
  startUIServer(db);
}
