import { Link, useLocation } from 'react-router'
import { getNavItems, isNavItemActive } from '@/config/navigation'
import { cn } from '@/lib/cn'
import type { AccountType } from '@/types/user'

/** Barra inferior de navegación exclusiva de dispositivos móviles. */
export function BottomNavigation({ accountType, searchLayout = false }: { accountType?: AccountType | null; searchLayout?: boolean }) {
  const location = useLocation()
  const items = getNavItems(accountType)
  return (
    <nav
      aria-label="Navegación principal"
      className={cn('fixed inset-x-0 bottom-0 z-40 border-t border-navy-muted bg-navy pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden',
        searchLayout && 'max-md:relative max-md:shrink-0 max-md:pr-[env(safe-area-inset-right)] max-md:pl-[env(safe-area-inset-left)]')}
    >
      <ul className="mx-auto grid max-w-md" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const { label, to, icon: Icon } = item
          const active = isNavItemActive(item, location)
          return (
            <li key={to}>
              <Link
                to={to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-16 flex-col items-center justify-center gap-1 text-micro transition-colors duration-200 focus-visible:outline-offset-[-4px]',
                  active ? 'text-primary-200' : 'text-white/85 hover:text-white',
                )}
              >
                <span
                  className={cn(
                    'absolute top-0 h-0.5 w-8 rounded-full bg-cta transition-[opacity,transform] duration-300',
                    active ? 'scale-x-100 opacity-100' : 'scale-x-0 opacity-0',
                  )}
                  aria-hidden
                />
                <span
                  className={cn(
                    'flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-200',
                    active && 'bg-navy-muted',
                  )}
                >
                  <Icon className="size-[22px]" strokeWidth={active ? 2.25 : 1.75} aria-hidden />
                </span>
                {label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
