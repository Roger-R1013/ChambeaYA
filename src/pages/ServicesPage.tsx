import { useNavigate } from 'react-router'
import { Section } from '@/components/layout/Section'
import { buildWorkerDetailPath, ROUTES } from '@/config/routes'
import { ServiceCategories } from '@/features/categories/components/ServiceCategories'
import { FeaturedWorkers } from '@/features/workers/components/FeaturedWorkers'

export function ServicesPage() {
  const navigate = useNavigate()

  return (
    <div className="container-app flex flex-col gap-9 pt-6 md:gap-11 md:pt-8">
      <h1 className="sr-only">Servicios</h1>
      <ServiceCategories title="Explorar por categoría" />
      <Section id="service-workers" title="Profesionales disponibles" description="Santa Cruz de la Sierra">
        <FeaturedWorkers onViewProfile={(worker) => navigate(buildWorkerDetailPath(worker.id, ROUTES.services))} />
      </Section>
    </div>
  )
}
