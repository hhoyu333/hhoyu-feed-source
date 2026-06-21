import { memo } from 'react'

// Twitter-style skeleton loading card
function Skeleton({ className = '' }) {
  return (
    <div className={`px-4 py-3 border-b border-gray-100 dark:border-gray-800 ${className}`}>
      <div className="flex gap-3">
        {/* Avatar skeleton */}
        <div className="w-10 h-10 rounded-full bg-gray-200 dark:bg-gray-700 animate-skeleton shrink-0" />
        <div className="flex-1 space-y-2">
          {/* Name + handle */}
          <div className="flex gap-2">
            <div className="h-4 w-24 bg-gray-200 dark:bg-gray-700 rounded animate-skeleton" />
            <div className="h-4 w-16 bg-gray-100 dark:bg-gray-800 rounded animate-skeleton" />
          </div>
          {/* Content lines */}
          <div className="h-4 w-full bg-gray-200 dark:bg-gray-700 rounded animate-skeleton" />
          <div className="h-4 w-3/4 bg-gray-100 dark:bg-gray-800 rounded animate-skeleton" />
          {/* Action bar */}
          <div className="flex gap-8 pt-2">
            <div className="h-4 w-8 bg-gray-100 dark:bg-gray-800 rounded animate-skeleton" />
            <div className="h-4 w-8 bg-gray-100 dark:bg-gray-800 rounded animate-skeleton" />
            <div className="h-4 w-8 bg-gray-100 dark:bg-gray-800 rounded animate-skeleton" />
            <div className="h-4 w-8 bg-gray-100 dark:bg-gray-800 rounded animate-skeleton" />
          </div>
        </div>
      </div>
    </div>
  )
}

// Renders N skeleton cards for page loading
function SkeletonFeed({ count = 5 }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} />
      ))}
    </>
  )
}

export default memo(Skeleton)
export { SkeletonFeed }
