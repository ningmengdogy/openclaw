import { ollamaGenerateJSON, type OllamaConfig } from "./ollama";
import type { Project } from "./types.js";
import type { FactType } from "./types.js";

// ── Topic Boundary Detection ────────────────────────────────

export interface TopicBoundaryResult {
  boundaryDetected: boolean;
  topicCompleted: string | null;
  signals: string[];
}

const TOPIC_BOUNDARY_PROMPT = (recentTurns: string) => `\
判断对话是否出现话题边界（当前话题已完结）。

最近对话：
${recentTurns}

话题边界信号（出现以下任意一种即为边界）：
- 结论性语言："好，这个搞定了""那就这样""决定了"
- 明显话题切换：新问题与上文完全无关
- 用户发出新指令且不是上文的延续
- 沉默后重新开始

返回 JSON（只返回JSON，不要其他内容）：
{
  "boundary_detected": true,
  "topic_completed": "一句话描述完结的话题，null表示未完结",
  "signals": ["检测到的边界信号"]
}`;

export async function detectTopicBoundary(params: {
  recentTurns: Array<{ role: "user" | "assistant"; content: string }>;
  ollamaConfig: OllamaConfig;
}): Promise<TopicBoundaryResult> {
  const turnsText = params.recentTurns
    .map((t) => `${t.role === "user" ? "用户" : "助手"}：${t.content}`)
    .join("\n");

  try {
    const raw = await ollamaGenerateJSON<{
      boundary_detected: boolean;
      topic_completed: string | null;
      signals: string[];
    }>(params.ollamaConfig, TOPIC_BOUNDARY_PROMPT(turnsText));

    return {
      boundaryDetected: raw.boundary_detected,
      topicCompleted: raw.topic_completed,
      signals: raw.signals ?? [],
    };
  } catch {
    return { boundaryDetected: false, topicCompleted: null, signals: [] };
  }
}

// ── Topic Signal Classification ─────────────────────────────

export interface ClassifiedSignals {
  taskSignals: Array<{
    projectName: string;
    signalType: string;
    description: string;
  }>;
  factSignals: Array<{
    factType: FactType;
    subject: string;
    predicate: string;
    value: string;
  }>;
}

const SIGNAL_CLASSIFY_PROMPT = (topicContent: string, projectsJson: string) => `\
你是信号分类助手。将对话中的信号分类为"任务信号"和"事实信号"。

已有项目列表：
${projectsJson}

对话内容：
${topicContent}

返回 JSON（只返回JSON，不要其他内容）：
{
  "task_signals": [
    {
      "project_name": "项目名（匹配已有项目或新项目名）",
      "signal_type": "new_task|status_change|progress|blocker|completion",
      "description": "描述"
    }
  ],
  "fact_signals": [
    {
      "fact_type": "date|location|person|number|decision|assertion|other",
      "subject": "主体",
      "predicate": "关系",
      "value": "值"
    }
  ]
}

规则：
- 纯闲聊不产生信号，返回空数组
- 技术讨论但未决策，不算任务信号
- 只提取明确出现的信息，不推测`;

export async function classifyTopicSignals(params: {
  topicContent: string;
  existingProjects: Project[];
  ollamaConfig: OllamaConfig;
}): Promise<ClassifiedSignals> {
  const projectsJson = JSON.stringify(
    params.existingProjects.map((p) => ({
      name: p.name,
      aliases: p.aliases,
      status: p.status,
    })),
  );

  try {
    const raw = await ollamaGenerateJSON<{
      task_signals: Array<{
        project_name: string;
        signal_type: string;
        description: string;
      }>;
      fact_signals: Array<{
        fact_type: string;
        subject: string;
        predicate: string;
        value: string;
      }>;
    }>(params.ollamaConfig, SIGNAL_CLASSIFY_PROMPT(params.topicContent, projectsJson));

    return {
      taskSignals: raw.task_signals ?? [],
      factSignals: (raw.fact_signals ?? []).map((f) => ({
        factType: f.fact_type as FactType,
        subject: f.subject,
        predicate: f.predicate,
        value: f.value,
      })),
    };
  } catch {
    return { taskSignals: [], factSignals: [] };
  }
}
