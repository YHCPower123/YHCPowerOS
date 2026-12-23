# 计算内核

- `coupled-kernel`：耦合测算内核的 Rust 源码。桌面端的 `coupled_kernel.dll` 由它编译，`coupled-kernel.json` 里的 `sourceIdentity` 就是这份源码的校验值。
- `web-kernel`：把同一份源码编成浏览器能运行的 `web_kernel.wasm`，没有第二份计算代码。

改了 `coupled-kernel` 之后，两边都要重新编译：桌面端按原来的发布流程编 DLL；网页端执行

    rustup target add wasm32-wasip1
    node apps/desktop/load-engine/native/web-kernel/build.mjs

并提交新的 `web_kernel.wasm` 和 `web_kernel.json`。忘记重新编译时，`src/web-model/webKernel.test.ts` 会失败。

浏览器里不能开线程。构建脚本让统计汇总走内核自带的单线程写法，内核自己的测试保证两种写法结果相同。
单项测算的 `session.annual` 仍然要用线程，网页端不调用它。
