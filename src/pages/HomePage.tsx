import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { ClipboardCheck, Search, Star } from 'lucide-react'
import { Section } from '@/components/layout/Section'
import { Card } from '@/components/ui/Card'
import { useAuth } from '@/features/auth/hooks/useAuth'
import { ServiceCategories } from '@/features/categories/components/ServiceCategories'
import { HomeHero } from '@/features/home/components/HomeHero'
import { FeaturedWorkers } from '@/features/workers/components/FeaturedWorkers'
import { buildWorkerDetailPath, ROUTES } from '@/config/routes'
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
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const handleViewProfile = (worker: NearbyWorker) => navigate(buildWorkerDetailPath(worker.id, pathname))

  return (
    <div className="md:container-app">
      <HomeHero user={user} />

      <div className="container-app mt-7 flex flex-col gap-9 md:mt-9 md:px-0 md:gap-11">
        <ServiceCategories selectedId={categoryId} onCategoryChange={setCategoryId} />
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
          title="Profesionales disponibles"
          description="Profesionales disponibles en Santa Cruz de la Sierra."
        >
          <FeaturedWorkers categoryId={categoryId} onViewProfile={handleViewProfile} />
        </Section>
      </div>
    </div>
  )
}
