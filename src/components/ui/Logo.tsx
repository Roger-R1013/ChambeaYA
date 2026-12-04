import { useId } from 'react'
import { cn } from '@/lib/cn'

type LogoTone = 'light' | 'dark' | 'teal'

export interface LogoMarkProps {
  className?: string
  title?: string
}

/**
 * Logotipo de la marca: silueta de un trabajador dentro de un marcador de ubicación
 * con un punto de disponibilidad. Recreado en SVG; sustituir los trazados si se facilita el archivo oficial.
 */
export function LogoMark({ className, title }: LogoMarkProps) {
  const gradientId = `logo-gradient-${useId().replace(/[^\w-]/g, '')}`

  return (
    <svg
      viewBox="0 0 48 56"
      className={cn('shrink-0', className)}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <defs>
        <linearGradient id={gradientId} x1="6" y1="2" x2="42" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#03CCAD" />
          <stop offset="0.5" stopColor="#039F9C" />
          <stop offset="1" stopColor="#087F7C" />
        </linearGradient>
      </defs>
      <path
        d="M24 2C12.4 2 3 11.2 3 22.6c0 14.3 17.2 29.6 19.5 31.6a2.3 2.3 0 0 0 3 0C27.8 52.2 45 36.9 45 22.6 45 11.2 35.6 2 24 2Z"
        fill={`url(#${gradientId})`}
      />
      <circle cx="24" cy="16.5" r="5.6" fill="#FFFFFF" />
      <path
        d="M13.6 33.2c1.5-5.7 5.6-9 10.4-9s8.9 3.3 10.4 9a1.7 1.7 0 0 1-1.6 2.1H15.2a1.7 1.7 0 0 1-1.6-2.1Z"
        fill="#FFFFFF"
      />
      <circle cx="37.5" cy="9.5" r="5" fill="var(--color-logo-orange)" stroke="#FFFFFF" strokeWidth="2.5" />
    </svg>
  )
}

export interface LogoProps extends LogoMarkProps {
  size?: 'sm' | 'md' | 'lg' | 'xl'
  showWordmark?: boolean
  tone?: LogoTone
}

const SIZES = {
  sm: { mark: 'h-7', text: 'text-heading' },
  md: { mark: 'h-9', text: 'text-[1.375rem] leading-none' },
  lg: { mark: 'h-12', text: 'text-[1.75rem] leading-none' },
  xl: { mark: 'h-20', text: 'text-[2.5rem] leading-none' },
} as const

export function Logo({ size = 'md', tone = 'light', showWordmark = true, className }: LogoProps) {
  const styles = SIZES[size]
  const isLight = tone === 'light'

  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <LogoMark className={cn(styles.mark, 'w-auto')} title={showWordmark ? undefined : 'ChambeaYA!'} />
      {showWordmark && (
        <span className={cn(
          'font-extrabold tracking-tight',
          styles.text,
          isLight ? 'text-logo-ink' : 'text-logo-white',
          tone === 'teal' && 'text-shadow-logo',
        )}>
          Chambea<span className={isLight ? 'text-logo-orange-dark' : 'text-logo-orange'}>YA!</span>
        </span>
      )}
    </span>
  )
}
