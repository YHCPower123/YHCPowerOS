# 第三方组件和数据

以下内容归各自权利人所有，按各自的许可使用。完整清单和版本见 `pnpm-lock.yaml`、`apps/desktop/src-tauri/Cargo.lock` 和 `services/platform-api/pyproject.toml`，许可原文随各组件提供。

## 直接放在仓库里的内容

| 内容 | 位置 | 许可 |
| --- | --- | --- |
| three.js | `apps/desktop/frontend/public/visual-v62/vendor` | MIT，原文见该目录的 `LICENSE` |
| meshoptimizer 解码器，Copyright (C) 2016-2026 Arseny Kapoulkine，JavaScript 版由 Jasper St. Pierre 编写 | `visual-v62/vendor/libs/meshopt-decoder.js`、`packages/ui-components/src/model3d/meshoptDecoder.js` | MIT |
| 省、市、区县的名称和代码：@vant/area-data 2.2.0；省和市的中心点与范围：由 cn-atlas 0.1.2 算出 | `packages/ui-components/src/map/regions.json`，经整理，不含任何边界线 | MIT |
| 区县的大致范围：由 echarts-china-counties-js 1.0.2 算出 | `packages/ui-components/src/map/counties.json`，只有每个区县的外框，不含任何边界线 | MIT |
| GeoNames 地名坐标，<https://www.geonames.org/> | `apps/desktop/shared/government-seat-coordinates.v1.json`，经挑选和整理 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

meshoptimizer 的许可原文：

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## 使用时联网读取的内容

- **天地图**：大屏和项目设置里的底图来自国家地理信息公共服务平台“天地图”，由网站所有者用自己申请的密钥读取。底图原样显示，并在旁边标明审图号。底图不在仓库里，也不随本项目授权。

## 安装时下载的组件

- **部署网站时**：`deploy/site/install.sh` 从 Docker 仓库下载 PostgreSQL（PostgreSQL License）和 Caddy（Apache-2.0），没有修改。
- **JavaScript**：主要是 MIT、ISC、Apache-2.0、BSD；地图组件 maplibre-gl 是 BSD-3-Clause；lightningcss 是 MPL-2.0；jszip 可选 MIT 或 GPL-3.0，本项目选用 MIT。
- **Rust**：主要是 MIT、Apache-2.0、BSD、ISC、Zlib、Unicode-3.0；cssparser、cssparser-macros、dtoa-short、option-ext、selectors 是 MPL-2.0；webpki-root-certs 是 CDLA-Permissive-2.0。
- **Python**：主要是 MIT、BSD、Apache-2.0；certifi 是 MPL-2.0；typing_extensions 是 PSF-2.0；Pillow 是 MIT-CMU。
