import { ClipboardList, Grid2X2, House, Map, Search, UserRound, type LucideIcon } from 'lucide-react'
import { matchPath, type Location } from 'react-router'
import { ROUTES } from './routes'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  /** Match only the exact path (needed for the index route). */
  end?: boolean
}

export const MAIN_NAV_ITEMS: readonly NavItem[] = [
  { label: 'Inicio', to: ROUTES.home, icon: House, end: true },
  { label: 'Buscar', to: ROUTES.search, icon: Search },
  { label: 'Actividad', to: ROUTES.activity, icon: ClipboardList },
  { label: 'Perfil', to: ROUTES.profile, icon: UserRound },
]

export const PUBLIC_NAV_ITEMS: readonly NavItem[] = [
  { label: 'Inicio', to: ROUTES.publicHome, icon: House, end: true },
  { label: 'Servicios', to: `${ROUTES.publicHome}#nearby-services`, icon: Grid2X2, end: true },
  { label: 'Buscar', to: ROUTES.search, icon: Search, end: true },
  { label: 'Mapa', to: `${ROUTES.search}#search-map`, icon: Map, end: true },
]

export function isNavItemActive(item: NavItem, location: Location, matchHash: boolean): boolean {
  const [path = '', hash] = item.to.split('#')
  return Boolean(matchPath({ path, end: item.end ?? false }, location.pathname))
    && (!matchHash || location.hash.slice(1) === (hash ?? ''))
}
