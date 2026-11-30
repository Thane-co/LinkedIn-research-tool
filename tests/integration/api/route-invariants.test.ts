// Integration — route invariants from AGENTS.md, enforced by scanning every route module.
// Two rules, checked structurally across app/api/**/route.ts (R1 guard test):
//   1. every module importing a @/lib/db/* repo exports `dynamic = 'force-dynamic'`
//      (App-Router prerenders handlers by default, which would freeze DB reads);
//   2. every module exporting a mutating handler calls `rejectCrossOrigin` (CSRF guard).
// The v1 GET-only test (v1.test.ts) covers the v1 surface; this scan covers the dashboard's.

import { describe, expect, it } from 'vitest'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/** Every route.ts under app/api, as repo-relative paths. */
const routeFiles = (): string[] =>
  execSync(`git ls-files 'app/api/**/route.ts'`, { cwd: process.cwd() })
    .toString()
    .split('\n')
    .filter(Boolean)

describe('route invariants — AGENTS.md structural scan', () => {
  it('every DB-importing route module exports dynamic = "force-dynamic"', () => {
    const offenders: string[] = []
    for (const file of routeFiles()) {
      const source = readFileSync(path.join(process.cwd(), file), 'utf8')
      const touchesDb = /from ['"]@\/lib\/db\//.test(source)
      if (touchesDb && !source.includes(`export const dynamic = 'force-dynamic'`)) offenders.push(file)
    }
    expect(offenders, `DB routes missing force-dynamic:\n  ${offenders.join('\n  ')}`).toEqual([])
  })

  it('every mutating route calls rejectCrossOrigin before doing work', () => {
    const offenders: string[] = []
    for (const file of routeFiles()) {
      const source = readFileSync(path.join(process.cwd(), file), 'utf8')
      const mutates = /export (?:async )?function (?:POST|PUT|PATCH|DELETE)/.test(source)
      if (mutates && !source.includes('rejectCrossOrigin(')) offenders.push(file)
    }
    expect(offenders, `Mutating routes missing rejectCrossOrigin:\n  ${offenders.join('\n  ')}`).toEqual([])
  })
})
