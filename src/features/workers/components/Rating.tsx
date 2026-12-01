import { Star } from 'lucide-react'
import { cn } from '@/lib/cn'
import { formatRating, formatRatingsCount } from '@/utils/format'

export interface RatingProps {
  value: number
  ratingCount?: number
  className?: string
}

export function Rating({ value, ratingCount, className }: RatingProps) {
  const countText = ratingCount === undefined ? '' : `, ${formatRatingsCount(ratingCount)}`

  return (
    <span
      className={cn('inline-flex items-center gap-1 text-caption', className)}
      role="img"
      aria-label={`Calificación ${formatRating(value)} de 5${countText}`}
    >
      <Star className="size-3.5 fill-accent-500 text-accent-500" strokeWidth={2} aria-hidden />
      <span className="font-semibold text-ink" aria-hidden>
        {formatRating(value)}
      </span>
      {ratingCount !== undefined && (
        <span className="text-ink-subtle" aria-hidden>
          ({formatRatingsCount(ratingCount)})
        </span>
      )}
    </span>
  )
}
