/**
 * Persona Plugin CLI
 * 人物画像插件命令行接口
 */

import { resolve } from "node:path";
import { Command } from "commander";
import { createPersonaPlugin } from "./core.js";
import { createSQLitePersonaStorage } from "./storage.js";

// ============================================================================
// CLI 程序
// ============================================================================

export const program = new Command("persona");

program.description("人物画像/数字分身管理工具");

// 分析命令
program
  .command("analyze")
  .description("分析文本，提取人物画像")
  .argument("<text>", "待分析的文本")
  .option("-u, --user-id <id>", "用户ID", "default")
  .option("-s, --session-id <id>", "会话ID")
  .option("--db <path>", "数据库路径", "~/.openclaw/data/person-profile.db")
  .option("--signals", "返回提取的信号")
  .option("--patterns", "返回模式匹配结果")
  .option("--confidence", "返回置信度")
  .action(async (text, options) => {
    try {
      const dbPath = options.db.replace(/^~/, process.env.HOME || ".");
      const storage = createSQLitePersonaStorage({ path: dbPath });
      const plugin = createPersonaPlugin(storage, {
        signalExtractionEnabled: true,
        patternMatchingEnabled: true,
      });

      await plugin.initialize();

      const result = await plugin.analyze({
        text,
        context: {
          userId: options.userId,
          sessionId: options.sessionId,
          timestamp: new Date(),
        },
        options: {
          returnSignals: options.signals,
          returnPatternMatches: options.patterns,
          returnConfidence: options.confidence,
        },
      });

      if (result.success) {
        console.log("\n✅ 分析完成\n");
        console.log(`用户: ${result.persona?.userId}`);
        console.log(`版本: ${result.persona?.version}`);
        console.log(`置信度: ${((result.persona?.overallConfidence || 0) * 100).toFixed(0)}%`);

        if (result.persona?.traits) {
          console.log("\n性格特征:");
          for (const [key, value] of Object.entries(result.persona.traits)) {
            console.log(`  - ${key}: ${((value as number) * 100).toFixed(0)}%`);
          }
        }

        if (result.persona?.preferences) {
          console.log("\n偏好:");
          for (const [key, value] of Object.entries(result.persona.preferences)) {
            console.log(`  - ${key}: ${JSON.stringify(value)}`);
          }
        }

        if (options.signals && result.signals) {
          console.log("\n提取的信号:");
          for (const signal of result.signals) {
            console.log(
              `  - [${signal.dimension}] ${signal.type} (${(signal.weight * 100).toFixed(0)}%): ${signal.evidence}`,
            );
          }
        }

        if (options.patterns && result.patternMatches) {
          console.log("\n模式匹配:");
          for (const match of result.patternMatches) {
            console.log(
              `  - [${match.dimension}] ${match.pattern} (${(match.confidence * 100).toFixed(0)}%)`,
            );
          }
        }
      } else {
        console.error(`❌ 分析失败: ${result.error}`);
        process.exit(1);
      }

      await plugin.close();
    } catch (error) {
      console.error(`错误: ${error}`);
      process.exit(1);
    }
  });

// 查询命令
program
  .command("get")
  .description("查询用户画像")
  .argument("<userId>", "用户ID")
  .option("--db <path>", "数据库路径", "~/.openclaw/data/person-profile.db")
  .action(async (userId, options) => {
    try {
      const dbPath = options.db.replace(/^~/, process.env.HOME || ".");

      // 动态导入 node:sqlite
      const sqliteModule = await import("node:sqlite");
      const { DatabaseSync } = sqliteModule;

      const db = new DatabaseSync(dbPath);

      const row = db
        .prepare(`
        SELECT * FROM persona_snapshots WHERE user_id = ?
      `)
        .get(userId) as any;

      if (!row) {
        console.log(`❌ 用户画像不存在: ${userId}`);
        process.exit(1);
      }

      const persona = {
        userId: row.user_id,
        version: row.version,
        traits: row.traits ? JSON.parse(row.traits) : {},
        preferences: row.preferences ? JSON.parse(row.preferences) : {},
        speechStyle: row.speech_style ? JSON.parse(row.speech_style) : {},
        evidenceSummary: row.evidence_summary,
        overallConfidence: row.overall_confidence,
        updatedAt: row.updated_at,
      };

      console.log("\n📊 用户画像\n");
      console.log(`用户: ${persona.userId}`);
      console.log(`版本: ${persona.version}`);
      console.log(`更新时间: ${persona.updatedAt}`);

      if (persona.traits && Object.keys(persona.traits).length > 0) {
        console.log("\n性格特征:");
        for (const [key, value] of Object.entries(persona.traits)) {
          const bar = "█".repeat(Math.round((value as number) * 10));
          console.log(`  ${key.padEnd(20)} ${bar} ${((value as number) * 100).toFixed(0)}%`);
        }
      }

      if (persona.preferences && Object.keys(persona.preferences).length > 0) {
        console.log("\n偏好:");
        for (const [key, value] of Object.entries(persona.preferences)) {
          console.log(`  - ${key}: ${JSON.stringify(value)}`);
        }
      }

      if (persona.speechStyle && Object.keys(persona.speechStyle).length > 0) {
        console.log("\n语言风格:");
        for (const [key, value] of Object.entries(persona.speechStyle)) {
          console.log(`  - ${key}: ${JSON.stringify(value)}`);
        }
      }

      if (persona.evidenceSummary) {
        console.log(`\n证据摘要: ${persona.evidenceSummary}`);
      }

      console.log(`\n置信度: ${((persona.overallConfidence || 0) * 100).toFixed(0)}%`);

      db.close();
    } catch (error) {
      console.error(`错误: ${error}`);
      process.exit(1);
    }
  });

// 历史命令
program
  .command("history")
  .description("查询画像历史")
  .argument("<userId>", "用户ID")
  .option("-n, --limit <number>", "返回记录数", "10")
  .option("--db <path>", "数据库路径", "~/.openclaw/data/person-profile.db")
  .action(async (userId, options) => {
    try {
      const dbPath = options.db.replace(/^~/, process.env.HOME || ".");

      // 动态导入 node:sqlite
      const sqliteModule = await import("node:sqlite");
      const { DatabaseSync } = sqliteModule;

      const db = new DatabaseSync(dbPath);

      const row = db
        .prepare(`
        SELECT * FROM persona_snapshots WHERE user_id = ?
      `)
        .get(userId) as any;

      console.log(`\n📜 画像历史\n`);

      if (!row) {
        console.log("暂无历史记录");
      } else {
        const persona = {
          version: row.version,
          updatedAt: row.updated_at,
          overallConfidence: row.overall_confidence,
          evidenceSummary: row.evidence_summary,
        };
        console.log(`v${persona.version} | ${persona.updatedAt}`);
        console.log(`  置信度: ${((persona.overallConfidence || 0) * 100).toFixed(0)}%`);
        if (persona.evidenceSummary) {
          console.log(`  证据: ${persona.evidenceSummary.substring(0, 50)}...`);
        }
      }

      db.close();
    } catch (error) {
      console.error(`错误: ${error}`);
      process.exit(1);
    }
  });

// 导出命令
program
  .command("export")
  .description("导出用户画像为 JSON")
  .argument("<userId>", "用户ID")
  .option("-o, --output <file>", "输出文件")
  .option("--db <path>", "数据库路径", "~/.openclaw/data/person-profile.db")
  .action(async (userId, options) => {
    try {
      const dbPath = options.db.replace(/^~/, process.env.HOME || ".");

      // 动态导入 node:sqlite
      const sqliteModule = await import("node:sqlite");
      const { DatabaseSync } = sqliteModule;

      const db = new DatabaseSync(dbPath);

      const row = db
        .prepare(`
        SELECT * FROM persona_snapshots WHERE user_id = ?
      `)
        .get(userId) as any;

      if (!row) {
        console.log(`❌ 用户画像不存在: ${userId}`);
        process.exit(1);
      }

      const persona = {
        userId: row.user_id,
        version: row.version,
        traits: row.traits ? JSON.parse(row.traits) : null,
        preferences: row.preferences ? JSON.parse(row.preferences) : null,
        speechStyle: row.speech_style ? JSON.parse(row.speech_style) : null,
        evidenceSummary: row.evidence_summary,
        overallConfidence: row.overall_confidence,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };

      const json = JSON.stringify(persona, null, 2);

      if (options.output) {
        await import("node:fs/promises").then((fs) => fs.writeFile(options.output, json));
        console.log(`✅ 已导出到: ${options.output}`);
      } else {
        console.log(json);
      }

      db.close();
    } catch (error) {
      console.error(`错误: ${error}`);
      process.exit(1);
    }
  });

// 列表命令
program
  .command("list")
  .description("列出所有用户画像")
  .option("--db <path>", "数据库路径", "~/.openclaw/data/person-profile.db")
  .action(async (options) => {
    try {
      const dbPath = options.db.replace(/^~/, process.env.HOME || ".");

      // 动态导入 node:sqlite
      const sqliteModule = await import("node:sqlite");
      const { DatabaseSync } = sqliteModule;

      const db = new DatabaseSync(dbPath);

      const rows = db
        .prepare("SELECT user_id, version, updated_at, overall_confidence FROM persona_snapshots")
        .all();

      console.log(`\n👥 用户画像列表 (${rows.length} 条)\n`);

      if (rows.length === 0) {
        console.log("暂无用户画像");
      } else {
        console.log("用户ID".padEnd(20) + "版本".padEnd(8) + "更新时间".padEnd(20) + "置信度");
        console.log("-".repeat(60));
        for (const row of rows as any[]) {
          console.log(
            row.user_id.padEnd(20) +
              String(row.version).padEnd(8) +
              row.updated_at.substring(0, 19).padEnd(20) +
              `${((row.overall_confidence || 0) * 100).toFixed(0)}%`,
          );
        }
      }

      db.close();
    } catch (error) {
      console.error(`错误: ${error}`);
      process.exit(1);
    }
  });

export default program;
