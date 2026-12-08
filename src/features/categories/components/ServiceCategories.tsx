import { Link, useNavigate } from 'react-router'
import { ArrowRight } from 'lucide-react'
import { Section } from '@/components/layout/Section'
import { Alert } from '@/components/ui/Alert'
import { ROUTES } from '@/config/routes'
import { useCategories } from '@/features/categories/hooks/useCategories'
import { CategoryGrid } from './CategoryGrid'

export function ServiceCategories({ title = 'Explorar por categoría', selectedId, onCategoryChange }: {
  title?: string
  selectedId?: string | null
  onCategoryChange?: (id: string | null) => void
}) {
  const navigate = useNavigate()
  const categories = useCategories()

  return (
    <Section id="nearby-services" title={title}
      description="Elige una categoría para encontrar al profesional adecuado."
      action={
        <Link to={ROUTES.search}
          className="hidden shrink-0 items-center gap-1 rounded-sm text-label text-primary-800 hover:text-navy sm:inline-flex">
          Ver todo
          <ArrowRight className="size-4" strokeWidth={2} aria-hidden />
        </Link>
      }>
      {categories.status === 'error' ? <Alert>{categories.error.message}</Alert> : <CategoryGrid
        categories={categories.data}
        isLoading={categories.status === 'loading'}
        selectedId={selectedId}
        onSelect={(category) => onCategoryChange
          ? onCategoryChange(selectedId === category.id ? null : category.id)
          : navigate(`${ROUTES.search}?category=${encodeURIComponent(category.id)}`)}
      />}
    </Section>
  )
}
