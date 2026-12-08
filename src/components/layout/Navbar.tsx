import { Link, useLocation } from 'react-router'
import { Avatar } from '@/components/ui/Avatar'
import { buttonStyles } from '@/components/ui/button.styles'
import { Logo } from '@/components/ui/Logo'
import { getNavItems, isNavItemActive } from '@/config/navigation'
import { ROUTES } from '@/config/routes'
import { NotificationBell } from '@/features/notifications/NotificationBell'
import { cn } from '@/lib/cn'
import type { User } from '@/types/user'
import { getFullName } from '@/utils/format'

const RESPONSIVE_AUTH_BUTTON = 'max-lg:min-h-11 max-lg:min-w-11 max-sm:px-1.5 max-sm:text-xs md:max-lg:px-2'

export function Navbar({ user, isLoading, searchLayout = false }: { user: User | null; isLoading: boolean; searchLayout?: boolean }) {
  const location = useLocation()
  const hasAccount = Boolean(user?.accountType)
  const navItems = getNavItems(user?.accountType)

  return (
    <header className={cn('sticky top-0 z-40 border-b border-navy-muted bg-navy backdrop-blur-md',
      searchLayout && 'max-md:shrink-0', (!searchLayout || !hasAccount) && 'max-md:pt-[env(safe-area-inset-top)]')}>
      <div className={cn('container-app flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 max-sm:gap-x-1.5 max-sm:px-2 md:flex-nowrap md:gap-x-2 md:max-lg:px-5 lg:gap-x-6',
        hasAccount && 'max-md:min-h-12 max-md:py-0.5',
        searchLayout && 'max-md:min-h-12 max-md:py-0.5 max-md:pr-[max(0.5rem,env(safe-area-inset-right))] max-md:pl-[max(0.5rem,env(safe-area-inset-left))]')}>
        <Link to={hasAccount ? ROUTES.home : ROUTES.publicHome} aria-label="ChambeaYA! - Inicio" className="shrink-0 rounded-md">
          <Logo
            tone="dark"
            size="sm"
            className="max-sm:gap-1 max-sm:[&>svg]:h-[clamp(1.25rem,6vw,1.75rem)] max-sm:[&>span]:text-[clamp(0.875rem,4vw,1.125rem)] max-sm:[&>span]:leading-tight"
          />
        </Link>

        <nav aria-label="Navegación principal" className="hidden md:block">
          <ul className="flex items-center gap-1">
            {navItems.map((item) => {
              const { label, to, icon: Icon } = item
              const active = isNavItemActive(item, location)
              return (
                <li key={to}>
                  <Link
                    to={to}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex h-10 items-center gap-1.5 rounded-md px-2 text-label transition-colors duration-200 md:max-lg:gap-1 md:max-lg:px-1.5 lg:gap-2 lg:px-3.5',
                      active ? 'bg-navy-muted text-primary-200' : 'text-white/85 hover:bg-navy-muted hover:text-white',
                    )}
                  >
                    <Icon className="size-[18px]" strokeWidth={2} aria-hidden />
                    {label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>

        {hasAccount && user ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <NotificationBell key={location.pathname} dark />
            <Link to={ROUTES.profile} aria-label="Ir a mi perfil"
              className="hidden items-center gap-2.5 rounded-full py-1 pr-1 pl-2 transition-colors hover:bg-navy-muted md:flex">
              <span className="hidden text-label text-white lg:inline">{user.firstName}</span>
              <Avatar name={getFullName(user)} src={user.avatarUrl} size="sm" />
            </Link>
          </div>
        ) : !isLoading && (
          user ? (
            <Link to={ROUTES.accountType} className={buttonStyles({ size: 'sm' })}>Completar cuenta</Link>
          ) : (
            <div className="flex flex-wrap gap-1.5 max-sm:gap-1">
              <Link to={ROUTES.login} className={buttonStyles({
                variant: 'outline',
                size: 'sm',
                className: cn('border-white/60 bg-transparent text-white hover:border-white hover:bg-navy-muted', RESPONSIVE_AUTH_BUTTON),
              })}>
                Iniciar sesión
              </Link>
              <Link to={ROUTES.register} className={buttonStyles({
                size: 'sm',
                className: cn('ring-1 ring-primary-400', RESPONSIVE_AUTH_BUTTON),
              })}>
                Crear cuenta
              </Link>
            </div>
          )
        )}
      </div>
    </header>
  )
}
