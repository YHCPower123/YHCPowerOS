# 源和储 YHCPowerOS

光伏、风电、储能、充电一体的新能源项目测算系统：录入项目，匹配气象和电价，算出发电量、储能收益和投资回报，再生成方案。包含桌面端、网页端、微信小程序、总后台和服务端，测算核心也在这里。

**当前版本：0.2.78**，各版本改了什么见[更新记录](更新记录.md)。

**为什么开源：** 降低能耗、减少碳排放，不该只靠一家做。开源让更多人参与进来，商业授权的收入用来长期维护和迭代。

## 装到自己的服务器

准备一台 Linux 服务器和一个域名，运行：

```bash
git clone --depth 1 --single-branch https://gitee.com/yhcpower/YHCPowerOS.git   # 中国大陆以外用 https://github.com/YHCPower123/YHCPowerOS.git
cd YHCPowerOS
sudo bash deploy/site/install.sh www.example.com   # 换成您的域名
```

装好以后，名称、LOGO、微信、短信、收款、AI 都在总后台的网页上设置，桌面安装包和微信小程序也在总后台生成，新版本在总后台更新。

**[使用说明](docs/guide/README.md)**：[部署网站](docs/guide/1-部署网站.md) · [总后台设置](docs/guide/2-总后台设置.md) · [生成桌面安装包](docs/guide/3-生成桌面安装包.md) · [生成微信小程序](docs/guide/4-生成微信小程序.md) · [更新、备份和常见问题](docs/guide/5-更新、备份和常见问题.md)

只想使用，不想自己部署，请到 <https://yhcpower.com/download> 下载官方版。

## 为什么做源和储

我是一名新能源从业者，主导投资过大型光伏和风电站、工商业光伏、储能电站和充电场站。从 PVsyst 开始，各家的光伏、储能测算软件和能碳管理平台，我大多用过。

它们各有所长，但在日常业务和售前阶段，我需要的是响应快、结果相对准确，而且不需要深厚技术功底也能上手的工具。大部分软件很难同时做到。

于是我组织团队自己开发。后来遇上 2025 年“531”新能源政策变动，之前的测算逻辑不再适用于后续项目。我决定重新开始，一个人借助 AI 开发，累计消耗 800 多亿 Token，才有了现在的版本。简单算过账，算力花费约 10 万元，如果请团队开发，人员费用大约要 100-200 万元。

今天把它开源，是希望更多人一起使用和改进，为新能源事业持续出力，也为降碳贡献一份力量。

—— YHCPower

## 使用许可

| 您的情况 | 需要做什么 |
| --- | --- |
| 自己使用、学习、研究 | 免费，直接用 |
| 用于商业，愿意公开修改后的源码 | 免费，遵守 [AGPL-3.0](LICENSE) |
| 用于商业，不想公开修改 | 需要商业授权，请联系我们 |

AGPL-3.0 的要点：可以使用、修改和商用；把修改后的版本发给别人，或者放在网上给别人用，就要向这些使用者提供完整源码，并保留原来的版权和许可说明。以 [LICENSE](LICENSE) 原文为准。

仓库里带有“源和储”的商标和 LOGO。自己部署以后，在总后台「系统管理 → 品牌设置」换成自己的名称和 LOGO 即可，见 [TRADEMARK.md](TRADEMARK.md)。

## 联系我们

商业授权、合作和其他问题，请加微信：**YHCPower**

<img src="docs/wechat-contact.png" alt="微信二维码，微信号 YHCPower" width="240">

二维码失效时，请直接搜索微信号 YHCPower。

## 仓库里有什么，没有什么

有：全部程序代码，包括测算引擎、数据库结构、接口约定和测试。

没有，需要自己准备：

- **基础数据**：电价、气象、分时时段、产品库等。官方版本由源和储服务器提供。自己部署时，可以在总后台下载一个省的示例数据，用授权码下载更多数据，也可以按[数据采集规则](docs/data-collection/README.md)自己采集。
- **经验数值**：城市光伏资源的上调比例在这里都是 0，风电、光伏的参考小时数也没有附带。请按自己的项目经验设置。
- **知识库文章、会员内容、3D 产品模型和效果图**：没有对应文件时，相关页面会缺少内容。
- **Windows 桌面版安装包**：不用自己编译，在总后台生成，见[说明](docs/guide/3-生成桌面安装包.md)。通用程序由 GitHub 自动制作（`.github/workflows/publish-desktop.yml`），不带基础数据。
- **微信小程序**：不用改源码，在总后台放入自己的网址和 AppID 再上传，见[说明](docs/guide/4-生成微信小程序.md)。

测算结果供参考，投资决策请自行核实。

## 目录

| 目录 | 内容 |
| --- | --- |
| `apps/desktop/frontend` | 桌面端和网页端界面（Vue） |
| `apps/desktop/src-tauri` | 桌面端程序（Rust、Tauri） |
| `apps/desktop/load-engine` | 测算引擎（Python、Rust、WebAssembly） |
| `apps/admin-web` | 总后台（Vue） |
| `apps/mini-program` | 微信小程序 |
| `apps/energy-simulator` | 能源设备模拟器 |
| `services/platform-api` | 服务端（FastAPI、PostgreSQL） |
| `packages`、`contracts` | 共用组件、数据格式约定 |
| `database` | 数据库结构 |
| `deploy/site` | 安装、更新、恢复和网关配置 |
| `docs` | 使用说明、数据采集规则 |

## 开发

需要 Node.js 22 以上、pnpm 11.18、Python 3.12 以上；桌面端程序另需 Rust 1.88 以上。

```bash
git clone --single-branch https://github.com/YHCPower123/YHCPowerOS.git   # 其他分支是自动发布的网站程序，开发用不到
cd YHCPowerOS
pnpm install

# 网页界面：类型检查和构建
pnpm --filter @yhcpower/desktop-frontend typecheck
pnpm --filter @yhcpower/desktop-frontend build
pnpm --filter @yhcpower/admin-web typecheck
pnpm --filter @yhcpower/admin-web build

# 接口约定测试
pnpm run test:contract

# 服务端
cd services/platform-api
pip install -e ".[test]"
python -m pytest tests
```

说明：

- 一个依赖（SheetJS）从 `cdn.sheetjs.com` 下载，安装时要能访问这个网址。
- 部分测试需要数据库、Windows 或上面没有收录的文件，在普通电脑上会失败。提交修改时，请对比修改前后的结果。
- 改动 `apps/desktop/frontend/public/visual-v62` 或 `packages/ui-components/src/model3d` 之后，运行 `node scripts/models3d/sync.mjs`。
- 代码里的默认服务地址是官方的 `yhcpower.com`。自己部署时请换成自己的地址，不要让自己的用户连到官方服务器。

## 参与

欢迎提问题和修改建议，先看 [CONTRIBUTING.md](CONTRIBUTING.md)。安全问题请不要公开发布，见 [SECURITY.md](SECURITY.md)。

第三方组件和数据的许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

Copyright (C) 2025-2026 YHCPower
