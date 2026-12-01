# Buscar en ChambeaYA!

## Auditoría

El trabajo partió de `main` en `277d0e0`, con el árbol de trabajo limpio. Las versiones instaladas eran React 19.3.0, React Router 8.4.0, TypeScript 6.0.3 en modo estricto, Vite 8.3.3, Tailwind CSS 4.3.3, Lucide React 1.52.0, Supabase JS 2.118.0, MapLibre GL 6.19.0 y Leaflet 1.9.4.

El directorio y los perfiles profesionales ya eran públicos. `/app` y las rutas de Actividad, Perfil, solicitudes y seguimiento tenían los controles de sesión y rol correspondientes. Buscar usaba `VectorMap`, los estilos de OpenFreeMap y geolocalización voluntaria. Leaflet seguía activo en la configuración de disponibilidad profesional. `VectorMap` ya recalculaba sus dimensiones con `ResizeObserver` y actualizaba los marcadores por identificador. El seguimiento privado usa su propio flujo y comparte el componente cartográfico.

El catálogo contiene las ocho categorías activas. La migración 0007 aporta la ubicación aproximada, la distancia y el filtro de cobertura. La 0013 establece la proyección profesional pública y la búsqueda por nombre, categoría, oficio y descripción. La 0014 separa servicios completados y reseñas y calcula su reputación. Los destacados de Inicio eran hasta seis profesionales disponibles en orden de distancia. Buscar tenía un límite de 50 resultados por defecto y la lista limitada no permitía calcular el total real de cada categoría. Servicios enlazaba a un fragmento del Inicio público, que seguía mostrando «Cómo funciona ChambeaYA!» más abajo.

## Experiencia y navegación

- Buscar toma el ancho y alto disponibles bajo la navegación. En escritorio el panel derecho ocupa aproximadamente el 24 % en pantallas amplias, con un mínimo de lectura en anchos intermedios. Su lista se desplaza de forma independiente y deja visibles el encabezado y los botones de alcance.
- En móvil el panel inferior empieza reducido. Se puede abrir desde su encabezado o desde el contador de resultados. Al abrirse toma hasta el 43 % del espacio de búsqueda disponible. El mapa recalcula su tamaño y el diseño reserva el espacio de la navegación inferior y su área segura.
- El mapa incluye búsqueda de texto, Categorías, radio de 1 a 50 km con 15 km por defecto, geolocalización voluntaria, limpieza de filtros, actualización, zoom y estilo Liberty, Positron u Oscuro. La referencia se identifica como «Centro de Santa Cruz de la Sierra» o «Tu ubicación». Cambiar de categoría cierra el menú y conserva el texto, el radio y la referencia. «Quitar filtros» limpia texto y categoría.
- Los marcadores corresponden a las páginas cargadas del directorio local. El botón de resultados abre esa lista desde cualquiera de los alcances, y «Cargar más profesionales» añade la siguiente página y sus marcadores. Los perfiles conservan la URL de regreso con sus filtros. Una tarjeta ofrece «Ver en el mapa» cuando su marcador está cargado en la búsqueda local. Los perfiles sin valoraciones siguen disponibles y las tarjetas muestran «Sin valoraciones todavía».
- Los visitantes ven Inicio, Servicios y Buscar, con los accesos de autenticación. El cliente conserva Actividad y Perfil junto a esas tres opciones. El trabajador conserva su navegación anterior y el acceso profesional desde Perfil. `/app/search#search-map` y `#search-map-title` siguen siendo válidos. El enlace `/#nearby-services` abre `/servicios`.
- `/servicios` comparte la cuadrícula de categorías y las tarjetas profesionales existentes. El Inicio conserva el banner «Servicios a domicilio cerca de ti». Las tres tarjetas de «Cómo funciona ChambeaYA!» mantienen su contenido y diseño en el Inicio público.

## Datos, alcance y clasificación

`browse_worker_directory` obtiene páginas de 30 profesionales, su reputación agregada y el total del filtro activo. En la primera página local agrupa por categoría todas las coincidencias encontradas con el texto, la referencia y el radio. La agrupación se calcula antes de aplicar la categoría seleccionada y de paginar. La clave `(worker_id, category_id)` permite contar a cada profesional una vez por categoría. Una categoría sin coincidencias muestra cero. El menú distingue los estados sin conteos disponibles.

El mapa, los conteos y **Destacados de tu zona** comparten la lógica de `search_workers` mediante `match_worker_directory`. Exigen perfil público, categoría activa, ubicación compartida y cobertura profesional. La distancia aproximada usa el mismo cálculo Haversine y los mismos límites de la búsqueda existente. Se mantienen los profesionales ocupados en los resultados locales y se indica su estado. Los desconectados quedan fuera de la búsqueda local.

**Toda Santa Cruz** toma profesionales disponibles con una zona activa declarada dentro de Santa Cruz de la Sierra. Conserva el texto y la categoría. Su clasificación es independiente de la referencia GPS, las distancias y el radio del cliente. El catálogo también incluye localidades metropolitanas. La migración enumera las 13 zonas de la ciudad y deja fuera Urubó, Warnes, La Guardia y Cotoca de este alcance. Los profesionales con una de las 13 zonas pueden aparecer aunque todavía carezcan de un punto compartido. Los perfiles sin zona reconocida siguen siendo elegibles para el mapa bajo las reglas locales. Si aparecen nuevas zonas de la ciudad en el catálogo, habrá que actualizar esta selección.

La clasificación prioriza disponibilidad y la existencia de valoraciones. Dentro del grupo con reputación utiliza el límite inferior de Wilson al 95 % sobre el porcentaje de valoraciones de 4 o 5 estrellas. Así, un porcentaje alto respaldado por una sola reseña tiene menor peso que un porcentaje comparable con más evidencia. Los desempates usan promedio de estrellas, servicios completados, número de valoraciones, distancia local si existe e identificador. La clasificación se calcula antes de devolver la página. La tarjeta publica las métricas originales y separa servicios completados de valoraciones. Los profesionales nuevos y los ocupados del alcance local aparecen bajo «Otros profesionales» cuando corresponda.

Los cambios de filtros cancelan las solicitudes anteriores. Volver a un alcance recién consultado reutiliza sus resultados. La búsqueda local se revalida cada minuto mientras la pestaña está visible, al recuperar el foco y al pulsar «Actualizar resultados». El listado de toda la ciudad se revalida cuando está seleccionado. Los cambios de disponibilidad se reflejan en la próxima consulta. Si el directorio cambia entre páginas, los resultados se deduplican por profesional y la siguiente actualización vuelve a consultar las páginas abiertas. El catálogo actual no publica un canal de disponibilidad para el directorio.

## Migración y permisos

Aplicar [20261201001500_worker_search_explorer.sql](migrations/20261201001500_worker_search_explorer.sql) después de `20261130001400_service_completion_worker_reviews.sql` y antes de habilitar este frontend en el entorno de QA o producción. La migración reutiliza las tablas y los índices existentes. Conserva los contratos, límites y permisos de `search_workers` y `get_worker_reputation`. `get_public_worker` y `get_public_worker_reviews` siguen atendiendo el perfil público y sus reseñas. Las funciones internas de matching y reputación quedan sin permiso de ejecución para los roles de la API. `browse_worker_directory` habilita exclusivamente su proyección profesional para `anon` y `authenticated`.

RLS y los permisos de tablas y almacenamiento permanecen vigentes. La RPC solo devuelve estadísticas agregadas y campos profesionales públicos. En la zona local se incluye el punto aproximado compartido. La respuesta de ciudad entrega las columnas de punto y distancia con valores nulos. Las posiciones de trayectos, direcciones de solicitudes, documentos, correos y teléfonos privados siguen sujetos a los controles existentes. El mapa de seguimiento y las operaciones de contratación, llegada, finalización y reseñas conservan sus rutas y permisos.

## Archivos

| Estado | Archivos |
| --- | --- |
| Nuevos | `src/features/categories/components/ServiceCategories.tsx`, `src/features/search/components/MapCategorySelect.tsx`, `src/features/search/components/ProfessionalsPanel.tsx`, `src/features/search/useDirectoryPages.ts`, `src/pages/ServicesPage.tsx` |
| Nuevos en Supabase | `supabase/migrations/20261201001500_worker_search_explorer.sql`, `supabase/tests/worker_search_explorer.sql`, `supabase/WORKER_SEARCH_EXPLORER.md` |
| Modificados en navegación y rutas | `src/components/layout/BottomNavigation.tsx`, `src/components/layout/Navbar.tsx`, `src/config/navigation.ts`, `src/config/routes.ts`, `src/layouts/AppLayout.tsx`, `src/routes/router.tsx` |
| Modificados en páginas, mapa y tarjetas | `src/pages/HomePage.tsx`, `src/pages/PublicHomePage.tsx`, `src/pages/SearchPage.tsx`, `src/features/map/components/VectorMap.tsx`, `src/features/map/components/VectorStyleControl.tsx`, `src/features/search/components/SearchBar.tsx`, `src/features/workers/components/WorkerCard.tsx` |
| Modificados en datos | `src/lib/workerRpc.ts`, `src/services/workers.service.ts` |

## Verificación técnica

| Comprobación | Resultado |
| --- | --- |
| `npx tsc -b --force` | Correcto en modo estricto. |
| `npm run lint` | Correcto. |
| `npm run build` | Correcto. Vite mantuvo su aviso por archivos JavaScript de más de 500 kB en los módulos relacionados con MapLibre. |
| Migraciones SQL y RLS | Las 15 migraciones aplicaron en PostgreSQL local embebido. Pasaron las 45 comprobaciones RLS existentes y las suites de directorio, finalización, reputación y búsqueda. La suite nueva cubre conteos exactos con más de 30 coincidencias, paginación, criterios geográficos, disponibilidad, ranking y permisos públicos. |
| `git diff --check` | Correcto. |

La validación SQL usó datos sintéticos aislados y esquemas locales para Auth, Storage y Realtime. Quedan para QA manual la interacción con los mapas, permisos reales de geolocalización, diseño responsive, autenticación contextual, operación del seguimiento en dispositivos y rutas directas en el hosting. La disponibilidad se actualiza al reconsultar y el alcance de ciudad depende de la zona del catálogo declarada por el profesional. El trabajo quedó en el árbol local, sin aplicar migraciones remotas, hacer commits, ejecutar push ni desplegar.

## QA manual

Usar un entorno de QA que tenga las migraciones hasta 0015. Preparar una sesión de visitante y cuentas de cliente y trabajador de prueba. Para comparar alcance y reputación, usar perfiles de prueba de al menos dos zonas de la ciudad, un municipio vecino, disponibles y ocupados, con y sin valoraciones y uno sin punto compartido. Preparar más de 30 profesionales locales de prueba si se quiere comprobar la paginación visual.

| Sesión | Computadora | Celular |
| --- | --- | --- |
| Visitante | Abrir `/`, `/servicios`, `/#nearby-services` y `/app/search#search-map`. Confirmar el bloque informativo en Inicio, la cuadrícula de Servicios y la ausencia de Mapa en la navegación. Buscar por nombre público, oficio y servicio con y sin acentos. Recorrer el selector con teclado y cerrarlo con Escape, al elegir una entrada y mediante clic fuera. | Abrir Buscar y comprobar que el mapa se ve al entrar. Reducir y expandir el panel, cambiar alcance y hacer zoom y desplazamiento táctil. Probar ambos estilos alternativos, el teclado del buscador, el botón de ubicación, un ancho estrecho y la rotación. Revisar que el panel y la navegación inferior queden accesibles, también en un iPhone con área segura. |
| Cliente | Comprobar Inicio, Servicios, Buscar, Actividad y Perfil. Comparar los conteos por categoría con el total de resultados locales. Cambiar entre los dos alcances sin movimiento del mapa ni cambios del radio. Abrir un perfil y comprobar el regreso a Buscar con la misma URL de filtros. Probar la solicitud contextual desde una sesión de visitante con una cuenta de QA. | Denegar y conceder ubicación en intentos separados. Verificar referencia, recentrado y actualización coherente de conteos y distancias. Seleccionar un marcador y abrir el perfil. Seleccionar «Ver en el mapa» desde una tarjeta con coincidencia local. Verificar que Actividad, Perfil y el acceso a una contratación de QA siguen disponibles. |
| Trabajador | Comprobar que siguen disponibles Actividad, Perfil, edición profesional, verificación y certificados. Cambiar la disponibilidad de un trabajador de QA y verificar desde otra sesión que el contador y los marcadores cambian al actualizar. Verificar que un profesional nuevo aparece con «Sin valoraciones todavía». | Revisar la configuración profesional con Leaflet y el acceso al mapa de Buscar. Con una contratación de QA ya preparada, comprobar que la pantalla de seguimiento sigue accesible para sus participantes y que el flujo de llegada y cierre aparece según el rol. Abrir esa misma URL desde otra cuenta y comprobar el control de acceso. |

Pruebas cruzadas para computadora y celular:

1. Empezar sin permiso GPS. El mapa debe indicar el centro de Santa Cruz de la Sierra como referencia. Buscar, seleccionar una categoría con resultados y elegir otra con cero. Comparar los ocho contadores con los mismos filtros de texto y radio. Cambiar rápidamente texto, categoría y radio. La respuesta final debe corresponder a los filtros visibles.
2. Con perfiles de prueba que cubran distancias distintas, variar el radio. Comprobar que un profesional fuera de su propia cobertura no aparece aunque esté dentro del radio del cliente. Con más de 30 coincidencias, comprobar que el total inicial incluye toda la coincidencia y que cada «Cargar más profesionales» agrega tarjetas y marcadores sin repetir perfiles.
3. Comparar alcances con el mismo filtro de categoría. «Destacados de tu zona» refleja ubicación y radio. «Toda Santa Cruz» puede mostrar otros barrios y perfiles disponibles con zona de ciudad sin punto público. Verificar que al abrir un profesional lejano el mapa no salta a otra ubicación.
4. Comparar las tarjetas con el perfil público. Deben coincidir servicios completados, promedio, porcentaje positivo y cantidad de reseñas. Confirmar que se distingue el estado de un trabajador ocupado y que el perfil nuevo muestra su estado real. Cambiar la disponibilidad desde una cuenta de QA y comprobar la siguiente actualización desde otra sesión.
5. Desde visitante, abrir un profesional disponible y pulsar «Solicitar servicio». Comprobar las opciones de inicio de sesión y registro. Verificar que el contexto retorna al profesional adecuado con cuenta de cliente y que una cuenta de trabajador conserva el aviso correspondiente. Para regresión de GPS y reseñas, usar una contratación preparada en QA y comprobar llegada, finalización, reseña y estadísticas desde los roles respectivos.
6. Desde una sesión anónima o ajena a la contratación, comprobar que el directorio público es accesible y que el seguimiento privado pide sesión o deniega el acceso. Revisar que los resultados públicos carecen de direcciones, documentos, contactos privados y datos del itinerario. Probar también enlaces directos del hosting a `/servicios` y `/app/search`.
