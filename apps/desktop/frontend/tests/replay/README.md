# 知识回答组件回放（仅测试）

这里挂载生产 `AiConversationWorkspace`、`KnowledgeWorkspace`、原文/图片/图解组件，使用明确标注的确定性合成回答。它不是实时 AI、Windows 原生包、登录入口或权益验收。

## 启动

在 frontend 目录使用现有依赖，提供一张已获准的本机知识图片路径：

```powershell
$env:YHC_KNOWLEDGE_REPLAY_IMAGE = '<已核公开知识图片的本机路径>'
node node_modules/vite/bin/vite.js --config tests/replay/vite.config.ts --configLoader runner
```

打开 `http://127.0.0.1:18158/tests/replay/knowledge-replay.html`。`strictPort` 防止默默改端口，服务只绑定回环。测试缓存默认在本目录 `.vite-cache`，不复制账号、项目或浏览器状态。

## 隔离边界

- 单独的 HTML/Vite 配置，不作为产品构建入口；生产 App 不导入本目录。
- `desktopBridge` 只在此配置中重定向到测试桥。仅提供合成知识快照、已获准图片字节、空待处理导出；其他命令一律报错。
- 没有 API 代理、账号、模型、付款、授权或项目写入接线。`/api/` 和会员路径拒绝访问。真实 `public` 资产无论经直接路径、`/@fs`、编码路径或模块导入都拒绝；只有显式合成图片与占位图解路径可用，不能借沙箱读取完整会员资源。
- 所有文章 ID、引用版本和正文是合成 UI 夹具，不代表发行内容或用户权限。带图场景只借用已获准的公开图片，不能作为该合成文章的真实来源证明。
- 图解弹窗是生产组件；其 iframe 内容为明确标注的合成占位，只验绑定路径与关闭返回，不验完整 3D 渲染、下载或会员鉴权。
- 真实 App 导航另由 `App.projectCoupling.test.ts` 的定向用例验证，仍是进程内集成测试，不是原生业务通过。

场景按钮覆盖两个不同引用、图片及拒绝降级、图解入口、无依据与旧引用版本。最后一项也应在已打开另一篇正文后尝试，旧正文不能冒充新引用。

## 定向回归

```powershell
node node_modules/vitest/vitest.mjs run src/features/knowledge/KnowledgeReplay.test.ts src/features/knowledge/KnowledgeWorkspace.test.ts
node node_modules/vitest/vitest.mjs run tests/replay/knowledge-replay-boundary.test.ts
node node_modules/vitest/vitest.mjs run src/App.projectCoupling.test.ts -t 'routes two deterministic knowledge source cards'
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
```

测试通过只说明所列组件、事件和路由符合预期。有效本地验收登记、同版本 API、正常登录及实时 AI 原生验收仍须独立完成。
