import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { WebSocketServer, type WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { and, desc, eq, asc, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, getPoolStats } from './src/db/index.ts';
import { runDatabaseMigrations } from './src/db/migrate.ts';
import {
  extractPostgresSqlStateCodes,
  getSafeErrorType,
  runMigrationTrackingPreflight,
  runStartupDatabaseDiagnostic,
} from './src/db/startupDiagnostic.ts';
import {
  auditLogs,
  engineerFeedback,
  hindsightMemories,
  hindsightMemoryEdges,
  hindsightRetrievals,
  incidentAssignments,
  incidentEvents,
  incidentLogs,
  incidents,
  integrations,
  invitations,
  memberships,
  organizations,
  postmortems,
  remediationRecommendations,
  resolutionAttempts,
  rootCauseHypotheses,
  runbooks,
  runbookVersions,
  services,
  users,
} from './src/db/schema.ts';
import {
  requireAdmin,
  requireAuth,
  requireEngineer,
  type AuthRequest,
} from './src/middleware/auth.ts';
import {
  canChangeMemberRole,
  normalizeRole,
  redactSensitiveText,
  validateTextUpload,
  type AppRole,
} from './src/lib/security.ts';
import { buildDashboardIncidentMetrics } from './src/lib/dashboardMetrics.ts';
import {
  DEFAULT_AI_MODEL,
  SUPPORTED_AI_MODELS,
  resolveAiModel,
} from './src/lib/aiConfig.ts';
import { wsTicketStore } from './src/lib/wsTickets.ts';
import {
  analyzeRawLogsWithGemini,
  generatePostmortemWithGemini,
  getGeminiCircuitState,
  investigatorChatWithGemini,
  isGeminiConfigured,
  runAgentInvestigation,
} from './src/services/gemini.ts';
import {
  checkHindsightConnectivity,
  getHindsightCircuitState,
  isExternalHindsightConfigured,
  recallMemories,
  reflectOnMemories,
  retainMemory,
} from './src/services/hindsight.ts';
import { resetDemoSandbox } from './src/services/bootstrap.ts';
import {
  executeDemoInteractionStep,
  getDemoSandboxState,
} from './src/services/demoScenario.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const migrationPreflightOnly =
  isProduction && process.env['DB_MIGRATIONS_PREFLIGHT_ONLY'] === 'true';

// Explicit CORS origin allowlist (never wildcard '*' with credentials)
function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  if (!isProduction) {
    origins.add(`http://localhost:${PORT}`);
    origins.add(`http://127.0.0.1:${PORT}`);
  }
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      origins.add(new URL(appUrl).origin);
    } catch {
      // ignore invalid URL
    }
  }
  const extra = process.env.CORS_ALLOWED_ORIGINS?.split(',') ?? [];
  for (const raw of extra) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '*') continue;
    try {
      origins.add(new URL(trimmed).origin);
    } catch {
      // ignore invalid origin
    }
  }
  return origins;
}

const allowedOrigins = buildAllowedOrigins();

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  if (!value) return undefined;
  const raw = Array.isArray(value) ? value[0] : value;
  const first = raw.split(',')[0]?.trim();
  return first || undefined;
}

function isTrustedOrigin(
  originHeader: string | undefined,
  hostHeader?: string,
  forwardedHostHeader?: string | string[],
): boolean {
  if (!originHeader) return true; // same-origin / server-to-server non-browser requests
  if (originHeader === 'null') return false;
  if (allowedOrigins.has(originHeader)) return true;
  try {
    const parsed = new URL(originHeader);
    const effectiveHosts = [firstHeaderValue(forwardedHostHeader), hostHeader].filter(
      (h): h is string => Boolean(h),
    );
    const matchesSameHost = effectiveHosts.some((h) => parsed.host === h);
    if (matchesSameHost && (!isProduction || parsed.protocol === 'https:')) {
      return true;
    }
    if (!isProduction && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

// WebSocket clients grouped by organizationId for strict tenant isolation
const wsClientsByOrg = new Map<number, Set<WebSocket>>();

function broadcastOrgEvent(organizationId: number, eventType: string, payload: unknown) {
  const clients = wsClientsByOrg.get(organizationId);
  if (!clients || clients.size === 0) return;
  const message = JSON.stringify({ type: eventType, payload, timestamp: new Date().toISOString() });
  for (const client of clients) {
    if (client.readyState === 1) {
      client.send(message);
    }
  }
}

async function writeAuditLog(params: {
  organizationId: number | null;
  userId: number | null;
  actorEmail: string;
  action: string;
  resourceType: string;
  resourceId?: string | number;
  details?: Record<string, unknown>;
  ipAddress?: string;
}) {
  try {
    await db.insert(auditLogs).values({
      organizationId: params.organizationId,
      userId: params.userId,
      actorEmail: params.actorEmail,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId !== undefined ? String(params.resourceId) : '',
      detailsJson: params.details ?? {},
      ipAddress: params.ipAddress ?? '',
    });
  } catch (err) {
    console.error('Audit log error:', err);
  }
}

function parseIntId(raw: string): number | null {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
}

async function startServer() {
  if (isProduction) {
    if (migrationPreflightOnly) {
      await runMigrationTrackingPreflight();
      console.info('[startup-db-migration] skipped by read-only preflight mode');
    } else {
      await runDatabaseMigrations();
    }
  }

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: isProduction
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: [
                "'self'",
                "'unsafe-inline'",
                'https://apis.google.com',
                'https://accounts.google.com',
                'https://www.gstatic.com',
              ],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: ["'self'", 'data:', 'https://*.googleusercontent.com', 'https://lh3.googleusercontent.com'],
              connectSrc: [
                "'self'",
                'https://*.googleapis.com',
                'https://*.firebaseapp.com',
                'https://accounts.google.com',
                'wss:',
                ...(!isProduction || process.env.APP_URL?.trim().startsWith('http://')
                  ? ['ws:']
                  : []),
              ],
              frameSrc: [
                "'self'",
                'https://accounts.google.com',
                'https://*.firebaseapp.com',
              ],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      frameguard: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  // Explicit CORS middleware (restricted to trusted origins, never '*')
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isTrustedOrigin(origin, req.headers.host, req.headers['x-forwarded-host'])) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    } else if (origin && req.path.startsWith('/api')) {
      res.status(403).json({ error: 'CORS origin not permitted.' });
      return;
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Transparent reverse proxy for Firebase Auth redirect handler.
  // Non-Firebase hosting (Render) must proxy /__/auth/* so Firebase's OAuth
  // callback can complete the redirect sign-in handshake on the application
  // origin instead of a 302 to firebaseapp.com. This is not a redirect; the
  // server forwards the request and streams the response back.
  // Mounted BEFORE express.json() so raw request bodies are not consumed.
  const FIREBASE_AUTH_PROXY_TARGET = process.env.FIREBASE_AUTH_PROXY_TARGET ||
    'https://complete-student-r4cnq.firebaseapp.com';

  const HOP_BY_HOP_HEADERS = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailers',
    'transfer-encoding',
    'upgrade',
    'content-length',
  ]);

  function stripHopByHopHeaders(headers: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
    const out: http.OutgoingHttpHeaders = {};
    for (const [key, value] of Object.entries(headers)) {
      if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
      out[key] = value;
    }
    return out;
  }

  function logServerAuthEvent(event: string, detail?: string): void {
    try {
      const msg = detail ? `[incident-auth-server] ${event}: ${detail}` : `[incident-auth-server] ${event}`;
      console.log(msg);
    } catch {
      // Logging must never break the server.
    }
  }

  app.use((req, res, next) => {
    if (!req.path.startsWith('/__/auth/')) {
      return next();
    }

    const target = new URL(FIREBASE_AUTH_PROXY_TARGET);
    target.pathname = req.path;
    // Forward the original query string to Firebase, but never log it
    // (it may contain OAuth state parameters or credentials).
    const qs = req.originalUrl.split('?')[1];
    if (qs) {
      target.search = qs;
    }

    logServerAuthEvent('firebase_auth_proxy', target.pathname);

    const proxyReq = https.request(target.toString(), {
      method: req.method,
      headers: {
        ...stripHopByHopHeaders(req.headers),
        host: target.host,
      },
    }, (proxyRes) => {
      // Forward all response headers including Location and Set-Cookie so
      // Firebase's OAuth redirect and cookie-setting work cross-domain.
      const outHeaders: http.OutgoingHttpHeaders = {};
      for (const [key, value] of Object.entries(proxyRes.headers ?? {})) {
        if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
        outHeaders[key] = value;
      }
      res.writeHead(proxyRes.statusCode ?? 502, outHeaders);
      proxyRes.pipe(res);
    });

    proxyReq.on('error', (err) => {
      logServerAuthEvent('firebase_auth_proxy_error', err.message);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Authentication service unavailable.' });
      }
    });

    req.pipe(proxyReq);
  });

  app.use(express.json({ limit: '2mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please slow down.' },
  });
  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 24,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'AI rate limit reached. Please wait a minute before retrying.' },
  });
  const memoryLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 45,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Memory API rate limit reached. Please slow down.' },
  });
  const uploadLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Upload rate limit reached. Please wait before uploading again.' },
  });
  const incidentCreateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Incident creation rate limit reached.' },
  });
  const wsTicketLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'WebSocket ticket rate limit reached. Please slow down.' },
  });
  const demoResetLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Demo reset rate limit reached. Please wait before resetting again.' },
  });

  app.use('/api', apiLimiter);

  if (migrationPreflightOnly) {
    app.use('/api', (req, res, next) => {
      if (req.method === 'GET' && req.path === '/health') {
        next();
        return;
      }
      res.status(503).json({
        error: 'API unavailable during read-only database migration preflight',
      });
    });
  }

  // Public health endpoint (basic status only; deep diagnostics require authentication or admin role)
  app.get('/api/health', async (req, res) => {
    const basePayload = {
      status: 'ok' as 'ok' | 'degraded',
      service: 'incident-intelligence-ai',
      geminiConfigured: isGeminiConfigured(),
      externalHindsightConfigured: isExternalHindsightConfigured(),
      timestamp: new Date().toISOString(),
    };

    if (req.query.deep !== '1') {
      res.json(basePayload);
      return;
    }

    // Deep health check: requires basic DB check without leaking connection strings, credentials, or internal topology
    let databaseConnected = false;
    let databaseError = false;
    try {
      await db.execute(sql`SELECT 1`);
      databaseConnected = true;
    } catch (err) {
      databaseError = true;
    }

    const overallStatus = databaseConnected ? 'ok' : 'degraded';

    res.status(databaseConnected ? 200 : 503).json({
      status: overallStatus,
      service: 'incident-intelligence-ai',
      databaseConnected,
      ...(databaseError ? { databaseError: 'Database connectivity check failed' } : {}),
      timestamp: new Date().toISOString(),
    });
  });

  // Issue short-lived, single-use authenticated ticket for WebSocket upgrade (avoids Firebase ID tokens in URLs)
  app.post('/api/ws/ticket', requireAuth, wsTicketLimiter, (req: AuthRequest, res) => {
    const { user, organization, membership } = req.workspace!;
    const issued = wsTicketStore.issue({
      userId: user.id,
      organizationId: organization.id,
      role: normalizeRole(membership.role),
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json(issued);
  });

  // Auth & Workspace Profile
  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { user, organization, membership } = req.workspace!;
      res.json({
        user,
        organization,
        membership,
        capabilities: {
          geminiConfigured: isGeminiConfigured(),
          externalHindsightConfigured: isExternalHindsightConfigured(),
        },
      });
    } catch (error) {
      console.error('Auth profile error:', error);
      res.status(500).json({ error: 'Failed to load workspace profile.' });
    }
  });

  app.patch('/api/auth/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        displayName: z.string().min(2).max(80).optional(),
        title: z.string().min(2).max(80).optional(),
      });
      const parsed = schema.parse(req.body);
      const { user, organization } = req.workspace!;

      const [updated] = await db
        .update(users)
        .set({
          ...(parsed.displayName ? { displayName: parsed.displayName.trim() } : {}),
          ...(parsed.title ? { title: parsed.title.trim() } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id))
        .returning();

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'user.profile_updated',
        resourceType: 'user',
        resourceId: user.id,
      });

      res.json({ user: updated });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid profile payload' });
    }
  });

  // Dashboard Overview (100% live PostgreSQL aggregations)
  app.get('/api/dashboard/overview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { organization } = req.workspace!;
      const orgId = organization.id;

      const [orgIncidents, orgServices, orgAttempts, orgMemories, orgRetrievals] =
        await Promise.all([
          db
            .select()
            .from(incidents)
            .where(
              and(
                eq(incidents.organizationId, orgId),
                eq(incidents.isDemo, false),
                isNull(incidents.deletedAt),
              ),
            )
            .orderBy(desc(incidents.createdAt)),
          db
            .select()
            .from(services)
            .where(eq(services.organizationId, orgId))
            .orderBy(asc(services.name)),
          db
            .select()
            .from(resolutionAttempts)
            .where(eq(resolutionAttempts.organizationId, orgId)),
          db
            .select({
              id: hindsightMemories.id,
              memoryType: hindsightMemories.memoryType,
              title: hindsightMemories.title,
              outcome: hindsightMemories.outcome,
              confidence: hindsightMemories.confidence,
              sourceIncidentId: hindsightMemories.sourceIncidentId,
              createdAt: hindsightMemories.createdAt,
            })
            .from(hindsightMemories)
            .where(and(eq(hindsightMemories.organizationId, orgId), eq(hindsightMemories.isDemo, false)))
            .orderBy(desc(hindsightMemories.createdAt)),
          db
            .select()
            .from(hindsightRetrievals)
            .where(and(eq(hindsightRetrievals.organizationId, orgId), eq(hindsightRetrievals.isDemo, false)))
            .orderBy(desc(hindsightRetrievals.createdAt))
            .limit(10),
        ]);

      const dashboardMetrics = buildDashboardIncidentMetrics(orgIncidents);
      const resolvedList = orgIncidents.filter((i) => i.status === 'resolved');

      const recoverySamples = resolvedList
        .map((i) => i.recoveryMinutes)
        .filter((m): m is number => typeof m === 'number' && m > 0);
      const mttrMinutes =
        recoverySamples.length > 0
          ? Math.round(
              recoverySamples.reduce((acc, v) => acc + v, 0) / recoverySamples.length,
            )
          : 0;

      const sigCounts = new Map<string, number>();
      for (const inc of orgIncidents) {
        if (inc.errorSignature) {
          sigCounts.set(inc.errorSignature, (sigCounts.get(inc.errorSignature) ?? 0) + 1);
        }
      }
      const recurringCount = Array.from(sigCounts.values()).filter((c) => c > 1).length;
      const recurringRate =
        dashboardMetrics.totalIncidents > 0
          ? Math.round((recurringCount / dashboardMetrics.totalIncidents) * 100)
          : 0;

      const workedAttempts = orgAttempts.filter((a) => a.outcome === 'worked').length;
      const aiSuccessRate =
        orgAttempts.length > 0
          ? Math.round((workedAttempts / orgAttempts.length) * 100)
          : 0;

      const recentEvents = await db
        .select()
        .from(incidentEvents)
        .where(eq(incidentEvents.organizationId, orgId))
        .orderBy(desc(incidentEvents.createdAt))
        .limit(12);

      res.json({
        kpis: {
          totalIncidents: dashboardMetrics.totalIncidents,
          activeIncidents: dashboardMetrics.activeIncidents,
          criticalIncidents: dashboardMetrics.criticalIncidents,
          investigatingIncidents: dashboardMetrics.investigatingIncidents,
          resolvedIncidents: dashboardMetrics.resolvedIncidents,
          mttrMinutes,
          recurringRate,
          aiSuccessRate,
          memoriesCount: orgMemories.length,
        },
        severityCounts: dashboardMetrics.severityCounts,
        incidentTrend: dashboardMetrics.incidentTrend,
        incidents: orgIncidents.slice(0, 12),
        services: orgServices,
        recentEvents,
        recentMemories: orgMemories.slice(0, 8),
        recentRetrievals: orgRetrievals,
      });
    } catch (error) {
      console.error('Dashboard overview error:', error);
      res.status(500).json({ error: 'Failed to load dashboard overview.' });
    }
  });

  // Services
  app.get('/api/services', requireAuth, async (req: AuthRequest, res) => {
    try {
      const orgId = req.workspace!.organization.id;
      const rows = await db
        .select()
        .from(services)
        .where(eq(services.organizationId, orgId))
        .orderBy(asc(services.name));
      res.json({ services: rows });
    } catch (error) {
      console.error('Services list error:', error);
      res.status(500).json({ error: 'Failed to load services.' });
    }
  });

  app.post('/api/services', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        name: z.string().min(2).max(60),
        tier: z.enum(['tier-0', 'tier-1', 'tier-2']).default('tier-1'),
        escalationChannel: z.string().max(60).default('#ops-oncall'),
        ownerUserId: z.number().int().positive().nullable().optional(),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;
      const slug = parsed.name
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-|-$/g, '');

      const ownerId = parsed.ownerUserId ?? user.id;
      const [created] = await db
        .insert(services)
        .values({
          organizationId: organization.id,
          name: parsed.name.trim(),
          slug,
          tier: parsed.tier,
          ownerUserId: ownerId,
          escalationChannel: parsed.escalationChannel,
        })
        .returning();

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'service.created',
        resourceType: 'service',
        resourceId: created.id,
        details: { name: created.name, tier: created.tier },
      });

      res.status(201).json({ service: created });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to create service' });
    }
  });

  app.patch('/api/services/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid service id' });
        return;
      }
      const schema = z.object({
        name: z.string().min(2).max(60).optional(),
        tier: z.enum(['tier-0', 'tier-1', 'tier-2']).optional(),
        healthStatus: z.enum(['healthy', 'degraded', 'outage']).optional(),
        escalationChannel: z.string().max(60).optional(),
        ownerUserId: z.number().int().positive().nullable().optional(),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      if (parsed.ownerUserId) {
        const [member] = await db
          .select({ userId: memberships.userId })
          .from(memberships)
          .where(
            and(
              eq(memberships.organizationId, organization.id),
              eq(memberships.userId, parsed.ownerUserId),
            ),
          )
          .limit(1);
        if (!member) {
          res.status(400).json({ error: 'Owner user is not a member of this organization.' });
          return;
        }
      }

      const [updated] = await db
        .update(services)
        .set({
          ...(parsed.name ? { name: parsed.name.trim() } : {}),
          ...(parsed.tier ? { tier: parsed.tier } : {}),
          ...(parsed.healthStatus ? { healthStatus: parsed.healthStatus } : {}),
          ...(parsed.escalationChannel ? { escalationChannel: parsed.escalationChannel } : {}),
          ...(parsed.ownerUserId !== undefined ? { ownerUserId: parsed.ownerUserId } : {}),
        })
        .where(and(eq(services.id, id), eq(services.organizationId, organization.id)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Service not found' });
        return;
      }

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'service.updated',
        resourceType: 'service',
        resourceId: id,
        details: parsed,
      });

      res.json({ service: updated });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Service update failed' });
    }
  });

  app.delete('/api/services/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid service id' });
        return;
      }
      const { organization, user } = req.workspace!;
      const [deleted] = await db
        .delete(services)
        .where(and(eq(services.id, id), eq(services.organizationId, organization.id)))
        .returning();
      if (!deleted) {
        res.status(404).json({ error: 'Service not found' });
        return;
      }
      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'service.deleted',
        resourceType: 'service',
        resourceId: id,
        details: { name: deleted.name },
      });
      res.json({ deleted: true, id });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete service.' });
    }
  });

  // Incidents CRUD & Ingestion
  app.get('/api/incidents', requireAuth, async (req: AuthRequest, res) => {
    try {
      const orgId = req.workspace!.organization.id;
      const page = Math.max(1, Number(req.query.page) || 1);
      const limitRaw = Number(req.query.limit) || 100;
      const limit = Math.min(200, Math.max(1, limitRaw));
      const offset = (page - 1) * limit;

      const [rows, countResult] = await Promise.all([
        db
          .select()
          .from(incidents)
          .where(
            and(
              eq(incidents.organizationId, orgId),
              eq(incidents.isDemo, false),
              isNull(incidents.deletedAt),
            ),
          )
          .orderBy(desc(incidents.createdAt))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(incidents)
          .where(
            and(
              eq(incidents.organizationId, orgId),
              eq(incidents.isDemo, false),
              isNull(incidents.deletedAt),
            ),
          ),
      ]);
      const total = countResult[0]?.count ?? rows.length;
      res.json({
        incidents: rows,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      });
    } catch (error) {
      console.error('Incidents list error:', error);
      res.status(500).json({ error: 'Failed to load incidents.' });
    }
  });

  app.post('/api/incidents', requireAuth, requireEngineer, incidentCreateLimiter, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        title: z.string().min(3).max(160),
        description: z.string().min(5).max(4000),
        severity: z.enum(['critical', 'high', 'medium', 'low']).default('high'),
        category: z.string().max(60).default('infrastructure'),
        affectedServices: z.array(z.string().max(60)).max(20).default([]),
        rawLogs: z.string().max(25000).optional(),
        autoInvestigate: z.boolean().default(true),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const existingKeys = await db
        .select({ incidentKey: incidents.incidentKey })
        .from(incidents)
        .where(and(eq(incidents.organizationId, organization.id), eq(incidents.isDemo, false)));
      let maxNum = 100;
      for (const row of existingKeys) {
        const match = /^INC-(\d+)$/.exec(row.incidentKey);
        if (match) {
          const val = Number(match[1]);
          if (val > maxNum) maxNum = val;
        }
      }
      const incidentKey = `INC-${maxNum + 1}`;

      const [created] = await db
        .insert(incidents)
        .values({
          organizationId: organization.id,
          incidentKey,
          title: parsed.title.trim(),
          description: redactSensitiveText(parsed.description.trim()),
          severity: parsed.severity,
          status: parsed.autoInvestigate ? 'investigating' : 'open',
          category: parsed.category,
          affectedServicesJson: parsed.affectedServices,
          reporterUserId: user.id,
          assigneeUserId: user.id,
        })
        .returning();

      await db.insert(incidentEvents).values({
        organizationId: organization.id,
        incidentId: created.id,
        actorUserId: user.id,
        actorName: user.email,
        eventType: 'created',
        summary: `Created ${incidentKey} (${parsed.severity}) impacting ${parsed.affectedServices.join(', ') || 'core stack'}.`,
      });

      if (parsed.rawLogs?.trim()) {
        await db.insert(incidentLogs).values({
          organizationId: organization.id,
          incidentId: created.id,
          source: 'incident-submission',
          logLevel: 'ERROR',
          rawContent: redactSensitiveText(parsed.rawLogs.trim()),
        });
      }

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'incident.created',
        resourceType: 'incident',
        resourceId: created.id,
        details: { incidentKey, severity: created.severity },
      });

      broadcastOrgEvent(organization.id, 'incident.created', created);

      res.status(201).json({ incident: created });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid incident payload' });
    }
  });

  app.get('/api/incidents/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid incident id' });
        return;
      }
      const orgId = req.workspace!.organization.id;

      const [incident] = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.id, id),
            eq(incidents.organizationId, orgId),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);

      if (!incident) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      const [logs, events, hypotheses, recommendations, attempts, feedback, postmortem, retrievals] =
        await Promise.all([
          db
            .select()
            .from(incidentLogs)
            .where(eq(incidentLogs.incidentId, id))
            .orderBy(desc(incidentLogs.ingestedAt)),
          db
            .select()
            .from(incidentEvents)
            .where(eq(incidentEvents.incidentId, id))
            .orderBy(asc(incidentEvents.createdAt)),
          db
            .select()
            .from(rootCauseHypotheses)
            .where(eq(rootCauseHypotheses.incidentId, id))
            .orderBy(asc(rootCauseHypotheses.rank)),
          db
            .select()
            .from(remediationRecommendations)
            .where(eq(remediationRecommendations.incidentId, id))
            .orderBy(desc(remediationRecommendations.confidence)),
          db
            .select()
            .from(resolutionAttempts)
            .where(eq(resolutionAttempts.incidentId, id))
            .orderBy(desc(resolutionAttempts.createdAt)),
          db
            .select()
            .from(engineerFeedback)
            .where(eq(engineerFeedback.incidentId, id))
            .orderBy(desc(engineerFeedback.createdAt)),
          db
            .select()
            .from(postmortems)
            .where(eq(postmortems.incidentId, id))
            .limit(1),
          db
            .select()
            .from(hindsightRetrievals)
            .where(eq(hindsightRetrievals.incidentId, id))
            .orderBy(desc(hindsightRetrievals.createdAt)),
        ]);

      res.json({
        incident,
        logs,
        events,
        hypotheses,
        recommendations,
        resolutionAttempts: attempts,
        feedback,
        postmortem: postmortem[0] ?? null,
        retrievals,
      });
    } catch (error) {
      console.error('Incident detail error:', error);
      res.status(500).json({ error: 'Failed to load incident details.' });
    }
  });

  app.patch('/api/incidents/:id', requireAuth, requireEngineer, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid incident id' });
        return;
      }
      const schema = z.object({
        status: z.enum(['open', 'investigating', 'mitigated', 'resolved']).optional(),
        severity: z.enum(['critical', 'high', 'medium', 'low']).optional(),
        assigneeUserId: z.number().int().positive().nullable().optional(),
        title: z.string().min(3).max(160).optional(),
        description: z.string().min(5).max(4000).optional(),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const [existing] = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.id, id),
            eq(incidents.organizationId, organization.id),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      if (parsed.assigneeUserId) {
        const [member] = await db
          .select({ userId: memberships.userId })
          .from(memberships)
          .where(
            and(
              eq(memberships.organizationId, organization.id),
              eq(memberships.userId, parsed.assigneeUserId),
            ),
          )
          .limit(1);
        if (!member) {
          res.status(400).json({ error: 'Assignee is not a member of this organization.' });
          return;
        }
      }

      const [updated] = await db
        .update(incidents)
        .set({
          ...(parsed.status ? { status: parsed.status } : {}),
          ...(parsed.severity ? { severity: parsed.severity } : {}),
          ...(parsed.assigneeUserId !== undefined ? { assigneeUserId: parsed.assigneeUserId } : {}),
          ...(parsed.title ? { title: parsed.title.trim() } : {}),
          ...(parsed.description ? { description: redactSensitiveText(parsed.description.trim()) } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(incidents.id, id), eq(incidents.organizationId, organization.id)))
        .returning();

      await db.insert(incidentEvents).values({
        organizationId: organization.id,
        incidentId: id,
        actorUserId: user.id,
        actorName: user.email,
        eventType: 'status_updated',
        summary: `Updated metadata (${Object.keys(parsed).join(', ')}).`,
      });

      broadcastOrgEvent(organization.id, 'incident.updated', updated);
      res.json({ incident: updated });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Update failed' });
    }
  });

  // Soft-delete protects against accidental data loss and restricts deletion to Admin/Owner
  app.delete('/api/incidents/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid incident id' });
        return;
      }
      const { organization, user } = req.workspace!;

      const [existing] = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.id, id),
            eq(incidents.organizationId, organization.id),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      await db
        .update(incidents)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(incidents.id, id), eq(incidents.organizationId, organization.id)));

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'incident.soft_deleted',
        resourceType: 'incident',
        resourceId: id,
        details: { incidentKey: existing.incidentKey, title: existing.title },
      });

      broadcastOrgEvent(organization.id, 'incident.deleted', { id });
      res.json({ deleted: true, softDeleted: true, id });
    } catch (error) {
      console.error('Delete incident error:', error);
      res.status(500).json({ error: 'Failed to delete incident.' });
    }
  });

  app.post('/api/incidents/:id/logs', requireAuth, requireEngineer, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid incident id' });
        return;
      }
      const schema = z.object({
        source: z.string().max(80).default('manual-paste'),
        logLevel: z.string().max(20).default('ERROR'),
        rawContent: z.string().min(3).max(30000),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const [existing] = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.id, id),
            eq(incidents.organizationId, organization.id),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      const sanitized = redactSensitiveText(parsed.rawContent);
      const [logRow] = await db
        .insert(incidentLogs)
        .values({
          organizationId: organization.id,
          incidentId: id,
          source: parsed.source,
          logLevel: parsed.logLevel,
          rawContent: sanitized,
        })
        .returning();

      await db.insert(incidentEvents).values({
        organizationId: organization.id,
        incidentId: id,
        actorUserId: user.id,
        actorName: user.email,
        eventType: 'log_ingested',
        summary: `Ingested ${sanitized.split('\n').length} log lines from ${parsed.source}.`,
      });

      broadcastOrgEvent(organization.id, 'incident.log_ingested', { incidentId: id, log: logRow });
      res.status(201).json({ log: logRow });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid log payload' });
    }
  });

  // Validated file upload for incident logs (extension + MIME + magic bytes + size cap + secret redaction)
  app.post('/api/incidents/:id/logs/upload', requireAuth, requireEngineer, uploadLimiter, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid incident id' });
        return;
      }
      const schema = z.object({
        filename: z.string().min(1).max(160),
        mimeType: z.string().max(100).default('text/plain'),
        contentBase64: z.string().min(4).max(750_000),
        logLevel: z.string().max(20).default('ERROR'),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const [existing] = await db
        .select({ id: incidents.id })
        .from(incidents)
        .where(
          and(
            eq(incidents.id, id),
            eq(incidents.organizationId, organization.id),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      const validated = validateTextUpload({
        filename: parsed.filename,
        mimeType: parsed.mimeType,
        contentBase64: parsed.contentBase64,
        maxBytes: 512 * 1024,
        allowedExtensions: ['.log', '.txt', '.json', '.csv'],
        allowedMimeTypes: ['text/plain', 'application/json', 'text/csv', 'application/octet-stream'],
      });

      const [logRow] = await db
        .insert(incidentLogs)
        .values({
          organizationId: organization.id,
          incidentId: id,
          source: `upload:${validated.safeFilename}`,
          logLevel: parsed.logLevel,
          rawContent: validated.contentText.slice(0, 60_000),
        })
        .returning();

      await db.insert(incidentEvents).values({
        organizationId: organization.id,
        incidentId: id,
        actorUserId: user.id,
        actorName: user.email,
        eventType: 'log_uploaded',
        summary: `Uploaded validated log file ${validated.safeFilename} (${validated.sizeBytes} bytes, sha256:${validated.sha256.slice(0, 12)}).`,
      });

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'incident.log_uploaded',
        resourceType: 'incident_log',
        resourceId: logRow.id,
        details: {
          safeFilename: validated.safeFilename,
          sizeBytes: validated.sizeBytes,
          sha256: validated.sha256,
        },
      });

      broadcastOrgEvent(organization.id, 'incident.log_ingested', { incidentId: id, log: logRow });
      res.status(201).json({
        log: logRow,
        file: {
          safeFilename: validated.safeFilename,
          sizeBytes: validated.sizeBytes,
          sha256: validated.sha256,
        },
      });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid log upload' });
    }
  });

  app.post('/api/incidents/:id/notes', requireAuth, requireEngineer, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid incident id' });
        return;
      }
      const schema = z.object({ note: z.string().min(2).max(2000) });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const [existing] = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.id, id),
            eq(incidents.organizationId, organization.id),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      const [ev] = await db
        .insert(incidentEvents)
        .values({
          organizationId: organization.id,
          incidentId: id,
          actorUserId: user.id,
          actorName: user.displayName || user.email,
          eventType: 'note_added',
          summary: redactSensitiveText(parsed.note.trim()),
        })
        .returning();

      res.status(201).json({ event: ev });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid note' });
    }
  });

  app.post('/api/incidents/:id/assign', requireAuth, requireEngineer, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid incident id' });
        return;
      }
      const schema = z.object({
        userId: z.number().int().positive(),
        role: z.enum(['commander', 'responder']).default('responder'),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const [existingIncident] = await db
        .select({ id: incidents.id })
        .from(incidents)
        .where(
          and(
            eq(incidents.id, id),
            eq(incidents.organizationId, organization.id),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);
      if (!existingIncident) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      const [member] = await db
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(
          and(
            eq(memberships.organizationId, organization.id),
            eq(memberships.userId, parsed.userId),
          ),
        )
        .limit(1);
      if (!member) {
        res.status(404).json({ error: 'User is not a member of this organization' });
        return;
      }

      const updated = await db.transaction(async (tx) => {
        await tx.insert(incidentAssignments).values({
          organizationId: organization.id,
          incidentId: id,
          userId: parsed.userId,
          assignedByUserId: user.id,
          role: parsed.role,
        });

        const [row] = await tx
          .update(incidents)
          .set({ assigneeUserId: parsed.userId, updatedAt: new Date() })
          .where(and(eq(incidents.id, id), eq(incidents.organizationId, organization.id)))
          .returning();

        return row;
      });

      res.json({ incident: updated });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Assignment failed' });
    }
  });

  // Resolve incident & retain verified outcome + engineer feedback into Hindsight
  app.post('/api/incidents/:id/resolve', requireAuth, requireEngineer, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid incident id' });
        return;
      }
      const schema = z.object({
        actionTaken: z.string().min(4).max(2000),
        outcome: z.enum(['worked', 'failed', 'partial']).default('worked'),
        recoveryMinutes: z.number().int().min(1).max(10000),
        actualRootCause: z.string().min(4).max(2000),
        sideEffects: z.string().max(1000).default('None observed'),
        preventiveMeasures: z.string().max(1500).default(''),
        rating: z.enum(['helpful', 'partially_helpful', 'not_helpful']).default('helpful'),
        recommendationId: z.number().int().positive().nullable().optional(),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const [incident] = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.id, id),
            eq(incidents.organizationId, organization.id),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);

      if (!incident) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      const { attempt, updatedIncident } = await db.transaction(async (tx) => {
        const [newAttempt] = await tx
          .insert(resolutionAttempts)
          .values({
            organizationId: organization.id,
            incidentId: id,
            recommendationId: parsed.recommendationId ?? null,
            userId: user.id,
            actionTaken: redactSensitiveText(parsed.actionTaken),
            outcome: parsed.outcome,
            recoveryMinutes: parsed.recoveryMinutes,
            sideEffects: redactSensitiveText(parsed.sideEffects),
            preventiveMeasures: redactSensitiveText(parsed.preventiveMeasures),
          })
          .returning();

        await tx.insert(engineerFeedback).values({
          organizationId: organization.id,
          incidentId: id,
          userId: user.id,
          rating: parsed.rating,
          worked: parsed.outcome === 'worked',
          actualRootCause: redactSensitiveText(parsed.actualRootCause),
          actualResolution: redactSensitiveText(parsed.actionTaken),
          recoveryMinutes: parsed.recoveryMinutes,
          notes: redactSensitiveText(parsed.preventiveMeasures),
        });

        let inc = incident;
        if (parsed.outcome === 'worked') {
          const [resolved] = await tx
            .update(incidents)
            .set({
              status: 'resolved',
              resolvedAt: new Date(),
              recoveryMinutes: parsed.recoveryMinutes,
              finalOutcome: redactSensitiveText(parsed.actionTaken),
              updatedAt: new Date(),
            })
            .where(and(eq(incidents.id, id), eq(incidents.organizationId, organization.id)))
            .returning();
          inc = resolved;
        }
        return { attempt: newAttempt, updatedIncident: inc };
      });

      // Retain both Incident Memory and Resolution Memory into Hindsight
      const incRetain = await retainMemory({
        organizationId: organization.id,
        bankId: organization.hindsightBankId,
        memoryType: 'incident',
        sourceIncidentId: id,
        title: `${incident.incidentKey}: ${incident.title}`,
        content: `Root cause: ${parsed.actualRootCause}\nError signature: ${incident.errorSignature}\nServices: ${incident.affectedServicesJson.join(', ')}`,
        outcome: parsed.outcome === 'worked' ? 'worked' : 'failed',
        confidence: parsed.outcome === 'worked' ? 92 : 85,
        isDemo: incident.isDemo,
      });

      const resRetain = await retainMemory({
        organizationId: organization.id,
        bankId: organization.hindsightBankId,
        memoryType: 'resolution',
        sourceIncidentId: id,
        title: `${parsed.outcome === 'worked' ? 'Proven' : 'Failed'} Resolution (${incident.incidentKey}): ${parsed.actionTaken.slice(0, 72)}`,
        content: `Action: ${parsed.actionTaken}\nOutcome: ${parsed.outcome}\nRecovery: ${parsed.recoveryMinutes}m\nSide effects: ${parsed.sideEffects}\nPreventive measures: ${parsed.preventiveMeasures}`,
        outcome: parsed.outcome === 'worked' ? 'worked' : 'failed',
        confidence: parsed.outcome === 'worked' ? 94 : 88,
        isDemo: incident.isDemo,
        linkToMemoryIds: [
          {
            targetId: incRetain.memory.id,
            relationType: parsed.outcome === 'worked' ? 'resolved_by' : 'failed_on',
            weight: 92,
          },
        ],
      });

      const syncLabel = resRetain.externalSynced
        ? `Hindsight Cloud synced${resRetain.memory.externalMemoryId ? ` (op: ${resRetain.memory.externalMemoryId})` : ''}`
        : `PostgreSQL vector fallback (${resRetain.externalError ?? 'external unavailable'})`;

      await db.insert(incidentEvents).values({
        organizationId: organization.id,
        incidentId: id,
        actorUserId: user.id,
        actorName: user.email,
        eventType: parsed.outcome === 'worked' ? 'resolved' : 'memory_retained',
        summary: `Recorded ${parsed.outcome} resolution (${parsed.recoveryMinutes}m). Memory #${resRetain.memory.id}: ${syncLabel}.`,
      });

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'incident.resolution_recorded',
        resourceType: 'incident',
        resourceId: id,
        details: {
          outcome: parsed.outcome,
          memoryId: resRetain.memory.id,
          externalSynced: resRetain.externalSynced,
          externalStatus: resRetain.externalStatus,
          externalOperationId: resRetain.memory.externalMemoryId,
        },
      });

      broadcastOrgEvent(organization.id, 'incident.resolved', {
        incident: updatedIncident,
        memoryId: resRetain.memory.id,
        externalSynced: resRetain.externalSynced,
      });

      res.json({
        incident: updatedIncident,
        attempt,
        incidentMemoryConfirmation: incRetain,
        memoryConfirmation: resRetain,
      });
    } catch (error) {
      console.error('Resolve incident error:', error);
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to record resolution' });
    }
  });

  // AI Investigation Engine
  app.post('/api/ai/investigate', requireAuth, requireEngineer, aiLimiter, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({ incidentId: z.number().int().positive() });
      const { incidentId } = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const [incident] = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.id, incidentId),
            eq(incidents.organizationId, organization.id),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);
      if (!incident) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      const logs = await db
        .select()
        .from(incidentLogs)
        .where(eq(incidentLogs.incidentId, incidentId))
        .orderBy(desc(incidentLogs.ingestedAt))
        .limit(10);

      const logsText = logs.map((l) => `[${l.source} ${l.logLevel}]\n${l.rawContent}`).join('\n\n');
      let recalledMemoriesSnapshot: Awaited<ReturnType<typeof recallMemories>>['memories'] = [];
      let recallMetaSnapshot: {
        storageBackend: string;
        externalRecallStatus: string;
        externalRecallHttpStatus: number | null;
        externalRecallUsed: boolean;
        externalRecallResultsCount: number;
        externalResults: Array<{ id: string | null; text: string; type: string | null; context: string | null; score: number | null }>;
        externalError?: string;
      } | null = null;

      const result = await runAgentInvestigation({
        title: incident.title,
        description: incident.description,
        logsText,
        serviceNames: incident.affectedServicesJson,
        model: organization.aiModel,
        recallToolFn: async (query) => {
          const r = await recallMemories({
            organizationId: organization.id,
            bankId: organization.hindsightBankId,
            query: `${query} ${incident.title} ${logsText.slice(0, 600)}`,
            incidentId,
            isDemo: incident.isDemo,
            limit: 6,
            recordTrace: true,
          });
          recalledMemoriesSnapshot = r.memories;
          recallMetaSnapshot = {
            storageBackend: r.storageBackend,
            externalRecallStatus: r.externalRecallStatus,
            externalRecallHttpStatus: r.externalRecallHttpStatus,
            externalRecallUsed: r.externalRecallUsed,
            externalRecallResultsCount: r.externalRecallResultsCount,
            externalResults: r.externalResults,
            externalError: r.externalError,
          };
          return r.memories;
        },
        runbookToolFn: async () => {
          const allRunbooks = await db
            .select()
            .from(runbooks)
            .where(and(eq(runbooks.organizationId, organization.id), isNull(runbooks.deletedAt)))
            .limit(5);
          return allRunbooks.map((r) => ({
            id: r.id,
            title: r.title,
            category: r.category,
            summary: r.summary,
            effectivenessScore: r.effectivenessScore,
          }));
        },
      });

      if (recalledMemoriesSnapshot.length === 0 && !recallMetaSnapshot) {
        const direct = await recallMemories({
          organizationId: organization.id,
          bankId: organization.hindsightBankId,
          query: `${incident.title} ${incident.description} ${logsText.slice(0, 600)}`,
          incidentId,
          isDemo: incident.isDemo,
          limit: 6,
          recordTrace: true,
        });
        recalledMemoriesSnapshot = direct.memories;
        recallMetaSnapshot = {
          storageBackend: direct.storageBackend,
          externalRecallStatus: direct.externalRecallStatus,
          externalRecallHttpStatus: direct.externalRecallHttpStatus,
          externalRecallUsed: direct.externalRecallUsed,
          externalRecallResultsCount: direct.externalRecallResultsCount,
          externalResults: direct.externalResults,
          externalError: direct.externalError,
        };
      }

      const [updatedIncident] = await db
        .update(incidents)
        .set({
          severity: result.classification.severity,
          category: result.classification.category,
          errorSignature: result.classification.errorSignature,
          affectedServicesJson:
            result.classification.affectedServices.length > 0
              ? result.classification.affectedServices
              : incident.affectedServicesJson,
          status: incident.status === 'open' ? 'investigating' : incident.status,
          updatedAt: new Date(),
        })
        .where(eq(incidents.id, incidentId))
        .returning();

      // Replace previous proposed hypotheses/recommendations for clean re-investigation
      await db
        .delete(rootCauseHypotheses)
        .where(eq(rootCauseHypotheses.incidentId, incidentId));
      await db
        .delete(remediationRecommendations)
        .where(
          and(
            eq(remediationRecommendations.incidentId, incidentId),
            eq(remediationRecommendations.approvalStatus, 'pending_approval'),
          ),
        );

      const insertedHypotheses = [];
      for (const h of result.hypotheses) {
        const [row] = await db
          .insert(rootCauseHypotheses)
          .values({
            organizationId: organization.id,
            incidentId,
            rank: h.rank,
            title: h.title,
            explanation: h.explanation,
            uncertaintyNote: h.uncertaintyNote,
            confidence: Math.max(10, Math.min(99, h.confidence)),
            supportingEvidenceJson: h.supportingEvidence,
            supportingMemoryIdsJson: h.supportingMemoryIds,
          })
          .returning();
        insertedHypotheses.push(row);
      }

      const insertedRecs = [];
      for (const r of result.recommendations) {
        const [row] = await db
          .insert(remediationRecommendations)
          .values({
            organizationId: organization.id,
            incidentId,
            title: r.title,
            summary: r.summary,
            stepsJson: r.steps,
            diagnosticCommandsJson: r.diagnosticCommands,
            expectedResult: r.expectedResult,
            riskLevel: r.riskLevel,
            confidence: Math.max(10, Math.min(99, r.confidence)),
            rollbackInstructions: r.rollbackInstructions,
            supportingIncidentIdsJson: r.supportingIncidentIds,
            supportingMemoryIdsJson: r.supportingMemoryIds,
          })
          .returning();
        insertedRecs.push(row);
      }

      const recallSummaryTag = recallMetaSnapshot?.externalRecallUsed
        ? `Hindsight Cloud (${recallMetaSnapshot.externalRecallResultsCount} external hits) + ${recalledMemoriesSnapshot.length} local vector hits`
        : `${recalledMemoriesSnapshot.length} PostgreSQL fallback vector hits`;

      await db.insert(incidentEvents).values({
        organizationId: organization.id,
        incidentId,
        actorUserId: user.id,
        actorName: 'Incident Intelligence AI',
        eventType: 'hypothesis_generated',
        summary: `AI investigated ${incident.incidentKey}: ${recallSummaryTag}; generated ${insertedHypotheses.length} ranked hypotheses & ${insertedRecs.length} recommendations.`,
      });

      broadcastOrgEvent(organization.id, 'incident.investigated', {
        incidentId,
        hypothesesCount: insertedHypotheses.length,
        recalledCount: recalledMemoriesSnapshot.length,
      });

      res.json({
        incident: updatedIncident,
        hypotheses: insertedHypotheses,
        recommendations: insertedRecs,
        recalledMemories: recalledMemoriesSnapshot,
        recallMeta: recallMetaSnapshot,
        memoryReasoningNote: result.memoryReasoningNote,
        toolTrace: result.toolTrace,
      });
    } catch (error) {
      console.error('AI investigation error:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'AI investigation failed',
      });
    }
  });

  app.post('/api/ai/analyze-logs', requireAuth, requireEngineer, aiLimiter, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({ rawLogs: z.string().min(5).max(20000) });
      const { rawLogs } = schema.parse(req.body);
      const result = await analyzeRawLogsWithGemini(
        rawLogs,
        req.workspace!.organization.aiModel,
      );
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Log analysis failed' });
    }
  });

  app.post('/api/ai/chat', requireAuth, requireEngineer, aiLimiter, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        incidentId: z.number().int().positive(),
        question: z.string().min(2).max(2000),
        history: z
          .array(
            z.object({
              role: z.enum(['user', 'assistant']),
              content: z.string().max(4000),
            }),
          )
          .default([]),
      });
      const parsed = schema.parse(req.body);
      const { organization } = req.workspace!;

      const [incident] = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.id, parsed.incidentId),
            eq(incidents.organizationId, organization.id),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);
      if (!incident) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      const logs = await db
        .select()
        .from(incidentLogs)
        .where(eq(incidentLogs.incidentId, incident.id))
        .limit(5);

      const recalled = await recallMemories({
        organizationId: organization.id,
        bankId: organization.hindsightBankId,
        query: `${parsed.question} ${incident.title} ${incident.errorSignature}`,
        incidentId: incident.id,
        isDemo: incident.isDemo,
        limit: 5,
      });

      const answer = await investigatorChatWithGemini({
        question: parsed.question,
        incidentContext: {
          incidentKey: incident.incidentKey,
          title: incident.title,
          description: incident.description,
          severity: incident.severity,
          errorSignature: incident.errorSignature,
          logs: logs.map((l) => l.rawContent.slice(0, 1500)),
        },
        recalledMemories: recalled.memories,
        history: parsed.history,
        model: organization.aiModel,
      });

      res.json({ answer, recalledMemories: recalled.memories });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Investigator chat failed' });
    }
  });

  // Human Approval Gate for Remediation Recommendations
  app.post('/api/ai/recommendations/:recId/approve', requireAuth, requireEngineer, async (req: AuthRequest, res) => {
    try {
      const recId = parseIntId(String(req.params.recId));
      if (!recId) {
        res.status(400).json({ error: 'Invalid recommendation id' });
        return;
      }
      const schema = z.object({ decision: z.enum(['approved', 'rejected']) });
      const { decision } = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const [existing] = await db
        .select()
        .from(remediationRecommendations)
        .where(
          and(
            eq(remediationRecommendations.id, recId),
            eq(remediationRecommendations.organizationId, organization.id),
          ),
        )
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Recommendation not found' });
        return;
      }

      const [updated] = await db
        .update(remediationRecommendations)
        .set({
          approvalStatus: decision,
          approvedByUserId: user.id,
          approvedAt: new Date(),
        })
        .where(eq(remediationRecommendations.id, recId))
        .returning();

      await db.insert(incidentEvents).values({
        organizationId: organization.id,
        incidentId: existing.incidentId,
        actorUserId: user.id,
        actorName: user.email,
        eventType: 'approved',
        summary: `Engineer ${decision} remediation "${existing.title}".`,
      });

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: `recommendation.${decision}`,
        resourceType: 'remediation_recommendation',
        resourceId: recId,
      });

      res.json({ recommendation: updated });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Approval update failed' });
    }
  });

  // Postmortem Generator
  app.post('/api/ai/postmortem/:incidentId', requireAuth, requireEngineer, aiLimiter, async (req: AuthRequest, res) => {
    try {
      const incidentId = parseIntId(String(req.params.incidentId));
      if (!incidentId) {
        res.status(400).json({ error: 'Invalid incident id' });
        return;
      }
      const { organization, user } = req.workspace!;

      const [incident] = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.id, incidentId),
            eq(incidents.organizationId, organization.id),
            isNull(incidents.deletedAt),
          ),
        )
        .limit(1);
      if (!incident) {
        res.status(404).json({ error: 'Incident not found' });
        return;
      }

      const [events, hyps, attempts] = await Promise.all([
        db
          .select()
          .from(incidentEvents)
          .where(eq(incidentEvents.incidentId, incidentId))
          .orderBy(asc(incidentEvents.createdAt)),
        db
          .select()
          .from(rootCauseHypotheses)
          .where(eq(rootCauseHypotheses.incidentId, incidentId)),
        db
          .select()
          .from(resolutionAttempts)
          .where(eq(resolutionAttempts.incidentId, incidentId)),
      ]);

      const generated = await generatePostmortemWithGemini({
        incidentTitle: incident.title,
        description: incident.description,
        severity: incident.severity,
        recoveryMinutes: incident.recoveryMinutes,
        events: events.map((e) => ({
          actorName: e.actorName,
          eventType: e.eventType,
          summary: e.summary,
          createdAt: e.createdAt.toISOString(),
        })),
        hypotheses: hyps.map((h) => ({
          title: h.title,
          explanation: h.explanation,
          status: h.status,
        })),
        resolutions: attempts.map((a) => ({
          actionTaken: a.actionTaken,
          outcome: a.outcome,
          preventiveMeasures: a.preventiveMeasures,
        })),
        model: organization.aiModel,
      });

      const [saved] = await db
        .insert(postmortems)
        .values({
          organizationId: organization.id,
          incidentId,
          summary: generated.summary,
          timelineMarkdown: generated.timelineMarkdown,
          rootCause: generated.rootCause,
          impactAnalysis: generated.impactAnalysis,
          resolution: generated.resolution,
          lessonsLearnedJson: generated.lessonsLearned,
          preventiveActionsJson: generated.preventiveActions,
          authorUserId: user.id,
          status: 'published',
        })
        .onConflictDoUpdate({
          target: postmortems.incidentId,
          set: {
            summary: generated.summary,
            timelineMarkdown: generated.timelineMarkdown,
            rootCause: generated.rootCause,
            impactAnalysis: generated.impactAnalysis,
            resolution: generated.resolution,
            lessonsLearnedJson: generated.lessonsLearned,
            preventiveActionsJson: generated.preventiveActions,
            updatedAt: new Date(),
          },
        })
        .returning();

      // Retain organizational/pattern lesson from postmortem into Hindsight
      await retainMemory({
        organizationId: organization.id,
        bankId: organization.hindsightBankId,
        memoryType: 'pattern',
        sourceIncidentId: incidentId,
        title: `Postmortem Lesson (${incident.incidentKey}): ${incident.title}`,
        content: `Root Cause: ${generated.rootCause}\nLessons: ${generated.lessonsLearned.join('; ')}`,
        outcome: 'worked',
        confidence: 93,
        isDemo: incident.isDemo,
      });

      res.json({ postmortem: saved });
    } catch (error) {
      console.error('Postmortem error:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Postmortem generation failed' });
    }
  });

  // Hindsight Memory Explorer Endpoints
  app.post('/api/memory/retain', requireAuth, requireEngineer, memoryLimiter, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        memoryType: z.enum(['incident', 'resolution', 'pattern', 'organizational']),
        title: z.string().min(3).max(180),
        content: z.string().min(5).max(4000),
        outcome: z.enum(['worked', 'failed', 'neutral']).default('neutral'),
        confidence: z.number().int().min(10).max(100).default(85),
        sourceIncidentId: z.number().int().positive().nullable().optional(),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      if (parsed.sourceIncidentId) {
        const [inc] = await db
          .select({ id: incidents.id })
          .from(incidents)
          .where(
            and(
              eq(incidents.id, parsed.sourceIncidentId),
              eq(incidents.organizationId, organization.id),
              isNull(incidents.deletedAt),
            ),
          )
          .limit(1);
        if (!inc) {
          res.status(404).json({ error: 'Referenced source incident not found in this organization.' });
          return;
        }
      }

      const result = await retainMemory({
        organizationId: organization.id,
        bankId: organization.hindsightBankId,
        ...parsed,
      });

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'memory.retained',
        resourceType: 'hindsight_memory',
        resourceId: result.memory.id,
      });

      res.status(201).json(result);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to retain memory' });
    }
  });

  app.post('/api/memory/recall', requireAuth, memoryLimiter, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        query: z.string().min(2).max(1000),
        limit: z.number().int().min(1).max(20).default(8),
      });
      const parsed = schema.parse(req.body);
      const { organization } = req.workspace!;

      const result = await recallMemories({
        organizationId: organization.id,
        bankId: organization.hindsightBankId,
        query: parsed.query,
        limit: parsed.limit,
      });
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Recall failed' });
    }
  });

  app.post('/api/memory/reflect', requireAuth, memoryLimiter, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({ query: z.string().min(2).max(1000) });
      const { query } = schema.parse(req.body);
      const { organization } = req.workspace!;
      const result = await reflectOnMemories({
        organizationId: organization.id,
        bankId: organization.hindsightBankId,
        query,
        model: organization.aiModel,
      });
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Reflection failed' });
    }
  });

  app.get('/api/memory/status', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { organization } = req.workspace!;
      const [connectivity, memoryRows] = await Promise.all([
        checkHindsightConnectivity(organization.hindsightBankId),
        db
          .select({ id: hindsightMemories.id })
          .from(hindsightMemories)
          .where(eq(hindsightMemories.organizationId, organization.id)),
      ]);
      res.json({
        bankId: organization.hindsightBankId,
        storedCount: memoryRows.length,
        connectivity,
      });
    } catch (error) {
      console.error('Memory status error:', error);
      res.status(500).json({ error: 'Failed to check Hindsight status.' });
    }
  });

  app.get('/api/memory/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const orgId = req.workspace!.organization.id;
      const [memories, edges, retrievals] = await Promise.all([
        db
          .select({
            id: hindsightMemories.id,
            bankId: hindsightMemories.bankId,
            memoryType: hindsightMemories.memoryType,
            sourceIncidentId: hindsightMemories.sourceIncidentId,
            title: hindsightMemories.title,
            content: hindsightMemories.content,
            outcome: hindsightMemories.outcome,
            confidence: hindsightMemories.confidence,
            storageBackend: hindsightMemories.storageBackend,
            externalMemoryId: hindsightMemories.externalMemoryId,
            isDemo: hindsightMemories.isDemo,
            createdAt: hindsightMemories.createdAt,
          })
          .from(hindsightMemories)
          .where(eq(hindsightMemories.organizationId, orgId))
          .orderBy(desc(hindsightMemories.createdAt))
          .limit(100),
        db
          .select()
          .from(hindsightMemoryEdges)
          .where(eq(hindsightMemoryEdges.organizationId, orgId)),
        db
          .select()
          .from(hindsightRetrievals)
          .where(eq(hindsightRetrievals.organizationId, orgId))
          .orderBy(desc(hindsightRetrievals.createdAt))
          .limit(40),
      ]);

      res.json({ memories, edges, retrievals });
    } catch (error) {
      console.error('Memory history error:', error);
      res.status(500).json({ error: 'Failed to load memory history.' });
    }
  });

  // Runbooks (full CRUD, versioning & validated file upload)
  app.get('/api/runbooks', requireAuth, async (req: AuthRequest, res) => {
    try {
      const orgId = req.workspace!.organization.id;
      const rows = await db
        .select()
        .from(runbooks)
        .where(and(eq(runbooks.organizationId, orgId), isNull(runbooks.deletedAt)))
        .orderBy(desc(runbooks.effectivenessScore), desc(runbooks.updatedAt));
      res.json({ runbooks: rows });
    } catch (error) {
      console.error('Runbooks list error:', error);
      res.status(500).json({ error: 'Failed to load runbooks.' });
    }
  });

  app.get('/api/runbooks/:id/versions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid runbook id' });
        return;
      }
      const orgId = req.workspace!.organization.id;
      const versions = await db
        .select()
        .from(runbookVersions)
        .where(
          and(
            eq(runbookVersions.runbookId, id),
            eq(runbookVersions.organizationId, orgId),
          ),
        )
        .orderBy(desc(runbookVersions.versionNumber));
      res.json({ versions });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load runbook versions.' });
    }
  });

  app.post('/api/runbooks', requireAuth, requireEngineer, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        title: z.string().min(3).max(160),
        category: z.string().max(60).default('Infrastructure'),
        summary: z.string().min(5).max(600),
        contentMarkdown: z.string().min(10).max(20000),
        tags: z.array(z.string().max(40)).max(20).default([]),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;
      const safeContent = redactSensitiveText(parsed.contentMarkdown);

      const created = await db.transaction(async (tx) => {
        const [rb] = await tx
          .insert(runbooks)
          .values({
            organizationId: organization.id,
            title: parsed.title.trim(),
            category: parsed.category,
            summary: parsed.summary.trim(),
            contentMarkdown: safeContent,
            tagsJson: parsed.tags,
            authorUserId: user.id,
          })
          .returning();

        await tx.insert(runbookVersions).values({
          organizationId: organization.id,
          runbookId: rb.id,
          versionNumber: 1,
          contentMarkdown: safeContent,
          changeSummary: 'Created runbook',
          authorUserId: user.id,
        });
        return rb;
      });

      await retainMemory({
        organizationId: organization.id,
        bankId: organization.hindsightBankId,
        memoryType: 'organizational',
        title: `Runbook: ${created.title}`,
        content: `${created.summary}\n${created.contentMarkdown.slice(0, 1200)}`,
        outcome: 'neutral',
        confidence: 90,
      });

      res.status(201).json({ runbook: created });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to create runbook' });
    }
  });

  app.post('/api/runbooks/upload', requireAuth, requireEngineer, uploadLimiter, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        filename: z.string().min(1).max(160),
        mimeType: z.string().max(100).default('text/markdown'),
        contentBase64: z.string().min(4).max(750_000),
        title: z.string().min(3).max(160).optional(),
        category: z.string().max(60).default('Runbook Upload'),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const validated = validateTextUpload({
        filename: parsed.filename,
        mimeType: parsed.mimeType,
        contentBase64: parsed.contentBase64,
        maxBytes: 256 * 1024,
        allowedExtensions: ['.md', '.txt', '.json'],
        allowedMimeTypes: ['text/markdown', 'text/plain', 'application/json', 'text/x-markdown'],
      });

      const title =
        parsed.title?.trim() ||
        validated.originalFilename.replace(/\.(md|txt|json)$/i, '').replace(/[-_]+/g, ' ');
      const summary = validated.contentText.replace(/[#>*_`]/g, '').trim().slice(0, 220) || `Imported from ${validated.safeFilename}`;

      const created = await db.transaction(async (tx) => {
        const [rb] = await tx
          .insert(runbooks)
          .values({
            organizationId: organization.id,
            title,
            category: parsed.category,
            summary,
            contentMarkdown: validated.contentText.slice(0, 20_000),
            tagsJson: ['uploaded', validated.extension.slice(1)],
            authorUserId: user.id,
          })
          .returning();

        await tx.insert(runbookVersions).values({
          organizationId: organization.id,
          runbookId: rb.id,
          versionNumber: 1,
          contentMarkdown: validated.contentText.slice(0, 20_000),
          changeSummary: `Imported validated file ${validated.safeFilename}`,
          authorUserId: user.id,
        });
        return rb;
      });

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'runbook.uploaded',
        resourceType: 'runbook',
        resourceId: created.id,
        details: { safeFilename: validated.safeFilename, sizeBytes: validated.sizeBytes },
      });

      res.status(201).json({ runbook: created, file: { safeFilename: validated.safeFilename, sizeBytes: validated.sizeBytes } });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Runbook upload failed' });
    }
  });

  app.patch('/api/runbooks/:id', requireAuth, requireEngineer, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid runbook id' });
        return;
      }
      const schema = z.object({
        title: z.string().min(3).max(160).optional(),
        category: z.string().max(60).optional(),
        summary: z.string().min(5).max(600).optional(),
        contentMarkdown: z.string().min(10).max(20000).optional(),
        tags: z.array(z.string().max(40)).max(20).optional(),
        changeSummary: z.string().max(240).default('Updated runbook'),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const [existing] = await db
        .select()
        .from(runbooks)
        .where(
          and(
            eq(runbooks.id, id),
            eq(runbooks.organizationId, organization.id),
            isNull(runbooks.deletedAt),
          ),
        )
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Runbook not found' });
        return;
      }

      const safeContent = parsed.contentMarkdown
        ? redactSensitiveText(parsed.contentMarkdown)
        : existing.contentMarkdown;

      const updated = await db.transaction(async (tx) => {
        const [rb] = await tx
          .update(runbooks)
          .set({
            ...(parsed.title ? { title: parsed.title.trim() } : {}),
            ...(parsed.category ? { category: parsed.category } : {}),
            ...(parsed.summary ? { summary: parsed.summary.trim() } : {}),
            contentMarkdown: safeContent,
            ...(parsed.tags ? { tagsJson: parsed.tags } : {}),
            updatedAt: new Date(),
          })
          .where(and(eq(runbooks.id, id), eq(runbooks.organizationId, organization.id)))
          .returning();

        const [latest] = await tx
          .select({ maxVer: sql<number>`COALESCE(MAX(version_number), 0)::int` })
          .from(runbookVersions)
          .where(eq(runbookVersions.runbookId, id));

        await tx.insert(runbookVersions).values({
          organizationId: organization.id,
          runbookId: id,
          versionNumber: (latest?.maxVer ?? 0) + 1,
          contentMarkdown: safeContent,
          changeSummary: parsed.changeSummary,
          authorUserId: user.id,
        });
        return rb;
      });

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'runbook.updated',
        resourceType: 'runbook',
        resourceId: id,
      });

      res.json({ runbook: updated });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Runbook update failed' });
    }
  });

  app.delete('/api/runbooks/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid runbook id' });
        return;
      }
      const { organization, user } = req.workspace!;
      const [existing] = await db
        .update(runbooks)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(runbooks.id, id),
            eq(runbooks.organizationId, organization.id),
            isNull(runbooks.deletedAt),
          ),
        )
        .returning();
      if (!existing) {
        res.status(404).json({ error: 'Runbook not found' });
        return;
      }
      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'runbook.soft_deleted',
        resourceType: 'runbook',
        resourceId: id,
        details: { title: existing.title },
      });
      res.json({ deleted: true, id });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete runbook.' });
    }
  });

  // Analytics Endpoints (computed directly from PostgreSQL)
  app.get('/api/analytics/overview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const orgId = req.workspace!.organization.id;
      const [orgIncidents, orgAttempts, orgMemories, orgServices] = await Promise.all([
        db
          .select()
          .from(incidents)
          .where(
            and(
              eq(incidents.organizationId, orgId),
              eq(incidents.isDemo, false),
              isNull(incidents.deletedAt),
            ),
          )
          .orderBy(asc(incidents.createdAt)),
        db
          .select()
          .from(resolutionAttempts)
          .where(eq(resolutionAttempts.organizationId, orgId)),
        db
          .select({
            id: hindsightMemories.id,
            memoryType: hindsightMemories.memoryType,
            outcome: hindsightMemories.outcome,
            confidence: hindsightMemories.confidence,
            createdAt: hindsightMemories.createdAt,
          })
          .from(hindsightMemories)
          .where(eq(hindsightMemories.organizationId, orgId)),
        db.select().from(services).where(eq(services.organizationId, orgId)),
      ]);

      const severityCounts = ['critical', 'high', 'medium', 'low'].map((sev) => ({
        severity: sev,
        count: orgIncidents.filter((i) => i.severity === sev).length,
      }));

      const categoryMap = new Map<string, number>();
      for (const i of orgIncidents) {
        categoryMap.set(i.category, (categoryMap.get(i.category) ?? 0) + 1);
      }
      const categoryDistribution = Array.from(categoryMap.entries()).map(([category, count]) => ({
        category,
        count,
      }));

      const serviceReliability = orgServices.map((svc) => {
        const svcIncidents = orgIncidents.filter((i) =>
          i.affectedServicesJson.includes(svc.slug),
        );
        const resolved = svcIncidents.filter((i) => i.recoveryMinutes);
        const avgMttr =
          resolved.length > 0
            ? Math.round(
                resolved.reduce((acc, r) => acc + (r.recoveryMinutes ?? 0), 0) /
                  resolved.length,
              )
            : 0;
        return {
          service: svc.name,
          tier: svc.tier,
          healthStatus: svc.healthStatus,
          incidentsCount: svcIncidents.length,
          avgMttrMinutes: avgMttr,
        };
      });

      const outcomeStats = [
        {
          outcome: 'Worked',
          count: orgAttempts.filter((a) => a.outcome === 'worked').length,
        },
        {
          outcome: 'Failed',
          count: orgAttempts.filter((a) => a.outcome === 'failed').length,
        },
        {
          outcome: 'Partial',
          count: orgAttempts.filter((a) => a.outcome === 'partial').length,
        },
      ];

      const timelineTrend = orgIncidents.map((inc, idx) => ({
        index: idx + 1,
        key: inc.incidentKey,
        mttrMinutes: inc.recoveryMinutes ?? 0,
        severityWeight:
          inc.severity === 'critical'
            ? 4
            : inc.severity === 'high'
              ? 3
              : inc.severity === 'medium'
                ? 2
                : 1,
      }));

      res.json({
        severityCounts,
        categoryDistribution,
        serviceReliability,
        outcomeStats,
        timelineTrend,
        totalMemories: orgMemories.length,
      });
    } catch (error) {
      console.error('Analytics overview error:', error);
      res.status(500).json({ error: 'Failed to load analytics overview.' });
    }
  });

  // Team & RBAC
  app.get('/api/team', requireAuth, async (req: AuthRequest, res) => {
    try {
      const orgId = req.workspace!.organization.id;
      const members = await db
        .select({
          membershipId: memberships.id,
          role: memberships.role,
          joinedAt: memberships.createdAt,
          userId: users.id,
          email: users.email,
          displayName: users.displayName,
          title: users.title,
          avatarInitials: users.avatarInitials,
        })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        .where(eq(memberships.organizationId, orgId));

      const orgServices = await db
        .select()
        .from(services)
        .where(eq(services.organizationId, orgId));

      const orgIncidents = await db
        .select()
        .from(incidents)
        .where(
          and(
            eq(incidents.organizationId, orgId),
            eq(incidents.isDemo, false),
            isNull(incidents.deletedAt),
          ),
        );

      res.json({ members, services: orgServices, incidents: orgIncidents });
    } catch (error) {
      console.error('Team list error:', error);
      res.status(500).json({ error: 'Failed to load team overview.' });
    }
  });

  app.get('/api/team/invitations', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const orgId = req.workspace!.organization.id;
      const rows = await db
        .select({
          id: invitations.id,
          email: invitations.email,
          role: invitations.role,
          status: invitations.status,
          expiresAt: invitations.expiresAt,
          acceptedAt: invitations.acceptedAt,
          createdAt: invitations.createdAt,
        })
        .from(invitations)
        .where(eq(invitations.organizationId, orgId))
        .orderBy(desc(invitations.createdAt))
        .limit(50);
      res.json({ invitations: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load invitations.' });
    }
  });

  app.post('/api/team/invitations', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        email: z.string().email().max(160),
        role: z.enum(['admin', 'engineer', 'member']).default('member'),
        expiresInDays: z.number().int().min(1).max(30).default(7),
      });
      const parsed = schema.parse(req.body);
      const { organization, user, membership } = req.workspace!;
      const actorRole = normalizeRole(membership.role);

      if (parsed.role === 'admin' && actorRole !== 'owner') {
        res.status(403).json({ error: 'Only an organization owner can invite admins.' });
        return;
      }

      const normalizedEmail = parsed.email.trim().toLowerCase();
      const rawToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const expiresAt = new Date(Date.now() + parsed.expiresInDays * 24 * 60 * 60 * 1000);

      const [created] = await db
        .insert(invitations)
        .values({
          organizationId: organization.id,
          email: normalizedEmail,
          role: parsed.role,
          tokenHash,
          invitedByUserId: user.id,
          status: 'pending',
          expiresAt,
        })
        .returning({
          id: invitations.id,
          email: invitations.email,
          role: invitations.role,
          status: invitations.status,
          expiresAt: invitations.expiresAt,
          createdAt: invitations.createdAt,
        });

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'team.invitation_created',
        resourceType: 'invitation',
        resourceId: created.id,
        details: { invitedEmail: normalizedEmail, role: parsed.role },
      });

      res.status(201).json({ invitation: created });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to create invitation' });
    }
  });

  app.delete('/api/team/invitations/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = parseIntId(String(req.params.id));
      if (!id) {
        res.status(400).json({ error: 'Invalid invitation id' });
        return;
      }
      const { organization, user } = req.workspace!;
      const [revoked] = await db
        .update(invitations)
        .set({ status: 'revoked' })
        .where(
          and(
            eq(invitations.id, id),
            eq(invitations.organizationId, organization.id),
            eq(invitations.status, 'pending'),
          ),
        )
        .returning({ id: invitations.id, email: invitations.email });
      if (!revoked) {
        res.status(404).json({ error: 'Pending invitation not found' });
        return;
      }
      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'team.invitation_revoked',
        resourceType: 'invitation',
        resourceId: id,
        details: { email: revoked.email },
      });
      res.json({ revoked: true, id });
    } catch (error) {
      res.status(500).json({ error: 'Failed to revoke invitation.' });
    }
  });

  app.patch('/api/team/:userId/role', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const targetUserId = parseIntId(String(req.params.userId));
      if (!targetUserId) {
        res.status(400).json({ error: 'Invalid user id' });
        return;
      }
      const schema = z.object({ role: z.enum(['owner', 'admin', 'engineer', 'member']) });
      const { role } = schema.parse(req.body);
      const { organization, user, membership } = req.workspace!;

      const [target] = await db
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.organizationId, organization.id),
            eq(memberships.userId, targetUserId),
          ),
        )
        .limit(1);

      if (!target) {
        res.status(404).json({ error: 'Member not found' });
        return;
      }

      const permission = canChangeMemberRole({
        actorRole: membership.role,
        targetCurrentRole: target.role,
        newRole: role as AppRole,
      });
      if (!permission.allowed) {
        res.status(403).json({ error: permission.reason ?? 'Forbidden role change.' });
        return;
      }

      // Prevent removing the last owner from the organization
      if (target.role === 'owner' && role !== 'owner') {
        const owners = await db
          .select({ id: memberships.id })
          .from(memberships)
          .where(
            and(
              eq(memberships.organizationId, organization.id),
              eq(memberships.role, 'owner'),
            ),
          );
        if (owners.length <= 1) {
          res.status(400).json({ error: 'Cannot demote the last owner of the organization.' });
          return;
        }
      }

      const [updated] = await db
        .update(memberships)
        .set({ role })
        .where(
          and(
            eq(memberships.organizationId, organization.id),
            eq(memberships.userId, targetUserId),
          ),
        )
        .returning();

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'team.role_changed',
        resourceType: 'membership',
        resourceId: targetUserId,
        details: { previousRole: target.role, newRole: role },
      });

      res.json({ membership: updated });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Role update failed' });
    }
  });

  // Settings & Audit Logs
  app.get('/api/settings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const orgId = req.workspace!.organization.id;
      const [orgIntegrations, recentAudits] = await Promise.all([
        db.select().from(integrations).where(eq(integrations.organizationId, orgId)),
        db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.organizationId, orgId))
          .orderBy(desc(auditLogs.createdAt))
          .limit(30),
      ]);

      res.json({
        organization: {
          ...req.workspace!.organization,
          aiModel: resolveAiModel(req.workspace!.organization.aiModel),
        },
        integrations: orgIntegrations,
        auditLogs: recentAudits,
        runtimeFlags: {
          geminiConfigured: isGeminiConfigured(),
          externalHindsightConfigured: isExternalHindsightConfigured(),
          defaultAiModel: DEFAULT_AI_MODEL,
          supportedAiModels: [...SUPPORTED_AI_MODELS],
        },
      });
    } catch (error) {
      console.error('Settings error:', error);
      res.status(500).json({ error: 'Failed to load settings.' });
    }
  });

  app.patch('/api/settings', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        name: z.string().min(2).max(80).optional(),
        aiModel: z.enum(SUPPORTED_AI_MODELS).optional(),
        memoryRetentionDays: z.number().int().min(30).max(3650).optional(),
        autoInvestigate: z.boolean().optional(),
        requireHumanApproval: z.boolean().optional(),
      });
      const parsed = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const [updated] = await db
        .update(organizations)
        .set({ ...parsed, updatedAt: new Date() })
        .where(eq(organizations.id, organization.id))
        .returning();

      await writeAuditLog({
        organizationId: organization.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'organization.settings_updated',
        resourceType: 'organization',
        resourceId: organization.id,
        details: parsed,
      });

      res.json({ organization: updated });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Settings update failed' });
    }
  });

  // Signature Feature: "WATCH YOUR AI GET SMARTER" Interactive Memory Learning Demo
  app.get('/api/demo/state', requireAuth, async (req: AuthRequest, res) => {
    try {
      const orgId = req.workspace!.organization.id;
      const state = await getDemoSandboxState(orgId);
      res.json(state);
    } catch (error) {
      console.error('Demo state error:', error);
      res.status(500).json({ error: 'Failed to load demo sandbox state.' });
    }
  });

  app.post('/api/demo/reset', requireAdmin, demoResetLimiter, async (req: AuthRequest, res) => {
    try {
      const { organization, user } = req.workspace!;

      // Production safety check: disable demo reset in production unless explicitly allowed
      if (process.env.NODE_ENV === 'production') {
        // In production, only allow if explicitly configured
        const allowDemoReset = process.env.ALLOW_DEMO_RESET_IN_PRODUCTION === 'true';
        if (!allowDemoReset) {
          res.status(403).json({ error: 'Demo reset disabled in production.' });
          return;
        }
      }

      await resetDemoSandbox(organization.id, user.id, user.email);
      const state = await getDemoSandboxState(organization.id);
      res.json({ reset: true, state });
    } catch (error) {
      console.error('Demo reset error:', error);
      res.status(500).json({ error: 'Failed to reset demo sandbox.' });
    }
  });

  app.post('/api/demo/step', requireAuth, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({ step: z.number().int().min(1).max(5) });
      const { step } = schema.parse(req.body);
      const { organization, user } = req.workspace!;

      const result = await executeDemoInteractionStep({
        organizationId: organization.id,
        bankId: organization.hindsightBankId,
        userId: user.id,
        actorEmail: user.email,
        step,
      });

      broadcastOrgEvent(organization.id, 'demo.step_completed', { step });
      res.json(result);
    } catch (error) {
      console.error('Demo step error:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Demo interaction failed' });
    }
  });

  // Sanitized global error handler (never expose stack traces in production)
  app.use(
    (
      err: Error & { status?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      const requestId = crypto.randomBytes(6).toString('hex');
      if (err.type === 'entity.too.large') {
        res.status(413).json({ error: 'Request payload too large.', requestId });
        return;
      }
      if (err instanceof SyntaxError && 'body' in err) {
        res.status(400).json({ error: 'Malformed JSON body.', requestId });
        return;
      }
      console.error(`[${requestId}] Unhandled server error:`, err.message);
      const status = typeof err.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      res.status(status).json({
        error: isProduction ? 'Internal server error.' : err.message || 'Internal server error.',
        requestId,
      });
    },
  );

  // Vite dev middleware or static production files
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = http.createServer(app);

  // Hardened Authenticated WebSocket server for live incident updates
  const wss = new WebSocketServer({
    server,
    path: '/ws/incidents',
    maxPayload: 16 * 1024,
    verifyClient: (info, done) => {
      const origin = info.req.headers.origin;
      const host = info.req.headers.host;
      const forwardedHost = info.req.headers['x-forwarded-host'];
      if (!isTrustedOrigin(origin, host, forwardedHost)) {
        done(false, 403, 'Untrusted WebSocket origin');
        return;
      }
      done(true);
    },
  });

  const wsAliveMap = new WeakMap<WebSocket, boolean>();
  const pingInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (wsAliveMap.get(client) === false) {
        client.terminate();
        continue;
      }
      wsAliveMap.set(client, false);
      client.ping();
    }
  }, 30_000);
  wss.on('close', () => clearInterval(pingInterval));

  wss.on('connection', async (ws, req) => {
    if (migrationPreflightOnly) {
      ws.close(1013, 'Read-only database migration preflight');
      return;
    }

    wsAliveMap.set(ws, true);
    ws.on('pong', () => wsAliveMap.set(ws, true));

    let msgCount = 0;
    let windowStart = Date.now();
    let boundOrgId: number | null = null;

    ws.on('message', (raw) => {
      const now = Date.now();
      if (now - windowStart > 10_000) {
        windowStart = now;
        msgCount = 0;
      }
      msgCount += 1;
      if (msgCount > 20) {
        ws.close(4008, 'WebSocket rate limit exceeded');
        return;
      }
      try {
        const parsed = JSON.parse(raw.toString('utf8')) as { type?: string };
        if (parsed?.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
        }
      } catch {
        // Ignore malformed non-JSON client frames safely without crashing
      }
    });

    try {
      const url = new URL(req.url || '/', `http://localhost:${PORT}`);
      const ticket = url.searchParams.get('ticket');
      if (!ticket) {
        ws.close(4001, 'Missing WebSocket ticket');
        return;
      }

      const claims = wsTicketStore.consume(ticket);
      if (!claims) {
        ws.close(4001, 'Invalid, expired, or replayed WebSocket ticket');
        return;
      }

      // Re-verify active membership in DB so revoked users cannot connect with an issued ticket
      const [mem] = await db
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.userId, claims.userId),
            eq(memberships.organizationId, claims.organizationId),
          ),
        )
        .limit(1);
      if (!mem) {
        ws.close(4003, 'Organization membership no longer active');
        return;
      }

      const orgId = mem.organizationId;
      boundOrgId = orgId;
      if (!wsClientsByOrg.has(orgId)) {
        wsClientsByOrg.set(orgId, new Set());
      }
      wsClientsByOrg.get(orgId)!.add(ws);

      ws.send(
        JSON.stringify({
          type: 'connected',
          organizationId: orgId,
          timestamp: new Date().toISOString(),
        }),
      );

      ws.on('close', () => {
        if (boundOrgId !== null) {
          wsClientsByOrg.get(boundOrgId)?.delete(ws);
        }
      });
    } catch {
      ws.close(4001, 'WebSocket authentication failed');
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Incident Intelligence AI running on http://0.0.0.0:${PORT}`);
    if (isProduction && !migrationPreflightOnly) {
      void runStartupDatabaseDiagnostic();
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start Incident Intelligence AI server:', err);
  process.exit(1);
});
