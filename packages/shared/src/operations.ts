import type { Page, TicketStatus } from './index.js'

export type IncidentRow = {
  id: string, status: 'CANDIDATE'|'CONFIRMED'|'INVESTIGATING'|'RESOLVED'|'DISMISSED'
  title: string, category: string, service: { name: string }, area: { name: string }
  manager: { displayName: string } | null, createdAt: string, confirmedAt: string | null, resolvedAt: string | null
  firstReportAt: string, lastReportAt: string
  _count: { Ticket_incident: number, IncidentImpact_incident: number }
}
export type Investigation = IncidentRow & {
  correlationRuleVersion: string, publicNote: string | null
  evidence: { distinctCustomers: number, threshold: number, windowStart: string, windowEnd: string, reportIds: string[] }
  potential: number, reportedInSnapshot: number, reporters: number, eventCount: number
  reports: { id: string, subject: string, summary: string | null, classificationSource: string, createdAt: string,
    assignedTo: { displayName: string } | null, status: TicketStatus, urgency: string }[]
  people?: { id: string, displayName: string, reported: boolean }[]
  events: { id: string, actor: { displayName: string } | null, visibility: string, eventType: string,
    message: string, createdAt: string }[]
}
export type NoticePage = Page<{
  id: string, message: string, kind: string, createdAt: string, readAt: string | null,
  service?: string, area?: string, ticketId?: string
}> & { unreadCount: number }
export type AuditEntry = {
  id: string, action: string, targetType: string, targetId: string, requestId: string | null,
  createdAt: string, actor: { displayName: string } | null, metadata: Record<string, unknown>
}
export type Overview = { status: Record<string, number> }
export type ManagerOverview = Overview & {
  incidents: Record<string, number>, classifications: Record<string, number>, responses: number,
  resolved: number, recoveries: number, reopens: number, potential: number, responseSeconds: number | null
  daily: { day: string, tickets: number, incidents: number }[]
}
