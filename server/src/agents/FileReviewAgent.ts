import Anthropic from '@anthropic-ai/sdk';
import {
  LANGUAGE_LABELS,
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
  'correctness',
];

const CATEGORY_INSTRUCTIONS: Record<Category, string> = {
  security:
    'Injection flaws (SQL, command, path traversal), hardcoded secrets or tokens, ' +
    'broken authentication/authorization, insecure deserialization, unsafe eval, ' +
    'missing input validation, exposed sensitive data in logs or responses, OWASP Top-10 violations.',

  performance:
    'Algorithmic complexity regressions (O(n²) where O(n) is feasible), N+1 query patterns, ' +
    'synchronous blocking in async contexts, unnecessary repeated computation inside loops, ' +
    'missing memoization for expensive pure functions, large payload allocations, ' +
    'inefficient data structure choices.',

  scale:
    'Stateful in-process caches that break horizontal scaling, missing pagination for unbounded data, ' +
    'hard-coded limits that become bottlenecks, synchronous fan-out that should be queued, ' +
    'missing back-pressure or circuit-breaker patterns, query patterns that degrade under high concurrency.',

  reliability:
    'Unhandled promise rejections or uncaught exceptions, missing retry logic or timeouts for ' +
    'external calls, swallowed errors that hide failures, incorrect try/catch/finally usage, ' +
    'race conditions in concurrent code, missing null/undefined guards, resource leaks (open handles, unclosed streams).',

  maintainability:
    'SOLID violations (God classes, broken SRP/OCP/DIP, interface segregation failures), ' +
    'KISS violations (unnecessary abstraction, over-engineering), YAGNI violations ' +
    '(speculative generality, unused extension points), misapplied or missing design patterns, ' +
    'duplicated logic that should be extracted, functions >~40 lines with multiple responsibilities, ' +
    'magic numbers/strings without named constants, misleading variable or function names.',

  correctness:
    'Logic bugs and wrong algorithms, off-by-one errors, incorrect operator precedence, ' +
    'type coercion surprises (loose equality, implicit casting), broken edge-case handling ' +
    '(empty input, null/undefined, zero, negative numbers, boundary values), incorrect async/await ' +
    'or Promise chaining that changes execution order, wrong API usage (misread return values, ' +
    'ignored error returns), missing validations that allow invalid state, incorrect business-rule implementations.',
};

// Static system prompt — shared across all language calls, eligible for prompt caching.
const SYSTEM_PROMPT = `You are a senior engineer performing a pull request code review.

══════════════════════════════════════════════════════════
CRITICAL SCOPE RULES — STRICTLY ENFORCED:
1. You MUST only analyze lines starting with "+" (newly added or changed lines).
2. Lines starting with "-" are REMOVED code — NEVER flag them.
3. Lines starting with " " (space) are CONTEXT — use for understanding ONLY, NEVER flag.
4. You MUST NOT reference, assume, or comment on any code not shown in these diffs.
5. Every finding MUST cite a specific file name and approximate line number from the diff.
══════════════════════════════════════════════════════════

Engineering principles to apply:
- SOLID: Single Responsibility, Open/Closed, Liskov Substitution, Interface Segregation, Dependency Inversion
- KISS: Prefer the simplest correct solution; flag unnecessary complexity
- YAGNI: Flag speculative generality already present in the diff; do not flag absent features
- Design Patterns: Flag misapplied patterns; suggest correct ones where genuinely beneficial

Return a SINGLE JSON object with exactly these six keys.
Each key maps to an array of findings for that category.
Maximum ${MAX_FINDINGS_PER_SEVERITY} findings per severity level across ALL categories combined.
Use EXACTLY this schema — no extra fields:

{
  "security":        [ <finding>, ... ],
  "performance":     [ <finding>, ... ],
  "scale":           [ <finding>, ... ],
  "reliability":     [ <finding>, ... ],
  "maintainability": [ <finding>, ... ],
  "correctness":     [ <finding>, ... ]
}

Each finding:
{
  "severity": "high" | "medium" | "low",
  "title": "Concise finding title (max 80 chars)",
  "file": "exact/path/to/file.ext",
  "line": <integer line number from the diff, or null if uncertain>,
  "explanation": "What the issue is and why it matters",
  "suggestion": "Specific fix or code example"
}

Severity guide:
- high:   Immediate risk — security vuln, data loss, crash, or severe degradation
- medium: Significant issue that should be addressed before merge
- low:    Minor improvement or optional optimization

Return ONLY a valid JSON object. No markdown code fences, no preamble, no explanation outside the JSON.`;

export class FileReviewAgent {
  constructor(private readonly client: Anthropic, private readonly model: string) {}

  async review(
    language: Language,
    files: ChangedFile[],
    signal?: AbortSignal
  ): Promise<ReviewFinding[]> {
    const reviewable = files.filter((f) => f.patch.trim().length > 0);
    console.log(`[FileReviewAgent] ${language}: ${reviewable.length}/${files.length} files have patches`);
    if (reviewable.length === 0) return [];

    try {
      return await this.reviewAllCategories(language, reviewable, signal);
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      if (err instanceof LMAccessError) throw err;
      console.error(`[FileReviewAgent] LM error (${language}):`, (err as Error).message);
      throw new Error(
        `Review failed for ${LANGUAGE_LABELS[language]}. ` +
        'The AI model may be unavailable — check your ANTHROPIC_API_KEY and network connection.'
      );
    }
  }

  private async reviewAllCategories(
    language: Language,
    files: ChangedFile[],
    signal?: AbortSignal
  ): Promise<ReviewFinding[]> {
    const userPrompt = this.buildUserPrompt(language, files);

    try {
      const response = await this.client.messages.create(
        {
          model: this.model,
          max_tokens: 8192,
          system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: userPrompt }],
          temperature: 0.2,
        },
        { signal }
      );

      const rawText = response.content[0]?.type === 'text' ? response.content[0].text : '';
      console.log(`[FileReviewAgent] ${language} raw response (${rawText.length} chars):`, rawText.slice(0, 300));
      return this.parseAllFindings(rawText, language);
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
        /invalid api key/i.test(message) ||
        /authentication/i.test(message) ||
        /permission/i.test(message)
      ) {
        throw new LMAccessError(
          'Model access failed. Ensure ANTHROPIC_API_KEY in your .env is valid and has sufficient permissions.'
        );
      }

      throw err;
    }
  }

  private buildUserPrompt(language: Language, files: ChangedFile[]): string {
    const diffs = files
      .map((f) => {
        const patch =
          f.patch.length > MAX_PATCH_CHARS
            ? f.patch.slice(0, MAX_PATCH_CHARS) + '\n... [diff truncated — token budget limit reached]'
            : f.patch;
        return `### ${f.filename}\n\`\`\`diff\n${patch}\n\`\`\``;
      })
      .join('\n\n');

    const categoryBlock = CATEGORIES.map(
      (cat) => `**${cat.toUpperCase()}**: ${CATEGORY_INSTRUCTIONS[cat]}`
    ).join('\n\n');

    return `You are reviewing as a senior ${LANGUAGE_LABELS[language]} engineer.

Review the following changed files across ALL six categories simultaneously.

Category definitions:
${categoryBlock}

Changed files:
${diffs}

Return the structured JSON object with all six category arrays.
If there are no issues in a category, return an empty array [] for that key.`;
  }

  private parseAllFindings(rawText: string, language: Language): ReviewFinding[] {
    try {
      const cleaned = rawText
        .replace(/```json\s*/gi, '')
        .replace(/```\s*/g, '')
        .trim();

      const parsed: unknown = JSON.parse(cleaned);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [];

      const obj = parsed as Record<string, unknown>;
      const allFindings: ReviewFinding[] = [];

      for (const category of CATEGORIES) {
        const arr = obj[category];
        if (!Array.isArray(arr)) continue;

        const categoryFindings: ReviewFinding[] = arr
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
              typeof f['line'] === 'number' && f['line'] > 0
                ? (f['line'] as number)
                : undefined,
            explanation: String(f['explanation'] ?? ''),
            suggestion: String(f['suggestion'] ?? ''),
            language,
          }));

        allFindings.push(...categoryFindings);
      }

      return this.capBySeverity(allFindings);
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
