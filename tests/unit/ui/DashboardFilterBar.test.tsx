// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DashboardFilterBar, type Filters } from '@/app/DashboardFilterBar'

const baseFilters = (over: Partial<Filters> = {}): Filters => ({
  platforms: [],
  keywords: [],
  authors: [],
  minLikes: 0,
  minShares: 0,
  minXFactor: 0,
  minXScore: 0,
  hideProvisional: false,
  timeframe: 'week',
  sort: 'recent',
  match: 'any',
  semantic: false,
  groupByImage: false,
  discoverTrends: false,
  imageThreshold: 0.8,
  textThreshold: 0.65,
  ...over,
})

const authors = [{ author_id: 'jane', author_name: 'Jane', platform: 'linkedin' as const }]

describe('DashboardFilterBar', () => {
  it('waits for typing to pause before applying a number filter (one search, not one per keystroke)', async () => {
    const onChange = vi.fn()
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={onChange} />)
    await userEvent.type(screen.getByLabelText(/min likes/i), '750')
    expect(onChange).not.toHaveBeenCalled() // nothing fired mid-typing
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ minLikes: 750 }))
  })

  it('applies a typed number filter immediately on blur', () => {
    const onChange = vi.fn()
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={onChange} />)
    const input = screen.getByLabelText(/min likes/i)
    fireEvent.change(input, { target: { value: '300' } })
    fireEvent.blur(input)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ minLikes: 300 }))
  })

  it('toggles a platform into the platforms subset (§17.4)', async () => {
    const onChange = vi.fn()
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /substack/i }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ platforms: ['substack'] }))
  })

  it('toggles Instagram into the platforms subset (§18)', async () => {
    const onChange = vi.fn()
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /instagram/i }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ platforms: ['instagram'] }))
  })

  it('removes a platform when its pill is toggled off', async () => {
    const onChange = vi.fn()
    render(
      <DashboardFilterBar filters={baseFilters({ platforms: ['linkedin', 'substack'] })} availableAuthors={authors} onChange={onChange} />,
    )
    await userEvent.click(screen.getByRole('button', { name: /linkedin/i }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ platforms: ['substack'] }))
  })

  it('selects all of a person’s accounts at once via the persona group (§17.3)', async () => {
    const onChange = vi.fn()
    const crossPlatform = [
      { author_id: 'lara-li', author_name: 'Lara Acosta', platform: 'linkedin' as const, isCore: true, persona: 'lara acosta' },
      { author_id: 'laraacosta', author_name: 'Lara Acosta', platform: 'substack' as const, isCore: true, persona: 'lara acosta' },
    ]
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={crossPlatform} onChange={onChange} />)
    await userEvent.type(screen.getByPlaceholderText(/find a creator/i), 'lara')
    await userEvent.click(screen.getByRole('checkbox', { name: /select all 2 accounts for lara acosta/i }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ authors: ['lara-li', 'laraacosta'] }))
  })

  it('groups a person’s accounts across platforms even without an explicit persona (derived from name)', async () => {
    const onChange = vi.fn()
    const sameName = [
      { author_id: 'noah-li', author_name: 'Noah West', platform: 'linkedin' as const },
      { author_id: 'noahwest', author_name: 'Noah West', platform: 'substack' as const },
    ]
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={sameName} onChange={onChange} />)
    await userEvent.type(screen.getByPlaceholderText(/find a creator/i), 'noah')
    await userEvent.click(screen.getByRole('checkbox', { name: /select all 2 accounts for noah west/i }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ authors: ['noah-li', 'noahwest'] }))
  })

  it('is search-first: lists no creators until you type', async () => {
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={vi.fn()} />)
    expect(screen.queryByRole('checkbox', { name: /jane/i })).not.toBeInTheDocument()
    expect(screen.getByText(/type a name to find/i)).toBeInTheDocument()
    await userEvent.type(screen.getByPlaceholderText(/find a creator/i), 'jane')
    expect(screen.getByRole('checkbox', { name: /jane/i })).toBeInTheDocument()
  })

  it('shows already-selected creators (with a platform badge) while the search box is empty', () => {
    render(<DashboardFilterBar filters={baseFilters({ authors: ['jane'] })} availableAuthors={authors} onChange={vi.fn()} />)
    const row = screen.getByRole('checkbox', { name: /jane/i })
    expect(row).toBeChecked()
    expect(screen.getByText(/^LinkedIn$/, { selector: '.filter-bar__creator-platform' })).toBeInTheDocument()
  })

  it('has no “Core creators” shortcut anymore', () => {
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /core creators/i })).not.toBeInTheDocument()
  })

  it('selects a creator via the dropdown checkbox after searching', async () => {
    const onChange = vi.fn()
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={onChange} />)
    await userEvent.type(screen.getByPlaceholderText(/find a creator/i), 'jane')
    await userEvent.click(screen.getByRole('checkbox', { name: /jane/i }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ authors: ['jane'] }))
  })

  it('closes the creators dropdown when you click outside it', async () => {
    render(
      <div>
        <DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={vi.fn()} />
        <button type="button">outside</button>
      </div>,
    )
    const details = screen.getByText(/^Creators/).closest('details') as HTMLDetailsElement
    await userEvent.click(screen.getByText(/^Creators/))
    expect(details.open).toBe(true)
    await userEvent.click(screen.getByText('outside'))
    expect(details.open).toBe(false)
  })

  it('clears the creator selection with Clear', async () => {
    const onChange = vi.fn()
    render(<DashboardFilterBar filters={baseFilters({ authors: ['jane'] })} availableAuthors={authors} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /^clear$/i }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ authors: [] }))
  })

  it('fires onSearch when the Search button is clicked', async () => {
    const onSearch = vi.fn()
    render(
      <DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={vi.fn()} onSearch={onSearch} />,
    )
    await userEvent.click(screen.getByRole('button', { name: /search/i }))
    expect(onSearch).toHaveBeenCalledOnce()
  })

  it('adds a keyword chip on Enter', async () => {
    const onChange = vi.fn()
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={onChange} />)
    await userEvent.type(screen.getByLabelText(/add keyword/i), 'ai agents{Enter}')
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ keywords: ['ai agents'] }))
  })

  it('reveals the custom date range only when timeframe is custom', () => {
    const { rerender } = render(
      <DashboardFilterBar filters={baseFilters({ timeframe: 'week' })} availableAuthors={authors} onChange={vi.fn()} />,
    )
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument()
    rerender(
      <DashboardFilterBar filters={baseFilters({ timeframe: 'custom' })} availableAuthors={authors} onChange={vi.fn()} />,
    )
    expect(screen.getByLabelText('From')).toBeInTheDocument()
    expect(screen.getByLabelText('To')).toBeInTheDocument()
  })
})

describe('DashboardFilterBar — keyword match mode (§11.1)', () => {
  it('offers the match control only once there is a keyword to combine', () => {
    const { rerender } = render(
      <DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={vi.fn()} />,
    )
    expect(screen.queryByLabelText('Match')).not.toBeInTheDocument()

    rerender(
      <DashboardFilterBar
        filters={baseFilters({ keywords: ['cold', 'outbound'] })}
        availableAuthors={authors}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('Match')).toBeInTheDocument()
  })

  it("switches the keyword filter to 'all' (every term required)", async () => {
    const onChange = vi.fn()
    render(
      <DashboardFilterBar
        filters={baseFilters({ keywords: ['cold', 'outbound'] })}
        availableAuthors={authors}
        onChange={onChange}
      />,
    )
    await userEvent.selectOptions(screen.getByLabelText('Match'), 'all')
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ match: 'all' }))
  })

  it('offers relevance as a sort option', async () => {
    const onChange = vi.fn()
    render(
      <DashboardFilterBar
        filters={baseFilters({ keywords: ['ai'] })}
        availableAuthors={authors}
        onChange={onChange}
      />,
    )
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'relevance')
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ sort: 'relevance' }))
  })

  it('offers x-factor as a sort option — SORTS supports it, the dropdown must too (suggestion)', async () => {
    const onChange = vi.fn()
    render(
      <DashboardFilterBar
        filters={baseFilters()}
        availableAuthors={authors}
        onChange={onChange}
      />,
    )
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'xfactor')
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ sort: 'xfactor' }))
  })

  it('renders dangerous-scheme avatars as the fallback initial, never an img src (A6)', async () => {
    const untrusted = [
      { author_id: 'bad', author_name: 'Bad Scheme', platform: 'linkedin' as const, avatar: 'javascript:alert(1)' },
      { author_id: 'opaque', author_name: 'Data Scheme', platform: 'substack' as const, avatar: 'data:image/png;base64,AAAA' },
    ]
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={untrusted} onChange={vi.fn()} />)
    await userEvent.type(screen.getByPlaceholderText(/find a creator/i), 'scheme')
    // The scraped url is untrusted: it must not land in the DOM as an img src.
    for (const img of document.querySelectorAll('img')) {
      expect(img.getAttribute('src')).not.toMatch(/^(javascript|data):/)
    }
    // The fallback initials render instead.
    expect(screen.getByText('B')).toBeInTheDocument()
    expect(screen.getByText('D')).toBeInTheDocument()
  })

  it('routes a media.licdn.com avatar through the media proxy like every other untrusted sink (A6)', async () => {
    const trustedHost = [
      {
        author_id: 'lcdn',
        author_name: 'Lcdn Person',
        platform: 'linkedin' as const,
        avatar: 'https://media.licdn.com/dms/image/photo.jpg',
      },
    ]
    render(<DashboardFilterBar filters={baseFilters()} availableAuthors={trustedHost} onChange={vi.fn()} />)
    await userEvent.type(screen.getByPlaceholderText(/find a creator/i), 'lcdn')
    // alt="" makes the avatar presentational (no img role) — query the tag directly.
    const img = document.querySelector('img.filter-bar__creator-avatar')
    expect(img).not.toBeNull()
    expect(img!.getAttribute('src')).toBe(
      `/api/media?url=${encodeURIComponent('https://media.licdn.com/dms/image/photo.jpg')}`,
    )
  })
})

describe('DashboardFilterBar — semantic search (§9.5)', () => {
  it('offers the meaning toggle only once there is a query to embed', () => {
    const { rerender } = render(
      <DashboardFilterBar filters={baseFilters()} availableAuthors={authors} onChange={vi.fn()} />,
    )
    expect(screen.queryByLabelText(/meaning/i)).not.toBeInTheDocument()

    rerender(
      <DashboardFilterBar
        filters={baseFilters({ keywords: ['hiring'] })}
        availableAuthors={authors}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByLabelText(/meaning/i)).toBeInTheDocument()
  })

  it('turns semantic search on', async () => {
    const onChange = vi.fn()
    render(
      <DashboardFilterBar
        filters={baseFilters({ keywords: ['hiring'] })}
        availableAuthors={authors}
        onChange={onChange}
      />,
    )
    await userEvent.click(screen.getByLabelText(/meaning/i))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ semantic: true }))
  })
})
