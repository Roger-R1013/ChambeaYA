import { BriefcaseBusiness, UserRoundSearch } from 'lucide-react'
import { Avatar } from '@/components/ui/Avatar'
import { Badge } from '@/components/ui/Badge'
import { ACCOUNT_TYPE_LABELS } from '@/features/onboarding/accountTypes'
import type { User } from '@/types/user'
import { getFullName } from '@/utils/format'

export function ProfileHeader({ user, compact = false }: { user: User; compact?: boolean }) {
  const fullName = getFullName(user)

  if (compact) return (
    <section className="flex items-center gap-4 rounded-lg border border-border bg-white p-4 sm:p-5">
      <Avatar name={fullName} src={user.avatarUrl} size="lg" className="shrink-0" />
      <div className="min-w-0">
        <h1 className="text-title wrap-anywhere text-ink">{fullName}</h1>
        <p className="text-label text-ink-muted">Cuenta de trabajador</p>
      </div>
    </section>
  )

  return (
    <section className="rounded-lg border border-border bg-white p-5 shadow-sm sm:p-6">
      <div className="flex min-w-0 items-center gap-4 sm:gap-5">
        <Avatar name={fullName} src={user.avatarUrl} size="xl"
          className="size-16 rounded-full ring-1 ring-border ring-offset-2 sm:size-24" />
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <h1 className="text-title wrap-anywhere text-ink">{fullName}</h1>
          {user.accountType && (
            <Badge tone="neutral" icon={user.accountType === 'worker' ? BriefcaseBusiness : UserRoundSearch}>
              {ACCOUNT_TYPE_LABELS[user.accountType]}
            </Badge>
          )}
        </div>
      </div>
    </section>
  )
}
