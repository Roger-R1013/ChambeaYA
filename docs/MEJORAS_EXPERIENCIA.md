# Mejoras del perfil, directorio, certificados y portafolio

Las cinco mejoras están implementadas en el repositorio. El esquema y sus controles de acceso se probaron en PostgreSQL aislado. La aplicación de las migraciones, el despliegue de las funciones y la comprobación integral con un proyecto Supabase siguen pendientes.

## Diagnóstico y cambios

| Mejora | Diagnóstico | Solución |
| --- | --- | --- |
| Perfil del cliente | El encabezado aplicaba un anillo blanco al contenedor rectangular de `Avatar`. La cabecera alta concentraba las otras tarjetas en una sola columna. | El anillo y el contenedor tienen forma circular. Se conserva la imagen con centrado y recorte, y las iniciales como alternativa. El encabezado compacto ocupa el ancho disponible. Contacto y acciones se apilan en móvil y se distribuyen en dos columnas en escritorio. |
| Inicio y Servicios | Usaban una búsqueda de seis resultados con radio fijo de 25 km desde el centro. Buscar ya contaba con una consulta paginada de ciudad con filtros de zona, categoría y disponibilidad. | Ambas páginas abren en **Toda Santa Cruz** y reutilizan el selector y la consulta paginada de Buscar. **Mi zona** utiliza una ubicación autorizada y ofrece solicitarla cuando falta. Las ocho tarjetas actúan como filtros locales y pulsar la categoría activa la desmarca. La consulta distingue carga, error, falta de resultados y disponibilidad sin valoraciones. |
| Ver en el mapa | Buscar ofrecía la acción únicamente para profesionales en las páginas cargadas del área local. La consulta de ciudad omitía el punto laboral aproximado. | Las tarjetas muestran ambas acciones. Se añade temporalmente un marcador si el profesional está fuera de los resultados locales cargados. La instancia actual de MapLibre lo centra, amplía y resalta. El panel muestra su ficha y conserva el alcance y el contador. Los profesionales sin punto público tienen la acción deshabilitada. |
| Certificados | El flujo pedía un original privado y después otra carga para autorizar una copia JPEG, con una revisión adicional. | El primer envío admite autorización expresa o revisión privada. La aprobación de un documento autorizado comprueba el tipo, la consulta del archivo por el revisor y la confirmación de privacidad. La revisión profesional y la autorización de publicación se guardan juntas. Los documentos antiguos conservan sus decisiones y pueden autorizarse desde el original, con revisión de privacidad cuando falte. |
| Trabajos realizados | El perfil carecía de un portafolio de fotografías administrable por su titular. | Un trabajador habilitado crea y edita publicaciones, gestiona fotos y confirma la eliminación. El perfil público tiene galería, visor, fecha y reportes por publicación. Los reportes llegan a Seguridad, donde un administrador con TOTP puede revisar y retirar el contenido con un motivo auditado. |

Para el directorio se conservan las zonas habilitadas de la ciudad y las verificaciones de elegibilidad, suspensión y cobertura. El filtro **Mi zona** aplica el radio y la cobertura del profesional. Mostrar o enfocar un perfil en el directorio no modifica la validación al contratar.

## Componentes y archivos

### Archivos creados

- `src/features/search/components/DirectoryScopeControl.tsx` contiene el selector compartido.
- `src/features/portfolio/` contiene `PortfolioSection.tsx`, `PortfolioEditor.tsx`, `PortfolioGallery.tsx` y `PortfolioModeration.tsx`.
- `src/services/portfolio.service.ts` conecta el portafolio con sus RPC y la función de archivos.
- `supabase/functions/worker-portfolio/index.ts` sirve y valida las fotos. Las tres migraciones se enumeran en la sección siguiente.
- `supabase/tests/marketplace_experience.sql` y `supabase/tests/portfolio-certificate-media.test.mjs` comprueban el esquema y las funciones.
- `docs/MEJORAS_EXPERIENCIA.md` contiene el informe y el procedimiento de comprobación.

### Archivos modificados y retirados

| Área | Archivos |
| --- | --- |
| Páginas | `src/pages/AdminPage.tsx`, `HomePage.tsx`, `ProfilePage.tsx`, `SearchPage.tsx`, `ServicesPage.tsx` y `WorkerDetailPage.tsx`. |
| Administración | `src/features/admin/CertificatePublicationReview.tsx` y `SecurityCenter.tsx`. |
| Categorías | `src/features/categories/components/CategoryCard.tsx`, `CategoryGrid.tsx` y `ServiceCategories.tsx`. |
| Mapa, panel y tarjetas | `src/features/map/components/VectorMap.tsx`, `src/features/search/components/ProfessionalsPanel.tsx`, `src/features/workers/components/FeaturedWorkers.tsx` y `WorkerCard.tsx`. |
| Perfil y certificados | `src/features/profile/components/ProfileHeader.tsx`, `ProfileInfoList.tsx`, `CertificatesManager.tsx`, `CertificatePublicationControls.tsx`, `PrivateFilePreview.tsx` y `src/features/profile/professionalDocuments.ts`. |
| Servicios | `src/services/admin.service.ts`, `certificatePublication.service.ts`, `professionalSecurity.service.ts`, `verification.service.ts` y `workers.service.ts`. |
| Configuración y Edge Functions | `supabase/config.toml`, `supabase/functions/open-certificate-copy/index.ts` y `supabase/functions/purge-identity-documents/index.ts`. |
| Hook retirado | `src/features/workers/hooks/useFeaturedWorkers.ts`. Su consulta fija se sustituyó por `useDirectoryPages`. |

Se reutilizaron `Avatar`, `Card`, `Badge`, `ProfileInfoList`, `ProfileMenu`, `CategoryGrid`, `WorkerCard`, `WorkerCardSkeleton`, `useGeolocation`, `useDirectoryPages`, `useAsyncData`, `VectorMap`, `WorkDialog`, `PrivateFilePreview`, `ReviewActions`, `DecisionForm` y la bandeja de reportes de seguridad. `workersService.browse` sirve a las tres pantallas. Los tipos de alcance, publicación y portafolio representan los contratos del selector, la cola administrativa y las fotos.

## Migraciones, Storage y control de acceso

1. `20261208003100_city_directory_map_point.sql` agrega a la respuesta de ciudad el mismo punto laboral aproximado que usa la búsqueda local. Usa `public_worker_point` sobre `worker_locations`. La ciudad mantiene vacía la distancia al cliente y conserva los criterios de zona y disponibilidad.
2. `20261208003200_single_review_certificates.sql` registra el consentimiento de nuevos documentos y la referencia al archivo original. Mantiene las filas de versiones existentes y reutiliza la revisión administrativa, el historial y la auditoría. Permite solicitar la revisión de privacidad de un documento antiguo ya validado. La Edge Function resuelve el objeto a través de una RPC autorizada, verifica sus bytes y vuelve a comprobar la autorización antes de entregarlo.
3. `20261208003300_worker_portfolio.sql` crea las tablas de publicaciones y fotos con RLS, las RPC para editar y publicar, y el vínculo con los reportes. Crea `worker-portfolio` como bucket privado de 5 MB por imagen almacenada. Las RPC verifican titularidad, elegibilidad, pertenencia de las fotos y revisión vigente de la publicación. Solo la función con credenciales de servidor carga o elimina los objetos de ese bucket.

`open-certificate-copy` conserva la lectura de las copias JPEG anteriores. Los PDF se entregan como descargas, con verificación de cabecera y cierre de PDF y revisión humana antes de aprobar su publicación. Los originales quedan en `worker-certificates`. Los buckets de identidad y selfies mantienen su acceso privado. La retirada revoca nuevos accesos desde la plataforma y las descargas anteriores siguen bajo control de quien las guardó.

`worker-portfolio` acepta JPG, PNG y WEBP desde la interfaz y almacena JPEG normalizado. La función comprueba el formato y retira segmentos de metadatos antes de guardar. Los límites son 10 publicaciones, 5 fotos por publicación, 5 MB por cada archivo seleccionado, 100 caracteres de título y 500 de descripción. Esto acota la cuota de archivos activos a 250 MiB por trabajador como máximo teórico antes de la reducción de tamaño, más cargas temporales. Las bajas dejan una referencia interna para auditoría y los archivos pasan a una cola de limpieza. `purge-identity-documents` procesa esa cola con el trabajo programado existente, además de los intentos al guardar o retirar publicaciones desde la aplicación.

## Comprobaciones locales

- **TypeScript.** Pasó `tsc -b`. Los tres archivos de entrada de las Edge Functions pasaron una comprobación estricta independiente.
- **ESLint.** Pasó `npm run lint` con la configuración del repositorio, que excluye `supabase/`.
- **Compilación.** Pasó `npm run build`. Vite informó que algunos módulos generados superan 500 kB minificados.
- **Navegador.** Pasaron nueve escenarios en Edge sin interfaz, con respuestas de API, mapas y GPS simuladas. Se comprobó el perfil con y sin foto a 375 y 1280 px, ausencia de desbordamiento, directorio en ciudad, permiso GPS denegado, resultados locales, categoría, error y reintento, marcadores temporales en móvil y escritorio, descarga de PDF y navegación en el visor público.
- **Edge Functions.** Pasaron 14 pruebas de Node, 8 existentes y 6 nuevas. Las nuevas cubren el documento original privado, PDF inválido, retirada durante la lectura, copias JPEG anteriores, autenticación y filtrado de metadatos de fotos, y limpieza tras confirmación de Storage.
- **PostgreSQL y RLS.** Se aplicaron las 33 migraciones en PostgreSQL embebido aislado y pasó `marketplace_experience.sql`. Se comprobaron ciudad, categoría, proximidad, profesionales sin reseñas, suspensión, permisos y aislamiento de Storage, aprobación con TOTP, retirada, publicación de portafolio, edición ajena denegada, reportes y moderación posterior. El entorno reproduce los roles y las tablas externas de Supabase mediante un esquema de prueba.
- **Pruebas SQL históricas.** `rls_verification.sql` pasó 45 de 45 con 0003, `public_directory_reviews.sql` pasó con 0014, `worker_search_explorer.sql` pasó con 0015 y `security_integral.sql` pasó con 0021. La ejecución adicional de `security_integral.sql` con el esquema previo al encargo, 0030, se detuvo en una aserción porque su sesión de prueba AAL2 carece de la declaración TOTP exigida por 0029.

## Supabase y despliegue

La migración y las funciones están pendientes de aplicar en un proyecto Supabase. Conviene validar primero en un proyecto de pruebas o en una rama aislada. La comprobación en PostgreSQL embebido no sustituye la integración con Auth, Storage, WebGL en dispositivos físicos y el mapa real en red.

1. En la raíz del repositorio, autentícate con `supabase login` y vincula el proyecto elegido con `supabase link --project-ref <REFERENCIA>`.
2. Con Supabase CLI v3, ejecuta `supabase db push --remote --dry-run`. Comprueba el proyecto de destino y que la lista incluya solo las tres migraciones nuevas. La versión v2 utiliza `supabase db push --linked --dry-run`. Si aparecen migraciones históricas inesperadas, verifica el historial remoto antes de aplicar. [Referencia de db push](https://supabase.com/docs/reference/cli/supabase-db-remote).
3. Tras validar el listado, aplica con `supabase db push --remote` en CLI v3 o `supabase db push --linked` en CLI v2. Comprueba en Storage que `worker-portfolio`, `worker-certificates` y `professional-certificate-copies` figuran como privados.
4. Desde el mismo repositorio, despliega las funciones del bloque siguiente. La configuración de autenticación de los usuarios se conserva. Las funciones aplican sus comprobaciones internas de sesión, permisos y alcance de archivo. [Despliegue de Edge Functions](https://supabase.com/docs/guides/functions/deploy).
5. Comprueba que el trabajo programado de retención ya configurado llama a `purge-identity-documents` con su secreto exclusivo y revisa que devuelva HTTP 200. Si el trabajo aún no existe, configura el endpoint y `PURGE_CRON_SECRET` siguiendo [Administración de ChambeaYA](../supabase/ADMINISTRATION.md).
6. Publica la aplicación web con el proceso habitual del proyecto cuando el esquema y las funciones estén activos. Para reproducir la prueba SQL nueva en una instancia local desechable aplica las migraciones y ejecuta `psql -v ON_ERROR_STOP=1 "<URL DB local>" -f supabase/tests/marketplace_experience.sql`. El comando `supabase status` muestra los datos de conexión del entorno local.

```sh
supabase functions deploy open-certificate-copy --project-ref <REFERENCIA> --no-verify-jwt
supabase functions deploy worker-portfolio --project-ref <REFERENCIA> --no-verify-jwt
supabase functions deploy purge-identity-documents --project-ref <REFERENCIA> --no-verify-jwt
```

## Procedimiento de comprobación manual

1. **Perfil del cliente.** Inicia sesión en escritorio y móvil. Comprueba foto cuadrada y rectangular, avatar con iniciales, correo largo, celular, edición, configuración y cierre de sesión. El contorno debe permanecer circular y no debe aparecer desplazamiento horizontal.
2. **Inicio y Servicios.** Con al menos un trabajador habilitado sin reseñas, verifica que aparezca en **Toda Santa Cruz** sin aviso GPS. Cambia de categoría, carga otra página si hay más de 30 registros y simula un fallo de conexión para comprobar el reintento. En **Mi zona**, prueba permitir el GPS, denegarlo y buscar desde fuera de cobertura. Confirma que al cambiar de categoría se conserva el alcance. Suspende un trabajador y comprueba que desaparece. Intenta solicitar un servicio fuera de cobertura desde el perfil y confirma que se mantiene el bloqueo.
3. **Buscar.** Localiza consecutivamente un trabajador dentro del radio, otro disponible en ciudad fuera del radio y un perfil sin punto público si hay uno. En escritorio y móvil verifica el zoom, un solo marcador resaltado, la ficha y el acceso a **Ver perfil**, el contador y el radio original. Comprueba que puedes volver a la lista y seguir desplazando el mapa.
4. **Certificados.** Inscribe un PDF y una imagen de prueba. Envía uno con autorización y otro como privado. Comprueba que un administrador con TOTP puede abrir y aprobar el primero publicándolo en la misma revisión y que el segundo queda privado. Prueba también correcciones, rechazo, reintento tras fallo de lectura, autorización de un certificado antiguo y retirada. Después de la retirada, repite la apertura desde otra cuenta y en sesión anónima. Verifica que el original no es legible por la API pública de Storage.
5. **Trabajos realizados.** Publica dos o más fotos, prueba la cámara móvil y comprueba la vista previa y la eliminación de una foto antes de enviar. Entra como cliente y recorre el visor. Edita el título, la descripción y las fotos. Comprueba los límites y los formatos inválidos, intenta modificar la publicación con otra cuenta y comprueba que una cuenta suspendida no publica. Reporta una publicación desde el perfil, retírala desde **Seguridad y expedientes → Reportes** y verifica que el vínculo y las fotos dejan de resolverse. Elimina otra publicación como propietario y comprueba la limpieza en Storage.
