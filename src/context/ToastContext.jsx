import { createContext, useContext, useState, useCallback, useRef } from 'react'

const ToastContext = createContext(null)

let toastId = 0

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const [confirmModal, setConfirmModal] = useState(null)
  const confirmResolve = useRef(null)

  // ── Toast (non-blocking, auto-dismiss) ──
  const toast = useCallback((message, type = 'info', duration = 3000) => {
    const id = ++toastId
    setToasts(prev => [...prev, { id, message, type }])
    if (duration > 0) {
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== id))
      }, duration)
    }
  }, [])

  const dismissToast = useCallback((id) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  // ── Confirm (modal, promise-based — replaces window.confirm) ──
  const confirm = useCallback((message) => {
    return new Promise((resolve) => {
      confirmResolve.current = resolve
      setConfirmModal({ message })
    })
  }, [])

  const handleConfirm = (result) => {
    setConfirmModal(null)
    if (confirmResolve.current) {
      confirmResolve.current(result)
      confirmResolve.current = null
    }
  }

  return (
    <ToastContext.Provider value={{ toast, confirm }}>
      {children}

      {/* Toast container — fixed bottom-center */}
      {toasts.length > 0 && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[200] flex flex-col items-center gap-2 pointer-events-none">
          {toasts.map(t => (
            <div
              key={t.id}
              onClick={() => dismissToast(t.id)}
              className={`pointer-events-auto px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium animate-slideUp cursor-pointer transition-all hover:scale-105 ${
                t.type === 'error' ? 'bg-red-500 text-white' :
                t.type === 'success' ? 'bg-green-500 text-white' :
                t.type === 'warning' ? 'bg-amber-500 text-white' :
                'bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900'
              }`}
            >
              {t.type === 'error' && '⚠️ '}
              {t.type === 'success' && '✅ '}
              {t.type === 'warning' && '⚡ '}
              {t.message}
            </div>
          ))}
        </div>
      )}

      {/* Confirm modal */}
      {confirmModal && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4"
          onClick={() => handleConfirm(false)}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
          <div className="relative bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-xs p-6 animate-fadeIn"
            onClick={e => e.stopPropagation()}>
            <p className="text-sm text-gray-700 dark:text-gray-300 mb-5 text-center leading-relaxed">
              {confirmModal.message}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => handleConfirm(false)}
                className="flex-1 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              >
                取消
              </button>
              <button
                onClick={() => handleConfirm(true)}
                className="flex-1 py-2.5 bg-red-500 hover:bg-red-600 text-white rounded-xl text-sm font-medium transition-colors"
              >
                确认
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Slide-up animation for toasts */}
      <style>{`
        @keyframes slideUp {
          from { opacity: 0; transform: translateY(16px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        .animate-slideUp { animation: slideUp 0.25s ease-out; }
        @keyframes fadeIn {
          from { opacity: 0; transform: scale(0.95); }
          to   { opacity: 1; transform: scale(1); }
        }
        .animate-fadeIn { animation: fadeIn 0.2s ease-out; }
      `}</style>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}
