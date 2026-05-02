import OpenAI from 'openai';
import {
  type ChangedFile,
  type Category,
  type Language,
  type ReviewFinding,
  type Severity,
} from '../../../shared/types';

const MAX_PATCH_CHARS = 6_000;
const MAX_FINDINGS_PER_SEVERITY = 10;

export class LMAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LMAccessError';
  }
}

const CATEGORIES: Category[] = [
  'security',
  'performance',
  'scale',
  'reliability',
  'maintainability',
];

const LANGUAGE_LABELS: Record<Language, string> = {
  csharp: 'C# / .NET Core',
  python: 'Python',
  angular: 'Angular (TypeScript)',
  react: 'React (TSX/JSX)',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  other: 'General',
};

export class FileReviewAgent {
  constructor(private readonly client: OpenAI, private readonly model: string) {}

  async review(
    language: Language,
    files: ChangedFile[],
    signal?: AbortSignal
  ): Promise<ReviewFinding[]> {
    const reviewable = files.filter((f) => f.patch.trim().length > 0);
    if (reviewable.length === 0) return [];

    const results = await Promise.all(
      CATEGORIES.map((category) =>
        this.reviewCategory(language, reviewable, category, signal)
      )
    );

    return results.flat();
  }

  private async reviewCategory(
    language: Language,
    files: ChangedFile[],
    category: Category,
    signal?: AbortSignal
  ): Promise<ReviewFinding[]> {
    const prompt = this.buildPrompt(language, files, category);

    try {
      const response = await this.client.chat.completions.create(
        {
          model: this.model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.2,
        },
        { signal }
      );

      const rawText = response.choices[0]?.message?.content ?? '';
      return this.parseFindings(rawText, category, language);
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;

      const message = err instanceof Error ? err.message : 'Unknown model error';
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : undefined;

      if (
        status === 401 ||
        status === 403 ||
        /models permission is required/i.test(message) ||
        /invalid api key/i.test(message) ||
        /incorrect api key/i.test(message) ||
        /authentication/i.test(message)
      ) {
        throw new LMAccessError(
          'Model access failed. If you are using a GitHub token for reviews, it must include Models read permission (user_models=read or organization_models=read). Otherwise, configure a valid OPENAI_API_KEY.'
        );
      }

      console.error(`[FileReviewAgent] LM error (${language}/${category}):`, (err as Error).message);
      return [];
    }
  }

  private buildPrompt(language: Language, files: ChangedFile[], category: Category): string {
    const languageLabel = LANGUAGE_LABELS[language];

    const diffs = files
      .map((f) => {
        const patch =
          f.patch.length > MAX_PATCH_CHARS
            ? f.patch.slice(0, MAX_PATCH_CHARS) + '\n... [diff truncated — token budget limit reached]'
            : f.patch;
        return `### ${f.filename}\n\`\`\`diff\n${patch}\n\`\`\``;
      })
      .join('\n\n');

    return `You are a senior ${languageLabel} engineer performing a pull request code review.

══════════════════════════════════════════════════════════
CRITICAL SCOPE RULES — STRICTLY ENFORCED:
1. You MUST only analyze lines starting with "+" (newly added or changed lines).
2. Lines starting with "-" are REMOVED code — NEVER flag them.
3. Lines starting with " " (space) are CONTEXT — use for understanding ONLY, NEVER flag.
4. You MUST NOT reference, assume, or comment on any code not shown in these diffs.
5. Every finding MUST cite a specific file name and approximate line number from the diff.
══════════════════════════════════════════════════════════

Review the following changed files for **${category.toUpperCase()}** issues only:

${diffs}

Return a JSON array of findings. Maximum ${MAX_FINDINGS_PER_SEVERITY} findings per severity level.
Use EXACTLY this schema — no extra fields:

[
  {
    "severity": "high" | "medium" | "low",
    "title": "Concise finding title (max 80 chars)",
    "file": "exact/path/to/file.ext",
    "line": <integer line number from the diff, or null if uncertain>,
    "explanation": "What the ${category} issue is and why it matters",
    "suggestion": "Specific fix or code example"
  }
]

Severity guide:
- high:   Immediate risk — security vuln, data loss, crash, or severe ${category} degradation
- medium: Significant issue that should be addressed before merge
- low:    Minor improvement or optional optimization

If there are NO ${category} issues in the changed lines, return [].
Return ONLY a valid JSON array. No markdown code fences, no preamble, no explanation outside the JSON.`;
  }

  private parseFindings(rawText: string, category: Category, language: Language): ReviewFinding[] {
    try {
      const cleaned = rawText
        .replace(/```json\s*/gi, '')
        .replace(/```\s*/g, '')
        .trim();

      const parsed: unknown = JSON.parse(cleaned);
      if (!Array.isArray(parsed)) return [];

      const findings: ReviewFinding[] = parsed
        .filter(
          (f): f is Record<string, unknown> =>
            f !== null &&
            typeof f === 'object' &&
            typeof (f as Record<string, unknown>)['severity'] === 'string' &&
            typeof (f as Record<string, unknown>)['title'] === 'string' &&
            typeof (f as Record<string, unknown>)['file'] === 'string'
        )
        .map((f) => ({
          category,
          severity: this.normalizeSeverity(String(f['severity'])),
          title: String(f['title']).slice(0, 100),
          file: String(f['file']),
          line:
            typeof f['line'] === 'number' && f['line'] > 0 ? (f['line'] as number) : undefined,
          explanation: String(f['explanation'] ?? ''),
          suggestion: String(f['suggestion'] ?? ''),
          language,
        }));

      return this.capBySeverity(findings);
    } catch {
      return [];
    }
  }

  private capBySeverity(findings: ReviewFinding[]): ReviewFinding[] {
    const buckets: Record<Severity, ReviewFinding[]> = { high: [], medium: [], low: [] };
    for (const f of findings) {
      if (buckets[f.severity].length < MAX_FINDINGS_PER_SEVERITY) {
        buckets[f.severity].push(f);
      }
    }
    return [...buckets.high, ...buckets.medium, ...buckets.low];
  }

  private normalizeSeverity(raw: string): Severity {
    const lower = raw.toLowerCase().trim();
    if (lower === 'high') return 'high';
    if (lower === 'medium') return 'medium';
    return 'low';
  }
}
