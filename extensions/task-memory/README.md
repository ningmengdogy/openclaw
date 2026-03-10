# Task Memory Plugin

OpenClaw 的任务记忆插件——为数字分身提供跨会话的项目追踪、进展记录、经验沉淀和上下文无损过渡能力。

## 架构概览

基于认知科学四类记忆模型，全部使用本地 Ollama 推理 + SQLite 存储，零云端依赖。

| 记忆类型 | 认知对应 | 数据表             | 模型        |
| -------- | -------- | ------------------ | ----------- |
| 语义记忆 | 事实知识 | `facts`            | 9b 信号检测 |
| 情景记忆 | 事件经历 | `project_progress` | 规则提取    |
| 程序记忆 | 经验技能 | `project_wisdom`   | 14b 蒸馏    |
| 工作记忆 | 当前状态 | `TASK_STATE.md`    | 实时组装    |

```
┌──────────────────────────────────────────────────────────┐
│  OpenClaw Agent Session                                  │
│                                                          │
│  before_agent_start ──→ 注入 TASK_STATE 摘要             │
│  llm_output ──────────→ lastAssistant.usage 精确监控     │
│                          30%/60% 触发主动蒸馏            │
│  before_compaction ───→ 第三次蒸馏 + Rebirth + 重建      │
│  after_compaction ────→ 重置 monitor（新一轮循环）       │
│  agent_end ───────────→ 信号分类 → 写入 SQLite           │
│  heartbeat ───────────→ 定时 Wisdom 蒸馏                 │
└──────────────────────────────────────────────────────────┘
         │                         │
    ┌────▼────┐             ┌──────▼──────┐
    │ SQLite  │             │   Ollama    │
    │ WAL+FTS5│             │ 9b / 14b   │
    └─────────┘             └─────────────┘
```

## 已完成功能

### Phase 1-2: 数据层

- **SQLite 数据库** (`src/db.ts`)
  - WAL 模式 + `busy_timeout 5000ms`，支持 worker_threads 并发
  - 6 张表：`projects`、`project_progress`、`project_wisdom`、`facts`、`next_steps`、`rebirth_packages`
  - 3 个 FTS5 虚拟表（`tokenize='trigram'`），支持中英文子串搜索
  - 9 个同步触发器（INSERT/UPDATE/DELETE）

- **项目识别** (`src/project-identification.ts`)
  - CRUD：创建、查询、按状态筛选、别名匹配
  - 规则匹配（大小写不敏感）+ 9b LLM 智能识别（失败降级到规则）

- **进展记录** (`src/progress-extraction.ts`)
  - 写入 progress 自动解析 `next_actions` 为独立待办（支持编号/项目符号/分号/换行）
  - 支持 `distilled` 标记（蒸馏后不重复提取）
  - FTS 搜索（trigram 3+ 字符 / LIKE 降级）

- **事实管理** (`src/facts-manager.ts`)
  - UPSERT 语义（`subject + predicate` 唯一键）
  - 保留 `pinned` 状态（`MAX(old, new)`）
  - 按类型筛选 + FTS 搜索

### Phase 3: 本地推理层

- **Ollama 客户端** (`src/ollama.ts`)
  - 支持 thinking model（Qwen 3.5:9b）：`/no_think` 前缀 + 双字段提取
  - `extractJSON<T>`：处理 markdown fence、前缀文本、嵌套 JSON（按 index 排序取最外层）
  - `ollamaGenerateJSON<T>`：先 `response` 后 `thinking`

- **信号分类** (`src/signal-classifier.ts`)
  - 9b 话题边界检测 + 任务/事实信号分类
  - 全部 try/catch，失败返回空信号（graceful degradation）

### Phase 4: 上下文组装

- **TASK_STATE 组装** (`src/context-assembly.ts`)
  - `buildTaskStateContent`：活跃项目 + 待办队列 + 已完成，token 预算截断
  - Phase 1 注入（~300 tokens 概览）/ Phase 2 注入（~1200 tokens 项目详情 + wisdom）
  - `rebuildTaskState`：写盘

### Phase 5: Context Rebirth

- **蒸馏 Worker** (`src/distillation-worker.ts`)
  - 14b 分段蒸馏（首次全量 / 增量 / 增量+交接）
  - Worker thread 非阻塞执行，独立 DB 连接

- **Context Rebirth** (`src/context-rebirth.ts`)
  - `ContextMonitor`：在 30% / 60% 上下文用量时触发主动蒸馏（使用 `lastAssistant.usage` 精确计算）
  - 第三次蒸馏在 `before_compaction` 时执行，复用系统 compaction 触发时机，避免与系统压缩重复
  - `executeRebirth`：9b 合并蒸馏包 → 交接文本 → 重建 TASK_STATE
  - `after_compaction` 重置 monitor，支持多轮蒸馏循环
  - 9b 失败时降级为拼接核心结论

### Phase 6: Wisdom 蒸馏

- **经验提炼** (`src/wisdom-distillation.ts`)
  - `distillWisdom`：从未蒸馏的 progress 中用 14b 提取可复用经验
  - `upsertWisdom`：按 `(project_id, title)` 去重，重复时 bump `occurrence_count` + 合并来源
  - `distillAllProjects`：遍历活跃项目逐个提炼
  - FTS 搜索（trigram + LIKE 降级）

### 插件集成 (`index.ts`)

6 个生命周期钩子 + 1 个服务：

| 钩子                 | 触发时机        | 作用                                                            |
| -------------------- | --------------- | --------------------------------------------------------------- |
| `before_agent_start` | 会话开始        | 注入 `<task-state>` 摘要到上下文                                |
| `llm_output`         | 每次 LLM 输出   | 从 `lastAssistant.usage` 获取 context 用量，在 30%/60% 触发蒸馏 |
| `before_compaction`  | 上下文压缩前    | 执行第三次蒸馏 + Rebirth 合并 + 重建 TASK_STATE                 |
| `after_compaction`   | 上下文压缩后    | 重置 ContextMonitor，开始新一轮蒸馏循环                         |
| `agent_end`          | 会话成功结束    | 9b 信号分类 → 写入 facts + progress                             |
| `heartbeat`          | 定时（6h 间隔） | 14b 从 progress 提炼 wisdom                                     |

## 安装

### 前置条件

- OpenClaw >= 2026.3.2
- [Ollama](https://ollama.ai) 运行中，已拉取模型：
  ```bash
  ollama pull qwen3.5:9b    # 信号检测 + 合并（thinking model）
  ollama pull qwen2.5:14b   # 蒸馏 + wisdom 提炼
  ```

### 开发安装

```bash
openclaw plugins install -l ./extensions/task-memory
openclaw plugins enable task-memory
```

### 配置（可选）

在 OpenClaw 配置中设置插件参数：

```json
{
  "plugins": {
    "task-memory": {
      "dbPath": "~/.openclaw/task-memory/db.sqlite",
      "ollamaBaseUrl": "http://127.0.0.1:11434",
      "smallModel": "qwen3.5:9b",
      "largeModel": "qwen2.5:14b"
    }
  }
}
```

所有参数均有默认值，无需手动配置即可使用。

## 数据存储

- **数据库**：`~/.openclaw/task-memory/db.sqlite`（SQLite WAL 模式）
- **状态文件**：`~/.openclaw/task-memory/TASK_STATE.md`（每次 compaction 前重建）

## 测试

```bash
# 从仓库根目录运行非 live 测试（不需要 Ollama）
pnpm test extensions/task-memory/src/db.test.ts \
  extensions/task-memory/src/facts-manager.test.ts \
  extensions/task-memory/src/progress-extraction.test.ts \
  extensions/task-memory/src/context-assembly.test.ts \
  extensions/task-memory/src/wisdom-distillation.test.ts \
  extensions/task-memory/index.test.ts

# 运行全部测试（需要 Ollama + qwen3.5:9b + qwen2.5:14b）
pnpm test extensions/task-memory/
```

测试覆盖：62 个非 live 测试 + 18 个 live 测试（需要本地 Ollama）。

## 文件清单

```
extensions/task-memory/
├── index.ts                          # 插件入口，5 hooks + service
├── index.test.ts                     # 插件集成测试
├── package.json                      # @openclaw/task-memory
├── openclaw.plugin.json              # 插件清单 + 配置 schema
├── README.md                         # 本文件
└── src/
    ├── types.ts                      # 全部 TypeScript 类型定义
    ├── db.ts                         # DDL + initDatabase
    ├── db.test.ts                    # 10 tests
    ├── facts-manager.ts              # 事实 CRUD + FTS
    ├── facts-manager.test.ts         # 8 tests
    ├── project-identification.ts     # 项目 CRUD + 规则/LLM 识别
    ├── project-identification.test.ts# 12 tests
    ├── progress-extraction.ts        # 进展记录 + next_steps 解析
    ├── progress-extraction.test.ts   # 8 tests
    ├── ollama.ts                     # Ollama HTTP 客户端 + extractJSON
    ├── ollama.test.ts                # 11 tests
    ├── signal-classifier.ts          # 9b 话题边界 + 信号分类
    ├── signal-classifier.test.ts     # 5 tests (live)
    ├── context-assembly.ts           # TASK_STATE 组装 + 注入
    ├── context-assembly.test.ts      # 12 tests
    ├── distillation-worker.ts        # 14b 蒸馏 worker
    ├── distillation-worker.test.ts   # 3 tests (live)
    ├── context-rebirth.ts            # ContextMonitor + executeRebirth
    ├── context-rebirth.test.ts       # 6 tests (3 live)
    ├── wisdom-distillation.ts        # Wisdom CRUD + 14b 提炼
    └── wisdom-distillation.test.ts   # 9 tests (1 live)
```

## 工程笔记

开发过程中发现并解决的关键问题：

1. **FTS5 中文搜索**：默认 tokenizer 不支持子串匹配，改用 `trigram`，<3 字符降级 LIKE
2. **Qwen 3.5:9b 是 thinking model**：输出在 `thinking` 字段，需 `/no_think` + 双字段提取
3. **extractJSON 嵌套问题**：按 match index 排序取最外层，避免内层 `[]` 误匹配
4. **ORDER BY 同秒不稳定**：改用 `ORDER BY id DESC`（AUTOINCREMENT 单调）
5. **worker_threads + SQLite**：`DatabaseSync` 不可序列化，每个 worker 独立连接 + WAL 模式

详见 `memory/openclaw-task-memory-plugin.md`。
