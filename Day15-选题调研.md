                                                    # Day 15｜我说了「先别改」，AI 什么时候收到？

**DeepSeek Harness 深度拆解 · Plugin Development · WhaleDock**　｜　调研日期 2026 年 12 月 24 日

**WhaleDock** 最初的想法是回放插话的投递过程。保留 DSH 原来的输入框，把运行中发出的每条补充要求，画成一条从入队到进入执行步骤的短线。两句相隔很久的话，有可能一起进入同一步。让读者亲眼看见这一幕，就能理解为什么有时候催第二遍也没用。

[打开离线原型](Day15-WhaleDock.html)　·　[查看 7 页脚本与开发步骤](Day15-小红书脚本.md)　·　[查看目录查重记录](Day15-查重记录.md)

> **选题结论**　有证据表明用户反复遇到运行中纠偏、消息状态不明的问题。对“逐条回放”这一具体产品形态，需求还需实测。公开资料不足以断言它是全市场需求最大的插件，也不足以保证没有任何同类实现。

## 01　为什么是这一期

前 14 期已经讲过架构，可以让读者用一次真实的产品判断复习三个概念。聊天区显示了一句话，说明客户端有了可以展示的内容。Agent 在一步结束后才有机会纳入补充要求。会话日志可以查清中间发生了什么。[官方生命周期图](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/docs/agent-lifecycle.zh.md)和[聊天区说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/client/ui-chat/README.zh.md)分别给出了执行与显示的依据。

这三件事放在一起，能回答读者一个很具体的问题。**我发了“等一下”，这时应该等、补充说明，还是立即按停止？** 能看到还在等待时，用户可以少发一次重复要求。涉及即将修改文件等重要操作时，仍应使用宿主的停止功能，并核查现场。这个插件不提供紧急制动或回滚。

## 02　四个候选怎么取舍

以下按这期教程的适合程度排列。优先考虑能拿出一手反馈、读者可直接看懂差异、单期能讲完、对宿主侵入小的题目。

| 方向 | 用户已经表达的需求 | 仍值得试的具体做法 | 取舍 |
|---|---|---|---|
| **WhaleDock** | 6 个不同 DSH 账号分别反馈消息状态、延迟或希望中断。其中特别明确要求进度展示的有 [#6188](https://github.com/deepseek-ai/deepseek-harness/discussions/6188) | 对齐原生插话、等候时间、期间的工具记录和最终进入的步骤。让两次催促的时间线可以并排看 | 首选。只读，反差强，能讲事件和界面扩展。最需要验证的是用户看完后是否会改变下一步操作 |
| **联网搜索小票** | 4 个不同账号提到搜索请求展开、费用归属或用量核对。见 [#3869](https://github.com/deepseek-ai/deepseek-harness/discussions/3869)、[#6395](https://github.com/deepseek-ai/deepseek-harness/discussions/6395)、[#7189](https://github.com/deepseek-ai/deepseek-harness/discussions/7189)、[#10729](https://github.com/deepseek-ai/deepseek-harness/discussions/10729) | 一次联网动作携带 4 个搜索词，其中 1 个完全重复。执行前展示预计 3 条不同查询，由用户整批放行或拒绝 | 最适合想教后端插件的读者。费用问题直接，预先弹窗是否受欢迎还不确定 |
| **两版拼一稿** | 写作者提出[保留两版并组合](https://community.openai.com/t/proposal-to-improve-the-chatgpt-interface-the-ability-to-save-switch-between-and-combine-alternative-responses/1409618)和[选取回复手动重排](https://community.openai.com/t/allow-users-to-save-selected-responses-from-different-chats-into-a-project-and-manually-reorder-them/1393292)。DSH 有[多轮局部批注的相关诉求](https://github.com/deepseek-ai/deepseek-harness/discussions/9369) | 从同一对话里任意选两稿，点选第一稿开头、第二稿正文，拼成可复制的第三稿。只用原文 | 最适合作者用自己的小红书改稿过程演示。外部需求更明确，DSH 直接证据偏少 |
| **文件链接体检** | 12 月的一周内，同一类 Windows 路径问题出现 6 个主题帖，含回帖可辨认出 10 个报告或复现账号 | 批量检查历史回复指向的本地文件，区分文件可达、可修正、找不到、无法核验 | 近期同一故障最集中。已有精准修复插件，受平台和版本限制，不建议用它做首期插件教学 |

**为什么不按帖子数直接选。** 用户请求官方内置某功能，可能只是第三方插件不好找。比如 [#15728](https://github.com/deepseek-ai/deepseek-harness/discussions/15728) 和 [#14757](https://github.com/deepseek-ai/deepseek-harness/discussions/14757) 都要求会话删除或回收站。[dsh-session-trash](https://github.com/zhaoqianguo/dsh-session-trash) 和 [dsh-delete-session](https://github.com/DDDMUC/dsh-delete-session) 已经覆盖。类似地，[重复调用](https://github.com/deepseek-ai/deepseek-harness/discussions/10700)已有 [dsh-loop-guard](https://github.com/MrWeiCodes/dsh-loop-guard)，[插件冲突](https://github.com/deepseek-ai/deepseek-harness/discussions/7006)已有[冲突预检](https://github.com/ChrisGanbare/dsh-plugin-conflict-guardian)。这些题更适合做现成插件横评。

## 03　插话究竟有多痛

以下日期按 GitHub 页面。六条讨论的楼主各不相同。数字都来自发帖人自己的环境，测量起止点和版本不一。

| 时间与出处 | 用户遇到的事 | 这对产品意味着什么 |
|---|---|---|
| 9 月 9 日 · [TT-Wang #6030](https://github.com/deepseek-ai/deepseek-harness/discussions/6030) | 在 0.1.5-alpha.1 中刻意设置长等待，10.1 秒时发消息，125.8 秒才写入会话 | 这是可控实验，说明工具等待期间会出现延迟。115.7 秒不宜当成日常平均值 |
| 9 月 10 日 · [B1lli #6188](https://github.com/deepseek-ai/deepseek-harness/discussions/6188) | 补充要求写错了，看不出是否仍在等，也不确定还能否改掉或撤回 | 最直接的状态需求。首版只解决“到哪了”，撤回已有专门方案 |
| 9 月 18 日 · [syjnzh918 #7047](https://github.com/deepseek-ai/deepseek-harness/discussions/7047) | 发现长任务走错方向，希望能一次完成中断和改口 | 用户真正想要的是控制权。明确展示“仍在等待”，同时保留停止入口 |
| 10 月 6 日 · [Matthew-Laplace #9033](https://github.com/deepseek-ai/deepseek-harness/discussions/9033) | macOS 0.2.0-rc.2 的一次会话中，两句插话分别等了 467.1 秒和 96 秒，最后同一毫秒写入 | 最有记忆点的故事。用户等了很久，两条指令却可能一起进入。只有步骤记录一致时才标为同一步 |
| 10 月 9 日 · [ltmroberthk915 #9214](https://github.com/deepseek-ai/deepseek-harness/discussions/9214) | 主 Agent 在等队友，用户想问进度或改方向，迟迟没反应 | 工具名称和等待区间有解释价值。评论已有 [Team Flow](https://github.com/jidekaixin2dian/dsh-team-flow) 尝试主动唤醒 |
| 11 月 4 日 · [yqx2006-maker #12163](https://github.com/deepseek-ai/deepseek-harness/discussions/12163) | 扫描个人 610 个会话，找到 8 次真实插话。从入队到领取最长 76.86 秒，另一次 52.36 秒，最短 0 秒 | 有的等待碰上长工具，有的碰上生成阶段。8 次才是这项测量的样本数。领取也早于正式写入步骤 |

**一个反证同样重要。** 这些讨论里，直接要求“看清进度”的证据弱于“希望马上生效”的证据。[Codex 的用户](https://github.com/openai/codex/issues/13892)也描述过看不懂消息排队状态，[Claude Code 的用户](https://github.com/anthropics/claude-code/issues/86980)提到因为看不到记录而重发。跨产品的重复反馈支持这个困惑具有普遍性，不能用它计算 DSH 用户占比。尤其是 12 月的当前版本，不应套用早期实测秒数。

## 04　哪些功能已经被做过

| 已有实现 | 作者已经提供 | 对 Day 15 的影响 |
|---|---|---|
| [DSH 官方 UI Chat](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-alpha.1/packages/client/ui-chat/README.zh.md) 和 [Session Controller](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/api/session-controller/README.zh.md) | 有本地回显、收件箱、持久消息替换，官方还提供[完整轨迹视图](https://www.deepseek.com/harness/zh/) | 直接复用已有记录，帮用户免去翻整段轨迹的成本 |
| [dsh-steer](https://github.com/lyonleeeee/dsh-steer) 和 [dsh-steer-note](https://github.com/hffek/dsh-steer-note) | 专用插话输入、读取状态和历史。前者还标明轮次与步骤 | “已读”和“第几步”单独看都已有实现 |
| [dsh-guide-ui](https://github.com/sakikoTGW/dsh-guide-ui) | 在主输入框上方分阶段提示送达与读入，同时加入引导说明 | 原生输入框上方的两段提示也已有实现 |
| [dsh-recall-unread](https://github.com/hg1048596-pixel/dsh-recall-unread) 和 [dsh-input-traffic](https://github.com/drscrewdriver/dsh-input-traffic) | 撤回未读、整理发送队列或改变优先级 | 只观察，不接管排队和撤回 |
| [dsh-midtalk](https://github.com/blueberrymaid/dsh-midtalk) 和 [dsh-steering-interrupt](https://github.com/ExboCooope/dsh-steering-interrupt) | 前者估算最近一次工具调用距今多久，支持中止、恢复卡。后者尝试打断等待 | 最接近“插话与工具”的组合。聚焦用户未主动打断时的完整区间 |
| [dsh-live-feedback](https://github.com/L1yuxuan/dsh-live-feedback) | 对主输入框插话给即时监督反馈，带历史记录，并会调用额外模型 | 我们只显示已发生的事件，不另请模型预测进展 |
| [dsh-steer-merge](https://github.com/jensentsts/dsh-steer-merge) | 主动合并短时间内的多条插话 | 只识别实际进入同一轮同一步的消息，保留原调度行为 |

**剩下值得验证的组合**　用户仍用原输入框。选中一条插话，能看出等待时长、当时已有和后来新增的工具记录、与它一起进入同一步的其他插话。无需改变提示词或中断任务。在检索到的产品说明中，没有找到同时覆盖这套流程的独立插件。

它的实际用途是帮助用户区分三个情形。第一句仍在等，重复发送很可能只是再添一句。第一句已经进入步骤，这时应该检查后续回复和动作。日志不足时，用户需要先核实，避免误把“未知”当作“漏收”。

## 05　备选如何缩小到一节课

### 联网搜索小票

封面可以直接问「我只点了一次搜索，怎么有 3 条查询？」输入 `["DSH 插件", "Cordis", "DSH 插件", "DSH 教程"]`，展示原始 4 条、完全相同 1 条、预计执行 3 个不同查询。[官方工具说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/web/tool-web/README.zh.md)写明了去重和并发行为。查询条数、外部请求数、实际计费次数和最终金额要分开。

[搜索预算插件](https://github.com/argszero/cordis-plugin-search-budget)可以按调用、轮次、会话和子代理树限额，[搜索审计插件](https://github.com/WhAIthere/dsh-search-audit)记录用量。可尝试的缺口是在执行前给用户看清单和选择权。用 [tools/pre-execute](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/docs/subsystems/tools.zh.md#toolspre-execute--waterfall) 保留下游已有决定，仅当原决定允许且超过自定阈值时请求整批审批。首版不承诺逐条勾选改写，不覆盖自定义搜索工具。不同[搜索后端](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/web/web-deepseek-api/README.zh.md)的计费方式有差异，避免用旧版账单做当下省钱承诺。

### 两版拼一稿

请 DSH 写两版 Day 15 的开头和结尾。用手选中 A 的故事、B 的技术段，原样拼稿，手动排序后复制。区别在于读者可以直接从普通聊天取材，离线保留自己挑中的字句。[dsh-novel-craft](https://github.com/deepseek-ai/deepseek-harness/discussions/6863) 已有小说场景的候选稿与选段功能，[dsh-markup](https://github.com/nickzhangcomes/dsh-markup) 提供批注。先用自己的改稿流程试一周，看看是否比复制粘贴省事。

### 文件链接体检

[图片预览 #15524](https://github.com/deepseek-ai/deepseek-harness/discussions/15524)、[文件链接 #15599](https://github.com/deepseek-ai/deepseek-harness/discussions/15599)、[#15682](https://github.com/deepseek-ai/deepseek-harness/discussions/15682)、[#15905](https://github.com/deepseek-ai/deepseek-harness/discussions/15905)、[#16016](https://github.com/deepseek-ai/deepseek-harness/discussions/16016)、[#16075](https://github.com/deepseek-ai/deepseek-harness/discussions/16075) 指向同一类 Windows 盘符前多一个斜杠的问题。6 位楼主加 #15599 中报告复现的 4 个不同账号，已排除跨帖重复。

查到 [x-mug/dsh-plugins 中的 dsh-code-location-links](https://github.com/x-mug/dsh-plugins) 已明确修复此写法。[dsh-chat-file-actions](https://github.com/nico-zhuang/dsh-chat-file-actions) 已能聚合本轮文件并操作。若继续做，只考虑手动触发的历史回复批量检查，使用[官方工作区文件接口](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/api/workspace-files/README.zh.md)查询元数据，对找不到、权限不足和有可用候选项分别提示。未复测当前完整桌面端，不能确认原故障仍存在。

## 06　研究范围与下一步

- 需求端抽看了 [DSH 官方讨论区近一个月热榜](https://github.com/deepseek-ai/deepseek-harness/discussions?discussions_q=sort%3Atop+created%3A%3E%3D2026-11-24)、[Ideas 热榜](https://github.com/deepseek-ai/deepseek-harness/discussions?discussions_q=category%3AIdeas+sort%3Atop)与最新建议的首屏，再按方向核对原帖。未进行全量发帖频次统计。供给端使用 [MyDSH](https://mydsh.dev/plugins) 的 48,355 条目录记录和 [DSH Plugin Hub](https://dshpluginhub.dev/en/api) 的 1,820 条记录，按仓库名比较，后者有 1,818 个已在前者中。两处收录高度重合。
- 以名称和简介做初筛，再阅读相近项目文档。[查重记录](Day15-查重记录.md)保留了 7 组关键词、命中数和主候选链接。社区目录标签、星数和命中数均不能替代使用人数。没有小红书后台数据、私有插件数据、完整安装量或访谈样本。
- 技术说明以 [0.3.0-rc.5](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.5) 为基准，兼看 [0.4.0-alpha.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-alpha.1)。本次交付为选题调研、发布脚本和交互原型。原型为模拟事件，未接入真实 DSH。
- 发布前让 5 位经常跑长任务的读者分别看“只有气泡”和“显示回放”两版，交替展示顺序。问他们上一句是否已经进入步骤、下一步会怎么做，再问最近一次实际遇到的情景。若多数人只想立刻打断，优先写现成打断插件横评。若他们能少发一次重复消息，并愿意在下一次真实任务中继续用，再投入完整插件开发。
