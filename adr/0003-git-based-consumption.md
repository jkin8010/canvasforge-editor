<!-- canvasforge-docs: 页面 https://jkin8010.github.io/canvasforge-editor/adr/0003-git-based-consumption/ · 版本 v0.4.2-alpha · 源文件 docs/adr/0003-git-based-consumption.md -->

# ADR 0003：通过 Git 消费 Package

- 状态：Accepted
- 日期：2026-07-14

## 背景

项目由小型团队维护，初期只需要可复现的安装方式，不需要 Private NPM Registry 的运维成本。

## 决策

将 CanvasForge Editor 作为独立 Git Repository 与单一 `@jkin8010/canvasforge-editor` Package 维护。Consumer 固定 Git Tag 或 Commit。Local Path Link 只作为开发 Override。

## 影响

Tag 与 Commit 在没有 Registry Infrastructure 的情况下提供可复现集成。Repository Build 必须支持作为 Git Dependency 安装。多 Package 发布推迟到确实需要独立 Release Cycle 时再评估。
