# OpenClaw 工具配置经验

## 问题现象

Agent 报告"没有文件读取工具"，无法读取工作空间以外的文件。

## 问题原因

`tools.profile` 配置决定了 agent 可用的工具集。不同的 profile 包含不同的工具：

| Profile       | 包含的工具                                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------- |
| **minimal**   | 只有 `session_status`                                                                                             |
| **messaging** | `sessions_list`, `sessions_history`, `sessions_send`, `session_status`, `message`                                 |
| **coding**    | `read`, `write`, `edit`, `apply_patch`, `exec`, `process`, `memory_*`, `sessions_*`, `subagents`, `cron`, `image` |
| **full**      | 所有工具（无限制）                                                                                                |

如果 `tools.profile` 设置为 `messaging`，则不包含任何文件工具（`read`, `write`, `edit`），导致 agent 无法读写文件。

## 配置位置

配置文件：`~/.openclaw/openclaw.json`

相关代码：`src/agents/tool-catalog.ts` 定义了各个 profile 包含的工具

## 解决方案

### 方案一：改用 coding 或 full profile（推荐）

修改 `~/.openclaw/openclaw.json`：

```json
{
  "tools": {
    "profile": "coding"
  }
}
```

### 方案二：保持原 profile，额外允许工具

```json
{
  "tools": {
    "profile": "messaging",
    "alsoAllow": ["read", "write", "edit", "exec"]
  }
}
```

### 方案三：针对特定 agent 配置

```json
{
  "agents": {
    "defaults": {
      "tools": {
        "profile": "coding"
      }
    }
  }
}
```

## 文件系统访问范围

`tools.fs.workspaceOnly` 控制文件工具的访问范围：

- `false`（默认）：可以访问整个文件系统
- `true`：只能访问 agent 工作空间目录

```json
{
  "tools": {
    "profile": "coding",
    "fs": {
      "workspaceOnly": false
    }
  }
}
```

## 相关配置项

- `agents.defaults.workspace`：agent 的工作空间目录
- `tools.profile`：全局工具 profile
- `tools.allow` / `tools.alsoAllow`：额外允许的工具
- `tools.deny`：禁止的工具
- `tools.byProvider`：按模型提供商配置工具策略
