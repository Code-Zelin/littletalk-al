# LittleTalk AI 开发路线图

> 基于 V1 starter 现状制定。每个阶段都写明：现状、具体任务、技术方案、验收标准。
> 阶段之间的依赖：阶段 1 → 阶段 2 → 阶段 3 → 阶段 4。阶段 4 的「家长登录」应提前到阶段 3 之前完成，因为没有家长账号就不能落库任何孩子数据（见文末「贯穿性要求」）。

## 2026-11-14 实现进度

- 实时语音已接入阿里 Token Plan WebSocket，默认等待 3 秒连续静音；静默提示在实际播放结束后等待 12 秒，再等待 20 秒，最多两次。
- 已实现一个本地学生的完整转写、中文课后报告、学习目标证据、间隔复习、跨课动态计划，以及满足条件后的一次当堂挑战。
- 家长学习记录可查看知识点、孩子原话、优点、提高点和下一课原因。结束课程等待保存确认，失败可重试；断线与重启保留中断课堂。
- 仍待完成：儿童语音与女性声音实测、完整活动库、课程阶段控制、多学生与登录、PostgreSQL、时长及 API 费用统计。
- 具体规则及限制见 `ADAPTIVE_TEACHING_IMPLEMENTATION.md`。下文保留最初的阶段规划，其中 OpenAI/WebRTC/token 接口属于历史基线，不是当前运行链路。

### 2026-11-15 记忆与课堂体验

- 每条成功转写建立可追溯的对话索引；不再仅依赖固定动物兴趣词表。
- 游戏、书或其他话题即使只提一次也可保存为“聊过”；明确的喜欢、不喜欢及后续变化分开处理。
- 全历史检索与课堂中的异步回忆已接通；已有 Minecraft 原话能由“房子、积木”关联找回。相关线索来自实际相邻对话和本地活动词，不伪造孩子经历。
- 家长端可查看记忆话题、搜索原话与教师上下文。
- Emma 指令改为故事、解释、拟声和角色游戏穿插，减少连续提问。声音自然度、实际打断体验和课堂趣味性仍需要真机观察。

---

## 当前代码现状（V1 基线）

| 模块 | 位置 | 现状 |
| --- | --- | --- |
| Token 签发 | `server/src/index.ts` `POST /api/realtime/token` | 无鉴权、无限流；`TUTOR_INSTRUCTIONS` 硬编码，课程内容写死 |
| 会话配置 | 同上 `session` 字段 | 只设置了 `model`、`voice: marin`、转写模型；未配置 VAD、降噪、转写语言/提示词 |
| 实时连接 | `web/src/App.tsx` `start()` | WebRTC + `oai-events` DataChannel；无断线检测、无重连、无 ICE 状态监听 |
| 说话状态 | `App.tsx` 中 `onmessage` | 由 `response.created/done` 切换 `speaking`，与真实音频播放不同步 |
| Avatar | `styles.css` `.is-speaking` | CSS 动画占位，不是由音量驱动 |
| 课程计时 | `App.tsx` `useEffect` 计时器 | 纯前端倒计时，模型不知道剩余时间，到点直接 `stop()` |
| 课程数据 | `web/src/curriculum/lesson1.json` | **未被引用**，与服务端 prompt 中的课程内容重复 |
| 持久化 | — | 无数据库、无账号、无日志 |

---

## 阶段 1：完善实时外教（优先级最高）

> 进度（代码已落地，待真机实测验收）：
> - [x] 已从 OpenAI Realtime 切换到阿里 Token Plan `qwen-audio-3.0-realtime-plus`
> - [x] 服务端 WebSocket 代理（Key 不进浏览器）+ PCM 16k/24k
> - [x] 课程 JSON 服务端化 + Emma instructions
> - [x] `smart_turn` / `server_vad` + 语速可配置
> - [x] 连接状态机 + 断线重连 + 软结束再见
> - [x] 打断时 Avatar / 字幕反馈
> - [x] 远端音量驱动嘴型（idle/listening/thinking/speaking）
> - [x] `?debug=1` 声音对比面板 + `docs/voice-eval.md`
> - [ ] 延迟 / 识别率基线实测（需真麦与孩子语音样本）
> - [ ] 女声盲听选定默认音色

### 1.1 优化语音延迟

**任务**
- 在 token 接口的 `session.audio.input` 中显式配置 `turn_detection`，比较 `semantic_vad`（`eagerness: "low"`）与 `server_vad`（调整 `silence_duration_ms` 和 `prefix_padding_ms`）的效果。
- 页面加载时预热：提前调用 `getUserMedia` 并创建 `RTCPeerConnection`；token 请求与 SDP offer 生成并行进行。
- 缩短首句开场：在 `channel.onopen` 中只发送一条很短的 `response.create`，课程上下文改由 `session.instructions` 携带。
- 部署时让后端靠近 OpenAI 的区域，只有 token 请求经过后端，媒体流不经过。

**度量埋点**（前端记录后上报，阶段 4 的统计会复用）
- 端到端延迟：从 `input_audio_buffer.speech_stopped` 到 `output_audio_buffer.started` 的时间差。
- 连接耗时：从点击 Start 到 `channel.onopen`。

**验收标准**
- P50 端到端延迟 ≤ 1.0s，P90 ≤ 1.8s（在国内网络 + 美西模型区域下实测并记录基线）。
- 点击 Start 到听到 Emma 第一句话 ≤ 3s。

### 1.2 提高儿童语音识别容错能力

**任务**
- 转写配置增加 `language: "en"` 和 `prompt`，`prompt` 中写入当节课的目标词与句型，例如 `"cat, dog, rabbit, I like ..."`，提高对这些词的识别率。
- 开启 `noise_reduction: { type: "near_field" }`；如果使用平板外放场景，再测试 `far_field`。
- 儿童 VAD 参数：孩子说话停顿多、语速慢，`silence_duration_ms` 起始值设为 800–1000ms，或使用 `semantic_vad` 的低 eagerness，避免句子说一半就被抢话。
- 在 prompt 中增加容错规则：
  - 发音接近目标词时，按目标词理解，并自然地示范正确发音（"Rabbit! Yes, rabbit."），不判错。
  - 中英夹杂时识别其意图，用英语回应并给出对应的英文说法。
  - 连续 2 次没听清时，改为给出二选一的问题（"Is it a cat or a dog?"），降低作答门槛。
- 建立测试集：收集 20–30 段家长授权的儿童录音或合成的儿童语音，覆盖常见错误（漏辅音、r/l 混淆、中式发音），用于回归对比转写准确率。录音仅在本地存放，不进入生产环境。

**验收标准**
- 测试集上目标词识别率 ≥ 85%。
- 孩子正常停顿（< 1s）时不会被打断。

### 1.3 完善打断、重连和异常处理

**打断（barge-in）**
- WebRTC 模式下服务端会自动截断被打断的回复。前端需要处理：收到 `input_audio_buffer.speech_started` 时，立即把 Avatar 切到「倾听」状态，并在字幕中把未说完的 Emma 句子标记为被打断。
- 防误打断：开启回声消除后仍需实测外放场景；如果 Emma 的声音被当作孩子说话，提高 VAD `threshold`，或提示家长使用耳机。

**重连**
- 监听 `pc.onconnectionstatechange` / `iceconnectionstatechange` 以及 DataChannel 的 `onclose`/`onerror`。
- 状态从 `disconnected` 开始计时，5s 内没有恢复就自动重连，最多 3 次，采用指数退避。
- 重连时重新获取 token，新建会话后用 `conversation.item.create` 注入最近几轮对话摘要与当前教学阶段，让 Emma 自然地接着上课（"Oh, I'm back! We were talking about rabbits."）。
- 计时器在断线期间暂停，不扣课时。

**异常处理**
- 用一个明确的状态机替代 `status` 字符串：`idle → requesting_mic → connecting → live → reconnecting → ended | error`。
- 区分错误类型并给出面向孩子/家长的提示：麦克风被拒绝、token 失败（余额不足、配额用尽）、SDP 失败、网络中断、服务端 `error` 事件。
- 处理浏览器自动播放限制：`audio.play()` 被拒绝时，显示一个「点我听 Emma」按钮。
- 页面隐藏或切到后台超过 N 分钟时自动暂停课程。
- 后端 token 接口增加限流（按 IP / 家长账号）与超时处理，并修正错误响应格式。

**验收标准**
- 手动断网 10s 后恢复，课程能自动续上且上下文不丢。
- 每种错误类型都有对应的提示文案，不会出现白屏或卡在 Connecting。

### 1.4 由真实语音状态驱动的 Avatar 动画

**任务**
- 用 Web Audio API 给远端音频流接一个 `AnalyserNode`，逐帧计算 RMS 音量，映射到嘴巴开合程度（CSS 变量 `--mouth-open`）。
- 说话状态改由 `output_audio_buffer.started/stopped` 驱动，取代当前的 `response.created/done`，使动画与实际播放同步。
- 定义 4 个 Avatar 状态及其动画：
  - `idle`：呼吸、眨眼。
  - `listening`：孩子说话时（`speech_started`）身体前倾、点头。
  - `thinking`：`speech_stopped` 到开始播放之间的等待，表现为歪头，可掩盖延迟。
  - `speaking`：嘴型随音量变化。
- 可选：在本地分析麦克风音量，孩子说话时显示声波，给孩子「Emma 在听我说」的反馈。
- 后续可以把 CSS 占位形象替换为 Lottie 或 Rive 角色，保持同一套状态接口。

**验收标准**
- 嘴型与声音的不同步 ≤ 100ms（目测无明显错位）。
- 四种状态切换正确，被打断时能立即从 speaking 切到 listening。

### 1.5 测试女性声音的自然度

**任务**
- 把 `voice` 改为环境变量或配置项，不再硬编码。
- 候选声音：`marin`、`shimmer`、`coral`、`sage`（以当前 Realtime API 实际支持的声音列表为准）。
- 用同一段固定教学脚本（包括问候、表扬、纠错、解释单词）分别生成录音。
- 让 3–5 位家长和 2–3 名孩子做盲听评分，维度包括：亲切感、清晰度、语速是否合适、是否被感知为女性、是否像真人。
- 在 prompt 中补充语速与语调要求（slow, warm, smiling voice），并对比加入前后的差异。

**验收标准**
- 选定一个默认声音，平均分 ≥ 4/5，并把评测结果记录在 `docs/voice-eval.md`。

---

## 阶段 2：教学 Agent

### 架构调整

把「课程大脑」从单一的大 prompt 拆成**状态驱动**：

```
lesson JSON（课程内容）
      ↓
LessonController（前端或服务端的阶段状态机，基于计时 + 模型上报）
      ↓  session.update / response.create 注入阶段指令
Realtime 模型（Emma）
      ↑  function call：上报学习表现
```

- `lesson1.json` 迁移到服务端，变成课程的唯一数据源；`TUTOR_INSTRUCTIONS` 拆成「固定人设与安全规则」和「由课程数据生成的部分」两段。
- token 接口增加参数 `lessonId`，由服务端组装 instructions。

### 2.1 自动控制 30 分钟课程进度

- `LessonController` 按 `stages` 的时长推进阶段。每次进入新阶段时，发送 `session.update` 更新阶段指令，例如「Now stage: New Words. Introduce rabbit and big/small with examples.」。
- 不在阶段时间到点时硬切换：等 Emma 当前一句说完（`response.done`）后再切换，并由 Emma 用自然过渡语引出下一阶段。
- 在剩余 2 分钟时进入 Review，剩余 30 秒时让 Emma 主动说再见；倒计时归零后，等最后一句播放完毕再断开连接，替代现在直接 `stop()` 的做法。
- 给模型提供工具 `advance_stage()`，允许它在孩子提前掌握内容时申请进入下一阶段；由控制器决定是否批准。

### 2.2 根据孩子理解程度调整难度

- 定义 3 个难度等级，分别规定句长、词汇量、语速和提问方式（L1：是/否问题和二选一；L2：简单的 wh- 问题；L3：开放式问题）。
- 通过工具 `report_answer({ target, result: "correct" | "partial" | "wrong" | "no_response", hint_used })` 让模型在每次练习后上报结果。
- 控制器维护一个滑动窗口：最近 5 次中正确率 ≥ 80% 则升级，≤ 40% 或连续 2 次 `no_response` 则降级；然后通过 `session.update` 下发新的难度指令。

### 2.3 英语解释、举例、重复练习

在 prompt 中固化教学套路（每个目标词或句型都按这个循环执行）：
1. **示范**：Emma 说出单词或句子，并配一个具体例子。
2. **跟读**：邀请孩子重复一次。
3. **运用**：提出一个需要用到该词的问题。
4. **回收**：本节课后面的环节中至少再自然复用一次。

- 解释规则：先用更简单的英语解释，再用对比或动作描述；第二次解释必须换一种方式，不能照搬第一次。
- 前端课程卡片同步高亮当前正在学的词（由 `report_answer` 或新增工具 `show_word(word)` 驱动），给孩子提供视觉辅助。

### 2.4 主动引导话题

- 每节课在 JSON 中配置 `topicHooks`，例如「你最喜欢什么动物？」「你家里有宠物吗？」「如果你是一只鸟会去哪里？」。
- 规则：孩子沉默超过 8s 时，Emma 用一个 hook 重新开启对话；孩子跑题时，先简短回应，再自然地拉回主题。
- 配置 `idle_timeout_ms`（若当前 API 支持）或由前端计时，在孩子长时间不说话时触发 `response.create`。

### 2.5 每节课的教学目标与评价规则

扩展课程 JSON 的 schema：

```json
{
  "id": "lesson-001",
  "level": 1,
  "theme": "My Favorite Animals",
  "objectives": [
    { "type": "word", "target": "rabbit", "mastery": "say_in_context" },
    { "type": "pattern", "target": "I like ___.", "mastery": "produce_independently" }
  ],
  "stages": [{ "name": "New Words", "minutes": 5, "focus": ["cat", "dog", "rabbit"] }],
  "topicHooks": ["Do you have a pet?"],
  "reviewItems": []
}
```

**评价规则**（每个目标单独评分）

| 等级 | 含义 |
| --- | --- |
| 0 | 未接触 |
| 1 | 能跟读 |
| 2 | 在提示下能说出 |
| 3 | 能独立在语境中使用 |

- 课程结束后，服务端用一次文本模型调用读取完整转写和 `report_answer` 记录，输出结构化评价（JSON）：每个目标的等级、亮点、需要复习的内容、给家长的一句话总结。这份数据是阶段 3 和阶段 4 的输入。

**阶段 2 验收标准**
- 30 分钟课程能完整走完 6 个阶段，各阶段实际耗时与计划偏差 ≤ 1 分钟。
- 课后能稳定产出结构化评价 JSON，并通过 schema 校验。

---

## 阶段 3：学习记忆系统

### 3.1 PostgreSQL 学习数据库

- 技术选型：PostgreSQL + Prisma 或 Drizzle（用于 TypeScript 类型安全的迁移），本地使用 docker-compose 启动。
- 核心表结构：

```sql
parents        (id, email, password_hash, created_at, consent_at, settings jsonb)
children       (id, parent_id, nickname, age_band, level, created_at)  -- 只存昵称和年龄段，不存真实姓名
lessons        (id, level, theme, content jsonb, version)
sessions       (id, child_id, lesson_id, started_at, ended_at, end_reason,
                duration_sec, reconnect_count, status)
utterances     (id, session_id, speaker, text, created_at)       -- 设置保留期限，可配置为不存储
answer_events  (id, session_id, target, target_type, result, hint_used, created_at)
mastery        (child_id, item, item_type, level, ease, interval_days,
                due_at, last_seen_at, seen_count, correct_count)  -- 主键 (child_id, item)
session_summaries (session_id, summary jsonb, parent_note text)
usage_records  (id, session_id, model, input_audio_tokens, output_audio_tokens,
                input_text_tokens, output_text_tokens, cached_tokens, cost_usd)
```

### 3.2 单词和句型的掌握情况

- 课程结束后，根据 `answer_events` 和课后评价 JSON 更新 `mastery`：取 0–3 的等级，并累计 `seen_count` / `correct_count`。
- 同时记录孩子在课堂中主动说出的非目标词（从转写中抽取），作为「额外收获」展示给家长。

### 3.3 历史课程摘要

- 每节课生成一份摘要：学了什么、表现、孩子的兴趣点（例如「喜欢兔子、家里有只狗」——注意隐私规则，只保留与兴趣相关的信息，不保留个人身份信息）。
- 下次上课时，把最近 3 节课的摘要压缩成 ≤ 150 词的英文上下文，注入 instructions。

### 3.4 自动复习机制

- 使用简化版 SM-2 间隔重复算法：答对时 `interval_days` 按 `ease` 增长，答错时重置为 1 天。
- 每节课的 Warm-up 和 Review 阶段，从 `mastery` 中选出 `due_at <= now()` 的 3–5 个复习项，让 Emma 自然地融入对话（不使用考试式提问）。

### 3.5 下次课程的个性化生成

- 输入：课程大纲中的下一个主题、到期复习项、当前难度等级、兴趣点。
- 输出：按 3.1 节 schema 生成的课程 JSON。由服务端用文本模型生成后做 schema 校验，失败时回退到固定课程。
- 生成结果存入 `lessons` 表并记录版本，方便回溯和让家长查看。

**阶段 3 验收标准**
- 连续上 3 节课时，第 2、3 节课能自动复习之前的薄弱项，Emma 能自然提及上次的内容。
- 删除一个孩子账号时，能级联删除其全部学习数据。

---

## 阶段 4：家长管理系统

### 4.1 家长登录

- 采用邮箱 + 魔法链接或验证码登录（避免管理密码），会话使用 httpOnly cookie。
- 注册时必须完成知情同意流程，记录 `consent_at`；未同意前不能开始课程。
- `/api/realtime/token` 必须要求登录，并校验所选 `child_id` 属于当前家长。
- 前端拆分路由：孩子上课页（全屏、极简）与家长后台（`/parent`）。进入家长后台需要二次校验（例如简单的算术题家长锁），防止孩子误入。

### 4.2 课程开始和结束记录

- token 接口签发时创建 `sessions` 记录（`status = started`）。
- 前端在结束、超时、断线放弃时调用 `POST /api/sessions/:id/end`，记录 `end_reason`（`completed` / `user_ended` / `network_error` / `timeout`）。
- 服务端定时任务把超过 40 分钟仍未结束的会话标记为 `abandoned`。

### 4.3 每日学习报告

- 每天按孩子汇总：上课时长、学过的词和句型、新掌握的内容、需要复习的内容、Emma 给家长的一句话。
- 在家长后台展示，可选每天发送一封邮件。
- 报告面向家长，使用中文；家长设置中可切换语言。

### 4.4 学习进度统计

- 图表：每周上课次数和时长、掌握的词汇量曲线、各主题完成度、难度等级变化。
- 词汇本：按掌握等级分组，显示下次复习时间。

### 4.5 使用时长和 API 消费统计

- 前端在每次 `response.done` 时读取 `usage` 字段，批量上报到 `POST /api/sessions/:id/usage`；服务端按模型单价表（配置化，便于价格变动时更新）计算费用后写入 `usage_records`。
- 统计维度：每节课、每天、每月的 token 数与费用，以及每分钟成本。
- 预算控制：家长可以设置每日时长上限和每月费用上限。超过上限后，token 接口拒绝签发，并在前端友好提示。
- 运营侧：全局费用告警（例如单日超过阈值时发送通知）。

**阶段 4 验收标准**
- 未登录无法获取 token；家长只能看到自己孩子的数据。
- 后台统计的费用与 OpenAI 用量面板的偏差 ≤ 5%。

---

## 贯穿性要求：儿童隐私与安全（每个阶段都要检查）

README 中已经列出的约束，在落地数据库和账号体系时必须真正实现：

- 在处理任何真实儿童数据之前，确认 API 组织已开通 Zero Data Retention，并符合所在地区的法律要求（例如中国的《个人信息保护法》对未满 14 岁未成年人的规定、美国的 COPPA）。
- **数据最小化**：不存储原始录音；转写文本设置保留期限（例如 30 天），家长可以选择完全不保存；孩子只保存昵称和年龄段。
- 家长可以导出和删除全部数据。
- `OpenAI-Safety-Identifier` 使用不可逆的哈希 ID，不使用邮箱。
- 内容安全：对转写结果做异步审核；命中危险或求助信号时，在家长后台标记并通知家长。

## 建议的里程碑

| 里程碑 | 内容 |
| --- | --- |
| M1 | 阶段 1 全部完成，并建立延迟和识别率基线 |
| M2 | 课程数据服务端化 + LessonController + 课后评价（阶段 2） |
| M3 | 家长登录与知情同意 + PostgreSQL + 会话记录（阶段 4.1、4.2 + 阶段 3.1） |
| M4 | 掌握度、复习、个性化课程（阶段 3 其余部分） |
| M5 | 每日报告、统计、费用控制（阶段 4 其余部分） |
