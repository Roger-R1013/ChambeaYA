import type { FormErrors } from '@/hooks/useForm'
import { isEmail, isPersonName, isStrongPassword } from '@/utils/validators'
import { normalizeBolivianMobile } from '@/utils/bolivianPhone'
import type { AuthMethod } from '@/types/user'

export type LoginFormValues = {
  identifier: string
  password: string
  rememberMe: boolean
}

export type RegisterFormValues = {
  firstName: string
  lastName: string
  identifier: string
  password: string
  confirmPassword: string
  acceptTerms: boolean
}

export const LOGIN_INITIAL_VALUES: LoginFormValues = {
  identifier: '',
  password: '',
  rememberMe: true,
}

export const REGISTER_INITIAL_VALUES: RegisterFormValues = {
  firstName: '',
  lastName: '',
  identifier: '',
  password: '',
  confirmPassword: '',
  acceptTerms: false,
}

export function validateAuthIdentifier(method: AuthMethod, identifier: string): string | undefined {
  if (method === 'phone') return normalizeBolivianMobile(identifier) ? undefined : 'Ingresa un celular boliviano válido de 8 dígitos.'
  if (!identifier.trim()) return 'Ingresa tu correo electrónico.'
  return isEmail(identifier) ? undefined : 'Ingresa un correo electrónico válido.'
}

function validateName(value: string, field: 'nombre' | 'apellido'): string | undefined {
  if (!value.trim()) return `Ingresa tu ${field}.`
  if (!isPersonName(value)) return `El ${field} solo puede contener letras (mínimo 2).`
  return undefined
}

/** Elimina las claves con mensajes undefined para que `Object.keys(errors)` enumere los errores existentes. */
function compact<T extends Record<string, string | boolean>>(
  errors: Partial<Record<keyof T, string | undefined>>,
): FormErrors<T> {
  return Object.fromEntries(Object.entries(errors).filter(([, message]) => Boolean(message))) as FormErrors<T>
}

export function validateLogin(values: LoginFormValues, method: AuthMethod): FormErrors<LoginFormValues> {
  return compact<LoginFormValues>({
    identifier: validateAuthIdentifier(method, values.identifier),
    password: values.password ? undefined : 'Ingresa tu contraseña.',
  })
}

export function validateRegister(values: RegisterFormValues, method: AuthMethod): FormErrors<RegisterFormValues> {
  return compact<RegisterFormValues>({
    firstName: validateName(values.firstName, 'nombre'),
    lastName: validateName(values.lastName, 'apellido'),
    identifier: validateAuthIdentifier(method, values.identifier),
    password: !values.password
      ? 'Crea una contraseña.'
      : !isStrongPassword(values.password)
        ? 'La contraseña no cumple los requisitos.'
        : undefined,
    confirmPassword: !values.confirmPassword
      ? 'Confirma tu contraseña.'
      : values.confirmPassword !== values.password
        ? 'Las contraseñas no coinciden.'
        : undefined,
    acceptTerms: values.acceptTerms ? undefined : 'Debes aceptar los términos y condiciones.',
  })
}
