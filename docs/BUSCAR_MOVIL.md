# Optimización móvil de Buscar

## Auditoría

El trabajo partió de `main` en `2b973f7` con el árbol limpio. La aplicación usa React 19.3.0, TypeScript 6.0.3 en modo estricto, Tailwind CSS 4.3.3, MapLibre GL 6.19.0 y Leaflet 1.9.4. El breakpoint `md` existente comienza en `48rem` (768 px CSS con el tamaño base habitual).

Buscar usa `VectorMap` con OpenFreeMap. Su instancia actual actualiza los marcadores por identificador y llama a `map.resize()` con un `ResizeObserver`. `ServiceMap` usa Leaflet y `invalidateSize()` en la configuración profesional. El seguimiento de contrataciones comparte `VectorMap` con controles propios. El layout ya usaba `dvh` y reservaba el área segura inferior, pero su mínimo de `27rem` podía forzar desplazamiento cuando el espacio visible era menor.

En teléfono, la navegación pública tenía un encabezado de al menos 64 px. Buscar colocaba la ubicación en la fila de filtros, mantenía el selector cartográfico a la vista y usaba dos botones de zoom apilados. La etiqueta de referencia y los resultados ocupaban zonas adicionales. El mapa y el panel tenían márgenes exteriores y separación. El panel solo tenía dos estados y requería pulsar para cambiar entre ellos.

`useDirectoryPages` ya administra los conteos y las páginas de ambos alcances. La búsqueda conserva sus filtros en la URL y `useGeolocation` solicita permisos cuando se pulsa el control. Las tarjetas compactas existentes ya incluyen disponibilidad, experiencia, distancia cuando corresponde y reputación. Esos mecanismos se reutilizan con la misma lógica.

## Diseño y funcionamiento

- **Altura y navegación.** Buscar ocupa el alto dinámico visible. El mapa llega hasta los bordes seguros y el panel se acomoda justo encima de la navegación inferior, que permanece en el flujo del layout. El encabezado público pasa de un mínimo de 64 a 48 px más el área segura superior. Conserva el logotipo completo, los colores y los accesos Iniciar sesión y Crear cuenta. Las áreas de pulsación de esos accesos conservan un mínimo de 44 px. Se conserva la navegación de cada tipo de cuenta.
- **Controles principales.** El buscador conserva su icono y mide 44 px de alto en móvil. Categorías y radio forman una fila debajo. El menú conserva los conteos reales, cierra al seleccionar y permite quitar la categoría. En pantallas apaisadas bajas, el buscador y los filtros pueden compartir fila. Los dos botones de zoom nativos se presentan en horizontal y miden 40 px cada uno. El mapa conserva sus gestos táctiles.
- **Acciones secundarias.** Ubicación, actualización y capas tienen botones circulares de 44 px a la derecha. El selector de capas presenta Liberty, Positron y Oscuro, indica la opción activa y cierra después de elegir. El contador de resultados locales, la referencia y la acción de quitar filtros quedan abajo a la izquierda. La atribución de MapLibre y del proveedor permanece visible en el borde inferior del mapa.
- **Contraído.** El estado inicial muestra un tirador, el título, un indicador de apertura y el total del alcance activo cuando está disponible. El encabezado del panel mide aproximadamente 46 px con su borde. El resto del espacio de búsqueda queda para el mapa.
- **Intermedio.** Una pulsación o un arrastre hacia arriba abre ambas opciones de alcance, su contexto geográfico y las primeras tarjetas. La lista tiene desplazamiento interno y el mapa sigue visible. Seleccionar un marcador abre este estado si el panel estaba contraído y mantiene el centro y zoom. El botón «Ver en el mapa» de una tarjeta reduce el panel y enfoca al profesional.
- **Expandido.** Se alcanza con otra pulsación o arrastre hacia arriba. El panel ocupa una fracción mayor del espacio, limitada por la altura visible. Se puede volver al estado intermedio con un arrastre hacia abajo o contraer desde el encabezado. Las flechas del teclado permiten subir y bajar un nivel y Escape contrae el panel cuando el encabezado tiene foco.

El arrastre empieza en el encabezado y usa captura del puntero. El desplazamiento de la lista y los gestos del mapa conservan su manejo nativo. Soltar fuera del encabezado finaliza el gesto, las cancelaciones limpian la altura transitoria y un arrastre no se procesa como otra pulsación. La altura se ajusta a posiciones definidas y la transición queda desactivada con movimiento reducido. Cambiar de posición conserva filtros, alcance y páginas cargadas. El `ResizeObserver` existente mantiene el tamaño interno del mapa durante la transición.

### Safari, Android y espacios muy bajos

El layout usa `dvh` y `env(safe-area-inset-*)`. Si el teclado reduce el área visible mientras se escribe, `VisualViewport` ajusta la altura y el desplazamiento del layout. Se prioriza el buscador y se muestra temporalmente el encabezado del panel. Al cerrar el teclado, vuelven su posición y los controles. El campo conserva texto de 16 px en móvil para evitar el acercamiento automático del campo en iOS. En una zona cartográfica muy baja, las acciones secundarias pasan a una fila o se ocultan temporalmente. Reducir el panel recupera los controles. Las reglas específicas de pantallas bajas permiten que los filtros compartan fila con el buscador en horizontal.

La revisión de código y del CSS compilado confirmó que las reglas nuevas se acotan a menos de `48rem`. A partir de `md` siguen vigentes la cuadrícula y los espaciados anteriores, el panel derecho, las tarjetas existentes y los controles de escritorio. El comportamiento visual y del teclado en Safari y Android queda para QA en dispositivos reales. Al regresar de un perfil se recuperan los filtros de la URL. La posición del panel, la cámara y la sesión de GPS siguen siendo estado de la pantalla.

## Archivos

| Estado | Archivos |
| --- | --- |
| Nuevos | `src/features/search/components/MobileMapControls.tsx`, `src/features/search/components/SearchSheetHandle.tsx`, `src/features/search/search-mobile.css`, `src/features/search/useMapDropdown.ts`, `src/features/search/useSearchViewport.ts`, `docs/BUSCAR_MOVIL.md` |
| Modificados | `src/pages/SearchPage.tsx`, `src/layouts/AppLayout.tsx`, `src/components/layout/Navbar.tsx`, `src/components/layout/BottomNavigation.tsx`, `src/features/search/components/SearchBar.tsx`, `src/features/search/components/MapCategorySelect.tsx`, `src/features/search/components/ProfessionalsPanel.tsx` |

## Verificación técnica

| Comprobación | Resultado |
| --- | --- |
| `npx tsc -b --force` | Correcto. |
| `npm run lint` | Correcto. |
| `npm run build` | Correcto. Vite mantuvo el aviso por archivos JavaScript relacionados con MapLibre de más de 500 kB. |
| Interacciones del encabezado | Pasaron 15 escenarios locales de pulsación, arrastre, cancelación y teclado con eventos simulados en Node.js. |
| Viewport del teclado | Se comprobó con eventos simulados el ajuste de altura y desplazamiento, la restauración al perder el foco, el cambio a escritorio y la limpieza de listeners. |
| CSS de producción | Se comprobó que la hoja nueva se compila bajo `width < 48rem` y que el CSS conserva las columnas previas de escritorio y las utilidades de viewport. |
| `git diff --check` | Correcto. |

El trabajo quedó local, sin QA manual en navegador, cambios en Supabase, migraciones, cambios a datos reales, commits, push ni despliegues. El proveedor, los servicios de búsqueda, las consultas de reputación y el flujo privado de seguimiento GPS conservan sus archivos actuales.

## Guía de QA manual

Usar una sesión de visitante y una cuenta de cliente de prueba. Revisar Safari en iPhone y Chrome en Android en vertical y horizontal. Para cubrir anchos adicionales, usar 320, 360, 375, 390, 414 y 430 px CSS y verificar la transición exacta a 768 px.

| Sesión | Computadora | Celular |
| --- | --- | --- |
| Visitante | Comparar con la versión publicada a 768 px y en una pantalla amplia. Revisar tamaño del mapa, columnas, panel derecho, espaciados, zoom y selector de estilos. Abrir `/app/search#search-map` y comprobar navegación y filtros. Desde un perfil disponible, comprobar los accesos de autenticación contextual. | Abrir Buscar sin permiso GPS y comprobar que el mapa aparece de inmediato. Revisar logo completo, accesos de autenticación, navegación inferior y atribución. Escribir y enviar con el teclado, cerrar el teclado sin buscar y rotar el teléfono. Verificar que se pueda volver a la búsqueda y que la navegación quede por encima del área segura. |
| Cliente | Confirmar Inicio, Servicios, Buscar, Actividad y Perfil. Cambiar el radio, filtrar por categoría, actualizar resultados y alternar los dos alcances. Comprobar que las tarjetas y el perfil público conservan reputación y acceso a la solicitud existente. | Desde Buscar, abrir y contraer el panel y mantener la navegación inferior disponible. Abrir un perfil y regresar con texto, categoría y radio en la URL. Verificar el acceso a Actividad y Perfil. Con una contratación de QA ya preparada, comprobar el acceso a su seguimiento privado desde Actividad. |

1. En móvil, confirmar que al entrar el panel muestra solo encabezado, tirador, indicador y total disponible. Pulsar tres veces para recorrer contraído, intermedio, expandido y contraído. Arrastrar hacia arriba y abajo desde el tirador, soltar fuera y probar un gesto corto. Desplazar la lista desde las tarjetas y comprobar que el panel no cambia de posición.
2. Alternar **Toda Santa Cruz** y **Destacados de tu zona**. Comparar el total del panel con su alcance y el contador del mapa con el total local. Aplicar texto, categoría y radio mientras el panel está contraído e intermedio. Verificar que se conservan los filtros y el alcance al cambiar de altura, y que «Cargar más profesionales» sigue añadiendo resultados.
3. Buscar por nombre, oficio y servicio. Abrir Categorías, verificar las ocho opciones y sus conteos, elegir una con resultados y otra con cero. Confirmar que el menú se cierra, el mapa cambia y el radio se conserva. Quitar filtros y repetir con un radio distinto. Confirmar que la consulta se actualiza una vez al pulsar repetidamente mientras está cargando.
4. Abrir el menú de capas y seleccionar cada estilo. Comprobar el indicador de selección, el cierre del menú y la atribución. Probar los botones de zoom y los gestos del mapa. Seleccionar un marcador y verificar que se abre su tarjeta y que la cámara conserva el área que se estaba explorando. Pulsar «Ver en el mapa» desde una tarjeta para comprobar el enfoque explícito.
5. Probar la ubicación primero sin conceder permisos, luego denegándolos y finalmente concediéndolos. Comprobar el mensaje, el cambio de referencia, el centrado y la actualización de resultados. Seleccionar perfiles con y sin valoraciones y verificar que la reputación y «Sin valoraciones todavía» coinciden con el perfil público.
6. Activar movimiento reducido y repetir los cambios de altura. Con teclado físico, recorrer los controles, abrir y cerrar los menús, y cambiar de posición con el encabezado enfocado. Comprobar que abrir o cerrar el teclado nativo, expandir el panel o rotar el dispositivo no deja zonas vacías en el mapa ni oculta la navegación inferior.
