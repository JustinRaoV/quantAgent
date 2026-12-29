# QuantAgent

个人投资者的本地 Web 工作台。挑选 ETF 和股票，把候选标的带入策略回测，按月复核真实账户中的资金分配。数据放在自己的电脑上，不下载大模型，日常记账和四类资产回测无需全市场历史库。

**[下载网页版](https://github.com/JustinRaoV/quantAgent/releases/latest/download/QuantAgent-Web.zip)** · [安装与升级](docs/install.md) · [使用手册](docs/guide.md) · [二次开发](docs/development.md) · [MIT 许可](LICENSE)

![空白工作台，可选择下载范围或用四只 ETF 试分配本金](docs/assets/start.png)

## 开始使用

下载上方 ZIP，完整解压后双击 **开始使用.html**。它会按当前电脑和解压路径生成启动命令。选一种方式即可。已有账本请沿用原来的方式，升级前先在「设置与备份」下载完整备份。

| 使用习惯 | 运行方式 | 关掉终端后 |
| --- | --- | --- |
| 按需打开 | 安装 uv，运行打包好的网页 | 服务停止后月度检查暂停 |
| 定期检查 | 启动 Docker，用 Compose 运行 | 容器运行且电脑唤醒时可继续检查 |

### 有 Docker

也可直接在解压后包含 `compose.yaml` 的目录打开终端，依次执行

```sh
docker compose up -d --build --wait
docker compose exec -T app quantagent link
```

打开终端显示的一次性链接，5 分钟内有效。首次登录后可在「设置与备份」设个人口令，之后从 [本机首页](http://127.0.0.1:8765/) 解锁。支持安装网页应用的浏览器可直接添加到桌面。使用 Docker Desktop 或 Docker Engine 28+ 和 Compose v2，默认只向本机开放端口。安装无需 Python、Node、Git 或源码。

### 有 uv

[安装 uv](https://docs.astral.sh/uv/getting-started/installation/) 后，一条命令打开浏览器。运行期间保留终端，用 Control+C 停止。

```sh
uvx --python 3.12 --from https://github.com/JustinRaoV/quantAgent/releases/download/v4.3.2/quantagent-4.3.2-py3-none-any.whl quantagent
```

uv 和源码版默认共用同一份本机 SQLite 账本，Docker 版使用独立持久卷。备份可在「设置与备份 → 备份与迁移」预览，确认后恢复到空账本。切换安装方式时按[迁移说明](docs/install.md#迁移恢复和校验)操作。相同安装方式升级请关闭旧服务。更早的 MySQL 版不能直接读取，请保留原数据及配置。

## 完成第一次研究

| 目标 | 在工作台中的操作 |
| --- | --- |
| 先试分本金 | 在「行情与估值」调整本金、比例和调仓周期。默认用 10 万元试分四份，511010 是人民币国债 ETF。金额不写入账本。 |
| 选出候选标的 | 先同步沪深 ETF 或沪深北股票，按指数、行业、费率或成交额筛选，按需补齐历史和估值。 |
| 同类对比 | 勾选 2–6 只，比较共同区间走势、折溢价、整手余款和费用。用「＋」把入选标的加入待回测列表。 |
| 验证组合 | 按「回测」核对数据覆盖、成本、回撤和首次建仓。保存规则后可在「策略组合」分配本金，分别查看策略贡献。 |
| 记账与调仓 | 登记现金和已有持仓，或预览导入 CSV。月度固定权重回测可生成暂停的调仓草稿，绑定账户、核对实际余额和报价后复核。 |

![行情阅读与横向比较。界面展示开发预览的合成行情](docs/assets/quotes.png)

普通模式只读查看资产、收益、风险和本月状态，金额默认隐藏。专业模式开放筛选、回测、因子研究、计划和账本编辑。两者共用数据，无独立用户权限。[配置实验](docs/asset-allocation.md)和[长周期对照](docs/long-history.md)解释数据来源和研究限制。新装不含历史行情库，需在工作台按需获取。

## 从源码开发

使用 [uv](https://docs.astral.sh/uv/) 与 Node.js 22.12+，推荐 Node 24。以下命令在 macOS 或 Linux 终端运行。

```sh
git clone https://github.com/JustinRaoV/quantAgent.git
cd quantAgent
./dev --sample
```

开发预览创建临时账本，使用合成行情，禁止外部行情请求。要用真实公开数据做开发测试，可运行 `./dev`。日常启动用 `./start`。也可以在克隆目录运行上方 Docker 命令从源码构建。

- [扩展图表指标](docs/development.md#改第一个图表指标)和[编写可导入的 Python 策略](docs/development.md#用-python-生成可交换的策略)
- [模块边界、测试与打包](docs/development.md#源码地图) · [提交前检查](docs/development.md#验证改动)

## 数据与交易边界

- 账户登录留在机构官方渠道。工作台不接收金融账户密码或验证码，**不会下单、撤单或划转资金**。后台任务需要本机服务持续运行。
- 不要公开部署个人账本，或分享登录链接、真实持仓截图和未加密备份。请定期[备份与验证](docs/guide.md#数据位置与验证)。
- 研究结果依赖本地数据版本。数据源可能延迟、修订或不可用。历史样本、合成样本和指数代理均有局限。四资产示例中的 [511010](https://www.sse.com.cn/disclosure/fund/announcement/c/new/2025-03-21/511010_20250321_5LLX.pdf) 跟踪中国国债，与美债敞口不同。

## 许可

项目自有代码和随附文档采用 [MIT 许可](LICENSE)。允许修改、再分发和商业使用，请保留版权与许可声明。第三方依赖、字体、模型、行情及资料适用各自的许可和使用条款。仓库不分发个人账本、机构凭据、行情数据库或模型权重。
