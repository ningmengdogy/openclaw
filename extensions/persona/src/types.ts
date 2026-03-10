/**
 * Persona Plugin Types
 * 人物画像插件类型定义
 */

// ============================================================================
// 核心类型
// ============================================================================

/**
 * 分析请求
 */
export interface AnalysisRequest {
  text: string;
  context?: {
    topics?: string[];
    sessionId?: string;
    userId?: string;
    timestamp?: Date;
  };
  options?: {
    returnSignals?: boolean;
    returnPatternMatches?: boolean;
    returnConfidence?: boolean;
  };
}

/**
 * 分析响应
 */
export interface AnalysisResponse {
  success: boolean;
  persona?: PersonaSnapshot;
  signals?: Signal[];
  patternMatches?: PatternMatch[];
  confidence?: ConfidenceResult;
  performance?: PerformanceInfo;
  error?: string;
}

/**
 * 人物画像快照
 */
export interface PersonaSnapshot {
  userId: string;
  version: number;

  // 多维度数据
  traits?: Record<string, number>;
  states?: Record<string, number | string>;
  social?: Record<string, unknown>;
  preferences?: Record<string, unknown>;
  speechStyle?: Record<string, unknown>;

  // 元数据
  evidenceSummary?: string;
  overallConfidence?: number;
  consistencyScore?: number;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * 信号
 */
export interface Signal {
  type: string;
  dimension: string;
  weight: number;
  evidence: string;
  position?: number;
}

/**
 * 模式匹配
 */
export interface PatternMatch {
  dimension: string;
  pattern: string;
  confidence: number;
  signalCount: number;
}

/**
 * 置信度结果
 */
export interface ConfidenceResult {
  overall: number;
  signalQuality: number;
  patternMatch: number;
  contextRelevance: number;
}

/**
 * 性能信息
 */
export interface PerformanceInfo {
  processingTimeMs: number;
  signalCount: number;
  patternCount: number;
}

// ============================================================================
// 存储接口
// ============================================================================

/**
 * 存储接口
 */
export interface IPersonaStorage {
  initialize(): Promise<void>;
  saveSnapshot(params: { userId: string; snapshot: PersonaSnapshot }): Promise<void>;
  getSnapshot(params: { userId: string }): Promise<PersonaSnapshot | null>;
  getHistory?(params: { userId: string; limit: number }): Promise<PersonaSnapshot[]>;
  saveSignals?(params: { userId: string; sessionId: string; signals: Signal[] }): Promise<void>;
  getSignals?(params: { userId: string; sessionId: string }): Promise<Signal[]>;
  close?(): Promise<void>;
}

// ============================================================================
// 插件配置
// ============================================================================

/**
 * 插件配置
 */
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
