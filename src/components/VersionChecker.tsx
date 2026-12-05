'use client'

import { useEffect, useState, useCallback } from 'react'
import { usePathname } from 'next/navigation'
import {
  CURRENT_HASH,
  DISMISSED_VERSION_POPUP_HASH_KEY,
  fetchVersionInfo,
  NOTIFIED_VERSION_HASH_KEY,
  notifyVersionUpdateDetected,
  syncCachedVersionUpdate,
  type VersionInfo,
} from '@/lib/versionService'
import { formatShortVersionHash } from '@/lib/versionUtils'

export default function VersionChecker() {
  const pathname = usePathname()
  const [serverVersion, setServerVersion] = useState<VersionInfo | null>(null)
  const [showModal, setShowModal] = useState(false)

  const checkVersion = useCallback(async () => {
    if (pathname === '/game-realtime') return
    try {
      const data = await fetchVersionInfo()
      if (!data) return

      syncCachedVersionUpdate(data)

      if (data.hash === CURRENT_HASH) {
        return
      }

      notifyVersionUpdateDetected(data)

      const notified = localStorage.getItem(NOTIFIED_VERSION_HASH_KEY)
      const dismissed = localStorage.getItem(DISMISSED_VERSION_POPUP_HASH_KEY)
      if (notified === data.hash || dismissed === data.hash) return

      setServerVersion(data)
      setShowModal(true)
    } catch {
      // Fail silently
    }
  }, [pathname])

  useEffect(() => {
    const initTimeout = setTimeout(checkVersion, 5000)

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') checkVersion()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      clearTimeout(initTimeout)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [checkVersion])

  const handleLater = useCallback(() => {
    if (serverVersion) {
      localStorage.setItem(DISMISSED_VERSION_POPUP_HASH_KEY, serverVersion.hash)
    }
    setShowModal(false)
  }, [serverVersion])

  useEffect(() => {
    if (!showModal) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleLater()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showModal, handleLater])

  const handleUpdate = () => {
    if (serverVersion) localStorage.setItem(NOTIFIED_VERSION_HASH_KEY, serverVersion.hash)
    window.location.reload()
  }

  if (!showModal || !serverVersion) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="version-update-title"
      onClick={handleLater}
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[360px] rounded-2xl overflow-hidden shadow-2xl"
        style={{ background: 'linear-gradient(180deg, #1a1a2e 0%, #16162a 100%)', border: '1px solid rgba(255,255,255,0.08)' }}
      >
        <div className="h-1 w-full bg-gradient-to-r from-red-500 via-orange-500 to-red-500" />

        <div className="p-5 sm:p-6">
          <div className="flex justify-center mb-3.5 sm:mb-4">
            <span className="px-3 py-1 rounded-full text-xs font-bold tracking-wide uppercase bg-red-500/20 text-red-400 border border-red-500/30">
              ⚡ Bản cập nhật mới
            </span>
          </div>

          <h2 id="version-update-title" className="text-center text-base sm:text-lg font-bold text-white mb-2">
            Đã có phiên bản Web mới
          </h2>

          <p className="text-center text-xs sm:text-sm text-gray-400 mb-4">
            {serverVersion.description}
          </p>

          <div className="flex items-center justify-center gap-2 mb-4 sm:mb-5">
            <span className="px-2.5 py-1 rounded-lg bg-gray-800 text-gray-400 text-xs font-mono">
              #{formatShortVersionHash(CURRENT_HASH)}
            </span>
            <svg className="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
            </svg>
            <span className="px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-red-500/20 text-red-300">
              #{formatShortVersionHash(serverVersion.hash)}
            </span>
          </div>

          {serverVersion.changelog.length > 0 && (
            <div className="bg-white/5 rounded-xl p-3 sm:p-3.5 mb-4 sm:mb-5">
              <p className="text-[11px] sm:text-xs font-semibold text-gray-300 mb-1.5 sm:mb-2 uppercase tracking-wider">
                Nội dung cập nhật:
              </p>
              <ul className="space-y-1.5">
                {serverVersion.changelog.map((item, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs sm:text-sm text-gray-300">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full flex-shrink-0 bg-red-400" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={handleLater}
              className="flex-1 py-2.5 sm:py-3 rounded-xl font-semibold text-xs sm:text-sm text-gray-300 bg-white/10 hover:bg-white/15 border border-white/10 transition-all duration-200 active:scale-[0.98]"
            >
              Để sau
            </button>
            <button
              type="button"
              onClick={handleUpdate}
              className="flex-1 py-2.5 sm:py-3 rounded-xl font-semibold text-xs sm:text-sm text-white transition-all duration-200 active:scale-[0.98] bg-gradient-to-r from-red-600 to-orange-600 hover:from-red-500 hover:to-orange-500 shadow-lg shadow-red-500/20"
            >
              Tải lại ngay
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
