import crypto from 'node:crypto';
import path from 'node:path';

export const APP_ROLES = ['owner', 'admin', 'engineer', 'member'] as const;
export type AppRole = (typeof APP_ROLES)[number];

export const ROLE_RANK: Record<AppRole, number> = {
  member: 1,
  engineer: 2,
  admin: 3,
  owner: 4,
};

export function normalizeRole(raw: string | null | undefined): AppRole {
  if (raw === 'owner' || raw === 'admin' || raw === 'engineer' || raw === 'member') {
    return raw;
  }
  return 'member';
}

export function hasMinRole(userRole: string | null | undefined, minRole: AppRole): boolean {
  return ROLE_RANK[normalizeRole(userRole)] >= ROLE_RANK[minRole];
}

export function canChangeMemberRole(params: {
  actorRole: string;
  targetCurrentRole: string;
  newRole: AppRole;
}): { allowed: boolean; reason?: string } {
  const actor = normalizeRole(params.actorRole);
  const current = normalizeRole(params.targetCurrentRole);

  if (ROLE_RANK[actor] < ROLE_RANK.admin) {
    return { allowed: false, reason: 'Only owners or admins can modify member roles.' };
  }
  if (actor === 'admin') {
    if (current === 'owner' || current === 'admin') {
      return { allowed: false, reason: 'Only an organization owner can modify owner or admin accounts.' };
    }
    if (params.newRole === 'owner' || params.newRole === 'admin') {
      return { allowed: false, reason: 'Only an organization owner can assign owner or admin roles.' };
    }
  }
  return { allowed: true };
}

const SECRET_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  // PEM Private keys
  {
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  // Bearer JWT / OAuth tokens
  {
    regex: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
    replacement: 'Bearer [REDACTED_TOKEN]',
  },
  // Google API keys
  {
    regex: /\bAIza[0-9A-Za-z\-_]{20,}\b/g,
    replacement: '[REDACTED_GOOGLE_KEY]',
  },
  // OpenAI / Hindsight / generic sk- keys
  {
    regex: /\b(?:sk|rk|pk|hsk|hs)_[A-Za-z0-9\-_]{16,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  {
    regex: /\bsk-[A-Za-z0-9\-_]{16,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // GitHub tokens
  {
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
    replacement: '[REDACTED_GITHUB_TOKEN]',
  },
  // Slack tokens
  {
    regex: /\bxox[baprs]-[A-Za-z0-9\-]{10,}\b/g,
    replacement: '[REDACTED_SLACK_TOKEN]',
  },
  // AWS access keys
  {
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED_AWS_KEY]',
  },
  // Database URL passwords
  {
    regex: /(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+(@)/gi,
    replacement: '$1[REDACTED_PASSWORD]$2',
  },
  // Key-value secrets in logs/env dumps
  {
    regex: /(\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)\s*[:=]\s*["']?)[^\s"',;]{4,}/gi,
    replacement: '$1[REDACTED]',
  },
];

export function redactSensitiveText(input: string): string {
  if (!input) return '';
  let result = input;
  for (const { regex, replacement } of SECRET_PATTERNS) {
    result = result.replace(regex, replacement);
  }
  return result;
}

export function wrapUntrustedTelemetry(label: string, rawText: string, maxChars = 6000): string {
  const safeLabel = label.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 48);
  const redacted = redactSensitiveText(rawText ?? '');
  // Neutralize attempts to break out of the untrusted telemetry block
  const escaped = redacted
    .replace(/<\/?untrusted_data[^>]*>/gi, '[TAG_REMOVED]')
    .replace(/<\/?system[^>]*>/gi, '[TAG_REMOVED]')
    .slice(0, maxChars);

  return `<untrusted_data source="${safeLabel}">\n${escaped}\n</untrusted_data>`;
}

const DESTRUCTIVE_COMMAND_PATTERNS: RegExp[] = [
  /\brm\s+-[a-z]*r[a-z]*f?\b/i,
  /\brm\s+--recursive\b/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bshutdown\b/i,
  /\breboot\b/i,
  /\bpoweroff\b/i,
  /\bkill\s+-9\b/i,
  /\bpkill\b/i,
  /\bkillall\b/i,
  /\bdrop\s+(?:table|database|schema|index)\b/i,
  /\btruncate\s+table\b/i,
  /\bdelete\s+from\b/i,
  /\balter\s+table\b/i,
  /\bkubectl\s+(?:delete|apply|patch|replace|drain|scale|rollout\s+restart|exec)\b/i,
  /\bdocker\s+(?:rm|rmi|stop|kill|system\s+prune)\b/i,
  /\bsystemctl\s+(?:stop|disable|restart|mask)\b/i,
  /\bchmod\s+(?:-R\s+)?777\b/i,
  /\bchown\s+-R\b/i,
  /\b(?:curl|wget)\b[^|]*\|\s*(?:sh|bash|zsh)\b/i,
  /\biptables\s+-F\b/i,
  /\bflushall\b/i,
  /\bflushdb\b/i,
  /\bpg_terminate_backend\b/i,
];

export function isDestructiveCommand(cmd: string): boolean {
  return DESTRUCTIVE_COMMAND_PATTERNS.some((pattern) => pattern.test(cmd));
}

export function sanitizeDiagnosticCommands(commands: string[]): string[] {
  if (!Array.isArray(commands)) return [];
  const safe: string[] = [];
  for (const raw of commands) {
    if (typeof raw !== 'string') continue;
    const trimmed = redactSensitiveText(raw.trim()).slice(0, 400);
    if (!trimmed) continue;
    if (isDestructiveCommand(trimmed)) {
      continue;
    }
    safe.push(trimmed);
  }
  return safe.slice(0, 8);
}

const BINARY_MAGIC_PREFIXES: Array<{ label: string; bytes: number[] }> = [
  { label: 'ELF executable', bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { label: 'Windows PE/EXE executable', bytes: [0x4d, 0x5a] },
  { label: 'ZIP/JAR archive', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { label: 'GZIP archive', bytes: [0x1f, 0x8b] },
  { label: 'PDF binary', bytes: [0x25, 0x50, 0x44, 0x46] },
  { label: 'PNG image', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { label: 'Mach-O binary', bytes: [0xfe, 0xed, 0xfa, 0xce] },
  { label: 'Mach-O 64 binary', bytes: [0xcf, 0xfa, 0xed, 0xfe] },
];

export interface ValidatedUpload {
  safeFilename: string;
  originalFilename: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  contentText: string;
  sha256: string;
}

export function validateTextUpload(params: {
  filename: string;
  mimeType: string;
  contentBase64: string;
  maxBytes?: number;
  allowedExtensions: string[];
  allowedMimeTypes: string[];
}): ValidatedUpload {
  const maxBytes = params.maxBytes ?? 512 * 1024; // 512 KB default cap

  if (!params.filename || typeof params.filename !== 'string') {
    throw new Error('Filename is required.');
  }
  if (params.filename.includes('\0') || params.filename.includes('..') || params.filename.includes('/') || params.filename.includes('\\')) {
    throw new Error('Invalid filename: path traversal characters are rejected.');
  }

  const baseName = path.basename(params.filename.trim());
  const ext = path.extname(baseName).toLowerCase();
  if (!ext || !params.allowedExtensions.includes(ext)) {
    throw new Error(`Unsupported file extension "${ext || '(none)'}". Allowed: ${params.allowedExtensions.join(', ')}`);
  }

  const normalizedMime = (params.mimeType || 'text/plain').split(';')[0].trim().toLowerCase();
  if (normalizedMime && !params.allowedMimeTypes.includes(normalizedMime)) {
    throw new Error(`Unsupported MIME type "${normalizedMime}".`);
  }

  if (!params.contentBase64 || typeof params.contentBase64 !== 'string') {
    throw new Error('File content is required.');
  }
  // Reject data URI wrappers unless stripped explicitly
  const cleanB64 = params.contentBase64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleanB64)) {
    throw new Error('Invalid base64 file encoding.');
  }

  const estimatedBytes = Math.ceil((cleanB64.length * 3) / 4);
  if (estimatedBytes > maxBytes + 4) {
    throw new Error(`File exceeds maximum allowed size (${Math.round(maxBytes / 1024)} KB).`);
  }

  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (buffer.length > maxBytes) {
    throw new Error(`File exceeds maximum allowed size (${Math.round(maxBytes / 1024)} KB).`);
  }

  // Block null bytes & known executable/binary magic signatures
  if (buffer.includes(0x00)) {
    throw new Error('Binary files containing null bytes are rejected.');
  }
  for (const sig of BINARY_MAGIC_PREFIXES) {
    if (
      buffer.length >= sig.bytes.length &&
      sig.bytes.every((byte, idx) => buffer[idx] === byte)
    ) {
      throw new Error(`Rejected disallowed binary format (${sig.label}).`);
    }
  }

  const text = buffer.toString('utf8');
  if (/^\s*#!\s*\//.test(text)) {
    throw new Error('Executable scripts with shebang headers are not permitted.');
  }
  if (ext !== '.json' && /<\s*script\b/i.test(text)) {
    throw new Error('Files containing inline <script> tags are rejected.');
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const safeStem = baseName
    .slice(0, baseName.length - ext.length)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'upload';
  const safeFilename = `${safeStem}-${sha256.slice(0, 8)}${ext}`;

  return {
    safeFilename,
    originalFilename: baseName,
    extension: ext,
    mimeType: normalizedMime || 'text/plain',
    sizeBytes: buffer.length,
    contentText: redactSensitiveText(text),
    sha256,
  };
}

export class ExternalCircuitBreaker {
  private readonly name: string;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private failures = 0;
  private openedAt: number | null = null;

  constructor(name: string, options?: { failureThreshold?: number; cooldownMs?: number }) {
    this.name = name;
    this.failureThreshold = options?.failureThreshold ?? 4;
    this.cooldownMs = options?.cooldownMs ?? 30_000;
  }

  canExecute(): boolean {
    if (this.openedAt === null) return true;
    if (Date.now() - this.openedAt >= this.cooldownMs) {
      // Allow a single half-open probe
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = null;
  }

  recordFailure(): void {
    this.failures += 1;
    if (this.failures >= this.failureThreshold && this.openedAt === null) {
      this.openedAt = Date.now();
    }
  }

  getState(): { name: string; state: 'closed' | 'open' | 'half_open'; failures: number } {
    if (this.openedAt === null) {
      return { name: this.name, state: 'closed', failures: this.failures };
    }
    if (Date.now() - this.openedAt >= this.cooldownMs) {
      return { name: this.name, state: 'half_open', failures: this.failures };
    }
    return { name: this.name, state: 'open', failures: this.failures };
  }
}

export async function withBoundedRetry<T>(
  fn: () => Promise<T>,
  options?: {
    retries?: number;
    baseDelayMs?: number;
    shouldRetry?: (err: unknown) => boolean;
  },
): Promise<T> {
  const retries = Math.min(3, Math.max(0, options?.retries ?? 1));
  const baseDelayMs = options?.baseDelayMs ?? 300;
  const shouldRetry = options?.shouldRetry ?? (() => true);

  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= retries || !shouldRetry(err)) {
        break;
      }
      const jitter = Math.floor(Math.random() * 120);
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * 2 ** attempt + jitter));
    }
  }
  throw lastErr;
}

export function isSafeHttpUrl(raw: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
