# Day 15｜查重记录

2026 年 12 月 24 日 · 仓库名与描述检索，附插话方向候选链接。

## 样本与局限

主要样本取自 [MyDSH 目录](https://mydsh.dev/plugins) 的 [JSON 索引](https://mydsh.dev/assets/catalog-index.json)，源更新时间为 `2026-12-24T12:16:17Z`，源版本为 `619a0471e82bfb45ead7e209495a7ce499d7ea01`。一次读取 48,355 条，按仓库全名忽略大小写后仍为 48,355 条。目录将其中 39,215 条标记为 valid、9,024 条标为 invalid、116 条标为 unknown。全部参与查重，以免漏掉目录未通过校验但已经公开的方案。目录可能含项目合集、分支仓库和无关条目，部分简介由 AI 生成。

交叉参考 [DSH Plugin Hub API](https://dshpluginhub.dev/en/api) 的 37 页共 1,820 个不同仓库，按完整仓库名忽略大小写后，1,818 个也出现在 MyDSH 样本中。还查阅了 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/README.zh.md)、[GitHub 主题](https://github.com/topics/dsh-plugin) 和插件作者的 README。避免将多处收录重复相加。

下表按单次查询统计，方向之间会重合。将每条记录的 full_name、description、zh_desc、en_desc 依次用单个空格连接，缺失字段用空字符串代替。以 Python 正则表达式搜索，忽略大小写。实时索引会变动，下面保留本次结果和主选题的候选链接。

**命中数衡量检索覆盖面。** 关键词有漏检和误收，条数不代表需求人数、市场占比、同功能插件数或成功安装数。比如撤回插件会被主检索漏掉，所以另行查了竞品。

## 检索口径

**插话**　77 条，其中目录标为 valid 的有 71 条。

```text
插话|插言|steer(?:ing)?[- ]|interject|中途指导|引导消息|插队消息|dsh-steer|插话回执|插嘴
```

**回执补查**　9 条，其中目录标为 valid 的有 8 条。

```text
已读回执|消息回执|消息投递|消息送达|插话延迟|插话记录|插话状态|插话历史|送达时间|steer.*receipt|引导已读|dsh-guide-ui|read receipts|未读消息撤回
```

**文件链接**　26 条，其中目录标为 valid 的有 20 条。

```text
broken[- ]link|修复.{0,8}(文件路径|文件链接|盘符)|路径修复|文件链接|链接检查|失效链接|死链|链接修复|link-check|file-link|path-fix|坏链|路径纠正|盘符
```

**搜索用量**　7 条，其中目录标为 valid 的有 7 条。

```text
搜索(请求|费用|消耗|次数|预算|计费|开销|用量|审计|花费|限额|成本|条数)|search[- ](budget|fee|audit|guard|cost|quota)|查询(次数|开销|费用|预算|计费)|[审确]批?每次搜索|联网费用
```

**会话清理**　430 条，其中目录标为 valid 的有 384 条。

```text
会话删除|删除会话|会话清理|会话回收站|session[- ](trash|clean|delet|remov|recycl)|delete[- ]session
```

**完成通知**　78 条，其中目录标为 valid 的有 58 条。

```text
完成通知|任务完成提醒|完成提醒|任务结束提醒|任务完成.{0,6}通知|完成.{0,2}时.{0,6}提醒|notify on completion
```

**循环检测**　72 条，其中目录标为 valid 的有 61 条。

```text
死循环|循环熔断|循环检测|重复调用|loop[- ](detec|guard|break)|repeat[- ]tool
```

## 候选链接

按仓库名称排序，保留误命中，以便检查筛选结果。这里只列前四组，后三组用作参照。功能判断和重点复核见[选题报告](Day15-选题调研.md)。

### 插话 · 77 条

| 仓库 | 目录标记 | 也在 Hub 样本 |
|---|---|---|
| [7starsseeker/dsh-task-anchor](https://github.com/7starsseeker/dsh-task-anchor) | valid | — |
| [alvenstar/dsh-voice](https://github.com/alvenstar/dsh-voice) | valid | — |
| [argszero/cordis-plugin-steer-preempt](https://github.com/argszero/cordis-plugin-steer-preempt) | valid | — |
| [Asheep233/dsh-channels](https://github.com/Asheep233/dsh-channels) | valid | — |
| [azazo1/dsh-deep-diving-back](https://github.com/azazo1/dsh-deep-diving-back) | valid | — |
| [BeiSheng2333/dsh-send-mode](https://github.com/BeiSheng2333/dsh-send-mode) | valid | — |
| [beiyege-01/dsh-voice-ai-girlfriend](https://github.com/beiyege-01/dsh-voice-ai-girlfriend) | invalid | — |
| [better-er/dsh-pause](https://github.com/better-er/dsh-pause) | valid | — |
| [blueberrymaid/dsh-midtalk](https://github.com/blueberrymaid/dsh-midtalk) | valid | — |
| [btspoony/dsh-supervision](https://github.com/btspoony/dsh-supervision) | valid | — |
| [CAI-MH/dsh-steer](https://github.com/CAI-MH/dsh-steer) | valid | — |
| [chocobo77/dsh-agent-session-tools](https://github.com/chocobo77/dsh-agent-session-tools) | valid | — |
| [DDDMUC/dsh-markdown-bubble](https://github.com/DDDMUC/dsh-markdown-bubble) | valid | — |
| [DosterBool/dsh-shutup](https://github.com/DosterBool/dsh-shutup) | valid | — |
| [drscrewdriver/dsh-input-traffic](https://github.com/drscrewdriver/dsh-input-traffic) | valid | 是 |
| [Earchaut/dsh-steer-send-button](https://github.com/Earchaut/dsh-steer-send-button) | valid | — |
| [ExboCooope/dsh-steering-interrupt](https://github.com/ExboCooope/dsh-steering-interrupt) | valid | — |
| [FlowerSea111222/dsh-send-mode-toggle](https://github.com/FlowerSea111222/dsh-send-mode-toggle) | valid | — |
| [FrankZhangIronly/dsh-composer-enter](https://github.com/FrankZhangIronly/dsh-composer-enter) | valid | — |
| [Gaudi-XIX/dsbot-session-create](https://github.com/Gaudi-XIX/dsbot-session-create) | valid | — |
| [gcwarmman/dsh-sidebar-narrator](https://github.com/gcwarmman/dsh-sidebar-narrator) | valid | — |
| [ggfgfgf-on/dsh-voice-dialog](https://github.com/ggfgfgf-on/dsh-voice-dialog) | valid | — |
| [hffek/dsh-steer-note](https://github.com/hffek/dsh-steer-note) | valid | — |
| [iimaguest/dsh-automated-instructions](https://github.com/iimaguest/dsh-automated-instructions) | valid | — |
| [jensentsts/dsh-steer-merge](https://github.com/jensentsts/dsh-steer-merge) | valid | — |
| [jidekaixin2dian/dsh-team-flow](https://github.com/jidekaixin2dian/dsh-team-flow) | valid | — |
| [jiesou/dsh-stream-rules](https://github.com/jiesou/dsh-stream-rules) | valid | 是 |
| [JUYANJY/dsh-codex-bridge](https://github.com/JUYANJY/dsh-codex-bridge) | valid | — |
| [jxboop/dsh-plugin-mobile-bridge](https://github.com/jxboop/dsh-plugin-mobile-bridge) | valid | — |
| [kangronghuuu/dsh-remote-control](https://github.com/kangronghuuu/dsh-remote-control) | valid | — |
| [Kayungko/dsh-plugin-task-coordinator](https://github.com/Kayungko/dsh-plugin-task-coordinator) | valid | — |
| [keman-ai/dsh-pocket](https://github.com/keman-ai/dsh-pocket) | valid | — |
| [Kewnn/dsh-peer-chat](https://github.com/Kewnn/dsh-peer-chat) | valid | — |
| [korosu/dsh-plugin-modern-web-guidance](https://github.com/korosu/dsh-plugin-modern-web-guidance) | valid | — |
| [L1yuxuan/dsh-live-feedback](https://github.com/L1yuxuan/dsh-live-feedback) | valid | — |
| [lcxie9710-lang/dsh-cot-steer](https://github.com/lcxie9710-lang/dsh-cot-steer) | valid | — |
| [Leonlee114514/dsh-turn-cleanup](https://github.com/Leonlee114514/dsh-turn-cleanup) | valid | — |
| [lfslang/dsh-session-split](https://github.com/lfslang/dsh-session-split) | valid | — |
| [Librorum545/Enter_Newline](https://github.com/Librorum545/Enter_Newline) | valid | — |
| [lmx494/white_box-work](https://github.com/lmx494/white_box-work) | valid | — |
| [loadingvx/deepseeh-harness-ultra-slash](https://github.com/loadingvx/deepseeh-harness-ultra-slash) | valid | — |
| [lyonleeeee/dsh-steer](https://github.com/lyonleeeee/dsh-steer) | valid | — |
| [lyuwen/dsh-steer-button](https://github.com/lyuwen/dsh-steer-button) | valid | — |
| [Macorreag/dsh-monitor](https://github.com/Macorreag/dsh-monitor) | invalid | — |
| [ManoloRemiddi/dsh-steering](https://github.com/ManoloRemiddi/dsh-steering) | valid | — |
| [mark-qtech/dsh-pixel-world](https://github.com/mark-qtech/dsh-pixel-world) | valid | — |
| [mixyoung/fundev](https://github.com/mixyoung/fundev) | invalid | — |
| [MJorgin/dsh-deskmate](https://github.com/MJorgin/dsh-deskmate) | valid | — |
| [moazzamak/dsh-knowledge-dag](https://github.com/moazzamak/dsh-knowledge-dag) | valid | — |
| [momo-gen/dsh-canvas](https://github.com/momo-gen/dsh-canvas) | invalid | — |
| [Momojie-S/dsh-subagent-steer](https://github.com/Momojie-S/dsh-subagent-steer) | valid | — |
| [monta-6969/dsh-native-pack](https://github.com/monta-6969/dsh-native-pack) | valid | — |
| [new-Beginner/dsh-thought-fold](https://github.com/new-Beginner/dsh-thought-fold) | valid | — |
| [nilesh32236/dsh-squad](https://github.com/nilesh32236/dsh-squad) | valid | — |
| [OrderG-X/dsh-mobile](https://github.com/OrderG-X/dsh-mobile) | valid | — |
| [oscarka/deepseekharness-remotecontrol](https://github.com/oscarka/deepseekharness-remotecontrol) | valid | — |
| [oscarzhangkai2023/dsh-side-chat](https://github.com/oscarzhangkai2023/dsh-side-chat) | valid | — |
| [radres/dsh-plugin-call-me](https://github.com/radres/dsh-plugin-call-me) | valid | 是 |
| [sagetta1/dsh-verdict-guard](https://github.com/sagetta1/dsh-verdict-guard) | valid | — |
| [Sai-suki/dsh-helm](https://github.com/Sai-suki/dsh-helm) | invalid | — |
| [sapph1re/dsh-plugin-pair-mode](https://github.com/sapph1re/dsh-plugin-pair-mode) | valid | — |
| [sdlhs/dsh-interject](https://github.com/sdlhs/dsh-interject) | valid | — |
| [SpaceRelay/dsh-subagent-control](https://github.com/SpaceRelay/dsh-subagent-control) | valid | — |
| [starslittle/dsh-queue-plus](https://github.com/starslittle/dsh-queue-plus) | valid | 是 |
| [Stella-Mira/mira_active](https://github.com/Stella-Mira/mira_active) | valid | — |
| [Stella-Mira/mira_device](https://github.com/Stella-Mira/mira_device) | valid | — |
| [su-jiner/dsh-yuyuan-m](https://github.com/su-jiner/dsh-yuyuan-m) | valid | — |
| [tdsjff0513/guiding-thought](https://github.com/tdsjff0513/guiding-thought) | valid | — |
| [wht567/dsh-user-steer](https://github.com/wht567/dsh-user-steer) | valid | — |
| [William123666/dsh-reasoning-cn](https://github.com/William123666/dsh-reasoning-cn) | valid | — |
| [wonderandyou/dsh-steer-priority](https://github.com/wonderandyou/dsh-steer-priority) | valid | — |
| [Wuxie233/dsh-plugin-busy-enter-steer](https://github.com/Wuxie233/dsh-plugin-busy-enter-steer) | invalid | — |
| [xiaaoyun/dsh-auto-continue](https://github.com/xiaaoyun/dsh-auto-continue) | valid | — |
| [yelloooooooow/dsh-steer-anchor](https://github.com/yelloooooooow/dsh-steer-anchor) | valid | — |
| [yushoteke/dsh-julia-mcp](https://github.com/yushoteke/dsh-julia-mcp) | valid | — |
| [yyywaiwaiwia/dsh-chat-scroll-lock](https://github.com/yyywaiwaiwia/dsh-chat-scroll-lock) | valid | — |
| [ZSj925/dsh-input-steer](https://github.com/ZSj925/dsh-input-steer) | valid | — |

### 回执补查 · 9 条

| 仓库 | 目录标记 | 也在 Hub 样本 |
|---|---|---|
| [fatatalia/dsh-imessage](https://github.com/fatatalia/dsh-imessage) | valid | — |
| [fubai-fenzhi/dsh-team-room](https://github.com/fubai-fenzhi/dsh-team-room) | valid | — |
| [hffek/dsh-steer-note](https://github.com/hffek/dsh-steer-note) | valid | — |
| [Leica-Shen/deepseek-harness-group-chat](https://github.com/Leica-Shen/deepseek-harness-group-chat) | valid | — |
| [lyonleeeee/dsh-steer](https://github.com/lyonleeeee/dsh-steer) | valid | — |
| [sakikoTGW/dsh-guide-ui](https://github.com/sakikoTGW/dsh-guide-ui) | valid | — |
| [southsnowL/dsh-bulletin](https://github.com/southsnowL/dsh-bulletin) | invalid | — |
| [ttmouse/dsh-dingtalk-channel](https://github.com/ttmouse/dsh-dingtalk-channel) | valid | — |
| [YZY131425/dsh-fish-channel](https://github.com/YZY131425/dsh-fish-channel) | valid | — |

### 文件链接 · 26 条

| 仓库 | 目录标记 | 也在 Hub 样本 |
|---|---|---|
| [Charlotteyi5/dsh-workspace-drive-picker](https://github.com/Charlotteyi5/dsh-workspace-drive-picker) | valid | — |
| [ChenneyZhuang/report-link-verification](https://github.com/ChenneyZhuang/report-link-verification) | invalid | — |
| [dengsixue-stack/dsh-file-context-menu](https://github.com/dengsixue-stack/dsh-file-context-menu) | valid | — |
| [dingchenhui0618-arch/dsh-mini-program-map](https://github.com/dingchenhui0618-arch/dsh-mini-program-map) | valid | — |
| [DrizzleGig/dsh-novel-free](https://github.com/DrizzleGig/dsh-novel-free) | valid | — |
| [fengs2021/dsh-file-bridge](https://github.com/fengs2021/dsh-file-bridge) | valid | — |
| [finalrgy/dsh-skip-preview](https://github.com/finalrgy/dsh-skip-preview) | valid | — |
| [FrogFlaying/dsh-desktop-organizer](https://github.com/FrogFlaying/dsh-desktop-organizer) | valid | — |
| [h1-count/dsh-file-links](https://github.com/h1-count/dsh-file-links) | valid | — |
| [HAPPYFAPTAIN/dsh-wsl-drive-links](https://github.com/HAPPYFAPTAIN/dsh-wsl-drive-links) | invalid | — |
| [iqingyoung/search2chart-mcp](https://github.com/iqingyoung/search2chart-mcp) | invalid | — |
| [iTrimut/GitHub-Road](https://github.com/iTrimut/GitHub-Road) | valid | — |
| [JHyugou/dsh-everything-search](https://github.com/JHyugou/dsh-everything-search) | valid | — |
| [Jiale798/dsh-link-guard](https://github.com/Jiale798/dsh-link-guard) | valid | — |
| [onblog/dsh-file-terminal](https://github.com/onblog/dsh-file-terminal) | valid | — |
| [regrevia/dsh-chat-link-actions](https://github.com/regrevia/dsh-chat-link-actions) | valid | — |
| [satan9394/dsh-public](https://github.com/satan9394/dsh-public) | invalid | — |
| [shkzhang/dsh-file-link-menu](https://github.com/shkzhang/dsh-file-link-menu) | valid | — |
| [thegabopacheco-sudo/dsh-plugin-seo-auditor](https://github.com/thegabopacheco-sudo/dsh-plugin-seo-auditor) | valid | — |
| [whiteshape/dsh-file-link-fix](https://github.com/whiteshape/dsh-file-link-fix) | invalid | — |
| [WilliamShi666/dsh-wsl-workspace-picker](https://github.com/WilliamShi666/dsh-wsl-workspace-picker) | valid | — |
| [wmglimpser-hash/dsh-file-links](https://github.com/wmglimpser-hash/dsh-file-links) | valid | — |
| [x-mug/dsh-plugins](https://github.com/x-mug/dsh-plugins) | invalid | — |
| [XcodeFish/dsh-file-link-menu](https://github.com/XcodeFish/dsh-file-link-menu) | valid | — |
| [ymf2317-tech/dsh-my-computer](https://github.com/ymf2317-tech/dsh-my-computer) | valid | — |
| [ZhijiangTang/dsh-dead-links](https://github.com/ZhijiangTang/dsh-dead-links) | valid | — |

### 搜索用量 · 7 条

| 仓库 | 目录标记 | 也在 Hub 样本 |
|---|---|---|
| [Archerkattri/dsh-qwen-websearch](https://github.com/Archerkattri/dsh-qwen-websearch) | valid | — |
| [argszero/cordis-plugin-search-budget](https://github.com/argszero/cordis-plugin-search-budget) | valid | — |
| [fuyu1993/dsh-anysearch-quota](https://github.com/fuyu1993/dsh-anysearch-quota) | valid | — |
| [Kagurazaka135/dsh-web-search-free](https://github.com/Kagurazaka135/dsh-web-search-free) | valid | — |
| [WhAIthere/dsh-search-audit](https://github.com/WhAIthere/dsh-search-audit) | valid | — |
| [WhAIthere/dsh-turn-usage](https://github.com/WhAIthere/dsh-turn-usage) | valid | — |
| [ypingcn/dsh-web-search-insights](https://github.com/ypingcn/dsh-web-search-insights) | valid | — |
