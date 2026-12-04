/**
 * Ciclo de vida de un servicio contratado. Se definió en la fase 1 para que
 * las futuras solicitudes y el seguimiento compartieran el mismo modelo.
 */
export const SERVICE_STATUS = {
  accepted: 'accepted',
  preparing: 'preparing',
  onTheWay: 'on_the_way',
  arriving: 'arriving',
  arrived: 'arrived',
  inProgress: 'in_progress',
  completed: 'completed',
} as const

export type ServiceStatus = (typeof SERVICE_STATUS)[keyof typeof SERVICE_STATUS]

/** Estados en los que se comparte con el cliente la ubicación en tiempo real del trabajador. */
export const TRACKABLE_STATUSES: readonly ServiceStatus[] = [
  SERVICE_STATUS.onTheWay,
  SERVICE_STATUS.arriving,
]
