# 用 QuantAgent 做二次开发

[项目首页](../README.md) · [使用手册](guide.md) · [最小策略示例](../examples/first_strategy.py)

从新的克隆目录运行 `./dev --sample`，即可使用隔离的本地服务。要改 Swift 窗口就运行 `./dev --sample --mac`。两个入口都会读取锁文件、构建当前源码、创建新的临时数据目录并禁用模型。普通预览使用浏览器，Mac 预览使用单独的应用标识和非持久化 WebKit 存储。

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

重新运行 `./dev --sample`，点看盘图下的「不叠加指标」，选「10 日收盘中位数」。把时间范围缩到几个交易日，图例、悬浮读数、CSV 和 Mac 独立图表会共用同一组数值。删除这个对象即可移除指标，旧窗口的未知选项会回退到默认值。

- 用唯一、稳定的 `id` 标识菜单项。每条曲线的 `window` 是正整数。回调接收截至当天的未复权收盘价，顺序从早到晚。返回与股价同单位的有限数值，无法计算时返回 `null`。
- [窗口计算](../web/src/markets/overlay.ts) 使用完整历史预热。窗口内价格无效或跨已知份额折算时留空。放大图表不会裁掉计算需要的早期观测。屏幕上的指标只用于显示。
- 运行 `cd web && npm test -- indicators.spec.ts` 检查预热、缺值、缩放、折算和导出。

## 用 Python 生成可交换的策略

```sh
uv sync --locked
.venv/bin/python -m examples.first_strategy --output "$HOME/example.study.json"
./dev --sample
```

在「策略工作台 → ETF 规则」按文件夹按钮，选「打开文件…」，核对参数后载入新草稿，手动运行回测。Mac 上可用 ⌘O。此操作不会联动月度计划。下面是开发预览的原生窗口，用的是合成行情。

![开发预览中导入 Python 示例后，在深色模式下运行月度四资产回测](assets/backtest.png)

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
| 窗口、菜单和边栏 | [App.swift](../macos/App.swift) · [Workspace.swift](../macos/Workspace.swift) · [原生图表](../macos/ChartView.swift) | [消息桥](../web/src/desktop.ts)和 [Smoke.swift](../macos/Smoke.swift) |
| 行情与横向比较 | [市场同步](../quantagent/screen_sync.py) · [时序](../quantagent/screen_series.py) · [筛选界面](../web/src/screen) | [筛选测试](../tests/test_screener.py)，核对报价、净值和读取时间 |
| ETF 策略 | [规则](../quantagent/studies.py) · [模拟](../quantagent/backtest.py) · [编辑器](../web/src/lab) | [回测测试](../tests/test_backtest.py)，还要更新预热和策略复核 |
| 股票、因子、混合组合 | [因子定义](../quantagent/equity/factors.json) · [时点数据](../quantagent/equity/asof.py) · [模拟](../quantagent/equity/simulation.py) · [工作区](../web/src/equity) | 上市及退市区间、公告版本、停牌与成交限制 |
| 资产配置与长周期 | [研究模块](../quantagent/allocation) · [界面](../web/src/allocation) | [短周期复算](asset-allocation.md)和[长周期复算](long-history.md) |
| 账本与月度清单 | [流水](../quantagent/ledger.py) · [计划](../quantagent/strategy.py) · [计算](../quantagent/rebalance.py) | [资金与调仓测试](../tests/test_monthly.py) |
| 研究助理 | [研究工具](../quantagent/research.py) · [执行](../quantagent/agent.py) · [调度](../quantagent/worker.py) | [工具测试](../tests/test_agent.py)，模型可完全关闭 |

[本机 HTTP 服务](../quantagent/api.py)只监听回环地址，界面和 API 同源。Mac [启动器](../macos/Server.swift)用进程管道取得短期会话，AppKit 和浏览器共用金融计算逻辑。原生图表只接收打开时的展示序列。无需给策略或指标增加任意脚本执行接口。

新增策略时，信号只能看到成交前已公开的信息。保留历史退市标的、报告实际可用日与公司行动。测试时截短输入重算，检查共同日期的信号和持仓，再比较价格跳空、费用、整手、拒单与现金余额。选参和评估分期保存，重复看过的留出期只作历史证据。

## 验证改动

```sh
uv sync --locked
(cd web && npm ci && npm run build)
.venv/bin/ruff check quantagent tests scripts examples
.venv/bin/python -m pytest
(cd web && npm test)
```

默认浏览器测试使用 Chrome。没有 Chrome 时，可在 `web` 中执行 `npx playwright install chromium`，然后运行 `QA_BROWSER_CHANNEL=chromium npm test`。最小化安装的 Linux 环境可能缺少图形库，开发机允许安装系统软件包时可用 `npx playwright install --with-deps chromium` 一并准备。验证 WebKit 时，在同一目录执行 `npx playwright install webkit` 和 `QA_BROWSER_ENGINE=webkit npm test`。Mac 原生测试从项目根目录运行 `./macos/build --test`，在独立账本中验证窗口、分栏、图表、导航、文件处理、回测与保存。原生文件选择器使用临时路径进行自动测试。

需要大型公开行情库的测试在缺少数据时会跳过。用 `QA_PUBLIC_STUDY`、`QA_CYCLE_STUDY` 指向准备好的研究数据目录后再执行，详见 [使用手册](guide.md#数据位置与验证)。不要把数据库、会话链接、行情文件、真实成交和截图放进提交。报告问题请附版本、复现步骤和可公开的最小测试数据。
