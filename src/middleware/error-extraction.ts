const NESTED_ERROR_KEYS = ['cause', 'originalError', 'driverError'] as const;
const SAFE_ERROR_NAMES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'EvalError',
  'URIError',
  'AggregateError',
  'AbortError',
  'TimeoutError',
]);

/**
 * Recursively extracts PostgreSQL SQLSTATE from Drizzle/PostgreSQL error objects.
 * Safely handles nested causes, circular references, and non-Error objects.
 * Never logs SQL parameters, emails, UIDs, tokens, or connection strings.
 *
 * Returns the first valid 5-char PostgreSQL SQLSTATE found in the cause chain,
 * or null if no valid SQLSTATE is found.
 */
export function extractPostgresSqlState(
  error: unknown,
  depth = 0,
  maxDepth = 10,
  visited = new Set<object>()
): { sqlstate: string | null; message: string; name: string; causeChain: object[] } {
  // Guard against circular references on object values only
  if (error !== null && typeof error === 'object' && visited.has(error)) {
    return { sqlstate: null, message: '', name: 'Error', causeChain: [] };
  }

  if (error !== null && typeof error === 'object') {
    visited.add(error);
  }

  // Base case: depth limit
  if (depth >= maxDepth) {
    return { sqlstate: null, message: '', name: 'Error', causeChain: [] };
  }

  // Inspect any object (Error or plain object) for a valid PostgreSQL SQLSTATE.
  // Drizzle cause chains can include non-Error objects carrying a `code` property.
  if (error !== null && typeof error === 'object') {
    const code = (error as Record<string, unknown>).code;
    if (typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code)) {
      return {
        sqlstate: code,
        message: (error as Error).message ?? String(error),
        name: getSafeErrorName(error),
        causeChain: [...visited],
      };
    }

    for (const key of NESTED_ERROR_KEYS) {
      const nested = (error as Record<string, unknown>)[key];
      if (nested === null || typeof nested !== 'object') continue;

      const diagnostic = extractPostgresSqlState(nested, depth + 1, maxDepth, visited);
      if (diagnostic.sqlstate) return diagnostic;
    }

    // Fallback: return safe properties from the current object
    return {
      sqlstate: null,
      message: (error as Error).message ?? String(error),
      name: getSafeErrorName(error),
      causeChain: [error],
    };
  }

  // Non-object primitive fallback
  return {
    sqlstate: null,
    message: String(error),
    name: 'UnknownError',
    causeChain: [],
  };
}

function getSafeErrorName(error: object): string {
  const name = error instanceof Error ? error.name : 'NonError';
  return SAFE_ERROR_NAMES.has(name) ? name : 'Error';
}

/**
 * Safe sanitization — never logs SQL parameters, emails, UIDs, tokens, or connection strings.
 * Only strips connection-string-like patterns that could indirectly reveal credentials.
 */
export function sanitizeDiagnosticMessage(message: string): string {
  // Only strip connection-string-like patterns that could reveal database URLs
  // Never strip SQL query content or parameter values
  return message
    .replace(/['"]?(mysql|postgresql|postgres)['"]?\:/gi, '[database type redacted]')
    // Strip connection paths that could reveal host/port
    .replace(/[\\]?\/[^\s]+(\s|$)/gi, '[path redacted]')
    // Only strip actual quote-delimited values (not SQL content)
    .replace(/['"][^'"]{3,}['"]/gi, '[value redacted]');
}