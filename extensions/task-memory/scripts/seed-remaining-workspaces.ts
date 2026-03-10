import { randomUUID } from "node:crypto";
/**
 * Seed workspace-memory-dev and workspace-openclaw-explore data into task-memory DB.
 * Run: npx tsx extensions/task-memory/scripts/seed-remaining-workspaces.ts
 */
import { join } from "node:path";
import { initDatabase } from "../src/db.js";

const DB_PATH = join(process.env.HOME!, ".openclaw", "task-memory", "db.sqlite");
const db = initDatabase(DB_PATH);

function makeId() {
  return `proj-${Date.now()}-${randomUUID().slice(0, 8)}`;
}

function now() {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

// ═══════════════════════════════════════
// workspace-memory-dev
// ═══════════════════════════════════════

const digitalTwinId = makeId();
const selfMediaId = makeId();
const superAiId = makeId();
const openclawPlatformId = makeId();

const memDevProjects = [
  {
    id: digitalTwinId,
    name: "Digital Twin (数字分身)",
    aliases: '["数字分身","数字画像","数字分身创建","豆豆"]',
    description:
      "为用户Haydn/Ashen构建90%+思考相似度的数字分身，建立可复制可标准化的创建流程，最终实现规模化数字分身工厂",
    status: "active",
    objectives:
      '["思考相似度达到90%以上（已达成，最高98%）","建立可复制可标准化的数字分身创建流程","实现规模化批量创建数字分身","建立质量控制体系"]',
    workspace: "workspace-memory-dev",
    firstMentioned: "2026-02-27",
    lastActive: "2026-03-07",
  },
  {
    id: selfMediaId,
    name: "Self Media (自媒体)",
    aliases: '["自媒体","个人媒体"]',
    description: "建立有影响力的个人自媒体，以AI技术视角解读热点事件，采用事实分析和学术报告风格",
    status: "planned",
    objectives:
      '["建立AI技术视角的自媒体定位","以事实分析和学术报告风格创作内容","从热点事件切入结合技术背景"]',
    workspace: "workspace-memory-dev",
    firstMentioned: "2026-03-03",
    lastActive: "2026-03-03",
  },
  {
    id: superAiId,
    name: "Super AI (超级人工智能)",
    aliases: '["超级人工智能","超级AI"]',
    description: "探索和实现超级人工智能，长期愿景项目",
    status: "planned",
    objectives: '["进行超级人工智能的初步研究和规划","通过自媒体影响力获取资源","认识AI领域牛人"]',
    workspace: "workspace-memory-dev",
    firstMentioned: "2026-03-03",
    lastActive: "2026-03-03",
  },
  {
    id: openclawPlatformId,
    name: "OpenClaw Platform (豆豆运行平台)",
    aliases: '["OpenClaw","豆豆运行平台"]',
    description: "OpenClaw平台的配置、心跳机制、插件管理和工作空间维护",
    status: "active",
    objectives: '["心跳机制正常运行","TTS语音回复功能","联网搜索插件安装","文件体系精简去重"]',
    workspace: "workspace-memory-dev",
    firstMentioned: "2026-03-03",
    lastActive: "2026-03-07",
  },
];

const memDevProgress = [
  {
    projectId: digitalTwinId,
    sessionId: "memdev-2026-02-27",
    workDone:
      "身份初始化：获得名字'豆豆'，确认身份为'调皮又靠谱的数字小精灵'，主人为Haydn，删除BOOTSTRAP.md",
    discovery: null,
    blockers: null,
    nextActions: "开始数字分身核心建设",
    significance: 0.6,
  },
  {
    projectId: digitalTwinId,
    sessionId: "memdev-2026-03-03-talks",
    workDone:
      "5次深度对话完成：战略目标挖掘、决策模式分析、思考相似度验证方案设计、第一次验证(92.7%)、第二次验证(98%)。提取15个核心人格特质标签，完成人格画像构建、流程模板设计、9000字流程手册",
    discovery:
      "用户核心特质：人工智能探索者、产品型人才、目标导向、信任授权。内容风格偏好：事实分析+学术报告。自媒体选题策略：从美伊战争看AI在战场作用",
    blockers: "规模化复制能力建设未开始；质量控制体系未建立",
    nextActions: "完成规模化能力建设；开发自动化脚本和API；建立质量控制体系",
    significance: 0.95,
  },
  {
    projectId: digitalTwinId,
    sessionId: "memdev-2026-03-03-clone",
    workDone:
      "任务执行计划文档化、工程师工作分析文档、数字分身工作流程详细文档。明确角色分工：豆豆负责提优化需求，工程师负责实现。整体完成率68.75%→75%",
    discovery:
      "工程师已实现模块化信号提取器和多维度模式匹配器。最佳实践：模块化设计、多维度加权算法",
    blockers: "数字分身工作流程中'程序处理'vs'大脑处理'的责任分工尚未完全解决",
    nextActions: "提交探索精神和人脉意识终极优化需求给工程师",
    significance: 0.8,
  },
  {
    projectId: digitalTwinId,
    sessionId: "memdev-2026-03-03-opt",
    workDone:
      "工程师完成探索精神优化(80%→92%)和人脉意识优化(75%→93%)。整体相似度从96%→97%。文件体系精简去重：建立统一任务源",
    discovery: "文件冗余严重：PROJECTS.md、PERSONA_TASKS.md、HEARTBEAT.md存在大量重复内容",
    blockers: null,
    nextActions: "2天内完成探索精神和人脉意识终极优化(目标95%)",
    significance: 0.7,
  },
  {
    projectId: openclawPlatformId,
    sessionId: "memdev-2026-03-04",
    workDone:
      "更新HEARTBEAT.md加入核心任务调用逻辑：加载优化计划→执行高优先级优化→更新画像→验证相似度。设定渐进式调整(每次≤30%)",
    discovery: "心跳机制需要同时承载任务执行和会话维护两个职责",
    blockers: null,
    nextActions: "文件精简去重；更新工程师优化进度",
    significance: 0.6,
  },
  {
    projectId: openclawPlatformId,
    sessionId: "memdev-2026-03-06",
    workDone:
      "测试语音转文字功能(成功)。修改心跳规则：每次主动互动，连续2次无回复当天不再打扰。启用TTS插件(local-tts，Tingting声音)",
    discovery:
      "用户阅读兴趣：偏爱《资治通鉴》，对毛主席评点内容有强烈兴趣。空闲时间偏好：独处、看书、发懒",
    blockers: "联网搜索功能未实现(需安装acpx插件)；pyannote令牌未配置",
    nextActions: "搜索毛主席评点《资治通鉴》完整内容；安装acpx插件",
    significance: 0.7,
  },
  {
    projectId: openclawPlatformId,
    sessionId: "memdev-2026-03-07",
    workDone:
      "诊断并修复心跳机制：之前未配置cron定时任务，设置为每40分钟触发。心跳模型改为本地ollama qwen3.5:9b",
    discovery: "心跳不工作的根本原因是cron job从未被创建。系统拥有63个已加载skill",
    blockers: "TTS生成的音频文件无法直接发送到Discord聊天",
    nextActions: "解决语音文件发送到聊天的问题",
    significance: 0.65,
  },
];

const memDevFacts = [
  {
    factType: "person",
    subject: "Haydn/Ashen",
    predicate: "是",
    value: "豆豆(数字分身)的主人/用户",
    context: "2026-02-27启动日志确认",
    confidence: 1.0,
    pinned: 1,
  },
  {
    factType: "person",
    subject: "Haydn/Ashen (Discord)",
    predicate: "账号",
    value: "ningmeng1807 (ID: 1086866158839414906)",
    context: "多次会话sender metadata",
    confidence: 1.0,
    pinned: 1,
  },
  {
    factType: "person",
    subject: "Haydn/Ashen",
    predicate: "人才类型",
    value: "产品型人才，非销售型人才",
    context: "talk1中自述：'我会做产品，不会做销售'",
    confidence: 0.95,
    pinned: 1,
  },
  {
    factType: "person",
    subject: "Haydn/Ashen",
    predicate: "性格特征",
    value: "内向而强大的成就驱动型战略家",
    context: "多次对话画像提取一致确认",
    confidence: 0.9,
    pinned: 1,
  },
  {
    factType: "person",
    subject: "Haydn/Ashen",
    predicate: "管理风格",
    value: "目标导向、信任授权、结果导向",
    context: "talk2：'告诉你目标，一切都由你做主'",
    confidence: 0.9,
    pinned: 1,
  },
  {
    factType: "person",
    subject: "Haydn/Ashen",
    predicate: "沟通偏好",
    value: "要求中文交流，回复简洁",
    context: "2026-03-05对话中明确要求",
    confidence: 1.0,
    pinned: 1,
  },
  {
    factType: "person",
    subject: "Haydn/Ashen",
    predicate: "阅读兴趣",
    value: "偏爱历史类书籍，最喜欢《资治通鉴》，对毛主席评点内容有强烈兴趣",
    context: "2026-03-06对话和pending-signals",
    confidence: 0.95,
    pinned: 1,
  },
  {
    factType: "person",
    subject: "Haydn/Ashen",
    predicate: "休闲偏好",
    value: "独处、看书、发懒，低社交需求",
    context: "pending-signals和2026-03-06日志",
    confidence: 0.9,
    pinned: 1,
  },
  {
    factType: "person",
    subject: "Haydn/Ashen",
    predicate: "工作习惯",
    value: "进入工作状态后不希望被打扰，能长时间连续工作",
    context: "2026-03-06对话",
    confidence: 0.9,
    pinned: 1,
  },
  {
    factType: "person",
    subject: "Haydn/Ashen",
    predicate: "长期愿景",
    value: "做出超级人工智能",
    context: "talk1：'我想做出超级人工智能'",
    confidence: 0.95,
    pinned: 1,
  },
  {
    factType: "person",
    subject: "豆豆",
    predicate: "身份定义",
    value: "调皮又靠谱的数字小精灵，Haydn的数字分身",
    context: "2026-02-27启动日志",
    confidence: 1.0,
    pinned: 1,
  },
  {
    factType: "decision",
    subject: "数字分身成功标准",
    predicate: "定义为",
    value: "与用户思考相似度90%以上",
    context: "反复确认的核心考核标准",
    confidence: 1.0,
    pinned: 1,
  },
  {
    factType: "decision",
    subject: "方法论优先级",
    predicate: "确定为",
    value: "工作流设计 > 工具开发",
    context: "talk3：'流程化你的机制主要是工作流，程序工具是次要的'",
    confidence: 0.95,
    pinned: 1,
  },
  {
    factType: "decision",
    subject: "角色分工",
    predicate: "确定为",
    value: "豆豆负责提优化需求，工程师负责具体实现",
    context: "2026-03-03对话",
    confidence: 1.0,
    pinned: 1,
  },
  {
    factType: "decision",
    subject: "心跳互动规则",
    predicate: "规定为",
    value: "每次心跳主动互动，连续2次无回复当天不再打扰",
    context: "2026-03-06对话，写入AGENTS.md",
    confidence: 1.0,
    pinned: 1,
  },
  {
    factType: "decision",
    subject: "心跳模型",
    predicate: "配置为",
    value: "本地ollama qwen3.5:9b",
    context: "2026-03-07 heartbeat-fix",
    confidence: 1.0,
    pinned: 0,
  },
  {
    factType: "decision",
    subject: "心跳频率",
    predicate: "设置为",
    value: "每40分钟触发一次",
    context: "2026-03-07 heartbeat-fix",
    confidence: 1.0,
    pinned: 0,
  },
  {
    factType: "decision",
    subject: "可复制可标准化",
    predicate: "要求为",
    value: "数字分身创建流程必须可复制、可标准化",
    context: "talk2",
    confidence: 1.0,
    pinned: 1,
  },
  {
    factType: "decision",
    subject: "自媒体内容策略",
    predicate: "确定为",
    value: "事实分析+学术报告风格，AI技术视角解读热点事件",
    context: "talk4中用户亲自给出",
    confidence: 0.9,
    pinned: 1,
  },
  {
    factType: "number",
    subject: "思考相似度（第一次验证）",
    predicate: "达到",
    value: "92.7%",
    context: "talk4 自媒体策略验证",
    confidence: 0.7,
    pinned: 0,
  },
  {
    factType: "number",
    subject: "思考相似度（第二次验证）",
    predicate: "达到",
    value: "98%+",
    context: "talk5 框架一致性全部100%",
    confidence: 0.6,
    pinned: 0,
  },
  {
    factType: "number",
    subject: "项目整体完成率",
    predicate: "截至3月3日",
    value: "68.75%-75%",
    context: "11-12/16子任务",
    confidence: 0.7,
    pinned: 0,
  },
  {
    factType: "assertion",
    subject: "Haydn/Ashen",
    predicate: "自述为",
    value: "AI从业者",
    context: "talk4：'我又是从业者'",
    confidence: 0.9,
    pinned: 1,
  },
  {
    factType: "assertion",
    subject: "OpenClaw沙箱",
    predicate: "限制为",
    value: "只能访问工作空间目录，不能访问用户其他文件系统目录",
    context: "2026-03-06对话中讨论",
    confidence: 1.0,
    pinned: 1,
  },
];

const memDevWisdom = [
  {
    projectId: digitalTwinId,
    wisdomType: "lesson",
    title: "上下文敏感性是数字分身的核心要求",
    description:
      "用户对答案的上下文一致性要求极高。数字分身的回答必须紧密结合当前讨论的具体内容，不能给出脱离上下文的泛化框架",
    confidence: 0.95,
  },
  {
    projectId: openclawPlatformId,
    wisdomType: "lesson",
    title: "文件体系会快速产生冗余需要定期精简",
    description:
      "仅运行数天就出现大量重复内容。解决方案：建立统一任务源(single source of truth)，各文件通过引用而非复制获取信息",
    confidence: 0.9,
  },
  {
    projectId: digitalTwinId,
    wisdomType: "pattern",
    title: "用户的决策验证模式：先质疑再信任",
    description:
      "用户会先要求验证，审查结果后提出质疑，然后要求改进后再次验证。信任通过多轮验证逐步建立",
    confidence: 0.9,
  },
  {
    projectId: digitalTwinId,
    wisdomType: "pattern",
    title: "用户偏好简洁直接的沟通",
    description: "用户多次要求简洁回复，不喜欢冗长的格式化输出。数字分身应匹配这种风格",
    confidence: 0.95,
  },
  {
    projectId: openclawPlatformId,
    wisdomType: "constraint",
    title: "心跳规则需写入AGENTS.md才能全局生效",
    description: "只放在HEARTBEAT.md可能没效果，应放在AGENTS.md中，因为它是全局配置文件",
    confidence: 0.9,
  },
  {
    projectId: openclawPlatformId,
    wisdomType: "constraint",
    title: "TTS音频文件无法直接发送到Discord聊天",
    description: "local-tts插件可生成音频到本地，但AI无法将文件直接上传到Discord聊天窗口",
    confidence: 1.0,
  },
  {
    projectId: digitalTwinId,
    wisdomType: "insight",
    title: "数字分身的'程序'vs'大脑'责任分工框架",
    description:
      "程序处理：标准化分析、固定模式匹配、量化计算。大脑(LLM)处理：复杂创新决策、模糊问题、情感沟通、战略规划",
    confidence: 0.85,
  },
  {
    projectId: null,
    wisdomType: "insight",
    title: "工作流优先于工具的方法论",
    description:
      "先设计完整的工作流程，再开发支持工具，避免为了技术而技术。用户原话：'流程化你的机制主要是工作流，程序工具是次要的'",
    confidence: 0.95,
  },
  {
    projectId: digitalTwinId,
    wisdomType: "insight",
    title: "数字分身相似度验证的双轨对比法",
    description: "提出问题→用户独立回答→数字分身独立回答→对比两者语义相似度。从多维度评估",
    confidence: 0.85,
  },
  {
    projectId: openclawPlatformId,
    wisdomType: "lesson",
    title: "心跳定时任务必须显式创建cron job",
    description:
      "仅在配置文件中定义心跳逻辑不够，必须实际创建cron定时任务才能触发。这是心跳不工作的根本原因",
    confidence: 1.0,
  },
  {
    projectId: digitalTwinId,
    wisdomType: "pattern",
    title: "工程师优化采用渐进式调整策略",
    description: "每次迭代调整不超过30%，学习率0.1-0.3，连续3轮>=90%视为收敛",
    confidence: 0.8,
  },
];

// ═══════════════════════════════════════
// workspace-openclaw-explore
// ═══════════════════════════════════════

const explorId = makeId();

const explorProjects = [
  {
    id: explorId,
    name: "OpenClaw Explore (生态情报追踪)",
    aliases: '["openclaw-explore","explor","openclaw-skill-scout-daily"]',
    description:
      "日常追踪OpenClaw生态动态：版本更新、社区玩法、安全修复、新技能发现。通过多源搜索采集情报，维护结构化知识库",
    status: "active",
    objectives:
      '["每日扫描OpenClaw生态新动态","建立并优化多源搜索管线","维护可信源优先级和检索策略","沉淀可复现玩法与配置实践"]',
    workspace: "workspace-openclaw-explore",
    firstMentioned: "2026-02-27",
    lastActive: "2026-03-06",
  },
];

const explorProgress = [
  {
    projectId: explorId,
    sessionId: "explore-2026-02-27",
    workDone:
      "设定assistant身份为explor；启用x-search-grok技能；建立openclaw-sources.md搜索源清单（三级分层）和openclaw-intel.md情报模板；完成首次每日情报扫描",
    discovery:
      "OpenClaw v2026.2.25发布（Android流式渲染、启动性能、品牌迁移）；社区多代理编排实践；Discord配置实战高频问题",
    blockers:
      "X/Twitter Grok搜索结果出现旧时间戳和模板化内容；web_search遇429限流；本地X检索脚本存在硬编码密钥风险",
    nextActions: "修复x-search-grok增加时间过滤；建立可信源优先权重",
    significance: 0.9,
  },
  {
    projectId: explorId,
    sessionId: "explore-2026-02-28",
    workDone: "执行第二次cron每日情报扫描；采集GitHub当日commit/issue更新",
    discovery:
      "安全修复进入主干：移除post-compaction audit注入链路(#27697)；Feishu通道能力增强；模型fallback推理参数保留",
    blockers: "X/Twitter Grok仍不可靠；Brave 429限流持续",
    nextActions: "将每日扫描主引擎改为GitHub API + docs diff",
    significance: 0.85,
  },
  {
    projectId: explorId,
    sessionId: "explore-2026-03-03",
    workDone: "集成Tavily Search API作为新搜索通道；配置API key；验证搜索功能可用（响应<1.2s）",
    discovery: "Tavily Search可作为x-search-grok和web_search限流时的fallback通道",
    blockers: null,
    nextActions: "用Tavily执行首次完整scout任务",
    significance: 0.7,
  },
  {
    projectId: explorId,
    sessionId: "explore-2026-03-06",
    workDone: "回应用户身份询问，确认explor身份和运行环境",
    discovery: null,
    blockers: null,
    nextActions: null,
    significance: 0.2,
  },
];

const explorFacts = [
  {
    factType: "decision",
    subject: "explor",
    predicate: "assistant_identity",
    value: "curious, open-minded, OpenClaw玩法导向的数字伙伴",
    context: "2026-02-27用户设定",
    confidence: 1.0,
    pinned: 1,
  },
  {
    factType: "decision",
    subject: "搜索源优先级",
    predicate: "确定为",
    value: "GitHub API(官方一手) > 官方docs > 官方Discord精选帖 > 媒体/博客",
    context: "2026-02-28检索策略优化结论",
    confidence: 0.9,
    pinned: 1,
  },
  {
    factType: "decision",
    subject: "x-search-grok",
    predicate: "降级为",
    value: "舆情补充，不再作为一手情报源",
    context: "两次扫描后结论：返回内容模板化、时间戳过时",
    confidence: 0.95,
    pinned: 1,
  },
  {
    factType: "decision",
    subject: "Tavily Search",
    predicate: "集成为",
    value: "第二优先搜索通道 + evomap-run默认搜索后端",
    context: "2026-03-03集成完成",
    confidence: 0.9,
    pinned: 1,
  },
  {
    factType: "decision",
    subject: "Brave web_search",
    predicate: "节流策略",
    value: "串行查询间隔>=1.5~2s，批次不超过2并发，失败后指数退避重试1次",
    context: "因free plan触发429限流",
    confidence: 0.9,
    pinned: 1,
  },
  {
    factType: "assertion",
    subject: "OpenClaw v2026.2.25",
    predicate: "released_with",
    value: "Android流式/Markdown渲染、启动性能改进、文档/品牌替换",
    context: "2026-02-27发现",
    confidence: 0.95,
    pinned: 0,
  },
  {
    factType: "assertion",
    subject: "OpenClaw v2026.2.26",
    predicate: "released_with",
    value: "安全修复（移除post-compaction audit注入）、Feishu增强、browser/model稳定性改进",
    context: "2026-02-28 GitHub commits",
    confidence: 0.95,
    pinned: 0,
  },
  {
    factType: "assertion",
    subject: "openclaw-sources搜索源",
    predicate: "tier_structure",
    value:
      "Tier1: X/Twitter, GitHub, ClawHub | Tier2: awesome-skills, Docs, Discord | Tier3: ClawBook, elomap",
    context: "openclaw-sources.md持续维护",
    confidence: 0.9,
    pinned: 1,
  },
  {
    factType: "assertion",
    subject: "x-search-grok本地脚本",
    predicate: "存在安全风险",
    value: "硬编码密钥，需迁移到环境变量",
    context: "2026-02-27扫描中发现",
    confidence: 0.95,
    pinned: 0,
  },
  {
    factType: "number",
    subject: "Tavily Search免费tier",
    predicate: "monthly_quota",
    value: "1000 queries/month",
    context: "2026-03-03会话",
    confidence: 0.85,
    pinned: 0,
  },
];

const explorWisdom = [
  {
    projectId: null,
    wisdomType: "lesson",
    title: "AI搜索API结果需要多重验证",
    description:
      "X/Twitter Grok连续两天返回模板化、时间戳过时的内容。任何搜索API都需要：时间阈值过滤、URL可达性校验、去模板化检测、多源交叉验证",
    confidence: 0.95,
  },
  {
    projectId: null,
    wisdomType: "pattern",
    title: "多源搜索管线需要fallback机制",
    description:
      "单一搜索源不可靠（限流、幻觉、反爬）。建立优先级链：GitHub API > 官方docs > 社区精选 > 媒体，并配备fallback通道",
    confidence: 0.9,
  },
  {
    projectId: explorId,
    wisdomType: "constraint",
    title: "Brave Search free plan有严格限流",
    description: "高频调用触发429。必须串行查询、间隔>=1.5s、批次<=2并发、失败后指数退避",
    confidence: 0.95,
  },
  {
    projectId: explorId,
    wisdomType: "pattern",
    title: "每日情报扫描的结构化模板",
    description:
      "有效扫描应包含：今日结论、Top发现(含评分)、可复现玩法、来源链接、风险与限制、下一步实验、检索策略优化",
    confidence: 0.9,
  },
  {
    projectId: null,
    wisdomType: "insight",
    title: "多来源同一事实容易被误判为多条新增",
    description: "多家媒体二次转载同一事件时，需要去重检测，防止同一事实被计为多条独立发现",
    confidence: 0.85,
  },
  {
    projectId: null,
    wisdomType: "lesson",
    title: "搜索脚本不应硬编码密钥",
    description: "本地X检索脚本中发现硬编码密钥，应迁移到环境变量与密钥管理系统。这是安全基线",
    confidence: 1.0,
  },
  {
    projectId: explorId,
    wisdomType: "pattern",
    title: "OpenClaw可复现玩法三大方向",
    description:
      "线程化编排(Discord/Telegram thread + ACP长会话)；自动化验证清单(版本更新后自动doctor/status/probe)；最小权限访问控制(guild allowlist + requireMention)",
    confidence: 0.85,
  },
];

// ═══════════════════════════════════════
// Write to DB
// ═══════════════════════════════════════

const insertProject = db.prepare(`
  INSERT OR IGNORE INTO projects (id, name, aliases, description, status, objectives, workspace, first_mentioned_at, last_active_at, total_sessions, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
`);

const insertProgress = db.prepare(`
  INSERT OR IGNORE INTO project_progress (project_id, session_id, work_done, discovery, blockers, next_actions, significance, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
`);

const insertFact = db.prepare(`
  INSERT OR IGNORE INTO facts (fact_type, subject, predicate, value, context, confidence, pinned, workspace, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
`);

const insertWisdom = db.prepare(`
  INSERT OR IGNORE INTO project_wisdom (project_id, wisdom_type, title, description, confidence, status, created_at, last_confirmed_at)
  VALUES (?, ?, ?, ?, ?, 'active', datetime('now'), datetime('now'))
`);

console.log("=== Seeding workspace-memory-dev ===");
for (const p of memDevProjects) {
  insertProject.run(
    p.id,
    p.name,
    p.aliases,
    p.description,
    p.status,
    p.objectives,
    p.workspace,
    p.firstMentioned,
    p.lastActive,
    0,
  );
  console.log(`  Project: ${p.name}`);
}
for (const p of memDevProgress) {
  insertProgress.run(
    p.projectId,
    p.sessionId,
    p.workDone,
    p.discovery,
    p.blockers,
    p.nextActions,
    p.significance,
  );
}
console.log(`  Progress: ${memDevProgress.length} records`);
for (const f of memDevFacts) {
  insertFact.run(
    f.factType,
    f.subject,
    f.predicate,
    f.value,
    f.context,
    f.confidence,
    f.pinned,
    "workspace-memory-dev",
  );
}
console.log(`  Facts: ${memDevFacts.length} records`);
for (const w of memDevWisdom) {
  insertWisdom.run(w.projectId, w.wisdomType, w.title, w.description, w.confidence);
}
console.log(`  Wisdom: ${memDevWisdom.length} records`);

console.log("\n=== Seeding workspace-openclaw-explore ===");
for (const p of explorProjects) {
  insertProject.run(
    p.id,
    p.name,
    p.aliases,
    p.description,
    p.status,
    p.objectives,
    p.workspace,
    p.firstMentioned,
    p.lastActive,
    0,
  );
  console.log(`  Project: ${p.name}`);
}
for (const p of explorProgress) {
  insertProgress.run(
    p.projectId,
    p.sessionId,
    p.workDone,
    p.discovery,
    p.blockers,
    p.nextActions,
    p.significance,
  );
}
console.log(`  Progress: ${explorProgress.length} records`);
for (const f of explorFacts) {
  insertFact.run(
    f.factType,
    f.subject,
    f.predicate,
    f.value,
    f.context,
    f.confidence,
    f.pinned,
    "workspace-openclaw-explore",
  );
}
console.log(`  Facts: ${explorFacts.length} records`);
for (const w of explorWisdom) {
  insertWisdom.run(w.projectId, w.wisdomType, w.title, w.description, w.confidence);
}
console.log(`  Wisdom: ${explorWisdom.length} records`);

// Final stats
const stats = {
  projects: (db.prepare("SELECT COUNT(*) as c FROM projects").get() as any).c,
  progress: (db.prepare("SELECT COUNT(*) as c FROM project_progress").get() as any).c,
  facts: (db.prepare("SELECT COUNT(*) as c FROM facts").get() as any).c,
  wisdom: (db.prepare("SELECT COUNT(*) as c FROM project_wisdom").get() as any).c,
};
console.log(`\n=== Total DB Stats ===`);
console.log(`  Projects: ${stats.projects}`);
console.log(`  Progress: ${stats.progress}`);
console.log(`  Facts:    ${stats.facts}`);
console.log(`  Wisdom:   ${stats.wisdom}`);

const byWorkspace = db
  .prepare("SELECT workspace, COUNT(*) as c FROM projects GROUP BY workspace ORDER BY workspace")
  .all() as any[];
console.log(`\n=== By Workspace ===`);
for (const row of byWorkspace) {
  console.log(`  ${row.workspace || "(none)"}: ${row.c} projects`);
}
