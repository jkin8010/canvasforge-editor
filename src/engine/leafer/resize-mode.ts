/**
 * Leafer 具体实现侧的 resize 模式别名。
 *
 * 契约类型与默认值定义在 `src/engine/types.ts`（`ResizeMode` /
 * `DEFAULT_RESIZE_MODE`），这里只做再导出，避免共享契约依赖具体引擎实现。
 * 键位识别（裸 Shift+Z）已按"只切换活动键盘作用域的编辑器"的要求迁到 React 侧：
 * `src/react/editor/resize-mode-shortcut.ts`。
 */
export { DEFAULT_RESIZE_MODE, type ResizeMode } from '../types.js'
