import { toDataError } from '@/features/auth/utils/authErrors'
import { requireSupabase } from '@/lib/supabase'
import type { Category } from '@/types/category'

/* --------------------------------------------------------------------------
   Catálogo de `public.categories`, consultable por cualquiera. Solo incluye las filas
   activas (migración 0002) y es la fuente de datos de toda la aplicación.
   -------------------------------------------------------------------------- */

export interface CategoriesService {
  getAll(): Promise<Category[]>
}

export const categoriesService: CategoriesService = {
  async getAll() {
    const client = requireSupabase()
    const { data, error } = await client
      .from('categories')
      .select('id, name, description')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
    if (error) throw toDataError(error, 'No se pudieron cargar las categorías.')
    return (data ?? []) as Category[]
  },
}
