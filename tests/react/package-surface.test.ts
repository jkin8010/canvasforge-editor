import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { afterAll, describe, expect, it, beforeAll } from 'vitest'

const packageRoot = resolve(import.meta.dirname, '../..')
const tsc = join(packageRoot, 'node_modules/typescript/bin/tsc')
const temporaryDirectories: string[] = []

/**
 * Budget for the heavy part of this file (one full library build plus one consumer type-check).
 *
 * The assertions below are cheap; the compilers are not. Measured cost of the work that runs in
 * this hook:
 *   - idle: 1.8s - 2.6s total, of which the library build is 1.5s - 2.2s;
 *   - under 2.2x CPU oversubscription: 5.9s - 6.5s total, of which the library build alone is
 *     4.9s - 5.5s.
 * Before this hook existed the whole workload ran inside `it()` against vitest's 5000ms default,
 * so under load the *build alone* exhausted the budget and the test failed with
 * `Test timed out in 5000ms` while every assertion input stayed correct. 60s is ~9x the worst
 * measured case, and because the budget belongs to a `beforeAll` it is paid once per file and
 * cannot relax what the assertions check.
 */
const PACKAGE_SURFACE_BUILD_TIMEOUT_MS = 60_000

function packageLinkType(platform: NodeJS.Platform): 'dir' | 'junction' {
  return platform === 'win32' ? 'junction' : 'dir'
}

afterAll(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

describe('consumer package link type', () => {
  it('uses a junction on Windows', () => {
    expect(packageLinkType('win32')).toBe('junction')
  })

  it('uses a directory symlink on other platforms', () => {
    expect(packageLinkType('linux')).toBe('dir')
  })
})

describe('@jkin8010/canvasforge-editor/react package surface', () => {
  let consumerRoot = ''
  let surfaceSetupError: unknown

  /**
   * Heavy half of the check: build the published surface, then type-check a real consumer against
   * it under `--strict` + `NodeNext`. Both are prerequisites for the assertions, not assertions,
   * so they run once here with a budget that matches their measured cost. `runSurfaceSetup` is
   * wrapped so a failure is recorded and asserted inside the test body: throwing from the hook
   * would mark the test as skipped, and a skipped test hides a broken build.
   */
  beforeAll(() => {
    try {
      runSurfaceSetup()
    } catch (error) {
      // 不在这里抛：抛出会让本文件的用例被标记为 skipped。改为记录并在用例里断言，
      // 使“构建/类型检查失败”表现为**失败**而不是跳过。
      surfaceSetupError = error
    }
  }, PACKAGE_SURFACE_BUILD_TIMEOUT_MS)

  function runSurfaceSetup(): void {
    execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], {
      cwd: packageRoot,
      stdio: 'pipe',
    })

    consumerRoot = mkdtempSync(join(tmpdir(), 'canvasforge-editor-react-consumer-'))
    temporaryDirectories.push(consumerRoot)

    const packageLink = join(consumerRoot, 'node_modules/@jkin8010/canvasforge-editor')
    mkdirSync(dirname(packageLink), { recursive: true })
    symlinkSync(packageRoot, packageLink, packageLinkType(process.platform))
    writeFileSync(join(consumerRoot, 'package.json'), '{"type":"module"}\n')
    writeFileSync(
      join(consumerRoot, 'consumer.ts'),
      `import type { EditorDiagnostic } from '@jkin8010/canvasforge-editor/react'

await import('@jkin8010/canvasforge-editor/react')

const diagnostic: EditorDiagnostic = {
  category: 'engine',
  code: 'consumer-test',
  message: 'Consumer test',
}

console.log(JSON.stringify(diagnostic))
      `,
    )

    execFileSync(
      process.execPath,
      [
        tsc,
        '--target',
        'ES2022',
        '--module',
        'NodeNext',
        '--moduleResolution',
        'NodeNext',
        '--strict',
        '--skipLibCheck',
        '--outDir',
        'dist',
        'consumer.ts',
      ],
      { cwd: consumerRoot, stdio: 'pipe' },
    )
  }

  it('resolves its public type and runtime entries for consumers', () => {
    // 前置的库构建与消费者类型检查若有任何失败，本用例必须**失败**（不得被跳过、也不得放行）。
    expect(surfaceSetupError, `package surface setup failed: ${String(surfaceSetupError)}`).toBeUndefined()

    const typesEntry = execFileSync(
      process.execPath,
      [
        '--conditions=types',
        '--input-type=module',
        '--eval',
        "console.log(import.meta.resolve('@jkin8010/canvasforge-editor/react'))",
      ],
      { cwd: consumerRoot, encoding: 'utf8' },
    )

    expect(typesEntry.trim()).toMatch(/\/dist\/react\/index\.d\.ts$/)

    const output = execFileSync(process.execPath, ['dist/consumer.js'], {
      cwd: consumerRoot,
      encoding: 'utf8',
    })

    expect(JSON.parse(output)).toEqual({
      category: 'engine',
      code: 'consumer-test',
      message: 'Consumer test',
    })
  })
})
