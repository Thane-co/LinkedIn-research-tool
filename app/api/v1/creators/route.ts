// Layer 4 — GET /api/v1/creators (PRD §20). The tracked creator list, read-only (the dashboard's
// POST/DELETE live on /api/creators and are deliberately not mirrored here).

import { NextResponse } from 'next/server'
import { requireReadToken } from '@/lib/api-readonly'
import { listCreators } from '@/lib/db/creators.repo'
import { oneOf, VALID_PLATFORMS } from '@/lib/posts-query'
import type { Platform } from '@/lib/types'

export const dynamic = 'force-dynamic'

export async function GET(req: Request): Promise<NextResponse> {
  const blocked = requireReadToken(req)
  if (blocked) return blocked
  const sp = new URL(req.url).searchParams
  const platform = oneOf(VALID_PLATFORMS as readonly Platform[], sp.get('platform')?.toLowerCase() ?? null)
  return NextResponse.json(listCreators({ tag: sp.get('tag') ?? undefined, platform }))
}
