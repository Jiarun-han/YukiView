# YukiView · 美股交易记录、盈亏分析与 AI 复盘

[English](../README.md) · [安装与 CSV 格式](setup.md) · [架构与源码](architecture/README.md)

这是一个在本机运行的美股交易复盘工作台。首次启动时，账户、交易记录、仓位、报告和评测集均为空。文档截图使用独立开发环境的合成交易，只用于展示功能。

## 首次使用

先准备 Python 3.10 或更高版本，以及带 Compose 的 Docker。启动 Docker 后执行以下命令。

```sh
git clone https://github.com/Jiarun-han/YukiView.git
cd YukiView
python start.py
```

打开[本地工作台](http://127.0.0.1:8080)。选择 **New portfolio**，用别名创建账户。按顺序核对期初仓位、导入成交、补充所需成本、核对券商期末快照，再运行 **Data pipeline**。

![使用合成交易展示的账户总览](media/overview.png)

[深色模式](media/night.png) · [当日订单复盘](media/review.png)

首页可以在累计盈亏和单日盈亏间切换。选中交易日后，深色栏会显示当日盈亏及影响最大的股票。点击 **AI review** 只查看该交易日在纽约时间内的订单。打开一笔订单，核对成交均价和持仓变化，再对比交易时与事后可用的证据。

交易日历也可直接跳转当天的成交明细、核算记录或复盘。日盈亏仅统计已实现部分。Trading coach 顶部显示当日数据，下方统计累计到该日的交易习惯。

## 系统全景

![系统边界与请求路径](architecture/system.svg)

React 和 TypeScript 负责交互。FastAPI 校验数据所属账户、请求版本和幂等键。PostgreSQL 保存账本、任务和复盘证据。后台进程领取任务，计算结束后再校验账本版本。

## 数据管道

![从导入到核算发布](architecture/pipeline.svg)

dbt 在 PostgreSQL 上构建模型，按标的和纽约交易日聚合。FakeSnow 在本机核对 Snowflake SQL 的结果，无需云端账户。交易有更正时，重算受影响标的的完整持仓历史。核对失败会保留上次成功版本，首页隐藏已经过期的盈亏。

## AI 复盘与 TraceDance

![问题回答如何变成回归测试](architecture/evaluation.svg)

例如，模型引用了下单之后才写的笔记来解释当时动机。系统校验或用户反馈可以产生候选。人工确认问题后，系统按原顺序恢复工具结果，验证输入哈希，自动冻结测试题。原回答、反馈、人工标签都不进入模型输入。基线和修订提示词使用同一份证据，结果逐题对比。

用右上角 **中文 / EN** 切换语言。**交易教练** 对比保留前两笔买入与等额缩小所有成交的模拟结果。单笔复盘会区分本笔已实现盈亏、整轮结果和同等持股下的现金差。模拟依赖事后成交，不能用作实时信号。

**生成 AI 复盘** 按需调用 [DeepSeek Flash](setup.md#deepseek-review)，关闭思考模式。可以先展开查看发送的指标。生成按用量计费，页面加载和本地模拟不发起模型请求。Windows 原生服务使用当前用户加密存储密钥。容器版仅在服务进程内保留。笔记和原始证据保留原文。

**核对证据** 使用本地校验。TraceDance 评测与 DeepSeek 复盘分开运行，原始评测轨迹不会发给 DeepSeek。提示词回归可按[本地模型说明](setup.md#local-model)单独配置。停止服务用 `python start.py down`，数据库卷会保留。请妥善保管 `private/workspace.env` 和备份。
