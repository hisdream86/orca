import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { transformSync } from 'esbuild'
import { describe, expect, it } from 'vitest'

// The orcad server bundle must be pure ASCII. esbuild escapes strings and templates, but not
// regex literals or String.raw templates, so non-ASCII there breaks the Linux server build.
const ROOT = join(__dirname, '../../../..')
const FORK_DIRS = ['src/shared/fork', 'src/main/fork', 'src/cli/fork', 'src/preload/fork']

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return sourceFiles(path)
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

describe('fork sources', () => {
  it('compile to ASCII-only JavaScript, as the orcad server bundle requires', () => {
    const offenders = FORK_DIRS.flatMap((dir) => sourceFiles(join(ROOT, dir))).flatMap((file) => {
      const { code } = transformSync(readFileSync(file, 'utf8'), {
        loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
        target: 'node24',
        legalComments: 'none'
      })
      const index = code.search(/[\u0080-\uffff]/)
      return index === -1
        ? []
        : [`${relative(ROOT, file)}: ...${code.slice(Math.max(0, index - 40), index + 10)}...`]
    })
    expect(offenders).toEqual([])
  })
})
