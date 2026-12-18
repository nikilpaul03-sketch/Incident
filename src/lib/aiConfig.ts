/**
 * Canonical Gemini AI model configuration for Incident Intelligence AI.
 *
 * Only verified model identifiers actually wired into `src/services/gemini.ts`
 * are permitted. Organization-level overrides are validated against this
 * allowlist; unsupported or arbitrary model names are rejected.
 */

export const SUPPORTED_AI_MODELS = ['gemini-3.5-flash-lite'] as const;
export type SupportedAiModel = (typeof SUPPORTED_AI_MODELS)[number];

export const DEFAULT_AI_MODEL: SupportedAiModel = 'gemini-3.5-flash-lite';
export const EMBEDDING_MODEL = 'gemini-embedding-2' as const;

export function isSupportedAiModel(value: unknown): value is SupportedAiModel {
  return (
    typeof value === 'string' &&
    (SUPPORTED_AI_MODELS as readonly string[]).includes(value.trim())
  );
}

/**
 * Resolves an organization's requested model to a verified supported model.
 * Falls back to `DEFAULT_AI_MODEL` when unset or legacy/unsupported unless
 * `strict: true` is specified (e.g., on API settings writes).
 */
export function resolveAiModel(
  requested?: string | null,
  options?: { strict?: boolean },
): SupportedAiModel {
  const trimmed = requested?.trim();
  if (!trimmed) {
    return DEFAULT_AI_MODEL;
  }
  if (isSupportedAiModel(trimmed)) {
    return trimmed;
  }
  if (options?.strict) {
    throw new Error(
      `Unsupported AI model "${trimmed}". Allowed models: ${SUPPORTED_AI_MODELS.join(', ')}.`,
    );
  }
  return DEFAULT_AI_MODEL;
}
