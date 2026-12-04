/** ID del catálogo inicial (migración 0003). Solo se usan para elegir iconos. */
export type CategoryId =
  | 'electricity'
  | 'plumbing'
  | 'technology'
  | 'cleaning'
  | 'mechanics'
  | 'construction'
  | 'carpentry'
  | 'painting'

/** Categoría tal como se almacena en `public.categories`. Los administradores pueden añadir ID. */
export interface Category {
  id: string
  name: string
  description: string
}
