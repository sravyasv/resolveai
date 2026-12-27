-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'AGENT', 'MANAGER', 'ADMIN');

-- CreateEnum
CREATE TYPE "Category" AS ENUM ('CONNECTIVITY', 'PERFORMANCE', 'BILLING', 'DELIVERY', 'SERVICE_UNAVAILABLE', 'FACILITY', 'OTHER');

-- CreateEnum
CREATE TYPE "Urgency" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'REOPENED');

-- CreateEnum
CREATE TYPE "ClassificationState" AS ENUM ('PENDING', 'CLASSIFIED', 'REVIEW_REQUIRED');

-- CreateEnum
CREATE TYPE "ClassificationSource" AS ENUM ('GEMINI', 'GROQ', 'RULES', 'MANUAL');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('CANDIDATE', 'CONFIRMED', 'INVESTIGATING', 'DISMISSED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "Visibility" AS ENUM ('INTERNAL', 'CUSTOMER_PUBLIC');

-- CreateEnum
CREATE TYPE "JobKind" AS ENUM ('CLASSIFY_TICKET');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "industry" TEXT NOT NULL DEFAULT 'Other',
    "brandColor" TEXT NOT NULL DEFAULT '#006B60',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "emailNormalized" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastLoginAt" TIMESTAMPTZ(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_invites" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "emailNormalized" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),

    CONSTRAINT "staff_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "services" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "areas" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "areaId" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incidents" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "areaId" UUID NOT NULL,
    "managerId" UUID,
    "category" "Category" NOT NULL,
    "status" "IncidentStatus" NOT NULL DEFAULT 'CANDIDATE',
    "firstReportAt" TIMESTAMPTZ(3) NOT NULL,
    "lastReportAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMPTZ(3),
    "resolvedAt" TIMESTAMPTZ(3),
    "title" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "publicNote" TEXT,
    "dismissalReason" TEXT,
    "resolutionNote" TEXT,
    "correlationRuleVersion" TEXT NOT NULL,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tickets" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "areaId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "assignedToId" UUID,
    "incidentId" UUID,
    "subject" VARCHAR(120) NOT NULL,
    "description" VARCHAR(2000) NOT NULL,
    "status" "TicketStatus" NOT NULL DEFAULT 'OPEN',
    "category" "Category",
    "urgency" "Urgency",
    "classificationState" "ClassificationState" NOT NULL DEFAULT 'PENDING',
    "classificationSource" "ClassificationSource",
    "summary" VARCHAR(240),
    "evidence" JSONB,
    "needsReview" BOOLEAN NOT NULL DEFAULT false,
    "classifiedAt" TIMESTAMPTZ(3),
    "classificationRevision" INTEGER NOT NULL DEFAULT 0,
    "groupingSuppressedUntil" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "firstResponseAt" TIMESTAMPTZ(3),
    "resolvedAt" TIMESTAMPTZ(3),
    "customerConfirmedAt" TIMESTAMPTZ(3),

    CONSTRAINT "tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_impacts" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "incidentId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_impacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timeline_events" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "actorId" UUID,
    "ticketId" UUID,
    "incidentId" UUID,
    "eventType" TEXT NOT NULL,
    "visibility" "Visibility" NOT NULL,
    "message" TEXT NOT NULL,
    "metadata" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "timeline_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "ticketId" UUID,
    "incidentId" UUID,
    "kind" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMPTZ(3),

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" UUID NOT NULL,
    "requestId" TEXT,
    "metadata" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_requests" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "resultTicketId" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "ticketId" UUID,
    "kind" "JobKind" NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(3),
    "leaseToken" UUID,
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "users_organizationId_id_key" ON "users"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "users_organizationId_emailNormalized_key" ON "users"("organizationId", "emailNormalized");

-- CreateIndex
CREATE UNIQUE INDEX "staff_invites_tokenHash_key" ON "staff_invites"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "staff_invites_organizationId_id_key" ON "staff_invites"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "services_organizationId_id_key" ON "services"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "services_organizationId_name_key" ON "services"("organizationId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "areas_organizationId_id_key" ON "areas"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "areas_organizationId_code_key" ON "areas"("organizationId", "code");

-- CreateIndex
CREATE INDEX "memberships_organizationId_serviceId_areaId_active_idx" ON "memberships"("organizationId", "serviceId", "areaId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_organizationId_id_key" ON "memberships"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_organizationId_customerId_serviceId_areaId_key" ON "memberships"("organizationId", "customerId", "serviceId", "areaId");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_organizationId_id_customerId_serviceId_areaId_key" ON "memberships"("organizationId", "id", "customerId", "serviceId", "areaId");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_organizationId_id_customerId_key" ON "memberships"("organizationId", "id", "customerId");

-- CreateIndex
CREATE INDEX "incidents_organizationId_serviceId_areaId_category_status_idx" ON "incidents"("organizationId", "serviceId", "areaId", "category", "status");

-- CreateIndex
CREATE UNIQUE INDEX "incidents_organizationId_id_key" ON "incidents"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "incidents_organizationId_id_serviceId_areaId_category_key" ON "incidents"("organizationId", "id", "serviceId", "areaId", "category");

-- CreateIndex
CREATE INDEX "tickets_organizationId_status_createdAt_idx" ON "tickets"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "tickets_organizationId_assignedToId_status_idx" ON "tickets"("organizationId", "assignedToId", "status");

-- CreateIndex
CREATE INDEX "tickets_organizationId_customerId_createdAt_idx" ON "tickets"("organizationId", "customerId", "createdAt");

-- CreateIndex
CREATE INDEX "tickets_organizationId_serviceId_areaId_category_createdAt_idx" ON "tickets"("organizationId", "serviceId", "areaId", "category", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "tickets_organizationId_id_key" ON "tickets"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tickets_organizationId_id_customerId_key" ON "tickets"("organizationId", "id", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "incident_impacts_organizationId_id_key" ON "incident_impacts"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "incident_impacts_organizationId_incidentId_membershipId_key" ON "incident_impacts"("organizationId", "incidentId", "membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "timeline_events_organizationId_id_key" ON "timeline_events"("organizationId", "id");

-- CreateIndex
CREATE INDEX "notifications_organizationId_recipientId_readAt_createdAt_idx" ON "notifications"("organizationId", "recipientId", "readAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_organizationId_id_key" ON "notifications"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_organizationId_recipientId_dedupeKey_key" ON "notifications"("organizationId", "recipientId", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "audit_events_organizationId_id_key" ON "audit_events"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_requests_organizationId_id_key" ON "idempotency_requests"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_requests_organizationId_actorId_endpoint_key_key" ON "idempotency_requests"("organizationId", "actorId", "endpoint", "key");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_dedupeKey_key" ON "jobs"("dedupeKey");

-- CreateIndex
CREATE INDEX "jobs_status_availableAt_idx" ON "jobs"("status", "availableAt");

-- CreateIndex
CREATE INDEX "jobs_status_leaseUntil_idx" ON "jobs"("status", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_organizationId_id_key" ON "jobs"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_organizationId_createdById_fkey" FOREIGN KEY ("organizationId", "createdById") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "areas" ADD CONSTRAINT "areas_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organizationId_customerId_fkey" FOREIGN KEY ("organizationId", "customerId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organizationId_serviceId_fkey" FOREIGN KEY ("organizationId", "serviceId") REFERENCES "services"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organizationId_areaId_fkey" FOREIGN KEY ("organizationId", "areaId") REFERENCES "areas"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_organizationId_serviceId_fkey" FOREIGN KEY ("organizationId", "serviceId") REFERENCES "services"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_organizationId_areaId_fkey" FOREIGN KEY ("organizationId", "areaId") REFERENCES "areas"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_organizationId_managerId_fkey" FOREIGN KEY ("organizationId", "managerId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_organizationId_customerId_fkey" FOREIGN KEY ("organizationId", "customerId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_organizationId_serviceId_fkey" FOREIGN KEY ("organizationId", "serviceId") REFERENCES "services"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_organizationId_areaId_fkey" FOREIGN KEY ("organizationId", "areaId") REFERENCES "areas"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_organizationId_membershipId_customerId_serviceId_a_fkey" FOREIGN KEY ("organizationId", "membershipId", "customerId", "serviceId", "areaId") REFERENCES "memberships"("organizationId", "id", "customerId", "serviceId", "areaId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_organizationId_assignedToId_fkey" FOREIGN KEY ("organizationId", "assignedToId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_organizationId_incidentId_serviceId_areaId_categor_fkey" FOREIGN KEY ("organizationId", "incidentId", "serviceId", "areaId", "category") REFERENCES "incidents"("organizationId", "id", "serviceId", "areaId", "category") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "incident_impacts" ADD CONSTRAINT "incident_impacts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "incident_impacts" ADD CONSTRAINT "incident_impacts_organizationId_incidentId_fkey" FOREIGN KEY ("organizationId", "incidentId") REFERENCES "incidents"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "incident_impacts" ADD CONSTRAINT "incident_impacts_organizationId_customerId_fkey" FOREIGN KEY ("organizationId", "customerId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "incident_impacts" ADD CONSTRAINT "incident_impacts_organizationId_membershipId_customerId_fkey" FOREIGN KEY ("organizationId", "membershipId", "customerId") REFERENCES "memberships"("organizationId", "id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_organizationId_actorId_fkey" FOREIGN KEY ("organizationId", "actorId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_organizationId_ticketId_fkey" FOREIGN KEY ("organizationId", "ticketId") REFERENCES "tickets"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_organizationId_incidentId_fkey" FOREIGN KEY ("organizationId", "incidentId") REFERENCES "incidents"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organizationId_recipientId_fkey" FOREIGN KEY ("organizationId", "recipientId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organizationId_ticketId_fkey" FOREIGN KEY ("organizationId", "ticketId") REFERENCES "tickets"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organizationId_incidentId_fkey" FOREIGN KEY ("organizationId", "incidentId") REFERENCES "incidents"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organizationId_actorId_fkey" FOREIGN KEY ("organizationId", "actorId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "idempotency_requests" ADD CONSTRAINT "idempotency_requests_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "idempotency_requests" ADD CONSTRAINT "idempotency_requests_organizationId_actorId_fkey" FOREIGN KEY ("organizationId", "actorId") REFERENCES "users"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "idempotency_requests" ADD CONSTRAINT "idempotency_requests_organizationId_resultTicketId_actorId_fkey" FOREIGN KEY ("organizationId", "resultTicketId", "actorId") REFERENCES "tickets"("organizationId", "id", "customerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_organizationId_ticketId_fkey" FOREIGN KEY ("organizationId", "ticketId") REFERENCES "tickets"("organizationId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Preserve history while serializing active incidents for a grouping key.
CREATE UNIQUE INDEX incidents_one_active_group
  ON incidents ("organizationId", "serviceId", "areaId", category)
  WHERE status IN ('CANDIDATE', 'CONFIRMED', 'INVESTIGATING');

ALTER TABLE organizations ADD CONSTRAINT normalized_slug
  CHECK (slug = lower(btrim(slug)) AND slug <> '');
ALTER TABLE users ADD CONSTRAINT normalized_email
  CHECK ("emailNormalized" = lower(btrim("emailNormalized")) AND "emailNormalized" <> '');
ALTER TABLE staff_invites
  ADD CONSTRAINT staff_role CHECK (role IN ('AGENT', 'MANAGER')),
  ADD CONSTRAINT normalized_invitee CHECK ("emailNormalized" = lower(btrim("emailNormalized")) AND "emailNormalized" <> '');
ALTER TABLE timeline_events ADD CONSTRAINT exactly_one_parent
  CHECK (num_nonnulls("ticketId", "incidentId") = 1);
ALTER TABLE tickets
  ADD CONSTRAINT report_lengths CHECK (length(btrim(subject)) >= 5 AND length(btrim(description)) >= 10),
  ADD CONSTRAINT revision_nonnegative CHECK ("classificationRevision" >= 0),
  ADD CONSTRAINT linked_category CHECK ("incidentId" IS NULL OR category IS NOT NULL);
ALTER TABLE incidents ADD CONSTRAINT report_order CHECK ("firstReportAt" <= "lastReportAt");
ALTER TABLE jobs
  ADD CONSTRAINT bounded_attempts CHECK ("maxAttempts" BETWEEN 1 AND 3 AND attempts BETWEEN 0 AND "maxAttempts"),
  ADD CONSTRAINT lease_state CHECK (
    (status = 'RUNNING' AND "leaseToken" IS NOT NULL AND "leaseUntil" IS NOT NULL)
    OR (status <> 'RUNNING' AND "leaseToken" IS NULL AND "leaseUntil" IS NULL)
  );
