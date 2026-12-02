/**
 * CUT-01B2：selection 形态学 / 羽化 **真实 WASM** benchmark（可复跑）。
 *
 *   node experiments/rust-wasm-image-processor/scripts/benchmark-selection.mjs
 *
 * 直接驱动 gitignored 的 `generated/` 产物（先用 scripts/build-wasm.mjs 重建），
 * 端到端计时包含 PNG 编解码（即调用方真实经历的一次 `process_image` 延迟）。
 * 矩阵：{512,1024,2048}² × r={1,8,32,64} × {expand, contract, feather}。
 */
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { performance } from 'node:perf_hooks'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
})()

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const typeBytes = Uint8Array.from([...type].map((character) => character.charCodeAt(0)))
  const body = new Uint8Array(typeBytes.length + data.length)
  body.set(typeBytes, 0)
  body.set(data, typeBytes.length)
  const output = new Uint8Array(12 + data.length)
  const view = new DataView(output.buffer)
  view.setUint32(0, data.length)
  output.set(body, 4)
  view.setUint32(8 + data.length, crc32(body))
  return output
}

/** 覆盖度 → 不透明灰度 RGBA8 PNG（只编码，不依赖浏览器）。 */
function encodeCoveragePng(width, height, coverage) {
  const stride = width * 4 + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0
    for (let x = 0; x < width; x += 1) {
      const value = coverage[y * width + x]
      const offset = y * stride + 1 + x * 4
      raw[offset] = value
      raw[offset + 1] = value
      raw[offset + 2] = value
      raw[offset + 3] = 255
    }
  }
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  ihdr[8] = 8
  ihdr[9] = 6
  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array()),
  ]
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const png = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    png.set(part, offset)
    offset += part.length
  }
  return png
}

function benchmarkCoverage(width, height) {
  const coverage = new Uint8Array(width * height)
  let state = 0x1234_5678
  for (let index = 0; index < coverage.length; index += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    const noise = state >>> 24
    const x = index % width
    const y = Math.floor(index / width)
    coverage[index] = (((x * 255) / width) | 0) ^ (noise >> 2) ^ ((y >> 3) & 0xff)
  }
  return coverage
}

function checksum(bytes) {
  let value = 0
  for (let index = 0; index < bytes.length; index += 1) value = (Math.imul(value, 31) + bytes[index]) >>> 0
  return `${bytes.length}:${value.toString(16)}`
}

const MISSING_ARTIFACT_HINT = 'generated/ artifacts are missing — run node experiments/rust-wasm-image-processor/scripts/build-wasm.mjs first'

/** 产物缺失（模块或 .wasm 文件 ENOENT）才值得给构建提示。 */
function isMissingArtifact(error) {
  const code = error?.code
  if (code === 'ERR_MODULE_NOT_FOUND' || code === 'ENOENT') return true
  const message = error instanceof Error ? error.message : String(error ?? '')
  // Windows 的错误消息里是反斜杠路径：先归一化再比，否则会漏判成「非产物缺失」。
  return message.replace(/\\/g, '/').includes('/generated/rust_wasm_processor')
}

let generated
try {
  generated = await import('../generated/rust_wasm_processor.js')
} catch (error) {
  // 只有「产物不存在」才指向构建脚本；语法错、依赖缺失、加载期崩溃都各自照原样抛出。
  if (isMissingArtifact(error)) console.error(MISSING_ARTIFACT_HINT)
  throw error
}
const { WasmFacade, initSync } = generated
try {
  initSync({ module: readFileSync(new URL('../generated/rust_wasm_processor_bg.wasm', import.meta.url)) })
} catch (error) {
  // .js 在而 .wasm 缺失是同一个缺口，也要给同一条可执行的提示；其他失败照原样抛。
  if (isMissingArtifact(error)) console.error(MISSING_ARTIFACT_HINT)
  throw error
}
const facade = new WasmFacade()
facade.init()

const sizes = [512, 1024, 2048]
const radii = [1, 8, 32, 64]
const rows = []
/**
 * 计时口径：先跑一次热身（丢掉），再取 RUNS 次的最小值。
 * 最小值比平均值更能反映真实吞吐：WASM 用例偶尔会被 GC/调度打断。
 */
const RUNS = 2
function measure(run) {
  run()
  let output
  let best = Number.POSITIVE_INFINITY
  for (let index = 0; index < RUNS; index += 1) {
    const started = performance.now()
    const candidate = run()
    const elapsed = performance.now() - started
    // 保留最快那次的输出：ms 与 checksum 必须描述同一次执行，否则结果不可复现。
    if (elapsed < best) {
      best = elapsed
      output = candidate
    }
  }
  return { ms: best, output }
}

for (const size of sizes) {
  const coverage = benchmarkCoverage(size, size)
  const png = encodeCoveragePng(size, size, coverage)
  for (const radius of radii) {
    const cases = [
      ['morphology expand', { kind: 'selection-morphology', mode: 'expand', radiusPx: radius }],
      ['morphology contract', { kind: 'selection-morphology', mode: 'contract', radiusPx: radius }],
      ['feather', { kind: 'selection-feather', radiusPx: radius }],
    ]
    for (const [operation, request] of cases) {
      const body = JSON.stringify(request)
      const { ms, output } = measure(() => facade.process_image('selection.png', png, body))
      rows.push({ operation, size, radius, ms, checksum: checksum(output) })
    }
  }
}

console.log('BENCH selection (real WASM facade, end-to-end incl PNG codec; ms)')
for (const row of rows) {
  console.log(
    `BENCH ${row.operation.padEnd(18)} ${row.size}x${row.size} r=${String(row.radius).padStart(2)}: `
    + `${row.ms.toFixed(1).padStart(8)} ms  checksum=${row.checksum}`,
  )
}

// 便于机器解析的 JSON 摘要（报告可直接引用）
console.log('BENCH_JSON ' + JSON.stringify(rows.map(({ operation, size, radius, ms }) => ({ operation, size, radius, ms: Number(ms.toFixed(1)) }))))
