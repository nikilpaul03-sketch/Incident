import { relations } from 'drizzle-orm';
import { DEFAULT_AI_MODEL } from '../lib/aiConfig.ts';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const organizations = pgTable('organizations', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  hindsightBankId: text('hindsight_bank_id').notNull(),
  aiModel: text('ai_model').notNull().default(DEFAULT_AI_MODEL),
  memoryRetentionDays: integer('memory_retention_days').notNull().default(365),
  autoInvestigate: boolean('auto_investigate').notNull().default(true),
  requireHumanApproval: boolean('require_human_approval').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull(),
  role: text('role').notNull().default('member'), // 'owner' | 'admin' | 'engineer' | 'member'
  title: text('title').notNull().default('Site Reliability Engineer'),
  avatarInitials: text('avatar_initials').notNull().default('SE'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const memberships = pgTable(
  'memberships',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('member'), // 'owner' | 'admin' | 'engineer' | 'member'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('memberships_org_user_idx').on(table.organizationId, table.userId),
    index('memberships_org_idx').on(table.organizationId),
  ],
);

export const invitations = pgTable(
  'invitations',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    email: text('email').notNull(),
    role: text('role').notNull().default('member'), // 'admin' | 'engineer' | 'member'
    tokenHash: text('token_hash').notNull().unique(),
    invitedByUserId: integer('invited_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('pending'), // 'pending' | 'accepted' | 'revoked' | 'expired'
    expiresAt: timestamp('expires_at').notNull(),
    acceptedAt: timestamp('accepted_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('invitations_org_status_idx').on(table.organizationId, table.status),
    index('invitations_email_idx').on(table.email),
  ],
);

export const services = pgTable(
  'services',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    tier: text('tier').notNull().default('tier-1'),
    ownerUserId: integer('owner_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    healthStatus: text('health_status').notNull().default('healthy'), // 'healthy' | 'degraded' | 'outage'
    repositoryUrl: text('repository_url').notNull().default(''),
    escalationChannel: text('escalation_channel').notNull().default('#ops-oncall'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('services_org_slug_idx').on(table.organizationId, table.slug),
    index('services_org_idx').on(table.organizationId),
  ],
);

export const incidents = pgTable(
  'incidents',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incidentKey: text('incident_key').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    severity: text('severity').notNull().default('high'), // 'critical' | 'high' | 'medium' | 'low'
    status: text('status').notNull().default('open'), // 'open' | 'investigating' | 'mitigated' | 'resolved'
    category: text('category').notNull().default('infrastructure'),
    errorSignature: text('error_signature').notNull().default(''),
    affectedServiceId: integer('affected_service_id').references(() => services.id, {
      onDelete: 'set null',
    }),
    affectedServicesJson: jsonb('affected_services_json').$type<string[]>().notNull().default([]),
    reporterUserId: integer('reporter_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    assigneeUserId: integer('assignee_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    isDemo: boolean('is_demo').notNull().default(false),
    demoScenarioStep: integer('demo_scenario_step'),
    resolvedAt: timestamp('resolved_at'),
    recoveryMinutes: integer('recovery_minutes'),
    finalOutcome: text('final_outcome'),
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('incidents_org_created_idx').on(table.organizationId, table.createdAt),
    index('incidents_org_deleted_idx').on(table.organizationId, table.deletedAt),
    uniqueIndex('incidents_org_key_idx').on(table.organizationId, table.incidentKey),
  ],
);

export const incidentEvents = pgTable(
  'incident_events',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incidentId: integer('incident_id')
      .references(() => incidents.id, { onDelete: 'cascade' })
      .notNull(),
    actorUserId: integer('actor_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    actorName: text('actor_name').notNull(),
    eventType: text('event_type').notNull(),
    summary: text('summary').notNull(),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('incident_events_incident_idx').on(table.incidentId, table.createdAt),
  ],
);

export const incidentLogs = pgTable(
  'incident_logs',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incidentId: integer('incident_id')
      .references(() => incidents.id, { onDelete: 'cascade' })
      .notNull(),
    source: text('source').notNull().default('manual-paste'),
    logLevel: text('log_level').notNull().default('ERROR'),
    rawContent: text('raw_content').notNull(),
    parsedSignature: text('parsed_signature').notNull().default(''),
    ingestedAt: timestamp('ingested_at').defaultNow().notNull(),
  },
  (table) => [
    index('incident_logs_incident_idx').on(table.incidentId, table.ingestedAt),
  ],
);

export const incidentAssignments = pgTable(
  'incident_assignments',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incidentId: integer('incident_id')
      .references(() => incidents.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    assignedByUserId: integer('assigned_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    role: text('role').notNull().default('responder'),
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
  },
  (table) => [
    index('incident_assignments_incident_idx').on(table.incidentId),
  ],
);

export const rootCauseHypotheses = pgTable(
  'root_cause_hypotheses',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incidentId: integer('incident_id')
      .references(() => incidents.id, { onDelete: 'cascade' })
      .notNull(),
    rank: integer('rank').notNull().default(1),
    title: text('title').notNull(),
    explanation: text('explanation').notNull(),
    uncertaintyNote: text('uncertainty_note').notNull().default(''),
    confidence: integer('confidence').notNull().default(50),
    supportingEvidenceJson: jsonb('supporting_evidence_json').$type<string[]>().notNull().default([]),
    supportingMemoryIdsJson: jsonb('supporting_memory_ids_json').$type<number[]>().notNull().default([]),
    status: text('status').notNull().default('proposed'), // 'proposed' | 'confirmed' | 'rejected'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('hypotheses_incident_idx').on(table.incidentId, table.rank),
  ],
);

export const remediationRecommendations = pgTable(
  'remediation_recommendations',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incidentId: integer('incident_id')
      .references(() => incidents.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    stepsJson: jsonb('steps_json').$type<string[]>().notNull().default([]),
    diagnosticCommandsJson: jsonb('diagnostic_commands_json').$type<string[]>().notNull().default([]),
    expectedResult: text('expected_result').notNull(),
    riskLevel: text('risk_level').notNull().default('low'), // 'low' | 'medium' | 'high'
    confidence: integer('confidence').notNull().default(60),
    rollbackInstructions: text('rollback_instructions').notNull().default(''),
    supportingIncidentIdsJson: jsonb('supporting_incident_ids_json').$type<number[]>().notNull().default([]),
    supportingMemoryIdsJson: jsonb('supporting_memory_ids_json').$type<number[]>().notNull().default([]),
    approvalStatus: text('approval_status').notNull().default('pending_approval'), // 'pending_approval' | 'approved' | 'rejected' | 'executed'
    approvedByUserId: integer('approved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('recommendations_incident_idx').on(table.incidentId),
  ],
);

export const resolutionAttempts = pgTable(
  'resolution_attempts',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incidentId: integer('incident_id')
      .references(() => incidents.id, { onDelete: 'cascade' })
      .notNull(),
    recommendationId: integer('recommendation_id').references(
      () => remediationRecommendations.id,
      { onDelete: 'set null' },
    ),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    actionTaken: text('action_taken').notNull(),
    outcome: text('outcome').notNull(), // 'worked' | 'failed' | 'partial'
    recoveryMinutes: integer('recovery_minutes').notNull().default(0),
    sideEffects: text('side_effects').notNull().default('None observed'),
    preventiveMeasures: text('preventive_measures').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('resolution_attempts_incident_idx').on(table.incidentId),
  ],
);

export const runbooks = pgTable(
  'runbooks',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    serviceId: integer('service_id').references(() => services.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    category: text('category').notNull().default('Database'),
    summary: text('summary').notNull(),
    contentMarkdown: text('content_markdown').notNull(),
    tagsJson: jsonb('tags_json').$type<string[]>().notNull().default([]),
    effectivenessScore: integer('effectiveness_score').notNull().default(85),
    usageCount: integer('usage_count').notNull().default(0),
    authorUserId: integer('author_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('runbooks_org_idx').on(table.organizationId),
  ],
);

export const runbookVersions = pgTable(
  'runbook_versions',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    runbookId: integer('runbook_id')
      .references(() => runbooks.id, { onDelete: 'cascade' })
      .notNull(),
    versionNumber: integer('version_number').notNull().default(1),
    contentMarkdown: text('content_markdown').notNull(),
    changeSummary: text('change_summary').notNull().default('Initial version'),
    authorUserId: integer('author_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('runbook_versions_runbook_idx').on(table.runbookId),
  ],
);

export const engineerFeedback = pgTable(
  'engineer_feedback',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incidentId: integer('incident_id')
      .references(() => incidents.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    rating: text('rating').notNull().default('helpful'), // 'helpful' | 'partially_helpful' | 'not_helpful'
    worked: boolean('worked').notNull().default(true),
    actualRootCause: text('actual_root_cause').notNull().default(''),
    actualResolution: text('actual_resolution').notNull().default(''),
    recoveryMinutes: integer('recovery_minutes').notNull().default(0),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('engineer_feedback_incident_idx').on(table.incidentId),
  ],
);

export const postmortems = pgTable(
  'postmortems',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incidentId: integer('incident_id')
      .references(() => incidents.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    summary: text('summary').notNull(),
    timelineMarkdown: text('timeline_markdown').notNull(),
    rootCause: text('root_cause').notNull(),
    impactAnalysis: text('impact_analysis').notNull(),
    resolution: text('resolution').notNull(),
    lessonsLearnedJson: jsonb('lessons_learned_json').$type<string[]>().notNull().default([]),
    preventiveActionsJson: jsonb('preventive_actions_json')
      .$type<Array<{ action: string; owner: string; priority: string }>>()
      .notNull()
      .default([]),
    authorUserId: integer('author_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('draft'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('postmortems_org_idx').on(table.organizationId),
  ],
);

export const integrations = pgTable(
  'integrations',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    provider: text('provider').notNull(),
    displayName: text('display_name').notNull(),
    status: text('status').notNull().default('connected'),
    configJson: jsonb('config_json').$type<Record<string, unknown>>().notNull().default({}),
    lastCheckedAt: timestamp('last_checked_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('integrations_org_provider_idx').on(table.organizationId, table.provider),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull().default('system'),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id').notNull().default(''),
    detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text('ip_address').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_org_created_idx').on(table.organizationId, table.createdAt),
  ],
);

// Hindsight Persistent Agent Memory Tables
export const hindsightMemories = pgTable(
  'hindsight_memories',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    bankId: text('bank_id').notNull(),
    memoryType: text('memory_type').notNull(), // 'incident' | 'resolution' | 'pattern' | 'organizational'
    sourceIncidentId: integer('source_incident_id').references(() => incidents.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    content: text('content').notNull(),
    structuredDataJson: jsonb('structured_data_json')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    outcome: text('outcome').notNull().default('neutral'), // 'worked' | 'failed' | 'neutral'
    confidence: integer('confidence').notNull().default(80),
    contentHash: text('content_hash').notNull(),
    embeddingJson: jsonb('embedding_json').$type<number[]>().notNull().default([]),
    externalMemoryId: text('external_memory_id'),
    storageBackend: text('storage_backend').notNull().default('postgres_gemini_vector'),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('hindsight_memories_org_hash_idx').on(table.organizationId, table.contentHash),
    index('hindsight_memories_org_type_idx').on(table.organizationId, table.memoryType),
  ],
);

export const hindsightMemoryEdges = pgTable(
  'hindsight_memory_edges',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    sourceMemoryId: integer('source_memory_id')
      .references(() => hindsightMemories.id, { onDelete: 'cascade' })
      .notNull(),
    targetMemoryId: integer('target_memory_id')
      .references(() => hindsightMemories.id, { onDelete: 'cascade' })
      .notNull(),
    relationType: text('relation_type').notNull(), // 'caused_by' | 'resolved_by' | 'failed_on' | 'similar_pattern' | 'prevents'
    weight: integer('weight').notNull().default(80),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('hindsight_edges_org_idx').on(table.organizationId),
  ],
);

export const hindsightRetrievals = pgTable(
  'hindsight_retrievals',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    incidentId: integer('incident_id').references(() => incidents.id, {
      onDelete: 'set null',
    }),
    queryText: text('query_text').notNull(),
    recalledMemoryIdsJson: jsonb('recalled_memory_ids_json').$type<number[]>().notNull().default([]),
    topSimilarityScore: integer('top_similarity_score').notNull().default(0),
    reflectionSummary: text('reflection_summary').notNull().default(''),
    latencyMs: integer('latency_ms').notNull().default(0),
    storageBackend: text('storage_backend').notNull().default('postgres_gemini_vector'),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('hindsight_retrievals_org_idx').on(table.organizationId, table.createdAt),
  ],
);

export const organizationsRelations = relations(organizations, ({ many }) => ({
  memberships: many(memberships),
  services: many(services),
  incidents: many(incidents),
  runbooks: many(runbooks),
}));
