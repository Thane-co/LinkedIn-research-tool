// Unit — guard test (A10): the forced index `posts_author_filters_idx` (INDEXED BY in FROM_POSTS_SLIM)
// must carry every filter column buildWhere can emit. A filter column missing from the index DDL
// silently degrades every filtered dashboard read to a full table scan — the watch item from the
// perf-PR review. This test fails at CI instead. The index lives in lib/db/db.ts (created there so
// it also lands on legacy dbs); buildWhere lives in lib/db/posts.repo.ts.

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const read = (p: string): string => readFileSync(path.join(process.cwd(), p), 'utf8')

/** Columns buildWhere can filter on, parsed from each `conditions.push('col OP …')` literal. */
const buildWhereColumns = (): string[] => {
  const source = read('lib/db/posts.repo.ts')
  const start = source.indexOf('function buildWhere')
  const end = source.indexOf('const clause =', start)
  const body = source.slice(start, end)
  const cols = new Set<string>()
  for (const [, , rawCondition] of body.matchAll(/conditions\.push\((['`])(.+?)\1/g)) {
    const condition = rawCondition!
    // A push that doesn't start with `col OP` (e.g. the `0` no-indexable-terms guard) filters no column.
    // No trailing \b: after '=' a space follows, which is not a word boundary.
    const m = condition.match(/^([a-z_]+)\s*(?:>=|<=|=|IN)/)
    if (m) cols.add(m[1]!)
  }
  return [...cols].sort()
}

/** Columns in the posts_author_filters_idx DDL, parsed from the migration in lib/db/db.ts. */
const indexColumns = (): string[] => {
  const source = read('lib/db/db.ts')
  const m = source.match(/CREATE INDEX IF NOT EXISTS posts_author_filters_idx ON posts\(([^)]+)\)/)
  expect(m, 'posts_author_filters_idx DDL not found in lib/db/db.ts').toBeTruthy()
  return m![1]!
    .split(',')
    .map((c) => c.trim())
    .sort()
}

describe('posts_author_filters_idx covers buildWhere (A10)', () => {
  it('every filter column buildWhere can emit appears in the index DDL', () => {
    const filters = buildWhereColumns()
    // Sanity: the parse found the real filter set, not an empty artifact of a regex drift.
    expect(filters).toEqual(expect.arrayContaining(['platform', 'author_id', 'likes']))
    const missing = filters.filter((c) => !indexColumns().includes(c))
    expect(
      missing,
      `filter columns missing from posts_author_filters_idx (every filtered read full-scans):\n  ${missing.join('\n  ')}`,
    ).toEqual([])
  })
})
