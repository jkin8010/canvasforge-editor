<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/guide/testing/ · 版本 v0.4.2-alpha · 源文件 docs/guide/testing.md -->

# 测试

这一页讲怎么验证自己的集成，而不是这个仓库内部怎么测。

## 引擎合同测试

```ts
import { defineEngineContractTests } from '@jkin8010/canvasforge-editor/testing'

defineEngineContractTests('my-engine', () => myEngineFactory)
```

或用 harness 提供自定义容器：

```ts
defineEngineContractTests('my-engine', {
  factory: myEngineFactory,
  createContainer: () => {
    const el = document.createElement('div')
    el.style.width = '800px'
    el.style.height = '600px'
    document.body.appendChild(el)
    return el
  },
})
```

`defineEngineContractTests` 内部是 `describe`/`it`，所以直接放进 vitest 文件即可运行。它覆盖的是所有引擎都应满足的行为：挂载卸载、文档下发的顺序、补丁增量、可选能力的声明一致性。

> [!TIP]
> jsdom 里容器默认是 `0x0`。不给显式尺寸，引擎量到 0 会提前返回，测试会以"什么都没发生"的方式通过——比失败更危险。

## 夹具

- `createEmptyDocument({ id, name, width, height, background })` 是干净的起点；`createImageDocument(input)` 直接给一张图占位。
- 需要"已有图层"的文档时，用补丁工厂（`createRenameLayerPatches` 等）从空文档构建，而不是手写 JSON——手写会随 schema 漂移。
- 需要确定性时间戳时传 `now` 给 `createEmptyDocument`。

## 校验函数当断言用

```ts
import { validateLayerTree, validateSelectionDefinition } from '@jkin8010/canvasforge-editor/core'

expect(validateLayerTree(next)).toBe(true)
```

任何"我构造了文档"的测试，都该顺手加一句 `validateLayerTree`。它拦下的往往是 `childIds` 与 `parentId` 不对称这种肉眼看不见的错误。

## 处理器测试

`RustWasmImageProcessor` 的 `failureInjection` 选项是给测试用的：注入失败以验证错误分类与降级路径，而不必真的弄坏 WASM。

```ts
const processor = new RustWasmImageProcessor(backend, {
  failureInjection: { /* 见 API 参考 */ },
})
```

处理器行为依赖真实 WASM 时，测试要么跑浏览器（Playwright），要么跳过——在 jsdom 里"假装有 WASM"只会测出一个假实现。

## E2E 与 Playground 开关

Playground 的 URL 开关就是为端到端测试准备的：

| 开关 | 效果 |
| --- | --- |
| `?runtime=wasm` | 启用 Rust/WASM 处理器 |
| `?ai=off` | 不注册 AI 抠图 Mock Provider |
| `?object-provider=none` | 不注册对象选择 Provider |
| `?object-test=1` | 打开对象选择测试通道 |
| `?locale=zh-CN` | 指定界面语言 |

```bash
pnpm test        # vitest（jsdom 环境）
pnpm test:e2e    # playwright，跑 playground
```

## 提交前

```bash
pnpm publiccheck   # 公开边界：内部品牌词、绝对家目录路径、密钥形态，fail closed
pnpm typecheck
pnpm test
pnpm build
```

`publiccheck` 扫的是 `git ls-files`。新增文档、测试夹具、截图里的文字都在扫描范围内——`scripts/publiccheck.config.json` 里的 `denyPatterns` 会命中绝对路径与密钥形态字符串，写示例时用占位符。
