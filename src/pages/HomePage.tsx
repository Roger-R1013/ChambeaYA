import { useLocation, useNavigate } from 'react-router'
import { ArrowRight, ClipboardCheck, Search, Star } from 'lucide-react'
import { Section } from '@/components/layout/Section'
import { Alert } from '@/components/ui/Alert'
import { Card } from '@/components/ui/Card'
import { CategoryGrid } from '@/features/categories/components/CategoryGrid'
import { useCategories } from '@/features/categories/hooks/useCategories'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { HomeHero } from '@/features/home/components/HomeHero'
import { FeaturedWorkers } from '@/features/workers/components/FeaturedWorkers'
import { buildWorkerDetailPath, ROUTES } from '@/config/routes'
import type { Category } from '@/types/category'
import type { NearbyWorker } from '@/types/worker'

const STEPS = [
  { icon: Search, title: 'Encuentra un profesional', detail: 'Busca por oficio o compara profesionales en el mapa.' },
  { icon: ClipboardCheck, title: 'Acuerda el servicio', detail: 'Con una cuenta de cliente puedes enviar una solicitud y acordar el precio.' },
  { icon: Star, title: 'Comparte tu experiencia', detail: 'Cuando termine el trabajo, puedes dejar una valoración.' },
]

export function HomePage() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const categories = useCategories()

  const handleCategorySelect = (category: Category) =>
    navigate(`${ROUTES.search}?category=${encodeURIComponent(category.id)}`)

  const handleViewProfile = (worker: NearbyWorker) => navigate(buildWorkerDetailPath(worker.id, pathname))

  return (
    <div className="md:container-app">
      <HomeHero user={user} />

      <div className="container-app mt-7 flex flex-col gap-9 md:mt-9 md:px-0 md:gap-11">
        <Section
          id="nearby-services"
          title="Servicios cerca de ti"
          description="Elige una categoría para encontrar al profesional adecuado."
          action={
            <button
              type="button"
              onClick={() => navigate(ROUTES.search)}
              className="hidden shrink-0 items-center gap-1 rounded-sm text-label text-primary-800 hover:text-navy sm:inline-flex"
            >
              Ver todo
              <ArrowRight className="size-4" strokeWidth={2} aria-hidden />
            </button>
          }
        >
          {categories.status === 'error' ? <Alert>{categories.error.message}</Alert> : <CategoryGrid
            categories={categories.data}
            isLoading={categories.status === 'loading'}
            onSelect={handleCategorySelect}
          />}
        </Section>
        {pathname === ROUTES.publicHome && (
          <Section id="how-it-works" title="Cómo funciona ChambeaYA!">
            <ol className="grid gap-3 sm:grid-cols-3">
              {STEPS.map(({ icon: Icon, title, detail }) => (
                <li key={title}>
                  <Card className="h-full border-navy-muted bg-navy">
                    <Icon className="mb-2 size-5 text-cta" aria-hidden />
                    <h3 className="text-heading text-white">{title}</h3>
                    <p className="mt-1 text-label text-white/85">{detail}</p>
                  </Card>
                </li>
              ))}
            </ol>
          </Section>
        )}

        <Section
          id="featured-workers"
          title="Profesionales destacados"
          description="Profesionales disponibles en Santa Cruz de la Sierra."
        >
          <FeaturedWorkers onViewProfile={handleViewProfile} />
        </Section>
      </div>
    </div>
  )
}
