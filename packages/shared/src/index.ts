export type * from './operations.js'
export type ApiResponse<T> = { data: T }
export type ApiError = { error: { code: string, message: string, requestId: string, details: unknown[] } }
export type HealthResponse = ApiResponse<{ status: 'live' | 'ready' }>
export type Role = 'ADMIN' | 'MANAGER' | 'AGENT' | 'CUSTOMER'
export type Organization = { name: string, slug: string, brandColor: string }
export type Staff = { id: string, displayName: string, role: Role }
export type Session = Staff & { organization: Organization }
export type Service = { id: string, name: string, active: boolean }
export type Area = Service & { code: string }
export type Membership = { id: string, service: Pick<Service, 'id' | 'name'>, area: Pick<Area, 'id' | 'name'> }
export type Portal = Organization & {
  services: Membership['service'][]
  areas: Membership['area'][]
  incidents: { service: { name: string }, area: { name: string }, status: string, publicNote: string | null }[]
}
export type Page<T> = ApiResponse<T[]> & { pagination: { page: number, limit: number, total: number } }

export type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_CUSTOMER' | 'RESOLVED' | 'REOPENED'
export type TicketRow = {
  id: string
  subject: string
  status: TicketStatus
  createdAt: string
  updatedAt: string
  service: { name: string }
  area: { name: string }
  classificationState: string
  customer?: { displayName: string }
  assignedTo?: { id: string, displayName: string } | null
  category?: string | null
  urgency?: string | null
  classificationSource?: string | null
}
export type Ticket = TicketRow & {
  summary?: string | null
  evidence?: string[] | null
  needsReview?: boolean
  classifiedAt?: string | null
  classificationRevision?: number
  incident?: { id: string, status: string, correlationRuleVersion: string } | null
  serviceUpdate?: { status: string, publicNote: string }
  description: string
  firstResponseAt: string | null
  resolvedAt: string | null
  customerConfirmedAt: string | null
  timeline: {
    id: string, eventType: string, message: string, createdAt: string,
    visibility?: 'CUSTOMER_PUBLIC' | 'INTERNAL', actor?: { displayName: string } | null
  }[]
}
