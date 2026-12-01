import { useRef } from 'react'
import { Outlet, useMatch } from 'react-router'
import { BottomNavigation } from '@/components/layout/BottomNavigation'
import { Navbar } from '@/components/layout/Navbar'
import { ROUTES } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { useSearchViewport } from '@/features/search/useSearchViewport'
import { cn } from '@/lib/cn'

export function AppLayout() {
  const { user, isLoading } = useAuth()
  const isSearch = Boolean(useMatch(ROUTES.search))
  const layout = useRef<HTMLDivElement>(null)
  useSearchViewport(layout, isSearch)

  return (
    <div ref={layout} className={isSearch ? cn(
      'flex h-dvh min-h-[27rem] flex-col max-md:fixed max-md:inset-x-0 max-md:top-[var(--search-visible-top,0px)] max-md:h-[var(--search-visible-height,100dvh)] max-md:min-h-0 max-md:overflow-hidden',
      user?.accountType && 'max-md:pt-[env(safe-area-inset-top)]',
    ) : 'flex min-h-dvh flex-col'}>
      <a
        href="#main-content"
        className="sr-only z-50 rounded-md bg-white px-4 py-2 text-label text-primary-700 shadow-md focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Saltar al contenido
      </a>
      <Navbar user={user} isLoading={isLoading} searchLayout={isSearch} />
      <main id="main-content" className={isSearch
        ? 'flex min-h-0 flex-1 flex-col'
        : 'flex-1 pb-safe-nav md:pb-12'}>
        <Outlet />
      </main>
      <BottomNavigation accountType={user?.accountType} searchLayout={isSearch} />
    </div>
  )
}
