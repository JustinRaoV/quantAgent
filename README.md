# QuantAgent

**在自己的电脑上看行情、研究策略、管理投资组合。** QuantAgent 面向个人投资者，提供 Mac 桌面应用和本地浏览器界面。无需注册账号、配置模型密钥或连接证券账户，即可使用筛选、模拟和记账功能。研究助理按需启用。

[使用手册](docs/guide.md) · [二次开发](docs/development.md) · [资产配置实验](docs/asset-allocation.md) · [长周期研究](docs/long-history.md) · [MIT 许可](LICENSE)

![Mac 版行情工作区，左侧为自选与筛选列表，右侧显示价格、净值、均线和成交量。截图使用开发环境的合成数据。](docs/assets/quotes.png)

*上图来自 Mac 开发预览。合成数据只供演示交互和检验程序。*

## 从源码开始

准备 [Git](https://git-scm.com/downloads)、[uv](https://docs.astral.sh/uv/getting-started/installation/) 和 [Node.js](https://nodejs.org/) 22.12 或更新版本（含 npm）。首次安装依赖需要联网。uv 会准备 Python 环境。

```sh
git clone https://github.com/JustinRaoV/quantAgent.git
cd quantAgent
```

| 想做什么 | 在项目根目录运行 |
| --- | --- |
| 在 Mac 上日常使用 | `./start --mac` |
| 在本机浏览器打开 | `./start` |
| 用合成行情试用，无需下载市场数据 | `./dev --sample` |
| 在 Mac 独立窗口里试用 | `./dev --sample --mac` |
| 从临时空账本做开发测试 | `./dev` |

Mac 版需要 macOS 14 或以上和 Xcode 命令行工具，缺少时运行 `xcode-select --install`。首次构建后直接双击项目目录里的 `QuantAgent.app`。应用在本机签名并引用当前源码目录，移动项目后需重新构建。浏览器入口面向 macOS 和 Linux，保持终端运行，用 Control+C 退出。

**先试用再记账。** `./dev` 每次新建临时目录，用随机端口运行。正常退出后清空临时账本。加上 `--sample` 会生成合成行情，禁用外部行情请求。开发预览请勿录入真实资产。日常使用的 `./start` 和 Mac 应用共用本机私有目录。

### 已经使用过旧版

从需要 Docker、MySQL 和 Go 网关的旧版升级时，推荐将本版克隆到新目录。请先保留原配置和数据卷，新版不会导入旧服务的数据，也不需要旧版的密钥。原目录可能仍有未提交的文件，请避免直接清理它。

如果已经在使用本地 SQLite 版，先在原版本[备份账本](docs/guide.md#数据位置与验证)并退出。不同克隆的 `./start` 默认共用同一份账本。试改代码时使用 `./dev`，如需长期分开使用，给 `./start` 指定不同的 `QUANTAGENT_HOME` 私有目录。

## 第一次使用

1. **看行情。** 在「建立本机行情库」选择联网同步全市场，或只查找一只 ETF。沪深场内 ETF、沪深北股票的名单与报价按来源更新。历史日线、财报和估值可在数据中心单独补齐。
2. **选标的。** 在筛选表限定跟踪指数，按费率、成交额和折溢价缩小范围。选中标的后比较同一交易区间的收益、回撤和净值。留意报价日、净值日及缺失数据。
3. **试策略。** 把标的加入待回测列表，选择 ETF 规则或股票与 ETF 混合回测。检查初始资金、调仓频率、交易成本和基准。运行后打开「首次建仓」或调仓明细，核对目标权重、实际成交和现金余额。
4. **管组合。** 保存策略，分配各子策略的资金比例，再查看合并回撤和交易记录。需要记录真实资产时另建本地账户，按机构对账单录入或导入。首次创建的月度计划默认暂停。

普通模式集中展示组合、金额和风险。专业模式支持筛选表自定义、因子研究、历史公告日期、样本外检验和策略编辑。两种模式属于同一份账本。Mac 上可用 ⌥⌘F 搜索，⌘ 点标的打开新标签页，在图表旁打开独立快照。⌘O 导入或导出策略参数，⌘S 保存到本机。

## 改一条策略

```sh
uv sync --locked
.venv/bin/python -m examples.first_strategy --output "$HOME/my-strategy.json"
./dev --sample
```

打开「策略工作台 → ETF 规则」，点击文件夹，选择生成的 JSON。核对参数并载入草稿后，手动运行回测。修改 [Python 示例](examples/first_strategy.py) 中的权重或频率即可重复实验。示例只写新文件，重跑请换一个输出文件名。

[开发指南](docs/development.md)介绍图表指标、策略文件、数据源、原生窗口和测试入口。核心由 Python、SQLite、React 和 TypeScript 组成。Mac 使用 Swift / AppKit 实现窗口、工具栏、列表和独立图表，WebKit 承载共享编辑器和研究视图。

## 数据与交易边界

- 新装为空账本。macOS 默认保存在 `~/Library/Application Support/QuantAgent`，Linux 默认在 `$XDG_DATA_HOME/quantagent` 或 `~/.local/share/quantagent`。请定期[备份和验证](docs/guide.md#数据位置与验证)，不要分享启动链接、凭据、数据库、对账单或真实持仓截图。
- 研究结果依赖本地数据版本。数据源可能延迟、修订或不可用。历史样本、合成样本和指数代理均有局限。四资产示例中的 [511010](https://www.sse.com.cn/disclosure/fund/announcement/c/new/2025-03-21/511010_20250321_5LLX.pdf) 跟踪中国国债，与美债敞口不同。
- 工作台生成模拟结果和月度核对清单。登录在机构官方渠道完成。程序不收集金融账户密码或验证码，**不会下单、撤单或划转资金**。本项目不提供个性化投资建议。

## 许可

项目自有代码和随附文档采用 [MIT 许可](LICENSE)。允许修改、再分发和商业使用，请保留版权与许可声明。第三方依赖、字体、模型、行情及资料适用各自的许可和使用条款。仓库不分发个人账本、机构凭据、行情数据库或模型权重。
