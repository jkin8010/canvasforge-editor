<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/api/testing/ · 版本 v0.4.1-alpha · 源文件 由 src 的公开导出类型生成 -->

# 测试工具

> 给宿主与测试用的内存实现与断言辅助。

- 导入路径：`@jkin8010/canvasforge-editor/testing`
- 源码入口：`src/testing/index.ts`
- 导出符号：2 个，来自 1 个模块

本页由 `pnpm docs:api` 从类型声明实时抽取，不作手工编辑。

## 函数（1）

### `defineEngineContractTests`

```ts
function defineEngineContractTests(name: string, factoryOrHarness: EngineFactory | EngineContractTestHarness): void
```

来源：`src/testing/define-engine-contract-tests.ts:38`

## 类型别名（1）

### `EngineContractTestHarness`

```ts
export interface EngineContractTestHarness {
  factory: EngineFactory
  createContainer?: () => HTMLElement
}
```

来源：`src/testing/define-engine-contract-tests.ts:18`
