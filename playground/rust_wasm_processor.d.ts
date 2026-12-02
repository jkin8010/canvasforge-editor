/* tslint:disable */
/* eslint-disable */

export class WasmFacade {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * APNG-D73-01：参考帧固定锚点对齐（结构化 JSON）。
     */
    apng_align(bytes: Uint8Array, options: string): string;
    apng_encode_add_frame(request: string): string;
    /**
     * VIDEO-01：帧序列 → APNG 编码（结构化 JSON）。
     */
    apng_encode(request: string): string;
    /**
     * VIDEO-05：流式 APNG 编码会话。
     */
    apng_encode_begin(request: string): string;
    apng_encode_cancel(request: string): string;
    apng_encode_finish(request: string): string;
    /**
     * E6-APNG-04：APNG 导出（loop 参数，结构化 JSON）。
     */
    apng_export(bytes: Uint8Array, options: string): string;
    /**
     * E6-APNG-02：APNG 帧解码/合成（结构化 JSON + 每帧 PNG base64）。
     */
    apng_frames(bytes: Uint8Array): string;
    /**
     * E6-APNG-01：APNG 容器/帧信息（结构化 JSON）。
     */
    apng_info(bytes: Uint8Array): string;
    /**
     * E6-APNG-03：APNG 帧批量 Trim（统一画布/锚点，结构化 JSON）。
     */
    apng_trim(bytes: Uint8Array, options: string): string;
    /**
     * CUT-07-MASKFILTER-01：掩版模糊（半径 clamp 0–64 像素）。
     */
    blur_mask(bytes: Uint8Array, radius_px: number): Uint8Array;
    dispose(): void;
    export_document(name: string): Uint8Array;
    /**
     * 转码导出：`format` 为 MIME，`quality` 仅对 JPEG 生效。
     */
    export_image_as(name: string, bytes: Uint8Array, format: string, quality?: number | null): Uint8Array;
    export_image(name: string, bytes: Uint8Array): Uint8Array;
    /**
     * E5-METADATA-02：PNG/JPEG + Exif/TIFF 统一元信息（结构化 JSON）。
     */
    image_metadata(bytes: Uint8Array): string;
    import_document(name: string, bytes: Uint8Array): string;
    init(): string;
    inspect_png(bytes: Uint8Array): string;
    constructor();
    place_image(name: string, bytes: Uint8Array, params: string): string;
    /**
     * E5-PNGMETA-01：PNG chunk/CRC/元信息（返回结构化 JSON）。
     */
    png_metadata(bytes: Uint8Array): string;
    /**
     * E5-METADATA-04：PNG 元数据写回（tEXt/gAMA/pHYs，结构化 JSON）。
     */
    png_set_metadata(bytes: Uint8Array, edits: string): string;
    process_brush(name: string, current: Uint8Array, original: Uint8Array, operation: string): Uint8Array;
    process_decontaminate(name: string, source: Uint8Array, mask: Uint8Array, operation: string): Uint8Array;
    process_guided_matting(name: string, source: Uint8Array, mask: Uint8Array, operation: string): Uint8Array;
    process_image(name: string, bytes: Uint8Array, operation: string): Uint8Array;
    process_mask(name: string, source: Uint8Array, mask: Uint8Array, operation: string): Uint8Array;
    request(request: string): string;
    /**
     * CUT-07-MASKFILTER-01：掩版锐化（unsharp mask；amount clamp 0–3，radius clamp 0–64）。
     */
    sharpen_mask(bytes: Uint8Array, amount: number, radius_px: number): Uint8Array;
    /**
     * E5-PNGTRIM-01：按 Alpha 透明边界裁切 PNG（实例方法，便于现有 bridge/loader 调用）。
     */
    trim_png_bounds(bytes: Uint8Array, threshold: number, padding: number): string;
}

/**
 * APNG-D73-01：参考帧固定锚点对齐（free function）。
 */
export function apng_align(bytes: Uint8Array, options: string): string;

/**
 * Thin JavaScript ABI. All editor semantics remain in the Rust Facade and its JSON protocol.
 * VIDEO-01：帧序列 → APNG 编码（free function）。
 */
export function apng_encode(request: string): string;

/**
 * E6-APNG-04：APNG 导出（free function）。
 */
export function apng_export(bytes: Uint8Array, options: string): string;

/**
 * E6-APNG-02：APNG 帧解码/合成（free function）。
 */
export function apng_frames(bytes: Uint8Array): string;

/**
 * E6-APNG-01：APNG 容器/帧信息（free function）。
 */
export function apng_info(bytes: Uint8Array): string;

/**
 * E6-APNG-03：APNG 帧批量 Trim（free function）。
 */
export function apng_trim(bytes: Uint8Array, options: string): string;

/**
 * 把解码结果序列化为 JSON；`samplesBase64` 是 u16 小端字节流的 base64。
 */
export function decode_png16_json(bytes: Uint8Array): string;

/**
 * 动图导出：输入 JSON，输出 JSON（成功含 gifBase64）。
 */
export function export_gif_document_json(request_json: string): string;

/**
 * E5-METADATA-02：PNG/JPEG + Exif/TIFF 统一元信息（free function）。
 */
export function image_metadata(bytes: Uint8Array): string;

/**
 * WARP-03：规则网格局部重采样（free function，返回结构化 JSON）。
 *
 * 请求字段：`sourceBase64` / `sourceBytes`、可选 `maskBase64` / `maskBytes`、`grid`、
 * 可选 `boundaryMode`（只有 `"clamp"`）；响应 `bytesBase64` 为变形后 PNG。
 */
export function local_warp(request: string): string;

/**
 * WARP-03：Warp 能力描述（算法版本 / 协议版本 / 边界模式 / 错误码）。
 */
export function local_warp_capabilities(): string;

/**
 * WARP-03：规则网格局部重采样 → RGBA8（free function，供 Native/WASM 逐像素对拍）。
 */
export function local_warp_rgba(request: string): string;

export function pack_add_asset(session_id: number, path: string, bytes: Uint8Array): string;

export function pack_add_entry(session_id: number, path: string, kind: string, bytes: Uint8Array): string;

/**
 * CANVASFORGE-STREAM-01：会话式打包（begin → add_asset/add_entry → finish/cancel）。
 */
export function pack_begin(request: string): string;

export function pack_cancel(session_id: number): string;

/**
 * CANVASFORGE-OPFS-01：drain 自上次 drain 后的 ZIP 字节；finish_drained 返回剩余尾部。
 */
export function pack_drain(session_id: number): Uint8Array;

export function pack_finish(session_id: number): Uint8Array;

export function pack_finish_drained(session_id: number): Uint8Array;

/**
 * E4-CANVASFORGE-01：`.mopng` 打包（JSON 请求 → ZIP 兼容容器字节）。
 * 失败时返回结构化 JSON 错误字符串（`{"ok":false,"error":{...},...}`）。
 */
export function pack_project(request: string): Uint8Array;

/**
 * E5-PNGMETA-01：PNG chunk/CRC/元信息（free function，供 project/test ABI）。
 */
export function png_metadata(bytes: Uint8Array): string;

/**
 * E5-METADATA-04：PNG 元数据写回（free function）。
 */
export function png_set_metadata(bytes: Uint8Array, edits: string): string;

/**
 * MCP 文档渲染：输入 JSON，输出 JSON（成功含 pngBase64）。
 */
export function render_document_json(request_json: string): string;

/**
 * TEX-01：贴图能力描述（算法版本 / 协议版本 / 投影与混合模式 / 错误码）。
 */
export function texture_capabilities(): string;

/**
 * TEX-01：对象贴图合成（free function，返回结构化 JSON）。
 *
 * 请求字段：`subjectBase64`、`textureBase64`、可选 `maskBase64`、`request`（几何/不透明度/混合模式）。
 * 响应 `bytesBase64` 为合成后的 PNG。
 */
export function texture_compose(request: string): string;

/**
 * TEX-01：**裸 RGBA** 贴图合成（free function，返回结构化 JSON）。
 *
 * 与 `texture_compose` 的区别：主体/纹理/遮挡都以已解码的 RGBA8 传入，响应也是 RGBA8，
 * **完全跳过 PNG 编解码**。实时预览走这条入口（PNG 编解码是预览的主要开销）。
 */
export function texture_compose_rgba(request: string): string;

/**
 * E5-PNGTRIM-01：按 Alpha 透明边界裁切 PNG（返回结构化 JSON，含 bounds/原始尺寸/empty/字节）。
 */
export function trim_png_bounds(bytes: Uint8Array, threshold: number, padding: number): string;

/**
 * E4-CANVASFORGE-01：`.mopng` 解包（容器字节 → 结构化 JSON 响应，成功/失败均返回 JSON）。
 */
export function unpack_project(bytes: Uint8Array): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_wasmfacade_free: (a: number, b: number) => void;
    readonly apng_align: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly apng_encode: (a: number, b: number, c: number) => void;
    readonly apng_export: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly apng_frames: (a: number, b: number, c: number) => void;
    readonly apng_info: (a: number, b: number, c: number) => void;
    readonly apng_trim: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly decode_png16_json: (a: number, b: number, c: number) => void;
    readonly export_gif_document_json: (a: number, b: number, c: number) => void;
    readonly image_metadata: (a: number, b: number, c: number) => void;
    readonly local_warp: (a: number, b: number, c: number) => void;
    readonly local_warp_capabilities: (a: number) => void;
    readonly local_warp_rgba: (a: number, b: number, c: number) => void;
    readonly pack_add_asset: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly pack_add_entry: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly pack_begin: (a: number, b: number, c: number) => void;
    readonly pack_cancel: (a: number, b: number) => void;
    readonly pack_drain: (a: number, b: number) => void;
    readonly pack_finish: (a: number, b: number) => void;
    readonly pack_finish_drained: (a: number, b: number) => void;
    readonly pack_project: (a: number, b: number, c: number) => void;
    readonly png_metadata: (a: number, b: number, c: number) => void;
    readonly png_set_metadata: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly render_document_json: (a: number, b: number, c: number) => void;
    readonly texture_capabilities: (a: number) => void;
    readonly texture_compose: (a: number, b: number, c: number) => void;
    readonly texture_compose_rgba: (a: number, b: number, c: number) => void;
    readonly trim_png_bounds: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly unpack_project: (a: number, b: number, c: number) => void;
    readonly wasmfacade_apng_align: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly wasmfacade_apng_encode: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_apng_encode_add_frame: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_apng_encode_begin: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_apng_encode_cancel: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_apng_encode_finish: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_apng_export: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly wasmfacade_apng_frames: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_apng_info: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_apng_trim: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly wasmfacade_blur_mask: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly wasmfacade_dispose: (a: number) => void;
    readonly wasmfacade_export_document: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_export_image: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly wasmfacade_export_image_as: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly wasmfacade_image_metadata: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_import_document: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly wasmfacade_init: (a: number, b: number) => void;
    readonly wasmfacade_inspect_png: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_new: () => number;
    readonly wasmfacade_place_image: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly wasmfacade_png_metadata: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_png_set_metadata: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly wasmfacade_process_brush: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly wasmfacade_process_decontaminate: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly wasmfacade_process_guided_matting: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly wasmfacade_process_image: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly wasmfacade_process_mask: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly wasmfacade_request: (a: number, b: number, c: number, d: number) => void;
    readonly wasmfacade_sharpen_mask: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly wasmfacade_trim_png_bounds: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export3: (a: number, b: number, c: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
