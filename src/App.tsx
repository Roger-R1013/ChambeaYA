import { RouterProvider } from 'react-router'
import { AuthProvider } from '@/features/auth/context/AuthProvider'
import { router } from '@/routes/router'

/** Punto de composición de la aplicación: reúne los proveedores globales y el enrutador. */
export function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  )
}
