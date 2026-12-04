import { ClipboardList, Grid2X2, House, Search, UserRound, type LucideIcon } from 'lucide-react'
import { matchPath, type Location } from 'react-router'
import type { AccountType } from '@/types/user'
import { ROUTES } from './routes'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  /** Exige coincidencia exacta de la ruta, necesaria para la ruta de índice. */
  end?: boolean
}

const SERVICES: NavItem = { label: 'Servicios', to: ROUTES.services, icon: Grid2X2, end: true }
const SEARCH: NavItem = { label: 'Buscar', to: ROUTES.search, icon: Search, end: true }
const ACCOUNT_HOME: NavItem = { label: 'Inicio', to: ROUTES.home, icon: House, end: true }
const ACCOUNT_ITEMS: readonly NavItem[] = [
  { label: 'Actividad', to: ROUTES.activity, icon: ClipboardList },
  { label: 'Perfil', to: ROUTES.profile, icon: UserRound },
]

export function getNavItems(accountType?: AccountType | null): readonly NavItem[] {
  if (accountType === 'worker') return [ACCOUNT_HOME, SEARCH, ...ACCOUNT_ITEMS]
  if (accountType === 'client') return [ACCOUNT_HOME, SERVICES, SEARCH, ...ACCOUNT_ITEMS]
  return [{ label: 'Inicio', to: ROUTES.publicHome, icon: House, end: true }, SERVICES, SEARCH]
}

export function isNavItemActive(item: NavItem, location: Location): boolean {
  return Boolean(matchPath({ path: item.to, end: item.end ?? false }, location.pathname))
}
