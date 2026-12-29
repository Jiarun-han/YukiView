# YukiView 界面设计与验收

**目标**　个人投资者打开账本，能从一个盈亏变化找到交易，理解这次决定与自己过去的行为有何联系，再判断是否值得生成复盘。先展示能核实的事实。模型观点、账户记录和估值缺口必须可区分。

## 视觉方向和情绪板

[本地视觉板](docs/design-board.svg)　深墨色索引栏、纸白工作面、细分隔线、带定位点的蓝绿色曲线。采用券商对账单的数字对齐和交易日志的阅读顺序。横向的细轨与落点在总览、习惯和单笔操作之间呼应。保留 YV 标识、YukiView 拼写和已有明暗模式。删除无数据含义的波纹、渐变横幅、重复图标底座和浮动卡片阴影。

| 真实案例 | 取用的交互与布局 | YukiView 的取舍 |
| --- | --- | --- |
| [TradingView 组合变化](https://www.tradingview.com/support/solutions/43000756018-overview-portfolio-change/) 和 [持仓](https://www.tradingview.com/support/solutions/43000756132-holdings-page/) | 期间切换紧邻曲线，持仓按标的对齐 | 选中交易日链接成交和复盘，区分已实现与未实现 |
| [Portfolio Performance 年度看板](https://help.portfolio-performance.info/en/reference/view/reports/performance/dashboard/) | 稳定的报告分区、时间范围与对齐的数值 | 只保留一个主图，保留日历按天定位 |
| [Tradervue 交易笔记](https://help.tradervue.com/article/3471-saving-notes) | 交易日与单笔笔记分开 | 同一张委托下区分操作、历史对照、模型来源、笔记 |

## 信息层级

1. **组合总览**　确认账户和基准日期，再看已实现盈亏、期间曲线及日历。选定日的影响、相关记录和复盘入口在同一行。下方明确区分当前持仓、历史清仓和待核对。
2. **收益与成交**　优先显示可核实的已实现数字并标明计算口径。总额不全时说明缺口，不能把空值当零。手机逐条阅读交易，方向、股数、价格、时间和操作可直接找到。证券行保留明细入口。
3. **交易教练**　账户样本和截止日只出现一次。习惯列表选择主题，对应的样本、分母、亏损和对照单独呈现。移动端先读所选行为，再浏览其余行为。没有可比样本明确写明。频率与好坏分开。
4. **单笔复盘**　一次交代成交信息和本次盈亏。有效回答先读结论，旧答标版本和疑点，未生成时提示可做的下一步。以开仓前个人历史解释同类操作，详情可展开核对。计费、确认、原答和数据来源保留。首屏不重复堆叠相同委托信息。
5. **各页面共用**　组合切换、搜索、语言、主题、导入仍在固定位置。重要的确认、错误、空数据、只读和过期待处理状态必须可操作。移动端主任务不依赖横向拖动。

## 实现约定

| 项目 | 决定 |
| --- | --- |
| 技术栈 | React 19、TypeScript、已有 CSS 变量、Lucide、内置 Inter Variable 和本地中文系统字体，使用现有 Vite、Playwright、Vitest |
| 色彩 | 导航 #112B30，画布 #F5F7F6，纸面 #FFFFFF，正文 #132C30，说明 #506568，动作 #06675F，曲线 #087D76，盈利 #08734F，亏损 #B3343D。深色主题独立提高前景亮度。以文字、正负号或线型补充颜色 |
| 排版 | 页面标题 23–27px，主金额 32–42px，正文 14–16px，表格与辅助说明 12–14px。数字等宽、金额右对齐。中文标题不压字距，叙述行高 1.65–1.8 |
| 结构 | 4px 间距基数，桌面页边距 28–40px，手机 14–18px。常规半径 6–10px，边框 1px。局部弹层才有阴影。主图与日历在宽屏并列，窄屏分行。长表小屏改成带字段名称的列表 |
| 交互 | 悬停或切换 120–180ms，保留清楚的键盘焦点，支持减少动态效果。常用触控目标约 40–44px。按钮用动作名。提交中不重复发起请求。无自动运行模型、补查外部数据或虚构实时状态 |
| 优先顺序 | 账本准确性、费用和隐私边界优先，其次是可访问性、现有功能和本文件约定。外部设计意见仅用在对应环节，不自动覆盖以上约定 |

## 十个设计项目的分工

只保留一个可调用工作流。下列来源按用途阅读，无须在运行环境安装主题、前端包或多套全局规则。

| 来源 | 适用范围 | 处理 |
| --- | --- | --- |
| [no-slop-design](https://github.com/agshinrajabov/no-slop-design) | 参考案例、情绪板、视觉约束 | 设计前主方法 |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill) | 文字节奏、产品说明 | 参考动词表达，跳过宣传页叙事和装饰动效 |
| [Hallmark](https://github.com/Nutlope/hallmark) | 品牌一致性与质量底线 | 沿用 YV，跳过随机主题 |
| [Design Anti-Slop](https://github.com/prathameshagrawal/design-anti-slop) | 结构雷同检查 | 用于识别重复卡片，与界面规则合并 |
| [affectUI](https://github.com/flohoeller/affectui) | AI 工作状态组件 | 参考等待、完成和失败状态，不引入组件依赖 |
| [No Slop UI](https://github.com/LeoStehlik/no-slop-ui) | 看板、表格、空状态 | 唯一的业务布局依据 |
| [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | 对比度、响应式和触控 | 作为检查清单，跳过第二套配色和技术栈生成 |
| [Emil Kowalski Skills](https://github.com/emilkowalski/skills/tree/main/skills/improve-animations) | 已有动效与按钮反馈 | 只管动效可中断性和减少动态效果 |
| [Impeccable](https://github.com/pbakaus/impeccable) | 区分审美批评和技术审计 | 独立评审排序，复验每一项 |
| [Anthropic frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) | 主题相关性和克制 | 强调一个可识别的视觉线索，避免覆盖已有规范 |

## 验收

- 先冻结相同路由、账户、日期、主题和语言下的桌面 1440 × 960、移动 390 × 844 基线。加载结束、字体就绪后截图。页面只访问本机，真实数据留在受忽略的私人目录。
- 第一版完成后，独立审查者只看截图与任务，按影响列出五个最显眼的模板化问题和可验证标准。逐项修复并在相同条件再拍，留存基线、初稿、终稿和对照图。未满足的标准必须标明。
- 核对中英、明暗、窄屏、缩小侧栏、焦点、无数据和旧答。检查文档横向溢出、截字、错位、遮挡、控制台异常和非预期写入。运行类型构建、单元与隔离浏览器测试。不得从截图推断财务准确性或模型质量。
