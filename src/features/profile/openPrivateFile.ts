/**
 * Abre un archivo privado con una URL firmada de corta duración.
 * Abre la pestaña de forma síncrona durante el clic para evitar que se bloquee
 * como ventana emergente, y asigna la URL firmada cuando está disponible.
 */
export async function openPrivateFile(getUrl: () => Promise<string>): Promise<void> {
  const tab = window.open('', '_blank')
  if (tab) tab.opener = null
  try {
    const url = await getUrl()
    if (tab) tab.location.href = url
    else window.location.assign(url)
  } catch (error) {
    tab?.close()
    throw error
  }
}

