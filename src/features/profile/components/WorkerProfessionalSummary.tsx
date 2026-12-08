import { Link } from 'react-router'
import { Briefcase, Coins, Timer } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { buttonStyles } from '@/components/ui/button.styles'
import { Card } from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/LoadingState'
import { ROUTES } from '@/config/routes'
import type { AsyncState } from '@/hooks/useAsyncData'
import type { CatalogCategory, WorkerProfile } from '@/types/profile'
import { formatReferencePrice } from '../pricing'

export function WorkerProfessionalSummary({ state, categories }: {
  state: AsyncState<WorkerProfile>
  categories: CatalogCategory[]
}) {
  const profile = state.data
  const price = profile && formatReferencePrice(profile.pricingMode, profile.baseRateBob)
  const names = categories.filter((category) => profile?.categoryIds.includes(category.id)).map(({ name }) => name)

  return (
    <Card as="section" aria-labelledby="worker-summary-title" className="space-y-3">
      <h2 id="worker-summary-title" className="text-heading text-ink">Perfil profesional</h2>
      {state.status === 'loading' && <Skeleton className="h-16 w-full" />}
      {state.status === 'error' && <Alert>{state.error.message}</Alert>}
      {profile && <>
        <p className="text-body font-semibold wrap-anywhere text-ink">{profile.profession ?? 'Oficio pendiente'}</p>
        <ul className="space-y-2 text-label text-ink-muted">
          {profile.experienceYears !== null && <li className="flex items-start gap-2">
            <Timer className="mt-0.5 size-4 shrink-0 text-primary-700" aria-hidden />
            {profile.experienceYears} {profile.experienceYears === 1 ? 'año' : 'años'} de experiencia
          </li>}
          {names.length > 0 && <li className="flex items-start gap-2">
            <Briefcase className="mt-0.5 size-4 shrink-0 text-primary-700" aria-hidden />
            {names.join(', ')}
          </li>}
          {price && <li className="flex items-start gap-2"><Coins className="mt-0.5 size-4 shrink-0 text-primary-700" aria-hidden />{price}</li>}
        </ul>
        {profile.verificationStatus === 'verified' &&
          <Link to={ROUTES.workerProfessional} className={buttonStyles({ variant: 'outline' })}>Editar perfil profesional</Link>}
      </>}
    </Card>
  )
}
