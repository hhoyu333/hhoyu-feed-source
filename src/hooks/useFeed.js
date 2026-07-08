import { useCallback } from 'react'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { generateId } from '../utils.js'

const PAGE_SIZE = 20

function readCookie(name) {
  return document.cookie
    .split('; ')
    .find(row => row.startsWith(name + '='))
    ?.split('=')[1]
}

async function getCsrfToken() {
  const existing = readCookie('csrf_token')
  if (existing) return decodeURIComponent(existing)
  const res = await fetch('/api/csrf', { credentials: 'include' })
  if (!res.ok) return ''
  const data = await res.json().catch(() => null)
  return data?.csrfToken || readCookie('csrf_token') || ''
}

// ── XHR-based upload with progress support + retry (C5 fix) ──
// Retries on network errors with exponential backoff (1s, 2s, 4s)
// Max 2 retries (3 total attempts). Timeout allows large direct video uploads.
// Server errors (4xx/5xx) are NOT retried — only network failures.
// ⭐ S4 fix: uses withCredentials to send httpOnly cookie (no localStorage token)
async function uploadWithProgress(url, formData, onProgress, maxRetries = 2) {
  const csrfToken = await getCsrfToken()
  return new Promise((resolve, reject) => {
    let attempt = 0
    
    function tryUpload() {
      attempt++
      if (attempt > 1) console.log(`[Upload] Retry ${attempt - 1}/${maxRetries}`)
      
      const xhr = new XMLHttpRequest()
      xhr.open('POST', url)
      xhr.withCredentials = true  // ⭐ Send httpOnly cookie automatically
      if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken)
      
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) {
          onProgress(Math.round((e.loaded / e.total) * 100))
        }
      }
      xhr.timeout = 10 * 60 * 1000
      
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText)
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(data)
          } else {
            // Server errors (4xx/5xx): do NOT retry — the server rejected it
            reject(new Error(data.error || `上传失败 (${xhr.status})`))
          }
        } catch { reject(new Error('服务器返回格式错误')) }
      }
      
      xhr.onerror = () => {
        if (attempt <= maxRetries) {
          const delay = Math.pow(2, attempt - 1) * 1000  // 1s, 2s, 4s
          console.warn(`[Upload] Network error, retrying in ${delay / 1000}s (${attempt}/${maxRetries})`)
          setTimeout(tryUpload, delay)
        } else {
          reject(new Error(`网络错误，上传失败（已重试 ${maxRetries} 次）`))
        }
      }
      
      xhr.ontimeout = () => {
        if (attempt <= maxRetries) {
          const delay = Math.pow(2, attempt - 1) * 1000
          console.warn(`[Upload] Timeout, retrying in ${delay / 1000}s (${attempt}/${maxRetries})`)
          setTimeout(tryUpload, delay)
        } else {
          reject(new Error(`上传超时（已重试 ${maxRetries} 次）`))
        }
      }
      
      xhr.send(formData)
    }
    
    tryUpload()
  })
}

export function useFeed(currentUser, apiCall, isLoggedIn, tab = 'for-you') {
  const queryClient = useQueryClient()
  const feedKey = ['feed', tab, isLoggedIn]

  const pollMediaJob = useCallback((jobId) => {
    if (!jobId || !apiCall) return
    let attempts = 0
    const timer = setInterval(async () => {
      attempts += 1
      try {
        const job = await apiCall(`/api/media-jobs/${jobId}`)
        if (job?.status === 'completed' || job?.status === 'failed') {
          clearInterval(timer)
          queryClient.invalidateQueries({ queryKey: ['feed'] })
        }
      } catch {
        clearInterval(timer)
      }
      if (attempts >= 40) clearInterval(timer)
    }, 3000)
  }, [apiCall, queryClient])

  // ── Fetch feed via useInfiniteQuery (true server-side pagination) ──
  const {
    data,
    isLoading: feedLoading,
    isFetching,
    isFetchingNextPage,
    error: feedError,
    fetchNextPage,
    hasNextPage,
    refetch: fetchFeed,
  } = useInfiniteQuery({
    queryKey: feedKey,
    queryFn: async ({ pageParam = 0 }) => {
      if (!apiCall) throw new Error('API 未初始化')
      const resp = await apiCall(`/api/feed?limit=${PAGE_SIZE}&offset=${pageParam}&tab=${tab}`)
      // Merge imaging cases at the top of first page only
      let posts = resp.feed || []
      if (pageParam === 0) {
        try {
          const imagingCases = await apiCall('/api/imaging/cases/feed')
          if (Array.isArray(imagingCases) && imagingCases.length > 0) {
            posts = [...imagingCases, ...posts]
          }
        } catch { /* ignore if imaging not available */ }
      }
      return { posts, hasMore: resp.hasMore ?? false }
    },
    getNextPageParam: (lastPage, allPages) => {
      if (!lastPage.hasMore) return undefined
      return allPages.length * PAGE_SIZE
    },
    initialPageParam: 0,
    enabled: !!apiCall,
    staleTime: 30_000,
  })

  // Flatten all pages into a single feed array
  const feed = data?.pages?.flatMap(p => p.posts) ?? []
  const feedReady = !feedLoading
  const feedErrMsg = feedError?.message || null

  // ── Force refresh: reset pagination to page 0 and refetch ──
  const refreshFeed = useCallback(async () => {
    // Reset cache to first page only (discard all subsequent pages)
    queryClient.setQueryData(feedKey, (old) => {
      if (!old?.pages?.length) return old
      return { pages: [old.pages[0]], pageParams: [old.pageParams[0]] }
    })
    // Then refetch from server
    return fetchFeed()
  }, [feedKey, fetchFeed, queryClient])

  // ── Post: send to API, optimistically prepend to first page cache ──
  const handlePost = useCallback(async (content, images = [], video = null, shareCost = 0, videoPoster = null, onProgress = null, existingVideoUrl = null, visibility = 'public') => {
    try {
      if (isLoggedIn && apiCall) {
        const fd = new FormData()
        fd.append('content', content)
        fd.append('shareCost', String(shareCost))
        fd.append('visibility', visibility)
        for (let i = 0; i < images.length; i++) {
          try {
            const [header, b64] = images[i].split(',')
            const mime = (header.match(/:(.*?);/) || [])[1] || 'image/webp'
            const bytes = atob(b64)
            const arr = new Uint8Array(bytes.length)
            for (let j = 0; j < bytes.length; j++) arr[j] = bytes.charCodeAt(j)
            const blob = new Blob([arr], { type: mime })
            fd.append('images', blob, `img_${Date.now()}_${i}.webp`)
          } catch (err) {
            console.error('[handlePost] image conversion failed:', err.message, 'image index:', i)
          }
        }
        if (video) {
          // ⭐ If video is a File object, append directly (no data-URL round-trip)
          if (video instanceof File) {
            fd.append('video', video, video.name || 'video.mp4')
          } else {
            // Backward compat: data URL string → Blob
            try {
              const [vHeader, vB64] = video.split(',')
              const vMime = (vHeader.match(/:(.*?);/) || [])[1] || 'video/mp4'
              const vBytes = atob(vB64)
              const vArr = new Uint8Array(vBytes.length)
              for (let k = 0; k < vBytes.length; k++) vArr[k] = vBytes.charCodeAt(k)
              const vBlob = new Blob([vArr], { type: vMime })
              fd.append('video', vBlob, `vid_${Date.now()}.mp4`)
            } catch (err) {
              console.error('[handlePost] video conversion failed:', err.message)
            }
          }
          if (videoPoster instanceof File) {
            fd.append('videoPoster', videoPoster, videoPoster.name || 'video-poster.jpg')
          }
        }
        if (!video && existingVideoUrl) {
          fd.append('video_url', existingVideoUrl)
        }
        const result = onProgress
          ? await uploadWithProgress('/api/posts', fd, onProgress)
          : await apiCall('/api/posts', { method: 'POST', body: fd, headers: {} })
        if (result.balance !== undefined) {
          window.dispatchEvent(new CustomEvent('coin-balance-changed', { detail: result.balance }))
        }
        const newPost = {
          id: result.id ? (String(result.id).startsWith('p') ? String(result.id) : 'p' + result.id) : generateId(),
          userId: currentUser.id,
          userName: result.userName || currentUser.name,
          userHandle: result.userHandle || currentUser.handle,
          avatar: result.userAvatar || currentUser.avatar,
          content: result.content || content,
          images: result.images || [],
          video: result.video_url || null,
          videoPoster: result.videoPoster || null,
          mediaJobId: result.mediaJobId || null,
          mediaStatus: result.mediaStatus || 'none',
          likes: 0, liked: false, comments: 0, shares: 0,
          bookmarks: 0, bookmarked: false, retweets: 0, retweeted: false,
          shareCost,
          visibility: result.visibility || visibility || 'public',
          createdAt: Date.now(),
          replies: [],
        }
        queryClient.setQueryData(feedKey, (old) => {
          if (!old) return old
          const pages = [...old.pages]
          if (pages.length > 0) {
            pages[0] = { ...pages[0], posts: [newPost, ...pages[0].posts] }
          }
          return { pages, pageParams: old.pageParams }
        })
        if (result.mediaJobId) pollMediaJob(result.mediaJobId)
        return true
      }
      // Fallback: no API
      queryClient.setQueryData(feedKey, (old) => {
        if (!old) return old
        const pages = [...old.pages]
        if (pages.length > 0) {
          pages[0] = { ...pages[0], posts: [{
            id: generateId(), userId: currentUser.id,
            userName: currentUser.name, userHandle: currentUser.handle,
            avatar: currentUser.avatar, content: content || '',
            images, video, likes: 0, liked: false, comments: 0, shares: 0,
            bookmarks: 0, bookmarked: false, retweets: 0, retweeted: false,
            createdAt: Date.now(), replies: [],
          }, ...pages[0].posts] }
        }
        return { pages, pageParams: old.pageParams }
      })
      return true
    } catch (err) {
      console.error('Post error:', err)
      // ⭐ H3 fix: Re-throw API errors so the caller (PostModal) can show
      // the actual server error message (e.g. "视频文件过大" instead of "发布失败，请重试").
      // Only return false for the non-API fallback path which has no server.
      if (isLoggedIn && apiCall) throw err
      return false
    }
  }, [currentUser, isLoggedIn, apiCall, tab, pollMediaJob])

  const handleArticlePost = useCallback(async ({ articleTitle, articleHtml, articleText, shareCost = 0 }) => {
    if (!isLoggedIn || !apiCall) return false
    try {
      const fd = new FormData()
      fd.append('postType', 'article')
      fd.append('articleTitle', articleTitle)
      fd.append('articleHtml', articleHtml)
      fd.append('articleText', articleText)
      fd.append('content', articleText.slice(0, 300))
      fd.append('shareCost', String(shareCost))
      const result = await apiCall('/api/posts', { method: 'POST', body: fd, headers: {} })
      if (result.balance !== undefined) {
        window.dispatchEvent(new CustomEvent('coin-balance-changed', { detail: result.balance }))
      }
      const newPost = {
        id: result.id ? (String(result.id).startsWith('p') ? String(result.id) : 'p' + result.id) : generateId(),
        userId: currentUser.id,
        userName: result.userName || currentUser.name,
        userHandle: result.userHandle || currentUser.handle,
        avatar: result.userAvatar || currentUser.avatar,
        content: result.content || articleText.slice(0, 300),
        postType: result.postType || 'article',
        articleTitle: result.articleTitle || articleTitle,
        articleHtml: result.articleHtml || articleHtml,
        images: result.images || [],
        video: null,
        likes: 0, liked: false, comments: 0, shares: 0,
        bookmarks: 0, bookmarked: false, retweets: 0, retweeted: false,
        shareCost,
        createdAt: Date.now(),
        replies: [],
      }
      queryClient.setQueryData(feedKey, (old) => {
        if (!old?.pages?.length) return old
        const pages = [...old.pages]
        pages[0] = { ...pages[0], posts: [newPost, ...pages[0].posts] }
        return { pages, pageParams: old.pageParams }
      })
      return true
    } catch (err) {
      console.error('Article post error:', err)
      throw err
    }
  }, [currentUser, isLoggedIn, apiCall, feedKey, queryClient])

  // ── Delete ──
  const handleDelete = useCallback((tweetId) => {
    if (isLoggedIn && apiCall && tweetId.startsWith('p')) {
      apiCall('/api/posts/' + tweetId, { method: 'DELETE' }).catch(() => {})
    }
    queryClient.setQueryData(feedKey, (old) => {
      if (!old) return old
      const pages = old.pages.map(page => ({
        ...page,
        posts: page.posts.filter(t => t.id !== tweetId)
      }))
      return { pages, pageParams: old.pageParams }
    })
  }, [isLoggedIn, apiCall, tab])

  // ── Like (optimistic + rollback with server verification) ──
  const handleLike = useCallback((tweetId) => {
    queryClient.setQueryData(feedKey, (old) => {
      if (!old) return old
      const pages = old.pages.map(page => ({
        ...page,
        posts: page.posts.map(t =>
          t.id === tweetId ? { ...t, liked: !t.liked, likes: t.liked ? t.likes - 1 : t.likes + 1 } : t
        )
      }))
      return { pages, pageParams: old.pageParams }
    })
    if (isLoggedIn && apiCall && tweetId.startsWith('p')) {
      apiCall('/api/posts/' + tweetId + '/like', { method: 'POST' })
        .then((data) => {
          // ⭐ U2 fix: override with server-returned authoritative like count
          if (data && typeof data.likes === 'number') {
            queryClient.setQueryData(feedKey, (old) => {
              if (!old) return old
              const pages = old.pages.map(page => ({
                ...page,
                posts: page.posts.map(t =>
                  t.id === tweetId ? { ...t, liked: !!data.liked, likes: data.likes } : t
                )
              }))
              return { pages, pageParams: old.pageParams }
            })
          }
          window.dispatchEvent(new CustomEvent('new-notification'))
        })
        .catch(() => {
        queryClient.invalidateQueries({ queryKey: ['feed'], exact: false })
        queryClient.setQueryData(feedKey, (old) => {
          if (!old) return old
          const pages = old.pages.map(page => ({
            ...page,
            posts: page.posts.map(t =>
              t.id === tweetId ? { ...t, liked: !t.liked, likes: t.liked ? t.likes - 1 : t.likes + 1 } : t
            )
          }))
          return { pages, pageParams: old.pageParams }
        })
      })
    }
  }, [isLoggedIn, apiCall, tab])

  // ── Comment (optimistic + rollback) ──
  const handleComment = useCallback((tweetId, replyText) => {
    if (!replyText) return tweetId
    const optimisticReply = {
      id: generateId(), userId: currentUser.id,
      userName: currentUser.name, userHandle: currentUser.handle,
      content: replyText, createdAt: Date.now(),
    }
    queryClient.setQueryData(feedKey, (old) => {
      if (!old) return old
      const pages = old.pages.map(page => ({
        ...page,
        posts: page.posts.map(t =>
          t.id === tweetId ? { ...t, comments: t.comments + 1, replies: [...(t.replies || []), optimisticReply] } : t
        )
      }))
      return { pages, pageParams: old.pageParams }
    })
    if (isLoggedIn && apiCall && tweetId.startsWith('p')) {
      apiCall('/api/posts/' + tweetId + '/reply', { method: 'POST', body: JSON.stringify({ content: replyText }) })
        .then((serverReply) => {
          // ⭐ U1 fix: replace optimistic reply with server-verified reply
          // The server returns the real reply with the real ID
          if (serverReply?.id) {
            queryClient.setQueryData(feedKey, (old) => {
              if (!old) return old
              const pages = old.pages.map(page => ({
                ...page,
                posts: page.posts.map(t => {
                  if (t.id !== tweetId) return t
                  return {
                    ...t,
                    replies: (t.replies || []).map(r =>
                      r.id === optimisticReply.id ? { ...serverReply, userId: 'u' + String(serverReply.userId).replace(/^u/, '') } : r
                    )
                  }
                })
              }))
              return { pages, pageParams: old.pageParams }
            })
          }
          window.dispatchEvent(new CustomEvent('new-notification'))
        })
        .catch(() => {
          queryClient.setQueryData(feedKey, (old) => {
            if (!old) return old
            const pages = old.pages.map(page => ({
              ...page,
              posts: page.posts.map(t =>
                t.id === tweetId ? {
                  ...t, comments: Math.max(0, t.comments - 1),
                  replies: (t.replies || []).filter(r => r.id !== optimisticReply.id)
                } : t
              )
            }))
            return { pages, pageParams: old.pageParams }
          })
        })
    }
    return null
  }, [currentUser, isLoggedIn, apiCall, tab])

  // ── Bookmark (optimistic + rollback) ──
  const handleBookmark = useCallback((tweetId) => {
    queryClient.setQueryData(feedKey, (old) => {
      if (!old) return old
      const pages = old.pages.map(page => ({
        ...page,
        posts: page.posts.map(t =>
          t.id === tweetId ? { ...t, bookmarked: !t.bookmarked, bookmarks: t.bookmarked ? t.bookmarks - 1 : t.bookmarks + 1 } : t
        )
      }))
      return { pages, pageParams: old.pageParams }
    })
    if (isLoggedIn && apiCall && tweetId.startsWith('p')) {
      apiCall('/api/posts/' + tweetId + '/bookmark', { method: 'POST' })
        .then((data) => {
          if (data && typeof data.bookmarks === 'number') {
            queryClient.setQueryData(feedKey, (old) => {
              if (!old) return old
              const pages = old.pages.map(page => ({
                ...page,
                posts: page.posts.map(t =>
                  t.id === tweetId ? { ...t, bookmarked: !!data.bookmarked, bookmarks: data.bookmarks } : t
                )
              }))
              return { pages, pageParams: old.pageParams }
            })
          }
          window.dispatchEvent(new CustomEvent('new-notification'))
        })
        .catch(() => {
        queryClient.setQueryData(feedKey, (old) => {
          if (!old) return old
          const pages = old.pages.map(page => ({
            ...page,
            posts: page.posts.map(t =>
              t.id === tweetId ? { ...t, bookmarked: !t.bookmarked, bookmarks: t.bookmarked ? t.bookmarks - 1 : t.bookmarks + 1 } : t
            )
          }))
          return { pages, pageParams: old.pageParams }
        })
      })
    }
  }, [isLoggedIn, apiCall, tab])

  // ── Retweet (optimistic toggle + rollback) ──
  const handleRetweet = useCallback((tweetId) => {
    let wasRetweeted = false
    let originalTweet = null
    const retweetedByMe = {
      userId: currentUser.id,
      userName: currentUser.name,
      userHandle: currentUser.handle,
      avatar: currentUser.avatar || null,
    }
    queryClient.setQueryData(feedKey, (old) => {
      if (!old) return old
      for (const page of old.pages) {
        const found = page.posts.find(t => t.id === tweetId)
        if (found) {
          wasRetweeted = !!found.retweeted
          originalTweet = found
          break
        }
      }
      const nextRetweeted = !wasRetweeted
      const movedRetweet = originalTweet && nextRetweeted
        ? {
            ...originalTweet,
            feedItemId: `${tweetId}:retweet:${currentUser.id}:${Date.now()}`,
            retweeted: true,
            retweets: (originalTweet.retweets || 0) + 1,
            retweetedBy: retweetedByMe,
            createdAt: Date.now(),
          }
        : null
      const pages = old.pages.map(page => ({
        ...page,
        posts: page.posts
          .filter(t => !(t.id === tweetId && t.retweetedBy?.userId === currentUser.id))
          .map(t =>
            t.id === tweetId
              ? { ...t, retweeted: nextRetweeted, retweets: nextRetweeted ? t.retweets + 1 : Math.max(0, t.retweets - 1) }
              : t
          )
      }))
      if (movedRetweet && pages.length > 0) {
        pages[0] = {
          ...pages[0],
          posts: [movedRetweet, ...pages[0].posts.filter(t => t.id !== tweetId)]
        }
      }
      return { pages, pageParams: old.pageParams }
    })
    if (isLoggedIn && apiCall && tweetId.startsWith('p')) {
      apiCall('/api/posts/' + tweetId + '/retweet', { method: 'POST' })
        .then((data) => {
          if (data && typeof data.retweets === 'number') {
            queryClient.setQueryData(feedKey, (old) => {
              if (!old) return old
              const pages = old.pages.map(page => ({
                ...page,
                posts: page.posts.map(t =>
                  t.id === tweetId
                    ? {
                        ...t,
                        retweeted: !!data.retweeted,
                        retweets: data.retweets,
                        retweetedBy: data.retweeted && t.retweetedBy?.userId === currentUser.id ? (data.retweetedBy || t.retweetedBy) : t.retweetedBy,
                        createdAt: data.retweeted && t.retweetedBy?.userId === currentUser.id && data.retweetedAt
                          ? new Date(data.retweetedAt.replace(' ', 'T')).getTime()
                          : t.createdAt,
                      }
                    : t
                )
              }))
              return { pages, pageParams: old.pageParams }
            })
            queryClient.invalidateQueries({ queryKey: ['feed'], exact: false })
          }
          window.dispatchEvent(new CustomEvent('new-notification'))
        })
        .catch(() => {
        queryClient.setQueryData(feedKey, (old) => {
          if (!old) return old
          const pages = old.pages.map(page => ({
            ...page,
            posts: page.posts.map(t =>
              t.id === tweetId ? { ...t, retweeted: !t.retweeted, retweets: t.retweeted ? t.retweets - 1 : t.retweets + 1 } : t
            )
          }))
          return { pages, pageParams: old.pageParams }
        })
      })
    }
  }, [currentUser, isLoggedIn, apiCall, tab])

  return {
    feed, feedReady, feedError: feedErrMsg, fetchFeed, refreshFeed, isFetching,
    fetchNextPage, hasNextPage: !!hasNextPage, isFetchingNextPage,
    handlePost, handleArticlePost, handleDelete, handleLike, handleComment, handleBookmark, handleRetweet,
  }
}
