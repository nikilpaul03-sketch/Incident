import crypto from 'node:crypto';
import type { AppRole } from './security.ts';

export const WS_TICKET_TTL_MS = 30_000;
const MAX_ACTIVE_TICKETS = 2_000;

export interface WsTicketClaims {
  userId: number;
  organizationId: number;
  role: AppRole;
}

interface StoredTicket extends WsTicketClaims {
  expiresAt: number;
}

function hashTicket(rawTicket: string): string {
  return crypto.createHash('sha256').update(rawTicket).digest('hex');
}

export class WsTicketStore {
  private readonly tickets = new Map<string, StoredTicket>();
  private readonly ttlMs: number;
  private readonly maxTickets: number;

  constructor(options?: { ttlMs?: number; maxTickets?: number }) {
    this.ttlMs = options?.ttlMs ?? WS_TICKET_TTL_MS;
    this.maxTickets = options?.maxTickets ?? MAX_ACTIVE_TICKETS;
  }

  private pruneExpired(now = Date.now()): void {
    for (const [key, entry] of this.tickets) {
      if (entry.expiresAt <= now) {
        this.tickets.delete(key);
      }
    }
  }

  issue(claims: WsTicketClaims): { ticket: string; expiresInMs: number } {
    const now = Date.now();
    this.pruneExpired(now);

    // Bounded capacity: drop oldest entries if saturated
    while (this.tickets.size >= this.maxTickets) {
      const oldestKey = this.tickets.keys().next().value;
      if (!oldestKey) break;
      this.tickets.delete(oldestKey);
    }

    const ticket = crypto.randomBytes(32).toString('base64url');
    this.tickets.set(hashTicket(ticket), {
      userId: claims.userId,
      organizationId: claims.organizationId,
      role: claims.role,
      expiresAt: now + this.ttlMs,
    });

    return { ticket, expiresInMs: this.ttlMs };
  }

  /**
   * Validates and immediately invalidates a single-use ticket.
   * Returns bound claims or null if missing, malformed, expired, or replayed.
   */
  consume(rawTicket: string | null | undefined): WsTicketClaims | null {
    if (!rawTicket || typeof rawTicket !== 'string' || rawTicket.length < 24 || rawTicket.length > 128) {
      return null;
    }
    const key = hashTicket(rawTicket);
    const entry = this.tickets.get(key);
    // Always delete immediately on lookup attempt for single-use replay protection
    this.tickets.delete(key);

    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) return null;

    return {
      userId: entry.userId,
      organizationId: entry.organizationId,
      role: entry.role,
    };
  }

  size(): number {
    this.pruneExpired();
    return this.tickets.size;
  }
}

export const wsTicketStore = new WsTicketStore();
