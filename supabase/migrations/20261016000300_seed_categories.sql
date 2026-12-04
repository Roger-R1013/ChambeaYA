-- =============================================================================
-- ChambeaYA! - Migración 0003: catálogo de categorías (datos de referencia)
-- Los ID coinciden con el tipo `CategoryId` del frontend. Idempotente y no destructiva:
-- al volver a ejecutarla se actualizan nombres y descripciones, sin eliminar filas.
-- =============================================================================

insert into public.categories (id, name, description, sort_order) values
  ('electricity',  'Electricidad', 'Instalaciones y reparaciones', 10),
  ('plumbing',     'Plomería',     'Fugas, cañerías y sanitarios', 20),
  ('technology',   'Tecnología',   'Computadoras y celulares',     30),
  ('cleaning',     'Limpieza',     'Hogares y oficinas',           40),
  ('mechanics',    'Mecánica',     'Diagnóstico y mantenimiento',  50),
  ('construction', 'Construcción', 'Albañilería y obras',          60),
  ('carpentry',    'Carpintería',  'Muebles a medida',             70),
  ('painting',     'Pintura',      'Interiores y exteriores',      80)
on conflict (id) do update
  set name        = excluded.name,
      description = excluded.description,
      sort_order  = excluded.sort_order;
