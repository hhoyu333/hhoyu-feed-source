import { useMemo } from 'react'
import { extractHashtags, FEED_HASHTAGS } from '../utils.js'

/**
 * Shared hook — computes trending hashtags from feed data.
 * Deduplicated: previously identical logic appeared in App.jsx, Trending.jsx, RightSidebarDrawer.jsx.
 */
export function useTrendingHashtags(feed) {
  return useMemo(() => {
    const tagCounts = {}
    if (Array.isArray(feed)) {
      feed.forEach(post => {
        const tags = extractHashtags(post.content || '')
        tags.forEach(tag => { tagCounts[tag] = (tagCounts[tag] || 0) + 1 })
      })
    }
    const fromFeed = Object.entries(tagCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([tag, count]) => ({ hashtag: '#' + tag, count }))
    const existing = new Set(fromFeed.map(t => t.hashtag))
    const defaults = FEED_HASHTAGS
      .filter(t => !existing.has(t))
      .map(t => ({ hashtag: t, count: 0 }))
    return [...fromFeed, ...defaults].slice(0, 8)
  }, [feed])
}
