# 用 QuantAgent 做二次开发

[项目首页](../README.md) · [使用手册](guide.md) · [最小策略示例](../examples/first_strategy.py)

准备 uv 和 Node.js 22.12+（推荐 24）。在新克隆目录运行 `./dev --sample`，命令会按锁文件准备依赖、构建界面、创建临时账本并打开浏览器。需要手动打开时加 `--print-url`。修改代码后停止并重新运行预览，既有个人账本不会被带入。

示例行情由 [sample_market.py](../scripts/sample_market.py) 生成。代码用于测试查找和关联，日期采用示例工作日日历。价格、成交量、净值及报告字段均为合成数据，只用于操作和计算测试。预览服务拒绝启动券商客户端或导入真实对账单。需要测试真实公开数据源时去掉 `--sample`，自行控制下载。预览不是运行陌生代码的安全沙箱，请先检查克隆的代码。不要在预览里录入个人金融信息。

## 改第一个图表指标

在 [indicators.ts](../web/src/extensions/indicators.ts) 的 `overlays` 数组中增加一个对象。

```ts
  {
    id: "median10",
    label: "10 日收盘中位数",
    lines: [{
      name: "10 日中位",
      window: 10,
      value: closes => {
        const sorted = [...closes].sort((a, b) => a - b)
        return (sorted[4] + sorted[5]) / 2
      },
    }],
  },
```

重新运行 `./dev --sample`，点看盘图下的「不叠加指标」，选「10 日收盘中位数」。把时间范围缩到几个交易日，图例、悬浮读数、CSV 和独立图表会共用同一组数值。删除这个对象即可移除指标，旧窗口的未知选项会回退到默认值。

- 用唯一、稳定的 `id` 标识菜单项。每条曲线的 `window` 是正整数。回调接收截至当天的未复权收盘价，顺序从早到晚。返回与股价同单位的有限数值，无法计算时返回 `null`。
- [窗口计算](../web/src/markets/overlay.ts) 使用完整历史预热。窗口内价格无效或跨已知份额折算时留空。放大图表不会裁掉计算需要的早期观测。屏幕上的指标只用于显示。
- 运行 `cd web && npm test -- indicators.spec.ts` 检查预热、缺值、缩放、折算和导出。

## 用 Python 生成可交换的策略

```sh
uv sync --locked
.venv/bin/python -m examples.first_strategy --output "$HOME/example.study.json"
./dev --sample
```

在「策略工作台 → ETF 规则」按文件夹按钮，选「打开文件…」，核对参数后载入新草稿，手动运行回测。此操作不会联动月度计划。下面是使用合成行情的浏览器预览。

![开发预览中用合成行情运行四资产回测](assets/backtest.png)

[示例](../examples/first_strategy.py)把目标代码和比例放在 `WEIGHTS`，用 `Part` 表达调仓规则和频率，用 `Study` 表达起止日期、模拟本金、成本和比较基准。修改权重时合计应为 100。多策略组合在 `parts` 中传入多条具名规则，各策略的资金占比也要合计 100。更改示例后请指定一个新文件名，示例不会覆盖文件。

已通过工作台补全所选 ETF 和基准的真实日线、分红、拆分并核对来源后，可以只读取指定目录的 `history/` 进行本地模拟。以下以 Mac 默认位置为例，不会读取持仓账本。

```sh
.venv/bin/python -m examples.first_strategy --data "$HOME/Library/Application Support/QuantAgent"
```

### 文件格式

[参数模型](../quantagent/parameters.py)接受 `{"format":"quantagent.study/v1","study":{…}}`。顶层只允许这两个字段。UTF-8 编码，最大 256 KB。日期使用 YYYY-MM-DD，金额与比例建议使用十进制字符串。以下命令输出当前字段、枚举和结构约束，权重合计、跨字段和时点约束仍由 Python 模型验证。

```sh
.venv/bin/python -m quantagent.parameters
```

| `study` 内容 | Python 模型 | 编辑器 |
| --- | --- | --- |
| `parts`，1 条或多条 | [Study](../quantagent/studies.py) | ETF 规则下的策略或组合 |
| `fixed`、`selector` 或 `rule` | [Mandate](../quantagent/equity/spec.py) | 股票与 ETF 单策略 |
| `sleeves` | [Basket](../quantagent/equity/spec.py) | 股票与 ETF 组合 |

前端将原文提交给本机 `POST /api/lab/parameters`，只做格式验证和默认值补全。载入后无原记录编号，需另存为新方案。文件不执行代码，也不包含行情、数据库路径、账户、研究笔记或回测结果。名称、代码、模拟本金和日期会随文件导出，请在分享前自行检查。相同参数在不同数据版本上可能得出不同的结果。

## 源码地图

| 要改的功能 | 从这里开始 | 先检查 |
| --- | --- | --- |
| 浏览器导航与本机登录 | [应用入口](../web/src/main.tsx) · [会话](../web/src/core/http.ts) · [登录页](../web/src/app) | [网页工作流](../web/tests/web-app.spec.ts) · [接口边界](../tests/test_web_sessions.py) |
| API 与命令行 | [应用组装](../quantagent/api/__init__.py) · [领域路由](../quantagent/api) · [本机服务](../quantagent/server.py) | [架构检查](../tests/test_architecture.py) · [API 测试](../tests/test_api.py) |
| 行情与横向比较 | [市场同步](../quantagent/screen_sync.py) · [时序](../quantagent/screen_series.py) · [筛选界面](../web/src/screen) | [筛选测试](../tests/test_screener.py)，核对报价、净值和读取时间 |
| ETF 策略 | [规则](../quantagent/studies.py) · [模拟](../quantagent/backtest.py) · [编辑器](../web/src/lab) | [回测测试](../tests/test_backtest.py)，还要更新预热和策略复核 |
| 股票、因子、混合组合 | [因子定义](../quantagent/equity/factors.json) · [时点数据](../quantagent/equity/asof.py) · [模拟](../quantagent/equity/simulation.py) · [工作区](../web/src/equity) | 上市及退市区间、公告版本、停牌与成交限制 |
| 四资产调仓对比 | [统一标的与规则](../quantagent/allocation/four_assets.py) · [对照计算](../quantagent/allocation/cadence.py) · [页面状态](../web/src/allocation/useCadence.ts) | [回放一致性](../tests/test_cadence.py) · [跨页带入参数](../web/tests/cadence.spec.ts) |
| 资产配置与长周期 | [配置计算](../quantagent/allocation/analysis.py) · [长周期研究](../quantagent/allocation/cycles) · [界面](../web/src/allocation) | [配置复算](asset-allocation.md)和[长周期复算](long-history.md) |
| 研究任务与报告 | [任务调度](../quantagent/trials.py) · [报告存取](../quantagent/trial_store.py) | [样本外封存与版本检查](../tests/test_factor_trials.py) · [下载、停止与复核](../tests/test_cycle_jobs.py) |
| 账本与月度清单 | [流水](../quantagent/ledger.py) · [计划](../quantagent/strategy.py) · [计算](../quantagent/rebalance.py) | [资金与调仓测试](../tests/test_monthly.py) |
| 账本估值与迁移 | [估值曲线](../web/src/ledger/valuation.ts) · [备份路由](../quantagent/api/backups.py) · [恢复](../quantagent/backup.py) · [空间管理](../quantagent/storage.py) | [交易回滚](../tests/test_transfer.py) · [下载进度](../tests/test_storage.py) · [遮挡金额](../web/tests/valuation.spec.ts) · [设置与迁移](../web/tests/settings.spec.ts) |
| 研究助理 | [研究工具](../quantagent/research.py) · [执行](../quantagent/agent.py) · [调度](../quantagent/worker.py) · [提问和报告](../web/src/research) · [投资记录](../web/src/journal) | [工具测试](../tests/test_agent.py)，模型可完全关闭 |

### 模块边界

- **后端**　CLI 处理启动与备份，HTTP 入口只在 [api](../quantagent/api) 组装。账户、计划、行情、策略、选股、资产配置、研究、工作台分别定义路由。校验请求后调用领域函数，统一处理错误和 Decimal 序列化。业务计算不导入 FastAPI 或前端代码。
- **资源与并发**　一个服务对应一个账本目录。[Services](../quantagent/api/services.py) 在应用级管理同步、研究和后台任务，退出时释放资源。用短事务提交和读取一致快照。行情下载及耗时计算放在写事务外。
- **投研任务**　因子、资产配置和长周期研究共用一个计算任务槽。任务调度器核对数据版本和操作范围，配置引擎接收行情快照与可选的主板研究结果。计算模块不直接操作报告文件。研究锁也适用于同时启动的命令行。试验报告先写入同目录的临时文件，成功后再替换已发布的结果。
- **网页**　[main.tsx](../web/src/main.tsx) 协调页面、按需加载和未保存草稿。每个工作区包含自己的视图和纯计算模块。弹窗使用 [panels.ts](../web/src/app/panels.ts) 中的判别联合。网络请求经 [core/http.ts](../web/src/core/http.ts) 走同源 API，数字、金额和日期使用 [core/format.ts](../web/src/core/format.ts)。[行情图](../web/src/markets/Interactive.tsx)和[模拟表现图](../web/src/charts/Performance.tsx)接收计算好的序列。导航、快捷键和首页共用[页面清单](../web/src/app/views.ts)。离线导出的研究报告不能依赖登录状态或联网。
- **数据**　SQLite 保存私有账本。公开数据、可重建研究缓存和口令校验文件与账本隔离。开发和测试请用空目录，勿把真实对账单、备份、模型、私钥或行情快照放进仓库或构建上下文。
- **迁移**　网页只接收当前结构的可信备份。检查和确认分别核对文件摘要、结构、账本及目标状态。写入在同一事务内完成，恢复后暂停计划和任务。变更数据库时用旧版备份检验可读性，保留命令行到新目录的迁移路径。清理续传文件时须持有同步锁并重查预览版本。
- **界面规范**　复用 [主题变量](../web/src/theme.css) 和 [基础控件](../web/src/ui.tsx)。样式放在对应功能目录，跨页面基础样式按 [style.css](../web/src/style.css) 指定的顺序加载。新增控件需支持键盘操作、可见焦点、浅深色和数据缺失状态。

改动多个页面都会用到的控件时，从最小模块入手。例如，组合与选股共用[标的和日期输入](../web/src/equity/Inputs.tsx)及[选股范围和成交设置](../web/src/equity/RuleSettings.tsx)。标的详情将[同区间曲线](../web/src/screen/ComparisonChart.tsx)和[指标、换仓成本表](../web/src/screen/ComparisonTable.tsx)分开，避免访问表格时混入图表的缩放状态。

新增策略时，信号只能看到成交前已公开的信息。保留历史退市标的、报告实际可用日与公司行动。测试时截短输入重算，检查共同日期的信号和持仓，再比较价格跳空、费用、整手、拒单与现金余额。选参和评估分期保存，重复看过的留出期只作历史证据。

## 验证改动

```sh
./scripts/check core            # 锁文件、Prettier、严格类型、构建、Ruff 与 pytest
./scripts/check                 # 再用本机 Chrome 跑 Playwright
```

没有 Chrome 时，在 `web` 目录安装并选择 Playwright 提供的浏览器。最小化 Linux 环境还需提供图形库和中文字体。

```sh
cd web
npx playwright install chromium webkit
QA_BROWSER_CHANNEL=bundled npm test
QA_BROWSER_ENGINE=webkit npm test
```

提交前在项目根目录运行 `uv run ruff check --fix`、`uv run ruff format` 和 `(cd web && npm run format)`。Python 使用 4 空格、100 列，网页使用双引号、2 空格、110 列。用 `import type` 或行内 `type` 标明类型依赖。Oxlint 禁止显式 `any`，检查 React Hook 的调用和依赖，限制业务页面直接使用 `fetch` 等网络接口。构建遇到运行时循环引用会失败。异步读取视图数据时，使用 [readSequence](../web/src/core/reads.ts) 使旧结果失效，避免覆盖刚更新的草稿。写入操作仍需由服务端校验。

需要大型公开行情库的测试在缺少数据时会跳过。用 `QA_PUBLIC_STUDY`、`QA_CYCLE_STUDY` 指向准备好的研究数据目录后再执行，详见 [使用手册](guide.md#数据位置与验证)。不要把数据库、会话链接、行情文件、真实成交和截图放进提交。报告问题请附版本、复现步骤和可公开的最小测试数据。

## 构建分发包

```sh
./scripts/check core
.venv/bin/python -m scripts.package_web
.venv/bin/python -I scripts/smoke_install.py dist/quantagent-*.whl
```

打包脚本校验前后端版本、入口资源与允许分发的文件，输出 wheel、网页版 ZIP 与 SHA256SUMS。ZIP 内的「开始使用.html」由 [web/setup.html](../web/setup.html) 写入当前版本、图标和 wheel 文件名生成，在断网时也能打开。安装测试在新目录和独立 Python 环境执行，验证访问控制、离线试算、记账和备份。发布时同步更新 Python 包版本、pyproject.toml、npm 元数据和安装文档中的固定版本链接。由维护者在通过检查的提交上推送匹配版本的标签，再由[发布工作流](../.github/workflows/web.yml)上传经过验证的同一批产物。只有版本标签的发布步骤需要仓库写权限。
