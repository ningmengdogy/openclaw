/**
 * Persona Plugin
 * OpenClaw 人物画像插件 - 从对话中提取用户特征、偏好和工作模式
 */

import { resolve } from "node:path";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk";

// ============================================================================
// 类型定义
// ============================================================================

interface PersonaPluginConfig {
  enabled: boolean;
  database?: {
    path?: string;
    readonly?: boolean;
  };
  analysis?: {
    signalExtractionEnabled?: boolean;
    patternMatchingEnabled?: boolean;
    confidenceThreshold?: number;
    maxSignals?: number;
  };
  promptInjection?: {
    enabled?: boolean;
    maxTokens?: number;
    includeSections?: Array<"traits" | "preferences" | "speechStyle" | "states">;
  };
  autoCapture?: boolean;
  autoInject?: boolean;
  dimensions?: {
    strategic?: number;
    content?: number;
    decision?: number;
    language?: number;
  };
  enableManagementTools?: boolean;
}

interface PersonaSnapshot {
  userId: string;
  version: number;
  traits?: Record<string, number>;
  preferences?: Record<string, unknown>;
  speechStyle?: Record<string, unknown>;
  states?: Record<string, number | string>;
  overallConfidence?: number;
  evidenceSummary?: string;
  updatedAt?: string;
}

// ============================================================================
// 插件定义
// ============================================================================

const personaPlugin = {
  id: "persona",
  name: "Persona",
  version: "1.0.0",
  kind: "memory",
  configSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      enabled: {
        type: "boolean",
        default: true,
      },
      database: {
        type: "object",
        properties: {
          path: { type: "string", default: "~/.openclaw/data/person-profile.db" },
          readonly: { type: "boolean", default: false },
        },
      },
      analysis: {
        type: "object",
        properties: {
          signalExtractionEnabled: { type: "boolean", default: true },
          patternMatchingEnabled: { type: "boolean", default: true },
          confidenceThreshold: { type: "number", default: 0.6 },
          maxSignals: { type: "number", default: 50 },
        },
      },
      promptInjection: {
        type: "object",
        properties: {
          enabled: { type: "boolean", default: true },
          maxTokens: { type: "number", default: 500 },
          includeSections: {
            type: "array",
            items: { type: "string" },
            default: ["traits", "preferences"],
          },
        },
      },
      autoCapture: { type: "boolean", default: true },
      autoInject: { type: "boolean", default: true },
      enableManagementTools: { type: "boolean", default: false },
    },
  },
  register(api: OpenClawPluginApi) {
    const config = (api.pluginConfig || {}) as PersonaPluginConfig;

    if (!config.enabled) {
      api.logger.info("[persona] 插件已禁用");
      return;
    }

    // 解析数据库路径
    const dbPath =
      config.database?.path ||
      resolve(process.env.HOME || ".", ".openclaw", "data", "person-profile.db");
    const resolvedDbPath = dbPath.replace(/^~/, process.env.HOME || ".");

    // 延迟加载数据库和核心模块
    let pluginInstance: any = null;

    // 初始化插件的辅助函数
    const initializePlugin = async () => {
      if (pluginInstance) return pluginInstance;

      try {
        // 动态导入核心模块
        const { createPersonaPlugin } = await import("./src/core.js");
        const { createSQLitePersonaStorage } = await import("./src/storage.js");

        // 创建存储
        const storage = createSQLitePersonaStorage({
          path: resolvedDbPath,
          readonly: config.database?.readonly || false,
        });

        // 创建插件实例
        pluginInstance = createPersonaPlugin(storage, {
          signalExtractionEnabled: config.analysis?.signalExtractionEnabled ?? true,
          patternMatchingEnabled: config.analysis?.patternMatchingEnabled ?? true,
          confidenceThreshold: config.analysis?.confidenceThreshold ?? 0.6,
          maxSignals: config.analysis?.maxSignals ?? 50,
          dimensionWeights: config.dimensions,
        });

        await pluginInstance.initialize();
        api.logger.info("[persona] 插件初始化完成");
        return pluginInstance;
      } catch (error) {
        api.logger.error(`[persona] 初始化失败: ${error}`);
        throw error;
      }
    };

    // 注册主要分析工具
    api.registerTool(
      (ctx) => {
        return {
          name: "persona_analyze",
          description: "分析用户文本，提取人物画像特征（偏好、工作模式、语言风格）",
          inputSchema: {
            type: "object",
            properties: {
              text: {
                type: "string",
                description: "待分析的文本内容",
              },
              userId: {
                type: "string",
                description: "用户ID（可选，默认为当前用户）",
              },
              sessionId: {
                type: "string",
                description: "会话ID",
              },
              options: {
                type: "object",
                properties: {
                  returnSignals: { type: "boolean", description: "返回提取的信号" },
                  returnPatternMatches: { type: "boolean", description: "返回模式匹配结果" },
                  returnConfidence: { type: "boolean", description: "返回置信度" },
                },
              },
            },
            required: ["text"],
          },
          handler: async (input: any) => {
            const plugin = await initializePlugin();
            const result = await plugin.analyze({
              text: input.text,
              context: {
                userId: input.userId,
                sessionId: input.sessionId,
                timestamp: new Date(),
              },
              options: input.options,
            });

            return {
              success: result.success,
              persona: result.persona
                ? {
                    userId: result.persona.userId,
                    version: result.persona.version,
                    traits: result.persona.traits,
                    preferences: result.persona.preferences,
                    speechStyle: result.persona.speechStyle,
                    overallConfidence: result.persona.overallConfidence,
                    evidenceSummary: result.persona.evidenceSummary,
                    updatedAt: result.persona.updatedAt,
                  }
                : null,
              signals: result.signals,
              patternMatches: result.patternMatches,
              confidence: result.confidence,
              error: result.error,
            };
          },
        };
      },
      {
        name: "persona_analyze",
      },
    );

    // 管理工具（可选启用）
    if (config.enableManagementTools) {
      registerManagementTools(api, initializePlugin);
    }

    // 注册 CLI 命令
    api.registerCli(
      ({ program }) => {
        import("./src/cli.js").then(({ program: personaProgram }) => {
          program.addCommand(personaProgram);
        });
      },
      {
        commands: ["persona", "profile", "persona-analyze"],
      },
    );
  },
};

// ============================================================================
// 管理工具
// ============================================================================

function registerManagementTools(api: OpenClawPluginApi, getPlugin: () => Promise<any>) {
  // 画像查询工具
  api.registerTool(
    () => ({
      name: "persona_get",
      description: "查询用户画像数据",
      inputSchema: {
        type: "object",
        properties: {
          userId: {
            type: "string",
            description: "用户ID",
          },
        },
        required: ["userId"],
      },
      handler: async (input: any) => {
        const plugin = await getPlugin();
        const persona = await plugin.getPersona(input.userId);

        if (!persona) {
          return {
            success: false,
            error: "用户画像不存在",
          };
        }

        return {
          success: true,
          persona: {
            userId: persona.userId,
            version: persona.version,
            traits: persona.traits,
            preferences: persona.preferences,
            speechStyle: persona.speechStyle,
            overallConfidence: persona.overallConfidence,
            evidenceSummary: persona.evidenceSummary,
            createdAt: persona.createdAt,
            updatedAt: persona.updatedAt,
          },
        };
      },
    }),
    { name: "persona_get" },
  );

  // 画像历史查询工具
  api.registerTool(
    () => ({
      name: "persona_history",
      description: "查询用户画像历史记录",
      inputSchema: {
        type: "object",
        properties: {
          userId: {
            type: "string",
            description: "用户ID",
          },
          limit: {
            type: "number",
            description: "返回记录数",
            minimum: 1,
            maximum: 50,
            default: 10,
          },
        },
        required: ["userId"],
      },
      handler: async (input: any) => {
        const plugin = await getPlugin();
        const history = await plugin.getPersonaHistory(input.userId, input.limit || 10);

        return {
          success: true,
          history: history.map((h: PersonaSnapshot) => ({
            userId: h.userId,
            version: h.version,
            overallConfidence: h.overallConfidence,
            evidenceSummary: h.evidenceSummary,
            updatedAt: h.updatedAt,
          })),
        };
      },
    }),
    { name: "persona_history" },
  );
}

// ============================================================================
// Prompt生成
// ============================================================================

function generatePersonaPrompt(
  persona: PersonaSnapshot,
  config?: { enabled?: boolean; includeSections?: string[]; maxTokens?: number },
): string | null {
  if (!persona) return null;

  const sections: string[] = [];
  const includeSections = config?.includeSections || ["traits", "preferences"];

  // 特征部分
  if (includeSections.includes("traits") && persona.traits) {
    const traits = Object.entries(persona.traits)
      .filter(([_, value]) => typeof value === "number" && value > 0.5)
      .map(([key, value]) => `${key}: ${((value as number) * 100).toFixed(0)}%`)
      .join(", ");

    if (traits) {
      sections.push(`- 性格特征: ${traits}`);
    }
  }

  // 偏好部分
  if (includeSections.includes("preferences") && persona.preferences) {
    const prefs = Object.entries(persona.preferences)
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      .join("; ");

    if (prefs) {
      sections.push(`- 用户偏好: ${prefs}`);
    }
  }

  // 语言风格
  if (includeSections.includes("speechStyle") && persona.speechStyle) {
    const styles = Object.entries(persona.speechStyle)
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      .join("; ");

    if (styles) {
      sections.push(`- 语言风格: ${styles}`);
    }
  }

  if (sections.length === 0) return null;

  return `## 用户画像\n\n${sections.join("\n")}\n\n置信度: ${((persona.overallConfidence || 0) * 100).toFixed(0)}%`;
}

// ============================================================================
// 导出
// ============================================================================

export default personaPlugin;

// 导出类型供外部使用
export type { PersonaPluginConfig, PersonaSnapshot };
