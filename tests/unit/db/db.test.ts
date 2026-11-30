import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDb, migrate, resetDb, SCHEMA_VERSION } from '@/lib/db/db'
import { SETTINGS_DEFAULTS } from '@/lib/config'

afterEach(() => resetDb())

const tableNames = (db: Database.Database): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[])
    .map((r) => r.name)
    .sort()

// The real tables, excluding FTS5's virtual table + its `posts_fts_*` shadow tables and the
// `sqlite_stat*` tables ANALYZE creates (migration 4) — both are SQLite-owned, not schema.
const contentTableNames = (db: Database.Database): string[] =>
  tableNames(db).filter((n) => !n.startsWith('posts_fts') && !n.startsWith('sqlite_'))

const indexNames = (db: Database.Database): string[] =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'").all() as {
    name: string
  }[]).map((r) => r.name)

describe('migrate', () => {
  it('creates all nine content tables', () => {
    const db = new Database(':memory:')
    migrate(db)
    expect(contentTableNames(db)).toEqual([
      'creators', 'follower_snapshots', 'keywords', 'post_comments', 'post_snapshots', 'posts',
      'profiles', 'scrape_jobs', 'settings',
    ])
  })

  it('creates the posts_fts search index and its sync triggers (§11.1)', () => {
    const db = new Database(':memory:')
    migrate(db)
    expect(tableNames(db)).toContain('posts_fts')
    const triggers = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all() as { name: string }[]
    ).map((r) => r.name)
    expect(triggers).toEqual(
      expect.arrayContaining(['posts_fts_insert', 'posts_fts_delete', 'posts_fts_update']),
    )
  })

  it('creates the load-bearing indexes (including the unique url index)', () => {
    const db = new Database(':memory:')
    migrate(db)
    const idx = indexNames(db)
    expect(idx).toContain('posts_author_posted_idx')
    expect(idx).toContain('posts_url_unique_idx')
    expect(idx).toContain('scrape_jobs_started_idx')
  })

  it('creates covering indexes so the aggregate reads never scan the fat posts rows', () => {
    const db = new Database(':memory:')
    migrate(db)
    expect(indexNames(db)).toEqual(
      expect.arrayContaining([
        'posts_platform_stats_idx', 'posts_author_filters_idx', 'posts_market_idx',
        'posts_embedded_idx', 'posts_image_embedded_idx', 'posts_transcript_idx',
      ]),
    )
    const plan = (sql: string): string =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join(' | ')
    expect(plan('SELECT platform, MAX(scraped_at) FROM posts GROUP BY platform')).toContain(
      'COVERING INDEX posts_platform_stats_idx',
    )
    expect(
      plan('SELECT author_id, author_name, platform, COUNT(*) FROM posts WHERE author_id IS NOT NULL GROUP BY 1, 2, 3'),
    ).toContain('COVERING INDEX posts_author_filters_idx')
    // The dropdown is re-grouped under every filter; a filter column missing from the index would send
    // the query back to the fat rows (2.4s for minLikes=7 on the real corpus). `market = ?` is left out:
    // on this empty, un-analyzed db the planner prefers posts_market_idx for an equality, while on the real
    // analyzed corpus (90k of 94k posts are 'ai') it picks this covering index.
    expect(
      plan(`SELECT author_id, author_name, platform, COUNT(*) FROM posts WHERE likes >= 7 AND shares >= 1
            AND posted_at >= '2026-01-01' AND x_factor >= 1 AND x_score >= 1 AND x_provisional = 0
            AND author_id IS NOT NULL GROUP BY 1, 2, 3`),
    ).toContain('COVERING INDEX posts_author_filters_idx')
    // searchPosts ranks pages through this index (FROM_POSTS_SLIM): every sort key must be in it too.
    for (const sortKey of ['posted_at', 'likes', 'x_factor', 'x_score']) {
      expect(
        plan(`SELECT rowid FROM posts INDEXED BY posts_author_filters_idx WHERE likes >= 1 AND market = 'ai'
              ORDER BY ${sortKey} DESC LIMIT 50`),
      ).toContain('COVERING INDEX posts_author_filters_idx')
    }
  })

  it('enforces the unique url index (dedup safety net)', () => {
    const db = new Database(':memory:')
    migrate(db)
    const insert = db.prepare(
      "INSERT INTO posts (id, platform, url, scraped_at) VALUES (?, 'linkedin', ?, ?)",
    )
    insert.run('a', 'https://x/1', '2026-06-01T00:00:00.000Z')
    expect(() => insert.run('b', 'https://x/1', '2026-06-01T00:00:00.000Z')).toThrow()
  })

  it('is idempotent (running twice does not throw)', () => {
    const db = new Database(':memory:')
    migrate(db)
    expect(() => migrate(db)).not.toThrow()
    expect(contentTableNames(db)).toEqual([
      'creators', 'follower_snapshots', 'keywords', 'post_comments', 'post_snapshots', 'posts',
      'profiles', 'scrape_jobs', 'settings',
    ])
  })

  it('seeds the follower series from profiles already scraped (§21), once, without clobbering a real capture', () => {
    const db = new Database(':memory:')
    migrate(db)
    db.prepare(
      "INSERT INTO profiles (id, followers, connections, scraped_at) VALUES ('jane', 12000, 500, '2026-08-01T09:30:00.000Z')",
    ).run()
    db.prepare(
      "INSERT INTO profiles (id, followers, connections, scraped_at) VALUES ('ghost', 0, 0, '2026-08-01T09:30:00.000Z')",
    ).run()

    // Re-run the versioned migration as it would run on the next open of an older db.
    db.pragma('user_version = 1')
    migrate(db)

    const rows = db.prepare('SELECT author_id, followers, source FROM follower_snapshots').all()
    expect(rows).toEqual([{ author_id: 'jane', followers: 12000, source: 'seed' }])
  })

  it('seeds the non-secret settings defaults', () => {
    const db = new Database(':memory:')
    migrate(db)
    const row = db
      .prepare("SELECT value FROM settings WHERE key = 'apify_keyword_actor_id'")
      .get() as { value: string } | undefined
    expect(row?.value).toBe(SETTINGS_DEFAULTS.apify_keyword_actor_id)
  })

  it('does not overwrite an existing setting on re-migrate', () => {
    const db = new Database(':memory:')
    migrate(db)
    db.prepare("UPDATE settings SET value = 'custom/actor' WHERE key = 'apify_keyword_actor_id'").run()
    migrate(db) // re-run
    const row = db
      .prepare("SELECT value FROM settings WHERE key = 'apify_keyword_actor_id'")
      .get() as { value: string }
    expect(row.value).toBe('custom/actor')
  })

  it('does not seed secret keys (they start absent)', () => {
    const db = new Database(':memory:')
    migrate(db)
    expect(db.prepare("SELECT value FROM settings WHERE key = 'apify_api_token'").get()).toBeUndefined()
  })

  it('migrates a legacy creators table (no persona column) additively without error (§17.2)', () => {
    // Simulate a db created before the persona column: a minimal legacy creators table.
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE creators (
      id TEXT PRIMARY KEY, platform TEXT NOT NULL, profile_url TEXT NOT NULL, author_id TEXT,
      display_name TEXT, avatar_url TEXT,
      tags TEXT NOT NULL DEFAULT '[]', market TEXT NOT NULL DEFAULT 'ai', notes TEXT,
      added_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(profile_url)
    )`)
    db.prepare(
      "INSERT INTO creators (id, platform, profile_url, added_at, updated_at) VALUES ('c1','linkedin','https://li/x','t','t')",
    ).run()

    // The persona index must be created AFTER the ALTER adds the column, or this would throw.
    expect(() => migrate(db)).not.toThrow()
    const cols = (db.prepare('PRAGMA table_info(creators)').all() as { name: string }[]).map((c) => c.name)
    expect(cols).toContain('persona')
    expect(indexNames(db)).toContain('creators_persona_idx')
    // the pre-existing row survives with a null persona
    expect(db.prepare("SELECT persona FROM creators WHERE id='c1'").get()).toEqual({ persona: null })
    expect(() => migrate(db)).not.toThrow() // still idempotent
  })

  it('re-runs cleanly when all additive columns exist — no duplicate columns (R4)', () => {
    const db = new Database(':memory:')
    migrate(db)
    expect(() => migrate(db)).not.toThrow()
    // And the PRAGMA-first check really did skip the ALTERs: the column appears exactly once.
    const cols = (db.prepare('PRAGMA table_info(posts)').all() as { name: string }[]).map((c) => c.name)
    expect(cols.filter((c) => c === 'x_score')).toHaveLength(1)
  })

  it('propagates a real ALTER error instead of swallowing it as "column exists" (R4)', () => {
    // Legacy creators without persona so the ALTER would actually fire, then make it fail with a
    // non-duplicate error (locked DB / disk I/O). The old `catch {}` swallowed this and booted the
    // app without the column — it must propagate.
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE creators (
      id TEXT PRIMARY KEY, platform TEXT NOT NULL, profile_url TEXT NOT NULL, author_id TEXT,
      display_name TEXT, avatar_url TEXT,
      tags TEXT NOT NULL DEFAULT '[]', market TEXT NOT NULL DEFAULT 'ai', notes TEXT,
      added_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(profile_url)
    )`)
    const realExec = db.exec.bind(db)
    const execSpy = vi
      .spyOn(db, 'exec')
      .mockImplementation(((sql: string) => {
        if (sql.includes('ALTER TABLE') && sql.includes('persona')) throw new Error('database is locked')
        return realExec(sql)
      }) as typeof db.exec)
    try {
      expect(() => migrate(db)).toThrow(/database is locked/)
    } finally {
      execSpy.mockRestore()
    }
  })
})

describe('migrate — posts_fts backfill (schema version 1)', () => {
  /** A db holding posts but no search index: what every pre-FTS database looks like on first open. */
  const legacyDbWithPosts = (): Database.Database => {
    const db = new Database(':memory:')
    migrate(db) // real schema, so the columns match
    db.prepare("INSERT INTO posts (id, platform, content, scraped_at) VALUES (?, 'linkedin', ?, 't')").run(
      'a',
      'ai agents everywhere',
    )
    // Wipe the index and the version stamp to simulate a db created before posts_fts existed.
    db.exec("INSERT INTO posts_fts(posts_fts) VALUES('delete-all')")
    db.pragma('user_version = 0')
    return db
  }

  it('backfills the index for posts that were inserted before it existed', () => {
    const db = legacyDbWithPosts()
    const matches = (): number =>
      (db.prepare("SELECT COUNT(*) AS n FROM posts_fts WHERE posts_fts MATCH 'agents'").get() as { n: number }).n
    expect(matches()).toBe(0) // precondition: the index really is empty

    migrate(db)
    expect(matches()).toBe(1)
  })

  it('stamps the schema version so the rebuild runs once, not on every open', () => {
    const db = legacyDbWithPosts()
    migrate(db)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)

    // A second migrate must NOT rebuild: prove it by emptying the index and re-running.
    db.exec("INSERT INTO posts_fts(posts_fts) VALUES('delete-all')")
    migrate(db)
    const n = (db.prepare("SELECT COUNT(*) AS n FROM posts_fts WHERE posts_fts MATCH 'agents'").get() as {
      n: number
    }).n
    expect(n).toBe(0)
  })
})

describe('getDb', () => {
  it('returns a migrated singleton; repeated calls return the same instance', () => {
    const db = getDb(':memory:')
    expect(tableNames(db)).toContain('posts')
    expect(getDb()).toBe(db)
  })

  it('reopens a fresh db when an explicit path is passed', () => {
    const first = getDb(':memory:')
    first.prepare("INSERT INTO settings (key, value) VALUES ('k', 'v')").run()
    const second = getDb(':memory:') // new connection
    expect(second).not.toBe(first)
    expect(second.prepare("SELECT value FROM settings WHERE key='k'").get()).toBeUndefined()
  })
})
