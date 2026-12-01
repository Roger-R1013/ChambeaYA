import { useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Search } from 'lucide-react'
import { IconButton } from '@/components/ui/IconButton'
import { Input } from '@/components/ui/Input'
import { ROUTES } from '@/config/routes'
import { SEARCH_MOBILE_MEDIA } from '@/features/search/useSearchViewport'
import { cn } from '@/lib/cn'

export interface SearchBarProps {
  id: string
  defaultValue?: string
  maxLength?: number
  className?: string
  onSearch?: (query: string) => void
  compact?: boolean
}

export function SearchBar({ id, defaultValue = '', maxLength, className, onSearch, compact = false }: SearchBarProps) {
  const navigate = useNavigate()
  const [query, setQuery] = useState(defaultValue)
  const input = useRef<HTMLInputElement>(null)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = query.trim()
    if (onSearch) {
      if (compact && window.matchMedia(SEARCH_MOBILE_MEDIA).matches) input.current?.blur()
      onSearch(trimmed)
      return
    }
    navigate(trimmed ? `${ROUTES.search}?q=${encodeURIComponent(trimmed)}` : ROUTES.search)
  }

  return (
    <form role="search" onSubmit={handleSubmit} className={cn('w-full', className)}>
      <label htmlFor={id} className="sr-only">
        Buscar servicios o profesionales
      </label>
      <Input
        ref={input}
        id={id}
        type="search"
        value={query}
        maxLength={maxLength}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={compact ? 'Buscar por nombre u oficio' : '¿Qué servicio necesitas?'}
        leftIcon={compact ? undefined : Search}
        rightSlot={compact ? <IconButton type="submit" icon={Search} label="Buscar" className="text-primary-700" /> : undefined}
        enterKeyHint="search"
        className={cn('h-13 rounded-lg border-primary-200 shadow-md focus:ring-primary-500/40',
          compact && 'h-12 pl-3 text-base max-md:h-11 max-md:shadow-sm')}
      />
    </form>
  )
}
