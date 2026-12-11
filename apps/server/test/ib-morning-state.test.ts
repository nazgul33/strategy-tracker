import { describe, expect, test } from 'bun:test'
import { noticeOnce } from '../src/pipeline/ib-morning-state'

describe('noticeOnce', () => {
  test('a second notice of the same key today is still suppressed', () => {
    const repos = {}
    expect(noticeOnce(repos, 'market-closed|2026-12-11', '2026-12-11')).toBe(true)
    expect(noticeOnce(repos, 'list-error|2026-12-11', '2026-12-11')).toBe(true)
    expect(noticeOnce(repos, 'market-closed|2026-12-11', '2026-12-11')).toBe(false)
    expect(noticeOnce(repos, 'list-error|2026-12-11', '2026-12-11')).toBe(false)
  })

  test('a key of yesterday is forgotten once today\'s first notice is asked', () => {
    const repos = {}
    expect(noticeOnce(repos, 'market-closed|2026-12-10', '2026-12-10')).toBe(true)
    expect(noticeOnce(repos, 'market-closed|2026-12-11', '2026-12-11')).toBe(true)
    // the memory of yesterday is gone: asking its key again is a first time
    expect(noticeOnce(repos, 'market-closed|2026-12-10', '2026-12-10')).toBe(true)
  })

  test('a key asked without a day is never pruned', () => {
    const repos = {}
    expect(noticeOnce(repos, 'closes-gave-up|AAA|2026-12-01')).toBe(true)
    expect(noticeOnce(repos, 'market-closed|2026-12-11', '2026-12-11')).toBe(true)
    expect(noticeOnce(repos, 'closes-gave-up|AAA|2026-12-01')).toBe(false)
  })

  test('repositories objects keep separate memories', () => {
    expect(noticeOnce({}, 'k|2026-12-11', '2026-12-11')).toBe(true)
    expect(noticeOnce({}, 'k|2026-12-11', '2026-12-11')).toBe(true)
  })
})
