# Mobile FAB + Right Sidebar & PC Creator Button

> **For Hermes:** Use subagent-driven-development to implement this plan task-by-task.

**Goal:** Add a floating action button (FAB) on mobile at bottom-right that opens a right-side drawer with Trending topics and Follow suggestions, and add a Creator button in the PC left sidebar that navigates to the CreatorPage.

**Architecture:**
- Mobile: New `RightSidebarDrawer.jsx` component reused from `Trending.jsx` content, triggered by a FAB positioned at bottom-right above the tab bar.
- PC: Add a "创作者" nav item to `Sidebar.jsx` navItems array, navigates to `page === 'creator'` which already renders `CreatorPage` in App.jsx.

**Tech Stack:** React + Tailwind CSS (Vite SPA)

---

### Task 1: Create RightSidebarDrawer component

**Objective:** Create a mobile drawer component that slides in from the right, containing trending topics and user suggestions (reuses trending rendering logic).

**Files:**
- Create: `src/components/RightSidebarDrawer.jsx`

**Step 1: Write the component**

Create a new drawer component that:
- Is fixed position, full height, slides from right
- Has a semi-transparent backdrop
- Contains a scrollable content area with:
  - A header with close button
  - Trending topics section (same data as Trending.jsx)
  - Recommended users section (same data as Trending.jsx)
- Uses a transition/animation for the drawer slide-in
- Responsive: only shown on mobile (`lg:hidden`)

```jsx
import { memo, useState, useEffect } from 'react'
import { extractHashtags, FEED_HASHTAGS } from '../utils.js'

function RightSidebarDrawer({ open, onClose, feed, following, onFollow, onHashtagClick, apiCall }) {
  const [suggestions, setSuggestions] = useState([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!open || !apiCall) return
    setLoading(true)
    const token = localStorage.getItem('token')
    const headers = token ? { Authorization: 'Bearer ' + token } : {}
    fetch('/api/users/suggestions', { headers })
      .then(r => r.json())
      .then(data => setSuggestions(Array.isArray(data) ? data : []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [open, apiCall])

  const trendingTopics = (() => {
    const tagCounts = {}
    if (Array.isArray(feed) && feed.length > 0) {
      feed.forEach(post => {
        const tags = extractHashtags(post.content || '')
        tags.forEach(tag => tagCounts[tag] = (tagCounts[tag] || 0) + 1)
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
  })()

  return (
    <>
      {/* Backdrop */}
      {open && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
          onClick={onClose}
        />
      )}
      {/* Drawer */}
      <div
        className={`lg:hidden fixed top-0 right-0 z-50 h-full w-80 bg-white shadow-2xl transform transition-transform duration-300 ease-in-out ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white/90 backdrop-blur-md border-b border-gray-200 px-4 py-3 flex items-center justify-between">
          <h2 className="font-extrabold text-lg">发现更多</h2>
          <button
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-gray-100 transition-colors"
          >
            <svg className="w-5 h-5 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="overflow-y-auto h-[calc(100%-56px)] px-4 py-4 space-y-4">
          {/* Trending */}
          <div className="bg-gray-50 rounded-2xl">
            <h3 className="font-extrabold text-base px-4 py-3 border-b border-gray-100">趋势 · 口腔行业</h3>
            <div>
              {trendingTopics.length === 0 ? (
                <div className="px-4 py-6 text-center text-sm text-gray-400">发布带 #话题 的动态来上热门</div>
              ) : (
                trendingTopics.map((t, i) => {
                  const isHot = i < 3
                  return (
                    <div
                      key={i}
                      onClick={() => { onHashtagClick?.(t.hashtag); onClose() }}
                      className="flex justify-between items-start px-4 py-3 cursor-pointer hover:bg-gray-100 transition-colors"
                    >
                      <div className="flex flex-col gap-0.5">
                        <span className="text-xs text-gray-500">{isHot ? '🔥 ' : ''}热门话题</span>
                        <span className="font-bold text-sm text-blue-600">{t.hashtag}</span>
                        <span className="text-xs text-gray-500">热力值 {t.count}</span>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {/* Who to follow */}
          <div className="bg-gray-50 rounded-2xl">
            <h3 className="font-extrabold text-base px-4 py-3 border-b border-gray-100">推荐关注</h3>
            <div>
              {loading ? (
                <div className="px-4 py-6 text-center text-sm text-gray-400">加载中...</div>
              ) : suggestions.length === 0 ? (
                <div className="px-4 py-6 text-center text-sm text-gray-400">暂无推荐</div>
              ) : (
                suggestions.map(u => {
                  const isFollowed = following.has(u.id)
                  const avatarText = (u.display_name || u.username || '?').charAt(0).toUpperCase()
                  return (
                    <div key={u.id} className="flex items-center justify-between px-4 py-3 hover:bg-gray-100 transition-colors">
                      <div className="flex items-center gap-3 min-w-0">
                        {u.avatar ? (
                          <img src={u.avatar} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white text-sm font-bold shrink-0">
                            {avatarText}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-gray-900 truncate">{u.display_name || u.username}</div>
                          <div className="text-sm text-gray-500 truncate">@{u.username}</div>
                        </div>
                      </div>
                      <button
                        onClick={() => { onFollow(u.id); onClose() }}
                        className={`text-sm font-bold rounded-full px-4 py-1.5 transition-colors shrink-0 ${
                          isFollowed
                            ? 'bg-white text-black border border-gray-300 hover:border-red-300 hover:text-red-500 hover:bg-red-50'
                            : 'bg-black text-white hover:bg-gray-800'
                        }`}
                      >
                        {isFollowed ? '已关注' : '关注'}
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

export default memo(RightSidebarDrawer)
```

**Step 2: Create the file**

Write this component to `src/components/RightSidebarDrawer.jsx`.

---

### Task 2: Add right sidebar drawer state and FAB to App.jsx

**Objective:** Add state for the drawer, render the FAB on mobile, render the drawer component, and wire up the Trending feed/following/follow/hashtagClick props.

**Files:**
- Modify: `src/App.jsx` (add import, state, FAB, drawer)

**Step 1: Add import at the top**

After line 20 (`import MobileTabBar from './components/MobileTabBar.jsx'`), add:
```jsx
import RightSidebarDrawer from './components/RightSidebarDrawer.jsx'
```

**Step 2: Add state variable**

After line 137 (`const [coinBalance, setCoinBalance] = useState(user?.coinBalance ?? 0)`), add:
```jsx
const [rightDrawerOpen, setRightDrawerOpen] = useState(false)
```

**Step 3: Render the drawer**

After the `<Trending .../>` component (around line 409), add:
```jsx
      {/* Mobile right sidebar drawer */}
      <RightSidebarDrawer
        open={rightDrawerOpen}
        onClose={() => setRightDrawerOpen(false)}
        feed={feed}
        following={following}
        onFollow={handleFollow}
        onHashtagClick={handleHashtagClick}
        apiCall={apiCall}
      />
```

**Step 4: Add the FAB (floating action button)**

Between the `<MobileTabBar ...>` component and the closing `</div>` (around line 502), add a fixed-position button:
```jsx
      {/* Mobile: floating discover button (opens right sidebar) */}
      {!rightDrawerOpen && (
        <button
          onClick={() => setRightDrawerOpen(true)}
          className="lg:hidden fixed bottom-20 right-5 z-30 w-12 h-12 bg-white border border-gray-200 rounded-full shadow-lg flex items-center justify-center hover:bg-gray-50 active:scale-90 transition-all duration-200"
          aria-label="发现更多"
        >
          <svg className="w-6 h-6 text-blue-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" />
          </svg>
        </button>
      )}
```

---

### Task 3: Add Creator button to PC left sidebar

**Objective:** Add a "创作者" navigation button in the Sidebar.jsx component, visible on PC and mobile, that navigates to the CreatorPage. Use the same sparkle/creator icon consistent with the MobileTabBar.

**Files:**
- Modify: `src/components/Sidebar.jsx`

**Step 1: Add creator nav item**

In `buildNavItems` function (around line 84-121), after the user-specific items are added (after the closing `}` at line 118), add the creator button to all users (logged in or not):

Actually, the creator button should be available for all logged-in users. Let's add it as a separate item in the navigation list, after the role-dynamic items.

In the `buildNavItems` function, after the `if (user) { ... }` block closes (around line 118), add:
```jsx
  // Creator button — available for all logged-in users
  if (user) {
    items.push({
      id: 'creator',
      label: '创作者',
      icon: (active) => (
        <svg className="w-6 h-6 lg:w-7 lg:h-7" fill={active ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={active ? 0 : 2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09zM18.259 8.715L18 9.75l-.259-1.035a3.375 3.375 0 00-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 002.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 002.455 2.456L21.75 6l-1.036.259a3.375 3.375 0 00-2.455 2.456zM16.894 20.567L16.5 21.75l-.394-1.183a2.25 2.25 0 00-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 001.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 001.423 1.423l1.183.394-1.183.394a2.25 2.25 0 00-1.423 1.423z" />
        </svg>
      ),
    })
  }
```

This uses the same sparkle icon as the MobileTabBar's "创作者" tab.

**Important:** Place this after the jobs/talent items and before the return statement, so the creator button appears at the end of the nav list for logged-in users.

---

### Task 4: Final verification

**Objective:** Verify both features work correctly.

**Steps:**

1. Run `npm run dev` and open in browser
2. On mobile view: verify the FAB appears at bottom-right, clicking it opens the right sidebar drawer with trending topics and user suggestions, clicking backdrop or close button closes it
3. On PC view: verify the "创作者" button appears in the left sidebar when logged in, clicking it navigates to the CreatorPage
4. Verify no console errors
5. Verify the FAB doesn't appear on PC (lg:hidden)
