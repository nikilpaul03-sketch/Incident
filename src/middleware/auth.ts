import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { and, asc, eq, gt } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { auditLogs, invitations, memberships, organizations, users } from '../db/schema.ts';
import { ensureWorkspaceSeeded } from '../services/bootstrap.ts';
import { hasMinRole, normalizeRole, type AppRole } from '../lib/security.ts';
import { extractPostgresSqlState } from './error-extraction.ts';

export interface WorkspaceContext {
  user: typeof users.$inferSelect;
  organization: typeof organizations.$inferSelect;
  membership: typeof memberships.$inferSelect;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  workspace?: WorkspaceContext;
}

function deriveInitials(name: string, email: string): string {
  const source = (name || email.split('@')[0] || 'SE').trim();
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  // Step 1: Verify Firebase ID token FIRST, outside of any database operations
  let firebaseUser: DecodedIdToken | null = null;
  try {
    firebaseUser = await adminAuth.verifyIdToken(token);
  } catch (err) {
    // Use actual error.code property, not substring matching
    const errorCode = err instanceof Error && 'code' in err ? (err as { code?: string }).code : undefined;
    // Only genuine token verification failures return 401
    const tokenErrorCodes = [
      'auth/invalid-id-token',
      'auth/id-token-expired',
      'auth/id-token-revoked',
    ];
    if (errorCode && tokenErrorCodes.includes(errorCode)) {
      res.status(401).json({ error: 'Unauthorized: Invalid or expired Firebase ID token' });
      return;
    }
    // auth/unauthorized-domain is a client-side Firebase config error, not a token verification error
    // Configuration, permission, network, internal errors → 500
    const safeCode = errorCode && typeof errorCode === 'string' ? errorCode : 'UNKNOWN_FIREBASE_ERROR';
    console.error('[requireAuth] Firebase verification error:', { code: safeCode, category: 'firebase' });
    res.status(500).json({ error: 'Internal server error. Firebase authentication failed.' });
    return;
  }

  // Step 2: All database operations SEPARATE from Firebase verification
  try {
    req.firebaseUser = firebaseUser;

    const uid = firebaseUser.uid;
    const rawEmail = firebaseUser.email ?? `${uid}@workspace.local`;
    const email = rawEmail.trim().toLowerCase();
    const emailVerified = firebaseUser.email_verified === true;
    const displayName =
      (typeof firebaseUser.name === 'string' && firebaseUser.name.trim()) ||
      email.split('@')[0] ||
      'Reliability Engineer';
    const initials = deriveInitials(displayName, email);

    // Least privilege: new accounts NEVER receive global 'admin' privileges
    const [upsertedUser] = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName,
        avatarInitials: initials,
        role: 'member',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          updatedAt: new Date(),
        },
      })
      .returning();

    const existingMembership = await db
      .select()
      .from(memberships)
      .where(eq(memberships.userId, upsertedUser.id))
      .orderBy(asc(memberships.id))
      .limit(1);

    let membership = existingMembership[0];
    let organization: typeof organizations.$inferSelect | undefined;
    let newlyCreatedOrg = false;

    if (!membership) {
      // Check inside a transaction whether a verified email has a valid pending invitation
      const txResult = await db.transaction(async (tx) => {
        if (emailVerified) {
          const [invite] = await tx
            .select()
            .from(invitations)
            .where(
              and(
                eq(invitations.email, email),
                eq(invitations.status, 'pending'),
                gt(invitations.expiresAt, new Date()),
              ),
            )
            .orderBy(asc(invitations.createdAt))
            .limit(1);

          if (invite) {
            const safeRole: AppRole =
              invite.role === 'admin' || invite.role === 'engineer' || invite.role === 'member'
                ? invite.role
                : 'member';

            const [joinedMem] = await tx
              .insert(memberships)
              .values({
                organizationId: invite.organizationId,
                userId: upsertedUser.id,
                role: safeRole,
              })
              .returning();

            await tx
              .update(invitations)
              .set({ status: 'accepted', acceptedAt: new Date() })
              .where(eq(invitations.id, invite.id));

            await tx.insert(auditLogs).values({
              organizationId: invite.organizationId,
              userId: upsertedUser.id,
              actorEmail: email,
              action: 'team.invitation_accepted',
              resourceType: 'invitation',
              resourceId: String(invite.id),
              detailsJson: { assignedRole: safeRole },
            });

            const [org] = await tx
              .select()
              .from(organizations)
              .where(eq(organizations.id, invite.organizationId))
              .limit(1);

            return { membership: joinedMem, organization: org, createdOrg: false };
          }
        }

        // No pending invitation: create a dedicated isolated workspace where the creator is 'owner'
        const slugBase = `org-${upsertedUser.id}-${uid.slice(0, 6).toLowerCase()}`;
        const domainPart = email.includes('@') ? email.split('@')[1].toLowerCase() : '';
        const consumerDomains = new Set([
          'gmail.com',
          'yahoo.com',
          'outlook.com',
          'hotmail.com',
          'icloud.com',
        ]);
        const derivedOrg =
          domainPart && !consumerDomains.has(domainPart)
            ? `${domainPart.split('.')[0].replace(/[^a-zA-Z0-9]/g, ' ').trim()} Operations`
            : `${displayName.split(' ')[0]}'s Reliability Workspace`;
        const formattedOrgName =
          derivedOrg.charAt(0).toUpperCase() + derivedOrg.slice(1);

        const [createdOrg] = await tx
          .insert(organizations)
          .values({
            name: formattedOrgName,
            slug: slugBase,
            hindsightBankId: `bank-${slugBase}`,
          })
          .returning();

        const [createdMembership] = await tx
          .insert(memberships)
          .values({
            organizationId: createdOrg.id,
            userId: upsertedUser.id,
            role: 'owner',
          })
          .returning();

        return { membership: createdMembership, organization: createdOrg, createdOrg: true };
      });

      membership = txResult.membership;
      organization = txResult.organization;
      newlyCreatedOrg = txResult.createdOrg;

      if (newlyCreatedOrg && organization) {
        await ensureWorkspaceSeeded(
          organization.id,
          upsertedUser.id,
          email,
          organization.hindsightBankId,
        );
      }
    } else {
      const [foundOrg] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, membership.organizationId))
        .limit(1);
      organization = foundOrg;

      // Safe one-time legacy upgrade: if an existing org has 0 owners, promote its earliest admin
      if (organization && membership.role === 'admin') {
        const existingOwner = await db
          .select({ id: memberships.id })
          .from(memberships)
          .where(
            and(
              eq(memberships.organizationId, organization.id),
              eq(memberships.role, 'owner'),
            ),
          )
          .limit(1);

        if (existingOwner.length === 0) {
          const [earliestAdmin] = await db
            .select()
            .from(memberships)
            .where(
              and(
                eq(memberships.organizationId, organization.id),
                eq(memberships.role, 'admin'),
              ),
            )
            .orderBy(asc(memberships.id))
            .limit(1);

          if (earliestAdmin && earliestAdmin.id === membership.id) {
            const [promoted] = await db
              .update(memberships)
              .set({ role: 'owner' })
              .where(eq(memberships.id, membership.id))
              .returning();
            membership = promoted;
          }
        }
      }

      if (organization && membership.role === 'owner') {
        await ensureWorkspaceSeeded(
          organization.id,
          upsertedUser.id,
          email,
          organization.hindsightBankId,
        );
      }
    }

    if (!organization) {
      res.status(403).json({ error: 'Workspace organization not found.' });
      return;
    }

    req.workspace = {
      user: upsertedUser,
      organization,
      membership: {
        ...membership,
        role: normalizeRole(membership.role),
      },
    };

    next();
  } catch (dbError) {
    // Database/workspace/init errors - NOT auth failures.
    // Log only safe metadata: operation stage, error class, SQLSTATE, cause depth.
    // Never log raw error messages, SQL statements, SQL parameters, emails, UIDs,
    // tokens, or credentials.
    if (process.env.NODE_ENV !== 'production') {
      const diagnostic = extractPostgresSqlState(dbError);
      console.error('[requireAuth] Database/workspace error:', {
        stage: 'db/workspace',
        errorClass: diagnostic.name,
        sqlState: diagnostic.sqlstate ?? null,
        causeDepth: diagnostic.causeChain.length,
        category: 'database',
      });
    } else {
      console.error('[requireAuth] Database/workspace error:', {
        stage: 'db/workspace',
        category: 'database',
      });
    }
    res.status(500).json({ error: 'Internal server error. Please try again later.' });
  }
};

export function requireRole(minRole: AppRole) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const role = req.workspace?.membership.role;
    if (!role || !hasMinRole(role, minRole)) {
      res.status(403).json({
        error: `Forbidden: ${minRole.charAt(0).toUpperCase() + minRole.slice(1)} role or higher required.`,
      });
      return;
    }
    next();
  };
}

export const requireEngineer = requireRole('engineer');
export const requireAdmin = requireRole('admin');
export const requireOwner = requireRole('owner');