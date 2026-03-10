# Persona Plugin

> OpenClaw 人物画像插件 - 从对话中提取用户特征、偏好和工作模式，实现AI风格模拟

[![Version](https://img.shields.io/badge/version-1.0.0-blue)](https://github.com/openclaw/openclaw)
[![Plugin Kind](https://img.shields.io/badge/kind-memory-purple)](https://github.com/openclaw/openclaw)

## 功能特性

- 🧠 **智能画像分析** - 从对话中提取用户的工作模式和偏好
- 📊 **多维度建模** - HEXACO人格、偏好、语言风格等多维度分析
- 🎯 **置信度评分** - 对提取结果进行置信度评估
- 💾 **SQLite持久化** - 可靠的数据存储和检索
- 🤖 **自动注入** - 将画像自动注入到AI系统提示词
- 🔄 **生命周期集成** - 作为Memory插件，支持自动捕获和注入

## 快速开始

### 配置

在 `~/.openclaw/openclaw.json` 中启用插件：

```json
{
  "plugins": {
    "persona": {
      "enabled": true,
      "database": {
        "path": "~/.openclaw/data/person-profile.db"
      },
      "autoCapture": true,
      "autoInject": true,
      "analysis": {
        "signalExtractionEnabled": true,
        "patternMatchingEnabled": true,
        "confidenceThreshold": 0.6
      },
      "promptInjection": {
        "enabled": true,
        "includeSections": ["traits", "preferences"],
        "maxTokens": 500
      }
    }
  }
}
```

### 使用方式

#### CLI 命令

```bash
# 分析文本
openclaw persona analyze "直接开始实现这个功能，先做简单版本验证可行性"

# 查询用户画像
openclaw persona get user123

# 查看画像历史
openclaw persona history user123

# 列出所有画像
openclaw persona list

# 导出画像
openclaw persona export user123 -o persona.json
```

#### Agent 工具

插件提供 `persona_analyze` 工具：

```typescript
await agent.tools.persona_analyze({
  text: "用户输入的文本内容",
  userId: "user123",
  sessionId: "session_456",
  options: {
    returnSignals: true,
    returnPatternMatches: true,
    returnConfidence: true,
  },
});
```

#### 自动化功能

- **自动捕获**：会话结束时自动分析用户输入
- **自动注入**：会话开始时自动将画像注入系统提示词

## 画像维度

### 性格特征 (Traits)

从HEXACO模型中提取：

- **strategic**: 战略思维倾向
- **content**: 内容关注点
- **decision**: 决策风格
- **language**: 语言特征

### 偏好 (Preferences)

用户的行为偏好：

- **approach**: 工作方式（action_oriented / planning_oriented）
- **developmentStyle**: 开发风格（incremental / comprehensive）

### 语言风格 (SpeechStyle)

用户的表达习惯：

- 句子结构
- 词汇选择
- 标点使用

## 数据结构

### PersonaSnapshot

```typescript
interface PersonaSnapshot {
  userId: string;
  version: number;

  // 多维度数据
  traits?: Record<string, number>; // HEXACO人格特征
  preferences?: Record<string, unknown>; // 偏好
  speechStyle?: Record<string, unknown>; // 语言风格
  states?: Record<string, number>; // 当前状态

  // 元数据
  evidenceSummary?: string; // 证据摘要
  overallConfidence?: number; // 整体置信度
  createdAt?: string; // 创建时间
  updatedAt?: string; // 更新时间
}
```

## 配置选项

| 配置项                             | 类型    | 默认值                             | 说明        |
| ---------------------------------- | ------- | ---------------------------------- | ----------- |
| `enabled`                          | boolean | true                               | 启用插件    |
| `database.path`                    | string  | ~/.openclaw/data/person-profile.db | 数据库路径  |
| `database.readonly`                | boolean | false                              | 只读模式    |
| `autoCapture`                      | boolean | true                               | 自动捕获    |
| `autoInject`                       | boolean | true                               | 自动注入    |
| `analysis.signalExtractionEnabled` | boolean | true                               | 信号提取    |
| `analysis.patternMatchingEnabled`  | boolean | true                               | 模式匹配    |
| `analysis.confidenceThreshold`     | number  | 0.6                                | 置信度阈值  |
| `analysis.maxSignals`              | number  | 50                                 | 最大信号数  |
| `promptInjection.enabled`          | boolean | true                               | Prompt注入  |
| `promptInjection.maxTokens`        | number  | 500                                | 最大Token数 |
| `enableManagementTools`            | boolean | false                              | 管理工具    |

## 开发

```bash
# 类型检查
pnpm typecheck

# 运行测试
pnpm test

# 构建
pnpm build
```

## 常见问题

### Q: 画像不准确？

A: 增加对话数据量，调整 `confidenceThreshold` 阈值。

### Q: 如何禁用自动注入？

A: 设置 `autoInject: false` 或 `promptInjection.enabled: false`。

### Q: 数据库在哪里？

A: 默认位置 `~/.openclaw/data/person-profile.db`，可通过配置修改。

## 相关文档

- [功能总结](../../docs/persona-feature-summary.md)
- [使用指南](../../docs/人物画像插件使用指南.md)
- [API参考](../../docs/人物画像插件API参考.md)
