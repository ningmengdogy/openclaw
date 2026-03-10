/**
 * Persona Plugin Core
 * 人物画像插件核心模块
 */

import type {
  IPersonaStorage,
  PersonaPluginConfig as CoreConfig,
  AnalysisRequest,
  AnalysisResponse,
  PersonaSnapshot,
} from "./types.js";

// ============================================================================
// 类型定义
// ============================================================================

export interface PersonaPluginConfig {
  // 信号提取
  signalExtractionEnabled?: boolean;
  maxSignals?: number;
  historyBufferSize?: number;

  // 模式匹配
  patternMatchingEnabled?: boolean;
  dimensionWeights?: {
    strategic?: number;
    content?: number;
    decision?: number;
    language?: number;
  };

  // 置信度
  confidenceThreshold?: number;
  confidenceWeights?: {
    signalQuality?: number;
    patternMatch?: number;
    contextRelevance?: number;
  };

  // 一致性检查
  consistencyCheckEnabled?: boolean;
  similarityThreshold?: number;

  // 性能
  processingTimeoutMs?: number;
  enablePerformanceMonitoring?: boolean;
}

// ============================================================================
// PersonaPlugin 类
// ============================================================================

export class PersonaPlugin {
  private storage: IPersonaStorage;
  private config: Required<PersonaPluginConfig>;
  private initialized = false;

  constructor(storage: IPersonaStorage, config: PersonaPluginConfig = {}) {
    this.storage = storage;
    this.config = {
      signalExtractionEnabled: config.signalExtractionEnabled ?? true,
      maxSignals: config.maxSignals ?? 50,
      historyBufferSize: config.historyBufferSize ?? 20,
      patternMatchingEnabled: config.patternMatchingEnabled ?? true,
      dimensionWeights: {
        strategic: config.dimensionWeights?.strategic ?? 0.3,
        content: config.dimensionWeights?.content ?? 0.25,
        decision: config.dimensionWeights?.decision ?? 0.25,
        language: config.dimensionWeights?.language ?? 0.2,
      },
      confidenceThreshold: config.confidenceThreshold ?? 0.6,
      confidenceWeights: {
        signalQuality: config.confidenceWeights?.signalQuality ?? 0.4,
        patternMatch: config.confidenceWeights?.patternMatch ?? 0.3,
        contextRelevance: config.confidenceWeights?.contextRelevance ?? 0.3,
      },
      consistencyCheckEnabled: config.consistencyCheckEnabled ?? true,
      similarityThreshold: config.similarityThreshold ?? 0.7,
      processingTimeoutMs: config.processingTimeoutMs ?? 5000,
      enablePerformanceMonitoring: config.enablePerformanceMonitoring ?? false,
    };
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;

    await this.storage.initialize();
    this.initialized = true;
  }

  async analyze(request: AnalysisRequest): Promise<AnalysisResponse> {
    if (!this.initialized) {
      await this.initialize();
    }

    const startTime = Date.now();
    const userId = request.context?.userId || "default";

    try {
      // 1. 提取信号
      const signals = this.config.signalExtractionEnabled ? this.extractSignals(request.text) : [];

      // 2. 模式匹配
      const patternMatches = this.config.patternMatchingEnabled
        ? this.matchPatterns(signals, request.text)
        : [];

      // 3. 计算置信度
      const confidence = this.calculateConfidence(signals, patternMatches, request);

      // 4. 构建画像快照
      const persona = await this.buildPersonaSnapshot(userId, signals, patternMatches, confidence);

      // 5. 保存到存储
      if (
        this.config.consistencyCheckEnabled &&
        confidence.overall >= this.config.confidenceThreshold
      ) {
        await this.storage.saveSnapshot({ userId, snapshot: persona });
        const sessionId = request.context?.sessionId;
        if (sessionId && this.storage.saveSignals && signals.length > 0) {
          await this.storage.saveSignals({ userId, sessionId, signals });
        }
      }

      const processingTime = Date.now() - startTime;

      return {
        success: true,
        persona,
        signals: this.shouldReturnSignals(request) ? signals : undefined,
        patternMatches: this.shouldReturnPatternMatches(request) ? patternMatches : undefined,
        confidence: this.shouldReturnConfidence(request) ? confidence : undefined,
        performance: this.config.enablePerformanceMonitoring
          ? {
              processingTimeMs: processingTime,
              signalCount: signals.length,
              patternCount: patternMatches.length,
            }
          : undefined,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async getPersona(userId: string): Promise<PersonaSnapshot | null> {
    if (!this.initialized) {
      await this.initialize();
    }
    return this.storage.getSnapshot({ userId });
  }

  async getPersonaHistory(userId: string, limit: number = 10): Promise<PersonaSnapshot[]> {
    if (!this.initialized) {
      await this.initialize();
    }
    if (this.storage.getHistory) {
      return this.storage.getHistory({ userId, limit });
    }
    // 如果没有 getHistory 方法，返回当前快照
    const snapshot = await this.storage.getSnapshot({ userId });
    return snapshot ? [snapshot] : [];
  }

  async close(): Promise<void> {
    if (this.storage.close) {
      await this.storage.close();
    }
    this.initialized = false;
  }

  // ============================================================================
  // 私有方法
  // ============================================================================

  private extractSignals(text: string): any[] {
    const signals: any[] = [];
    const lowerText = text.toLowerCase();

    // 策略维度信号
    const strategicPatterns = [
      { pattern: /直接开始|先做|实现|验证/i, signal: "action_oriented", weight: 0.8 },
      { pattern: /先计划|先设计|先分析/i, signal: "planning_oriented", weight: 0.8 },
      { pattern: /简单版本|mvp|最小可行/i, signal: "incremental_approach", weight: 0.7 },
      { pattern: /完整实现|全面考虑/i, signal: "comprehensive_approach", weight: 0.7 },
    ];

    // 内容维度信号
    const contentPatterns = [
      { pattern: /代码|实现|功能|api/i, signal: "technical_focus", weight: 0.6 },
      { pattern: /设计|架构|系统/i, signal: "architectural_focus", weight: 0.6 },
      { pattern: /用户|体验|界面/i, signal: "user_focus", weight: 0.5 },
    ];

    // 决策维度信号
    const decisionPatterns = [
      { pattern: /决定|选择|采用/i, signal: "decisive", weight: 0.5 },
      { pattern: /可能|考虑|也许/i, signal: "deliberative", weight: 0.5 },
    ];

    // 语言维度信号
    const languagePatterns = [
      { pattern: /!|！/g, signal: "enthusiastic", weight: 0.3 },
      { pattern: /\.\.\.|。。。/g, signal: "contemplative", weight: 0.3 },
    ];

    const allPatterns = [
      ...strategicPatterns.map((p) => ({ ...p, dimension: "strategic" })),
      ...contentPatterns.map((p) => ({ ...p, dimension: "content" })),
      ...decisionPatterns.map((p) => ({ ...p, dimension: "decision" })),
      ...languagePatterns.map((p) => ({ ...p, dimension: "language" })),
    ];

    for (const { pattern, signal, weight, dimension } of allPatterns) {
      const matches = text.match(pattern);
      if (matches) {
        signals.push({
          type: signal,
          dimension,
          weight,
          evidence: matches[0],
          position: text.indexOf(matches[0]),
        });
      }
    }

    return signals.slice(0, this.config.maxSignals);
  }

  private matchPatterns(signals: any[], text: string): any[] {
    const matches: any[] = [];

    // 按维度分组信号
    const byDimension = new Map<string, any[]>();
    for (const signal of signals) {
      if (!byDimension.has(signal.dimension)) {
        byDimension.set(signal.dimension, []);
      }
      byDimension.get(signal.dimension)!.push(signal);
    }

    // 生成模式匹配结果
    for (const [dimension, dimensionSignals] of byDimension) {
      const weight =
        this.config.dimensionWeights[dimension as keyof typeof this.config.dimensionWeights] ||
        0.25;
      const score = dimensionSignals.reduce((sum, s) => sum + s.weight, 0) * weight;

      if (score > 0.3) {
        matches.push({
          dimension,
          pattern: dimensionSignals[0].type,
          confidence: Math.min(score, 1),
          signalCount: dimensionSignals.length,
        });
      }
    }

    return matches;
  }

  private calculateConfidence(signals: any[], patternMatches: any[], request: AnalysisRequest) {
    const weights = this.config.confidenceWeights;

    // 信号质量分
    const signalQuality =
      signals.length > 0 ? signals.reduce((sum, s) => sum + s.weight, 0) / signals.length : 0;

    // 模式匹配分
    const patternMatch =
      patternMatches.length > 0
        ? patternMatches.reduce((sum, m) => sum + m.confidence, 0) / patternMatches.length
        : 0;

    // 上下文相关性分
    const contextRelevance = request.context?.topics?.length
      ? Math.min(request.context.topics.length / 5, 1)
      : 0.5;

    const wq = weights?.signalQuality ?? 0.4;
    const wp = weights?.patternMatch ?? 0.3;
    const wc = weights?.contextRelevance ?? 0.3;
    const overall = signalQuality * wq + patternMatch * wp + contextRelevance * wc;

    return {
      overall,
      signalQuality,
      patternMatch,
      contextRelevance,
    };
  }

  private async buildPersonaSnapshot(
    userId: string,
    signals: any[],
    patternMatches: any[],
    confidence: any,
  ): Promise<PersonaSnapshot> {
    // 获取现有画像
    const existing = await this.storage.getSnapshot({ userId });

    // 聚合信号生成特征
    const traits: Record<string, number> = existing?.traits || {};

    for (const match of patternMatches) {
      const key = match.dimension;
      traits[key] = Math.max(traits[key] || 0, match.confidence);
    }

    // 生成偏好摘要
    const preferences: Record<string, unknown> = existing?.preferences || {};
    if (signals.some((s) => s.type === "action_oriented")) {
      preferences.approach = "action_oriented";
    }
    if (signals.some((s) => s.type === "incremental_approach")) {
      preferences.developmentStyle = "incremental";
    }

    return {
      userId,
      version: (existing?.version || 0) + 1,
      traits,
      preferences,
      overallConfidence: confidence.overall,
      evidenceSummary: signals
        .slice(0, 3)
        .map((s) => s.evidence)
        .join("; "),
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  private shouldReturnSignals(request: AnalysisRequest): boolean {
    return request.options?.returnSignals === true;
  }

  private shouldReturnPatternMatches(request: AnalysisRequest): boolean {
    return request.options?.returnPatternMatches === true;
  }

  private shouldReturnConfidence(request: AnalysisRequest): boolean {
    return request.options?.returnConfidence === true;
  }
}

// ============================================================================
// 工厂函数
// ============================================================================

export function createPersonaPlugin(
  storage: IPersonaStorage,
  config?: PersonaPluginConfig,
): PersonaPlugin {
  return new PersonaPlugin(storage, config);
}

export function createMemoryPersonaPlugin(config?: PersonaPluginConfig): PersonaPlugin {
  // 创建内存存储
  const storage = createInMemoryStorage();
  return new PersonaPlugin(storage, config);
}

// ============================================================================
// 内存存储实现
// ============================================================================

class InMemoryStorage implements IPersonaStorage {
  private snapshots = new Map<string, PersonaSnapshot>();
  private signals = new Map<string, any[]>();
  private initialized = false;

  async initialize(): Promise<void> {
    this.initialized = true;
  }

  async saveSnapshot(params: { userId: string; snapshot: PersonaSnapshot }): Promise<void> {
    this.snapshots.set(params.userId, params.snapshot);
  }

  async getSnapshot(params: { userId: string }): Promise<PersonaSnapshot | null> {
    return this.snapshots.get(params.userId) || null;
  }

  async getHistory(params: { userId: string; limit: number }): Promise<PersonaSnapshot[]> {
    // 内存存储只保留最新版本
    const snapshot = this.snapshots.get(params.userId);
    return snapshot ? [snapshot] : [];
  }

  async saveSignals(params: { userId: string; sessionId: string; signals: any[] }): Promise<void> {
    const key = `${params.userId}:${params.sessionId}`;
    this.signals.set(key, params.signals);
  }

  async close(): Promise<void> {
    this.snapshots.clear();
    this.signals.clear();
    this.initialized = false;
  }
}

function createInMemoryStorage(): IPersonaStorage {
  return new InMemoryStorage();
}
