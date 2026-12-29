# 把 QuantAgent 放在自己的电脑上

这是单人网页版，在自己的电脑运行服务，用浏览器操作。安装、下载行情需要联网。账本初始为空，**不需要填写券商密码、验证码或模型密钥**。只生成调仓清单，没有真实下单或转账入口。

从 [GitHub Releases](https://github.com/JustinRaoV/quantAgent/releases/latest) 下载 **QuantAgent-Web.zip**，完整解压后双击 **开始使用.html**。启动页本身可离线打开，复制命令后再到系统终端运行。选择一种方式即可。按需打开用 uv，希望服务常驻用 Docker。两种方式的数据目录独立，切换前先备份。

## 方式一 · Docker

适合想一次安装、之后常驻运行的人。准备启用 Linux 容器的 Docker Desktop，或 Docker Engine 28+ 和 Docker Compose v2。请使用[当前版本](https://docs.docker.com/engine/network/port-publishing/)，避免较早版本在同一局域网内暴露回环端口。

1. 下载 [QuantAgent-Web.zip](https://github.com/JustinRaoV/quantAgent/releases/latest/download/QuantAgent-Web.zip) 并解压。进入能看到 `compose.yaml` 的目录，在此处打开终端。GitHub 自动生成的 Source code 是给开发者的。
2. 依次运行下面两条命令。首次下载基础镜像和 Python 依赖需要等一会儿，不需要在电脑上安装 Python、Node 或 Git。
3. 在这台电脑的浏览器里打开第二条命令输出的链接。**仅最后生成的链接有效，5 分钟内限用一次，请勿转发。**

```sh
docker compose up -d --build --wait
docker compose exec -T app quantagent link
```

平时只需启动 Docker。第一次进入后在右上角「设置与备份 → 通用 → 设置个人口令」，以后访问 [本机工作台](http://127.0.0.1:8765/) 即可解锁。没有设置口令时，在解压目录重新执行第二条命令。忘记口令时，在本机交互式终端运行 `docker compose exec app quantagent password`。

- **停止或恢复**　使用 `docker compose stop` 和 `docker compose start`。服务停止期间不会执行监控任务。
- **端口占用**　在同级 `.env` 文件写入 `QA_PORT=18765`，再次执行安装命令。不要把端口改成对公网或局域网开放。
- **检查运行状态**　使用 `docker compose ps` 和 `docker compose logs --tail 30 app`。看不到容器时，请检查当前目录和 Docker 是否已启动。
- **更新**　先从网页下载完整备份。解压新版本，在新目录执行同样两条命令。默认项目名 `quantagent`、数据卷 `quantagent_book`，旧数据会继续使用。自定义过 `.env` 或项目名时保留相同设置。不要运行带 `-v` 的 down 或移除数据卷。保留解压目录方便管理，无需保留源码。

## 方式二 · uv

适合按需启动或已有本机源码版账本的人。安装 [uv](https://docs.astral.sh/uv/getting-started/installation/) 后，复制以下整行到终端。uv 负责准备兼容的 Python、依赖和打包好的界面。

```sh
uvx --python 3.12 --from https://github.com/JustinRaoV/quantAgent/releases/download/v4.3.2/quantagent-4.3.2-py3-none-any.whl quantagent
```

浏览器自动打开。保持终端运行，按 Control+C 停止，再次执行同一行即可启动。需要手动取得链接时在行末加 ` --print-url`。也可以在本机把上面命令中的网址替换为下载的 wheel 文件路径。忘记口令时，末尾加 ` password` 重新设置。个人账本与源码版使用同一默认位置。

## 从第一天开始

1. **试分本金**　在「行情与估值」点「调整配置」，修改示例本金、权重和调仓频率。511010 是人民币国债 ETF。点「对比调仓方式」可比较每月、每季度和买入持有。真实行情不足时会标明合成练习。
2. **筛选与对比**　可只同步沪深 ETF 或沪深北股票。点「纳指 100」等分类，勾选同类标的，再点「横向对比」。在「指标」核对预算、整手余款、费率和折溢价日期。行情空缺时用页面上的联网按钮补齐。
3. **试跑回测**　用「＋」把入选标的带到待回测列表，再点「回测」。也可从首页将示例「带入策略工作台」。核对本金、起止日期和费用，按提示获取公开行情。查看回撤、首次成交、余款和交易明细，再决定是否保存。研究回测不会写入账户。
4. **记账与调仓**　「账户持仓」里填账户别名，期初现金不含证券市值。已有证券使用「记录期初持仓」，或按模板预览导入 CSV。在「月度调仓」新建计划，或从按月定期再平衡的 ETF 策略生成草稿。绑定账户，核对现金、持仓和单笔费用，点「更新本计划行情」，检查试算后再启用月度清单。
5. **日常打开**　在「设置与备份 → 通用」选择首页，如「普通 · 我的资产」。服务启动后，可把首页加入书签，或通过支持安装网页应用的浏览器菜单添加到桌面。请收藏不含 `#` 的首页。个人口令只用于页面访问，无法替代设备加密和备份。

需要研究更早的经济周期时，在专业模式打开「资产配置 → 长周期研究」，根据页面提示分步准备数据。沪深回测历史库首次下载约 1 GB，需约 5 GB 临时空间。只体验示例、对比四只 ETF 或管理持仓可跳过这一步。筛选库、全市场回测库和历史财报分开下载。可在「设置与备份 → 存储空间」查看各项占用。工作台不下载模型。

## 迁移、恢复和校验

### 用网页从空账本开始

1. 在原工作台「设置与备份 → 备份与迁移」下载完整的 SQLite 备份，确认文件已经保存。文件含个人数据且未单独加密，不要上传到仓库或发送给他人。行情、研究数据包和登录口令需要另外准备。
2. 在新工作台打开「账户持仓 → 备份与迁移」，只选择自己信任的备份。网页支持与当前数据库结构兼容、最大 64 MB 的文件。先核对预览中的账户数、有效流水和最后日期，确认后才写入。已有记录或设置时不会覆盖或合并。
3. 恢复后核对资金、持仓和历史记录。月度计划和后台任务已暂停，未完成的运行会取消。请先停用旧工作台上的任务，再按需在新工作台启用。按需重新获取行情。原账本不会改变。

### 在终端恢复到新目录

适用于文件超过 64 MB、需要独立目录或迁移兼容旧版备份的情况。**终端恢复保留原有任务开关**，新服务启动后启用的任务可以运行。迁移前可在原工作台暂停这些任务再下载备份。

Docker 用户将备份另存为 `backup.sqlite3`，在已启动的部署目录执行下列命令，将其校验并恢复到从未使用过的新目录。原账本会保留。Windows 请在命令提示符（cmd）运行，避免 PowerShell 以文本方式读取二进制备份。

```sh
docker compose exec -T app quantagent restore - --to /data/restored < backup.sqlite3
```

成功后在同一目录的 `.env` 中加入 `QA_BOOK=restored`，重新运行安装的两条命令，打开新账本核对。切回默认账本时移除这行并重新启动。使用自己的其他恢复目录名时，两处名字需一致。浏览器下载的备份应保存在受保护的位置。

uv 用户在启动命令末尾加 ` restore backup.sqlite3 --to 新目录`。下次启动前将环境变量 `QUANTAGENT_HOME` 设为这个新目录的绝对路径。恢复不会覆盖已有目录。

每次发布附带 [SHA256SUMS](https://github.com/JustinRaoV/quantAgent/releases/latest/download/SHA256SUMS)。核对下载文件时可用 macOS 的 `shasum -a 256 QuantAgent-Web.zip`、Linux 的 `sha256sum QuantAgent-Web.zip` 或 Windows PowerShell 的 `Get-FileHash .\QuantAgent-Web.zip`。请与同一版本的清单对照。

[使用手册](https://github.com/JustinRaoV/quantAgent/blob/main/docs/guide.md) · [二次开发](https://github.com/JustinRaoV/quantAgent/blob/main/docs/development.md)
