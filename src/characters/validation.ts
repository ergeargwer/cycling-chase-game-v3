// Shared validation helpers for character JSON (Phase 2).
// Validators work on unknown (untrusted) JSON and report actionable issues:
// file / field / expected / actual. They never throw on malformed input.

export interface ValidationIssue {
  file: string;
  field: string;
  expected: string;
  actual: string;
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Format issues as one human-readable, actionable error message. */
export function formatIssues(issues: readonly ValidationIssue[]): string {
  return issues.map((i) => `${i.file}: field '${i.field}' — expected ${i.expected}, got ${i.actual}`).join('; ');
}

export class CharacterValidationError extends Error {
  readonly issues: readonly ValidationIssue[];
  constructor(issues: readonly ValidationIssue[]) {
    super(`Character validation failed (${issues.length} issue(s)): ${formatIssues(issues)}`);
    this.name = 'CharacterValidationError';
    this.issues = issues;
  }
}
