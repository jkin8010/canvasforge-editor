<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/information-architecture/document/ · 版本 v0.4.1-alpha · 源文件 docs/02-information-architecture/document.md -->

# Document 信息架构

- 状态：待研究
- 最后验证：2026-07-15
- 事实来源：当前 Canonical Model 与待开展的用户任务研究

## 当前用户可见结构

当前实现近似：

```text
Document
└── Canvas
    └── Layer Tree
        ├── Image / Text / Shape
        └── Group / Background
```

Selection 是 Session State，不是 Document Child；Asset 与 Patch 当前主要属于技术模型。

## 待确定的产品模型

- 是否需要 Page、Artboard、Frame、Variant 或 Timeline？
- Mask、Selection、Reference、Generated Result 如何被用户理解？
- Intent 与 Conversation 是 Document 内容、Task 记录还是独立上下文？
- 用户保存的是最终画面、可编辑过程还是可重放意图？

## 与技术模型的区别

本页描述用户心智模型。序列化 Schema、Layer Type、Asset Source 与 Migration 参见 [Canonical Document Model](../04-editor-architecture/document-model.md)。两者应互相映射，但不要求层级完全相同。
