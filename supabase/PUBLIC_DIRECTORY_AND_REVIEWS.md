# Acceso público y reputación profesional

## Auditoría

El proyecto ya usa React 19, React Router 8, TypeScript 6 en modo estricto, Vite 8, Tailwind 4, Supabase JS 2, MapLibre 6 y Leaflet 1. Se reutilizaron el inicio, las categorías activas, el buscador, el mapa de servicios, las tarjetas, el perfil profesional, el registro, la selección de cuenta y la confirmación de solicitudes. El directorio de la migración 0007 exigía una cuenta de cliente en Supabase y usaba puntos de disponibilidad compartidos. Las categorías ya podían consultarse de forma anónima.

La revisión de Git comenzó en `main`, con árbol de trabajo limpio y el commit `b79c21a` como base.

La solicitud guarda el acuerdo como `accepted`. El seguimiento guarda `arrived` al terminar el recorrido. La confirmación del trabajo se registra ahora por separado en `service_requests.completed_at`, después de la llegada, para conservar tanto el acuerdo como el historial del recorrido. El cliente puede omitir la valoración y publicarla después desde Actividad. Una llegada histórica se puede confirmar desde su propia solicitud y se contabiliza a partir de esa confirmación.

## Rutas y autenticación

| Ruta | Acceso |
| --- | --- |
| `/` | Inicio con categorías, buscador, profesionales disponibles y explicación del servicio |
| `/app/search` y `/app/search#search-map` | Búsqueda, filtros, mapa y geolocalización voluntaria |
| `/app/workers/:workerId` | Perfil profesional y reputación públicos |
| `/welcome`, `/login` y `/register` | Bienvenida y autenticación para visitantes |
| `/onboarding/account-type` | Sesión requerida |
| `/app`, `/app/activity/*` y `/app/profile/*` | Sesión y tipo de cuenta requeridos. Las pantallas profesionales conservan el control por rol |
| `/app/workers/:workerId/request` | Formulario para clientes con sesión y tipo de cuenta |
| `/admin` | Sesión y autorización administrativa existente |

Al elegir **Solicitar servicio**, un visitante recibe opciones para iniciar sesión o crear una cuenta. La URL lleva el identificador del profesional y el acceso de regreso al catálogo con sus filtros. Se valida la ruta de retorno con una lista de rutas internas y formatos de identificador. Durante el registro contextual se conserva esa referencia validada en los metadatos del usuario de Supabase Auth, de modo que el enlace de confirmación de correo sigue usando la URL raíz y puede recuperar el contexto al abrirse en otra pestaña o dispositivo. Los metadatos sirven para navegar. El tipo de cuenta se obtiene de `profiles` y cada operación privada valida la sesión y el rol en Supabase.

Después de completar el alta como cliente se abre el formulario de la solicitud. El envío usa los pasos existentes **Revisar solicitud** y **Confirmar envío**. Si el usuario tiene cuenta de trabajador, vuelve al perfil público con el aviso correspondiente.

## Migraciones y seguridad

Aplicar en el siguiente orden después de las migraciones existentes hasta 0012 y antes de publicar el frontend actualizado.

1. `20261130001300_public_worker_directory.sql` habilita las dos RPC existentes del directorio para `anon` y `authenticated` y añade búsqueda por nombre público. Conserva las firmas, las columnas devueltas, los filtros y la lógica geográfica. La proyección interna carece de permisos para los roles de la API.
2. `20261130001400_service_completion_worker_reviews.sql` agrega la confirmación, la tabla de valoraciones, las restricciones y los índices. Agrega RPC para confirmar el trabajo, publicar la valoración, calcular reputación por lote y leer reseñas públicas. Actividad, la finalización, el formulario, las estadísticas y las reseñas requieren esta migración.

Las RPC públicas limitan el contenido a datos profesionales de perfiles completos y con verificación distinta de rechazada. El nombre público muestra el nombre y una inicial del apellido. El mapa utiliza el punto aproximado que el profesional decide compartir y respeta su disponibilidad y su radio. La ubicación de disponibilidad queda visible para visitantes si ya estaba compartida y el profesional reúne las condiciones de búsqueda. El profesional puede retirar el punto o ponerse desconectado. La trayectoria y la última posición GPS siguen en el sistema privado de seguimiento.

RLS sigue activa. Los perfiles privados, solicitudes, direcciones, ubicaciones y documentos conservan sus permisos separados. El detalle de una solicitud sigue consultando con los permisos del solicitante. En `worker_reviews` la política de lectura directa solo permite al cliente comprobar el identificador de su propia solicitud. La RPC pública entrega una inicial del cliente, puntuación, comentario, fecha e identificador de la reseña para paginación.

Las escrituras de finalización y reseñas pasan por RPC autenticadas. Ambas verifican `auth.uid()`, el tipo de cuenta y la titularidad del acuerdo. La finalización comprueba la llegada y bloquea la fila de la solicitud. La reseña exige una finalización registrada, una puntuación entera de 1 a 5 y, si lo hay, un comentario de hasta 1000 caracteres. La clave foránea compuesta vincula a los participantes de la solicitud y la restricción única por solicitud evita duplicados. React muestra el comentario como texto.

La reputación se calcula desde PostgreSQL. El número de servicios realizados cuenta cada solicitud con `completed_at` una vez. El promedio de puntuación usa un decimal. El porcentaje de valoraciones positivas divide las puntuaciones de 4 o 5 por el total y multiplica por 100, con hasta un decimal. Sin valoraciones, el promedio y el porcentaje quedan nulos. Los trabajadores nuevos participan en la búsqueda con los mismos filtros de disponibilidad y cobertura. Las tarjetas piden un lote de estadísticas por búsqueda, y el perfil consulta estadísticas y una página de diez reseñas ordenadas por fecha e identificador. El perfil y las tarjetas muestran las cifras actuales al volver a consultarlos.

## Archivos

### Nuevos

- `src/pages/PublicHomePage.tsx`
- `src/features/serviceRequests/ServiceCompletion.tsx`
- `src/features/workers/components/WorkerReviewsSection.tsx`
- `src/services/workerReviews.service.ts`
- `src/types/workerReview.ts`
- `supabase/migrations/20261130001300_public_worker_directory.sql`
- `supabase/migrations/20261130001400_service_completion_worker_reviews.sql`
- `supabase/tests/public_directory_reviews.sql`
- `supabase/PUBLIC_DIRECTORY_AND_REVIEWS.md`

### Existentes modificados

| Directorio | Archivos |
| --- | --- |
| `src/components/layout/` | `BottomNavigation.tsx`, `Navbar.tsx`, `Section.tsx` |
| `src/config/` | `app.ts`, `navigation.ts`, `routes.ts` |
| `src/features/auth/` | `components/LoginForm.tsx`, `components/RegisterForm.tsx`, `context/AuthContext.ts`, `context/AuthProvider.tsx`, `utils/redirect.ts` |
| `src/features/home/` | `components/HomeHero.tsx` |
| `src/features/serviceRequests/` | `presentation.ts` |
| `src/features/workers/` | `components/Rating.tsx`, `components/WorkerAvailabilitySettings.tsx`, `components/WorkerCard.tsx`, `hooks/useFeaturedWorkers.ts` |
| `src/layouts/` y `src/lib/` | `AppLayout.tsx`, `supabase.ts` |
| `src/pages/` | `AccountTypePage.tsx`, `ActivityPage.tsx`, `HomePage.tsx`, `LoginPage.tsx`, `NotFoundPage.tsx`, `RegisterPage.tsx`, `RequestWorkerPage.tsx`, `SearchPage.tsx`, `ServiceRequestPage.tsx`, `WorkerDetailPage.tsx` |
| `src/routes/` | `guards.tsx`, `router.tsx` |
| `src/services/` | `auth.service.ts`, `serviceRequests.service.ts`, `workers.service.ts` |
| `src/types/` y `src/utils/` | `serviceRequest.ts`, `user.ts`, `worker.ts`, `format.ts` |

`src/pages/PublicHomePage.tsx` reemplaza la antigua pantalla de carga `src/pages/SplashPage.tsx` en la ruta raíz.

## Verificación técnica

| Verificación | Resultado |
| --- | --- |
| TypeScript estricto, `tsc -b --force` | Correcto |
| ESLint, `npm run lint` | Correcto |
| Build, `npm run build` | Correcto. Vite repitió el aviso previo sobre archivos JavaScript de más de 500 kB |
| PostgreSQL en memoria | Aplicación de las 14 migraciones. Suite de directorio, privacidad, finalización y valoraciones aprobada. También pasaron las 45 comprobaciones RLS existentes |
| Retorno después de autenticación | Comprobaciones locales de ruta interna, contexto de búsqueda, selección de cuenta, rol de trabajador y rechazo de rutas externas aprobadas |

La validación SQL usó PostgreSQL embebido con esquemas locales que sustituyen Auth, Storage y Realtime. La confirmación de correo, la navegación y mapas en un navegador, la concurrencia entre pestañas y el seguimiento GPS en dispositivos requieren el QA manual. En producción, la activación requiere las dos migraciones remotas y que el hosting resuelva las rutas directas del frontend. El registro de las migraciones remotas y la configuración efectiva del hosting aún requieren verificación.

## QA manual

Usar un entorno de QA con ambas migraciones aplicadas. Preparar una sesión de visitante y cuentas de prueba de cliente, trabajador y cliente ajeno. Debe haber al menos un trabajador con perfil completo, una categoría activa y un punto aproximado compartido. Verificar que el hosting sirva el frontend al abrir de forma directa las rutas de la tabla.

1. **Visitante en escritorio y móvil.** Abrir `/` en una ventana privada. Comprobar el logo, las ocho categorías y los enlaces Servicios, Buscar, Mapa, Iniciar sesión y Crear cuenta. Navegar a una categoría y buscar por nombre público con y sin acento, oficio y descripción de un servicio. Cambiar el radio, quitar filtros y probar una búsqueda sin coincidencias.
2. **Mapa y privacidad.** Probar primero sin geolocalización, luego denegar el permiso y después concederlo. Abrir un perfil desde los resultados y desde un marcador. Revisar foto, descripción, experiencia, especialidades, zona, precio cuando exista, verificación y reseñas. Comprobar que una sesión anónima tenga acceso al directorio y que Actividad, el perfil privado y una URL de seguimiento pidan sesión.
3. **Cliente existente.** En el perfil de un profesional disponible, elegir **Solicitar servicio**. Probar el regreso desde cada pantalla de autenticación y alternar entre registro e inicio de sesión. Iniciar sesión con una cuenta de cliente. Comprobar que el formulario corresponde al mismo profesional y que en Actividad solo aparece una solicitud después de **Confirmar envío**. Probar una ruta de retorno externa y esperar el inicio de la aplicación.
4. **Cliente nuevo.** Registrarse desde la solicitud contextual. Si se exige confirmación de correo, abrir el enlace en otra pestaña. Elegir **Cliente** y comprobar que se abre el formulario del mismo profesional. Repetir con un trabajador y comprobar que vuelve al perfil con el aviso de que solicitar requiere una cuenta de cliente.
5. **Llegada y cierre.** Aceptar una contratación y seguir el recorrido como en la guía de GPS. Antes de **He llegado**, comprobar que el cliente carece de acciones de cierre y reseña. Después de la llegada, verificar que solo el cliente puede confirmar el trabajo. Confirmar el cierre y abandonar el formulario de valoración. Comprobar que Actividad cambia a **Servicio finalizado** y que aumenta el total de servicios al consultar el perfil.
6. **Valoraciones y concurrencia.** Volver desde Actividad para publicar estrellas con y sin comentario en servicios distintos. Comprobar el estado de envío, la confirmación y el enlace a las reseñas. Probar dos pestañas o un reenvío del mismo servicio y verificar una sola valoración. Probar una solicitud pendiente, rechazada y un recorrido cancelado. Comprobar que el trabajador y el cliente ajeno carecen de acciones de reseña. Verificar que el comentario con etiquetas se muestre como texto y que se rechace una puntuación fuera de rango o un comentario de más de 1000 caracteres.
7. **Cifras y visibilidad.** Con tres valoraciones de 5, 4 y 2 estrellas, verificar promedio **3.7** y **66,7 %** de positivas, sujeto al formato regional del navegador. Completar un cuarto servicio sin valorarlo y comprobar **4** servicios y **3** valoraciones. Probar diez y once valoraciones para verificar el cambio de página. Confirmar que un trabajador nuevo tiene **Sin valoraciones todavía**, cero servicios si corresponde y aparece en la búsqueda si comparte su punto. Poner a un trabajador desconectado y retirar el punto compartido para comprobar que desaparece el marcador.
8. **Regresión de GPS.** Durante una contratación activa, comprobar la posición precisa desde la cuenta participante y ausencia de acceso desde una cuenta ajena. Al llegar o cancelar, comprobar que el sistema deja de compartir la posición precisa. Validar en un teléfono con HTTPS o localhost para la geolocalización del navegador.

La suite `tests/public_directory_reviews.sql` se ejecuta con el rol propietario en una base local desechable con las migraciones aplicadas. Crea datos de prueba dentro de una transacción que termina en `rollback`.
