import { Outlet, useMatch } from 'react-router'
import { BottomNavigation } from '@/components/layout/BottomNavigation'
import { Navbar } from '@/components/layout/Navbar'
import { ROUTES } from '@/config/routes'
import { useAuth } from '@/features/auth/hooks/useAuth'

export function AppLayout() {
  const { user, isLoading } = useAuth()
  const isSearch = Boolean(useMatch(ROUTES.search))

  return (
    <div className={isSearch ? 'flex h-dvh min-h-[27rem] flex-col' : 'flex min-h-dvh flex-col'}>
      <a
        href="#main-content"
        className="sr-only z-50 rounded-md bg-white px-4 py-2 text-label text-primary-700 shadow-md focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Saltar al contenido
      </a>
      <Navbar user={user} isLoading={isLoading} />
      <main id="main-content" className={isSearch
        ? 'flex min-h-0 flex-1 flex-col pb-[calc(4rem+1px+env(safe-area-inset-bottom))] md:pb-0'
        : 'flex-1 pb-safe-nav md:pb-12'}>
        <Outlet />
      </main>
      <BottomNavigation accountType={user?.accountType} />
    </div>
  )
}
