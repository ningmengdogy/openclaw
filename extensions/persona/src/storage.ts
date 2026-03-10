/**
 * Persona Plugin SQLite Storage
 * 人物画像插件 SQLite 存储实现
 */

import { promises as fs } from "fs";
import { DatabaseSync } from "node:sqlite";
import path from "path";
import type { IPersonaStorage, PersonaSnapshot, Signal } from "./types.js";

// ============================================================================
// 类型定义
// ============================================================================

export interface SQLiteStorageConfig {
  path: string;
  readonly?: boolean;
}

// ============================================================================
// SQLiteStorage 类
// ============================================================================

class SQLitePersonaStorageClass implements IPersonaStorage {
  private db: DatabaseSync | null = null;
  private config: SQLiteStorageConfig;
  private initialized = false;

  constructor(config: SQLiteStorageConfig) {
    this.config = config;
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;

    const dir = path.dirname(this.config.path);
    await fs.mkdir(dir, { recursive: true });

    this.db = new DatabaseSync(this.config.path);

    // 启用外键约束和WAL模式
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA journal_mode = WAL");

    // 创建表
    this.createTables();

    this.initialized = true;
  }

  private createTables(): void {
    if (!this.db || this.config.readonly) return;

    // 画像快照表
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS persona_snapshots (
        user_id TEXT PRIMARY KEY,
        version INTEGER NOT NULL DEFAULT 1,
        traits TEXT,
        states TEXT,
        social TEXT,
        preferences TEXT,
        speech_style TEXT,
        evidence_summary TEXT,
        overall_confidence REAL,
        consistency_score REAL,
        created_at TEXT,
        updated_at TEXT
      )
    `);

    // 信号表
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS persona_signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        signal_type TEXT NOT NULL,
        dimension TEXT NOT NULL,
        weight REAL NOT NULL,
        evidence TEXT,
        position INTEGER,
        created_at TEXT DEFAULT (datetime('now')),
        UNIQUE(user_id, session_id, signal_type, position)
      )
    `);

    // 创建索引
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_persona_signals_user ON persona_signals(user_id);
      CREATE INDEX IF NOT EXISTS idx_persona_signals_session ON persona_signals(session_id);
    `);
  }

  async saveSnapshot(params: { userId: string; snapshot: PersonaSnapshot }): Promise<void> {
    if (!this.db) throw new Error("Storage not initialized");
    if (this.config.readonly) throw new Error("Storage is readonly");

    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO persona_snapshots (
        user_id, version, traits, states, social, preferences, speech_style,
        evidence_summary, overall_confidence, consistency_score, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      params.userId,
      params.snapshot.version,
      params.snapshot.traits ? JSON.stringify(params.snapshot.traits) : null,
      params.snapshot.states ? JSON.stringify(params.snapshot.states) : null,
      params.snapshot.social ? JSON.stringify(params.snapshot.social) : null,
      params.snapshot.preferences ? JSON.stringify(params.snapshot.preferences) : null,
      params.snapshot.speechStyle ? JSON.stringify(params.snapshot.speechStyle) : null,
      params.snapshot.evidenceSummary || null,
      params.snapshot.overallConfidence || null,
      params.snapshot.consistencyScore || null,
      params.snapshot.createdAt || new Date().toISOString(),
      params.snapshot.updatedAt || new Date().toISOString(),
    );
  }

  async getSnapshot(params: { userId: string }): Promise<PersonaSnapshot | null> {
    if (!this.db) throw new Error("Storage not initialized");

    const stmt = this.db.prepare(`
      SELECT * FROM persona_snapshots WHERE user_id = ?
    `);

    const row = stmt.get(params.userId) as any;
    if (!row) return null;

    return this.rowToSnapshot(row);
  }

  async getHistory(params: { userId: string; limit: number }): Promise<PersonaSnapshot[]> {
    if (!this.db) throw new Error("Storage not initialized");

    // 当前实现只存储最新快照，返回单元素数组
    const snapshot = await this.getSnapshot({ userId: params.userId });
    return snapshot ? [snapshot] : [];
  }

  async saveSignals(params: {
    userId: string;
    sessionId: string;
    signals: Signal[];
  }): Promise<void> {
    if (!this.db) throw new Error("Storage not initialized");
    if (this.config.readonly) throw new Error("Storage is readonly");

    const insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO persona_signals (
        user_id, session_id, signal_type, dimension, weight, evidence, position
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    // 手动事务
    this.db.exec("BEGIN TRANSACTION");
    try {
      for (const signal of params.signals) {
        insertStmt.run(
          params.userId,
          params.sessionId,
          signal.type,
          signal.dimension,
          signal.weight,
          signal.evidence,
          signal.position || 0,
        );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async getSignals(params: { userId: string; sessionId: string }): Promise<Signal[]> {
    if (!this.db) throw new Error("Storage not initialized");

    const stmt = this.db.prepare(`
      SELECT signal_type as type, dimension, weight, evidence, position
      FROM persona_signals
      WHERE user_id = ? AND session_id = ?
      ORDER BY position
    `);

    const rows = stmt.all(params.userId, params.sessionId) as any[];
    return rows;
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    this.initialized = false;
  }

  private rowToSnapshot(row: any): PersonaSnapshot {
    return {
      userId: row.user_id,
      version: row.version,
      traits: row.traits ? JSON.parse(row.traits) : undefined,
      states: row.states ? JSON.parse(row.states) : undefined,
      social: row.social ? JSON.parse(row.social) : undefined,
      preferences: row.preferences ? JSON.parse(row.preferences) : undefined,
      speechStyle: row.speech_style ? JSON.parse(row.speech_style) : undefined,
      evidenceSummary: row.evidence_summary || undefined,
      overallConfidence: row.overall_confidence || undefined,
      consistencyScore: row.consistency_score || undefined,
      createdAt: row.created_at || undefined,
      updatedAt: row.updated_at || undefined,
    };
  }
}

// ============================================================================
// 工厂函数
// ============================================================================

export function createSQLitePersonaStorage(config: SQLiteStorageConfig): IPersonaStorage {
  return new SQLitePersonaStorageClass(config);
}
