#!/usr/bin/env node
/**
 * 生成 PNG 兼容性 fixtures（不依赖第三方图像库）。
 *
 *   node scripts/make-png-fixtures.mjs <输出目录>
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { deflateSync } from 'node:zlib'

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buffer) {
  let crc = -1
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ -1) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBuffer = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0)
  return Buffer.concat([length, typeBuffer, data, crc])
}

function textChunk(keyword, text) {
  return chunk('tEXt', Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(text, 'latin1')]))
}

function ztxtChunk(keyword, text) {
  return chunk('zTXt', Buffer.concat([
    Buffer.from(keyword, 'latin1'), Buffer.from([0, 0]), deflateSync(Buffer.from(text, 'latin1')),
  ]))
}

function itxtChunk(keyword, text) {
  return chunk('iTXt', Buffer.concat([
    Buffer.from(keyword, 'latin1'), Buffer.from([0, 0, 0, 0, 0]),
    Buffer.from(text, 'utf8'),
  ]))
}

function ihdr(width, height, colorType = 6, bitDepth = 8) {
  const data = Buffer.alloc(13)
  data.writeUInt32BE(width, 0)
  data.writeUInt32BE(height, 4)
  data[8] = bitDepth
  data[9] = colorType
  return chunk('IHDR', data)
}

function idat(width, height, pixelFn) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1)
    raw[rowStart] = 0
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelFn(x, y)
      const offset = rowStart + 1 + x * 4
      raw[offset] = r
      raw[offset + 1] = g
      raw[offset + 2] = b
      raw[offset + 3] = a
    }
  }
  return chunk('IDAT', deflateSync(raw))
}

function png(width, height, pixelFn, extraChunks) {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ihdr(width, height),
    ...extraChunks,
    idat(width, height, pixelFn),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const solid = (r, g, b, a = 255) => () => [r, g, b, a]

const outDir = resolve(process.argv[2] ?? 'tests/fixtures/png')
mkdirSync(outDir, { recursive: true })

writeFileSync(join(outDir, 'text-chunks.png'), png(8, 8, solid(10, 20, 30), [
  textChunk('Title', 'plain text'),
  ztxtChunk('Comment', 'compressed text'),
  itxtChunk('Description', '国际化文本 UTF-8'),
]))

const gamma = Buffer.alloc(4)
gamma.writeUInt32BE(45455, 0)
const srgb = Buffer.from([0])
const chrm = Buffer.alloc(32)
;[31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000].forEach((value, index) => {
  chrm.writeUInt32BE(value, index * 4)
})
const phys = Buffer.alloc(9)
phys.writeUInt32BE(2835, 0)
phys.writeUInt32BE(2835, 4)
phys[8] = 1

writeFileSync(join(outDir, 'color-chunks.png'), png(8, 8, solid(255, 0, 0), [
  chunk('gAMA', gamma),
  chunk('sRGB', srgb),
  chunk('cHRM', chrm),
  chunk('pHYs', phys),
]))

writeFileSync(join(outDir, 'alpha-padding.png'), png(16, 16, (x, y) => {
  const inside = x >= 4 && x < 12 && y >= 4 && y < 12
  return inside ? [0, 128, 255, 255] : [0, 0, 0, 0]
}, []))

writeFileSync(join(outDir, 'fully-transparent.png'), png(8, 8, solid(0, 0, 0, 0), []))

console.log('fixtures written to ' + outDir)
for (const name of ['text-chunks.png', 'color-chunks.png', 'alpha-padding.png', 'fully-transparent.png']) {
  console.log('  - ' + name)
}
