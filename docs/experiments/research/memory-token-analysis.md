# 记忆即 Token：Claude Code vs OpenClaw 消耗对比分析

> 日期：2026-04-02
> 来源：Claude Code v2.1.88 泄露源码分析 + OpenClaw 源码审计
> 目的：指导 OpenClaw 记忆系统下一步优化

---

## 一、静态开销（每次对话固定消耗）

| 组件                          | Claude Code                | OpenClaw                         | 差距         |
| ----------------------------- | -------------------------- | -------------------------------- | ------------ |
| 记忆行为指令（system prompt） | ~1,400 tokens              | ~50-80 tokens                    | CC 高 17-28x |
| MEMORY.md 索引加载            | ~3,750 tokens（典型60%满） | ~1,250-3,750 tokens              | 相当         |
| 日志加载                      | 无（KAIROS 模式才有）      | ~1,000-1,400 tokens（今日+昨日） | OC 多        |
| Team Memory 额外              | ~2,500-3,500 tokens        | 无                               | CC 多        |
| **静态合计**                  | **~5,150-8,650**           | **~2,300-5,230**                 | CC 高 ~1.7x  |

**关键发现**：Claude Code 的记忆行为指令（类型定义、保存规则、召回规则、信任规则）占了 1,400 tokens，这是每次对话的固定税。OpenClaw 只用了 50-80 tokens 的简短指引，把复杂逻辑放在代码层而非 prompt 层。

---

## 二、召回开销（每次需要记忆时）

| 组件                     | Claude Code                                       | OpenClaw                               | 差距         |
| ------------------------ | ------------------------------------------------- | -------------------------------------- | ------------ |
| 召回机制                 | Sonnet 侧查询（API）                              | Hybrid BM25+向量（本地）               | 完全不同范式 |
| 每次召回 input           | ~8,256 tokens（系统提示300 + 清单7500 + 输出256） | 0 tokens（本地计算）                   | CC 高 ∞      |
| 召回结果注入             | ~1,024-5,120 tokens（1-5个文件×4KB）              | ~600-900 tokens（6个snippet×700chars） | CC 高 ~3-6x  |
| 召回频率                 | 每个用户消息（自动）                              | 1-3次/轮（agent主动调用）              | CC 更频繁    |
| **典型10轮对话召回总计** | **~83,000-133,000 tokens**（API）                 | **~6,000-27,000 tokens**               | CC 高 5-20x  |

### Claude Code 侧查询详解

```typescript
// findRelevantMemories.ts — 每次用户消息都触发
const result = await sideQuery({
  model: getDefaultSonnetModel(), // Sonnet API 调用
  system: SELECT_MEMORIES_SYSTEM_PROMPT, // ~300 tokens
  messages: [
    {
      role: "user",
      content: `Query: ${query}\n\nAvailable memories:\n${manifest}`,
      // manifest = 200条记忆的 [type] filename (timestamp): description
      // ~7,500 tokens
    },
  ],
  max_tokens: 256, // 输出上限
  output_format: { type: "json_schema" }, // 返回 selected_memories[]
});
```

**这是最大的差异所在。** Claude Code 每次召回都要调一次 Sonnet API，输入整个记忆清单（最多200条）。

---

## 三、写入开销

| 组件     | Claude Code                            | OpenClaw                            |
| -------- | -------------------------------------- | ----------------------------------- |
| 单次写入 | ~125-2,600 tokens（Write 工具调用）    | ~125-2,600 tokens（类似）           |
| 额外步骤 | 还要更新 MEMORY.md 索引（+240 tokens） | 无额外步骤                          |
| 后台蒸馏 | 无（KAIROS 的 /dream 是手动）          | Ollama 14b 后台蒸馏（0 对话 token） |

---

## 四、特殊机制开销

| 机制            | Claude Code                   | OpenClaw                             |
| --------------- | ----------------------------- | ------------------------------------ |
| 新鲜度警告      | ~30 tokens/记忆（纯文本附加） | 0（temporal decay 是数值降权）       |
| Context Rebirth | 无                            | ~150 tokens（flush turn）            |
| Persona         | 无                            | 0（默认不注入，存 SQLite）           |
| Embedding API   | 无                            | ~$0.01/session（或本地 Ollama 免费） |

---

## 五、总成本对比（典型10轮对话）

```
                    Claude Code          OpenClaw
                    ═══════════          ════════
静态指令             1,400                80
MEMORY.md           3,750                2,500
日志加载             0                    1,200
                    ─────                ─────
静态小计             5,150                3,780

召回(×10轮)
  侧查询 input      82,560 (API $)       0        ← 最大差异
  结果注入           10,240               7,200
                    ─────                ─────
召回小计             92,800               7,200

写入(×2次)
  工具调用           2,400                2,400
  索引更新           480                  0
                    ─────                ─────
写入小计             2,880                2,400

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
总计                ~100,830 tokens      ~13,380 tokens
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
比率                 7.5x                 1x

注：Claude Code 的侧查询 token 是额外 API 调用（Sonnet），
    不计入主对话上下文但需要付费。
    如果用本地 Ollama 替代，此项成本归零。
```

---

## 六、核心洞察

### 1. Claude Code 的"记忆税"极重

~1,400 tokens 的行为指令是每次对话都要付的"教育税"——因为 LLM 没有代码层的记忆逻辑，一切都要靠 prompt 教它怎么分类、何时保存、何时召回、如何验证。OpenClaw 把这些逻辑写在代码里，prompt 只需 80 tokens 的简短指引。

### 2. Sonnet 侧查询是 token 黑洞（但语义准确率高）

每次用户消息触发一次 Sonnet 调用，10 轮对话就是 ~83,000 tokens 的隐形消耗（用户看不到但要付费）。这是 Claude Code 选择"LLM 做语义匹配"而非"向量搜索"的代价。

**但换来了更高的召回准确率**——LLM 能理解"我在调试部署"→"上次部署踩的坑"这种隐含关联，纯向量搜索做不到。

### 3. 两者的设计哲学差异

|          | Claude Code               | OpenClaw                         |
| -------- | ------------------------- | -------------------------------- |
| 哲学     | Prompt-heavy, infra-light | Code-heavy, prompt-light         |
| 智能在哪 | 全在 prompt 里教 LLM      | 在代码+本地模型里                |
| 扩展性   | 记忆越多→侧查询越贵       | 记忆越多→SQLite 索引变大（可控） |
| 上限     | 200 个记忆文件硬限制      | 理论无限                         |

---

## 七、OpenClaw 优化方案：引入 LLM 全量召回（本地 Ollama）

### 核心思路

Claude Code 用 Sonnet API 做侧查询的设计其实很优雅——问题只在于 API token 要花钱。
**OpenClaw 有本地 Ollama，这个成本直接归零。**

因此可以引入 LLM 召回作为 hybrid search 之后的 reranker，或者直接作为独立召回路径。

### 方案 A：LLM Reranker（推荐，渐进式）

在现有 hybrid search pipeline 之后，增加一个 LLM rerank 步骤：

```
用户查询 → BM25 + Vector (24 candidates) → MMR 去重 → Top 12
         → Ollama Qwen rerank (12条 → 6条最终结果)
         → 注入对话上下文
```

**Token 消耗**（本地 Ollama，免费）：

- 系统提示：~200 tokens
- 12条候选摘要：~1,200 tokens
- 输出：~100 tokens
- **合计：~1,500 tokens/次，本地免费**

**优势**：

- 利用现有 hybrid search 缩小候选范围，LLM 只做精排
- 比 Claude Code 的全量 200 条清单（~8,000 tokens）更高效
- 即使 Ollama 挂了，fallback 到纯 hybrid search，不影响功能

### 方案 B：LLM 全量召回（Claude Code 风格）

直接用 Ollama 扫描全部记忆清单，类似 Claude Code 的 findRelevantMemories：

```
用户查询 → scanMemoryFiles() 构建清单
         → Ollama Qwen 从清单中选择 Top 5
         → 读取完整文件内容
         → 注入对话上下文
```

**Token 消耗**（本地 Ollama，免费）：

- 系统提示：~300 tokens
- 200条记忆清单：~5,000-8,000 tokens
- 输出：~256 tokens
- **合计：~5,500-8,500 tokens/次，本地免费**

**优势**：

- 实现简单，直接参考 Claude Code 的 findRelevantMemories.ts
- 语义理解能力最强（LLM 看到所有记忆的描述）
- 不需要 embedding 基础设施

**劣势**：

- Ollama 推理延迟（Qwen 14b 处理 8,000 tokens 需要 3-8 秒）
- 记忆数量 >200 后需要分批或截断

### 方案 C：混合召回 + Ollama 超时兜底（推荐最终形态）

两条召回路径并行，Hybrid 保底，LLM 增强：

```
用户查询 ─┬─→ Hybrid Search (BM25+Vector)  [~50ms, 必定返回]
          │
          └─→ Ollama LLM 全量召回          [3-8s, 可能超时/阻塞]
          │
          └─→ Promise.allSettled + 超时控制 (3-5s timeout)
          │
          ├─ 两者都返回 → 合并去重，最优结果
          ├─ Ollama 超时/阻塞 → hybrid 结果直接用，体验不降级
          └─ hybrid 异常 → Ollama 结果兜底（极罕见）
```

**核心原则：Ollama 是增强而非依赖**

Hybrid search 永远先返回（毫秒级），作为基线保底。Ollama 是锦上添花——
返回了就合并提升召回率，超时/挂掉/GPU占满则静默丢弃，用户无感。

**优势**：

- Hybrid search 擅长精确匹配（关键词、代码片段、错误信息）
- LLM 擅长语义关联（隐含意图、因果推理，如"调试部署"→"上次部署踩的坑"）
- 两者互补，召回率最高
- **零依赖风险**：Ollama 任何状态下（挂掉/重启/OOM/GPU被占），记忆系统照常工作

**实现要点**：

```typescript
async function hybridRecallWithLLM(query: string, memoryDir: string): Promise<RecallResult[]> {
  const OLLAMA_TIMEOUT_MS = 4000; // 4秒超时

  // 两条路径并行启动
  const [hybridResult, ollamaResult] = await Promise.allSettled([
    // 路径1: Hybrid search — 毫秒级，必定返回
    hybridSearch(query, { maxResults: 8 }),

    // 路径2: Ollama LLM 全量召回 — 可能慢，可能超时
    withTimeout(ollamaFullRecall(query, memoryDir), OLLAMA_TIMEOUT_MS),
  ]);

  // Hybrid 结果作为基线（几乎不可能失败）
  const baseResults = hybridResult.status === "fulfilled" ? hybridResult.value : [];

  // Ollama 结果作为增强（可能超时/失败，静默降级）
  const llmResults = ollamaResult.status === "fulfilled" ? ollamaResult.value : []; // 超时或错误 → 空数组，不影响基线

  // 合并去重
  return mergeAndDedup(baseResults, llmResults, {
    hybridWeight: 0.5,
    llmWeight: 0.5,
    maxFinal: 8,
  });
}

function mergeAndDedup(
  hybrid: RecallResult[],
  llm: RecallResult[],
  opts: MergeOpts,
): RecallResult[] {
  const seen = new Map<string, RecallResult>();

  // Hybrid 结果先入
  for (const r of hybrid) {
    seen.set(r.filePath, { ...r, score: r.score * opts.hybridWeight });
  }

  // LLM 结果合并：同文件取最高分，新文件直接加入
  for (const r of llm) {
    const existing = seen.get(r.filePath);
    if (existing) {
      existing.score = Math.max(existing.score, r.score * opts.llmWeight);
      existing.source = "both"; // 两条路径都命中，置信度更高
    } else {
      seen.set(r.filePath, { ...r, score: r.score * opts.llmWeight, source: "llm" });
    }
  }

  // 按分数排序，取 top N
  return [...seen.values()].sort((a, b) => b.score - a.score).slice(0, opts.maxFinal);
}
```

**降级策略详解**：

| Ollama 状态   | 行为                              | 用户感知                     |
| ------------- | --------------------------------- | ---------------------------- |
| 正常（<4s）   | hybrid + LLM 合并，最优召回       | 无感，结果更好               |
| 慢（>4s超时） | 丢弃 LLM 结果，用 hybrid          | 无感，正常召回               |
| 进程挂掉      | 连接失败立即返回空，用 hybrid     | 无感，正常召回               |
| GPU OOM       | 推理失败，catch 返回空，用 hybrid | 无感，正常召回               |
| 模型未加载    | 首次冷启动慢→超时，用 hybrid      | 无感，下次 Ollama 热了就能用 |

---

## 八、实施优先级

| 优先级 | 改进项                                 | 预估工作量 | Token 影响                       |
| ------ | -------------------------------------- | ---------- | -------------------------------- |
| P0     | **方案 C：混合召回 + Ollama 超时兜底** | 3-5天      | 最终形态，hybrid 保底 + LLM 增强 |
| P1     | 记忆新鲜度警告文本                     | 0.5天      | +30 tokens/记忆，值得            |
| P1     | MEMORY.md 索引硬上限（200条/25KB）     | 0.5天      | 防止膨胀                         |
| P2     | "可推导性过滤"逻辑                     | 1-2天      | 减少无效记忆写入                 |
| P3     | 团队记忆 + 安全模型                    | 5-7天      | 参考 Claude Code teamMemPaths.ts |

---

## 附录：Claude Code 记忆系统关键代码位置

泄露源码路径：`/Users/gavin/AI/claude-code-leaked/memdir/`

| 文件                      | 职责                                                          |
| ------------------------- | ------------------------------------------------------------- |
| `memdir.ts`               | 核心入口，buildMemoryLines(), loadMemoryPrompt(), KAIROS 模式 |
| `memoryTypes.ts`          | 4 种类型定义，行为指令文本，frontmatter 格式                  |
| `findRelevantMemories.ts` | Sonnet 侧查询召回，selectRelevantMemories()                   |
| `memoryScan.ts`           | 扫描 .md 文件 frontmatter，构建清单                           |
| `memoryAge.ts`            | 新鲜度计算，memoryFreshnessText()                             |
| `paths.ts`                | 路径解析，安全验证，isAutoMemPath()                           |
| `teamMemPaths.ts`         | 团队记忆路径，symlink 防护，path traversal 防护               |
| `teamMemPrompts.ts`       | 团队记忆 prompt 构建                                          |
