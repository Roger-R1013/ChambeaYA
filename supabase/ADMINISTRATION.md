# Administración de ChambeaYA!

## Archivos privados del expediente

La consulta de solo lectura al gateway del proyecto configurado devolvió HTTP `404`, código `NOT_FOUND` y mensaje `Requested function was not found` para `open-review-file`. Esto explica el fallo común de las tres imágenes. El gateway devuelve ese error antes de comprobar la sesión, consultar PostgreSQL o firmar la URL en Storage. La consulta remota se limitó al endpoint y no incluyó credenciales ni datos de expedientes. El estado remoto de las migraciones y de los objetos queda por verificar con los permisos del proyecto.

### Activación

1. Usa la misma referencia de proyecto que la aplicación y comprueba el historial de migraciones. Los resolvedores de identidad, certificados y evidencias se definen en `20261202001800` y `20261202001900`. Aplica también `20261202002100_private_worker_photo_review.sql` para la revisión de nuevas fotos de perfil.
2. Despliega el firmador en ese proyecto. La configuración deshabilita la verificación JWT heredada **en el gateway de esta función**. El código valida el token con Supabase Auth, confirma la membresía administrativa y AAL2 en PostgreSQL, y confirma el ámbito y la existencia del objeto antes de firmar por 60 segundos. Las claves privilegiadas se leen del entorno de la función.

   ```powershell
   supabase functions deploy open-review-file --project-ref <referencia-del-proyecto> --no-verify-jwt
   ```

3. Despliega la versión actualizada de `purge-identity-documents` con la configuración de cron y el secreto existentes. El purgador incluye ahora las cargas huérfanas de foto tras 24 horas y las copias privadas de propuestas resueltas tras 30 días. Publica el frontend coordinado con la migración, que bloquea la antigua carga pública directa de trabajadores.

   ```powershell
   supabase functions deploy purge-identity-documents --project-ref <referencia-del-proyecto> --no-verify-jwt
   ```

### Comprobación después del despliegue

- En un entorno de QA, abre un expediente sintético con un administrador AAL2. Comprueba las vistas simultáneas, la ampliación, la rotación, el cierre y el ajuste en móvil. Abre también un certificado y una evidencia de reporte.
- Comprueba que una cuenta administrativa en AAL1, una cuenta ordinaria y un visitante reciben denegación. Comprueba que el trabajador conserva acceso a sus propios archivos y que el enlace firmado caduca a los 60 segundos. Pulsa «Reintentar» para obtener otro con la sesión autorizada.
- Ensaya una foto nueva y una solicitud de sustitución. Revisa que la propuesta solo se vea por sus permisos privados, que la decisión quede auditada y que el perfil solo obtenga la nueva foto pública después de la aprobación manual.
- La migración conserva las fotos anteriores en `avatars`. Solicitar la sustitución de una foto histórica desde el expediente retira su referencia del perfil. Si esa imagen ya estuvo publicada, el propietario debe identificar y retirar el objeto histórico de Storage mediante su procedimiento de privacidad, ya que la URL directa puede seguir funcionando hasta entonces.

Las pruebas locales se ejecutan con `node --test supabase/tests/open-review-file.test.mjs` y `supabase/tests/security_integral.sql` en una base desechable que tenga las migraciones aplicadas. La prueba de caducidad usa un Storage simulado.

## Activación por el propietario

1. Aplica la migración `20261118000800_administration_professional_documents.sql` después de la 0007 en el proyecto correcto. Conserva los registros y los archivos privados existentes. Los documentos anteriores aparecen como «Tipo sin especificar».
2. Despliega `open-review-file` en el mismo proyecto. La función valida el token del usuario con Supabase Auth, consulta su permiso vigente en PostgreSQL y firma enlaces por 60 segundos. Usa `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY` del entorno de la función. La clave privilegiada se usa solamente en servidor.

   ```powershell
   supabase functions deploy open-review-file --project-ref <referencia-del-proyecto> --no-verify-jwt
   ```

3. En **Authentication → Users**, verifica la identidad y el UUID de la cuenta confirmada a la que deseas dar acceso. Desde **SQL Editor**, como propietario, sustituye el UUID de este bloque y ejecútalo explícitamente. El resultado debe devolver esa cuenta cuando se cree la autorización.

   ```sql
   insert into public.administrators (user_id)
   select id from auth.users
   where id = '<UUID_DE_LA_CUENTA_CONFIRMADA>'::uuid
     and email_confirmed_at is not null
   on conflict (user_id) do nothing
   returning user_id, granted_at;
   ```

4. Inicia sesión con la cuenta autorizada y abre `/admin`. El acceso también aparece en su menú de perfil si ya tiene tipo de cuenta. El permiso es independiente de los roles de cliente y trabajador.

## Comprobaciones manuales

- Abre `/admin` con una cuenta sin permiso y confirma que las bandejas y los archivos quedan inaccesibles.
- Registra cada tipo de respaldo laboral, incluyendo una recomendación sin emisor ni fecha. Confirma que los documentos antiguos y sus archivos siguen disponibles.
- Revisa un documento, comprueba su historial e intenta resolver la misma solicitud desde dos sesiones de administración. Solo la primera decisión debe guardarse.
- Abre los archivos de una solicitud de identidad pendiente. Aprueba o rechaza con justificación y comprueba los eventos y el estado que ve el trabajador. Los enlaces ya emitidos caducan a los 60 segundos. La retención de identidad de la 0006 sigue aplicando.
