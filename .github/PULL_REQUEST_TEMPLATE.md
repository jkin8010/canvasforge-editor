## 动机

<!-- 为什么需要这个改动；关联 issue 用 "Closes #123" -->

## 改动范围

<!-- 一句话说明改了什么，列出受影响的包入口 -->

## 验证证据

<!-- 贴命令与结果，不要只写"已测试" -->

- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm build`
- [ ] 涉及交互的改动补了 Playwright 或 Playground 用例

## 边界自查

- [ ] 没有让 Core / React / Plugin 访问原生引擎对象
- [ ] 异步结果携带了 source revision，过期结果不写回
- [ ] 外部服务只经 Host Plugin 接入
- [ ] 新增依赖已说明体积与许可影响

## 已知限制

<!-- 没做完的部分、后续跟进项；没有就写"无" -->
