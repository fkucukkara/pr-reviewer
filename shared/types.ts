// ─── Core Domain Types ────────────────────────────────────────────────────────

export type Platform = 'github' | 'ado';

export type Language =
  | 'csharp'
  | 'python'
  | 'angular'
  | 'react'
  | 'typescript'
  | 'javascript'
  | 'other';

export const LANGUAGE_LABELS: Record<Language, string> = {
  csharp:     'C# / .NET Core',
  python:     'Python',
  angular:    'Angular (TypeScript)',
  react:      'React (TSX/JSX)',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  other:      'General',
};

export type Severity = 'high' | 'medium' | 'low';

export type Category =
  | 'security'
  | 'performance'
  | 'scale'
  | 'reliability'
  | 'maintainability'
  | 'correctness';

// ─── PR Data ─────────────────────────────────────────────────────────────────

export interface ParsedPRUrl {
  platform: Platform;
  url: string;
  owner?: string;
  repo?: string;
  pullNumber?: number;
  organization?: string;
  project?: string;
  repositoryId?: string;
  pullRequestId?: number;
}

export interface ChangedFile {
  filename: string;
  status: 'added' | 'modified' | 'removed' | 'renamed' | 'copied';
  patch: string;
  additions: number;
  deletions: number;
  language: Language;
}

export interface PRMetadata {
  platform: Platform;
  url: string;
  title: string;
  description: string;
  author: string;
  sourceBranch: string;
  targetBranch: string;
  isDraft: boolean;
  changedFiles: ChangedFile[];
}

// ─── Review Output ────────────────────────────────────────────────────────────

export interface ReviewFinding {
  category: Category;
  severity: Severity;
  title: string;
  file: string;
  line?: number;
  explanation: string;
  suggestion: string;
  language: Language;
}

// ─── Agent Status ─────────────────────────────────────────────────────────────

export interface AgentStatus {
  language: Language;
  label: string;
  status: 'pending' | 'running' | 'complete' | 'error';
  fileCount: number;
  findingCount?: number;
}

// ─── UI State ─────────────────────────────────────────────────────────────────

export type AppView = 'idle' | 'fetching' | 'reviewing' | 'complete' | 'error';
export type SeverityFilter = 'all' | Severity;
export type CategoryFilter = 'all' | Category;

export interface AppState {
  view: AppView;
  prUrl: string;
  agents: AgentStatus[];
  findings: ReviewFinding[];
  markdown: string;
  errorMessage: string;
  severityFilter: SeverityFilter;
  categoryFilter: CategoryFilter;
}

// ─── API Request/Response types ───────────────────────────────────────────────

export interface ReviewRequest {
  url: string;
  githubPat?: string;
  adoPat?: string;
}

// SSE event types streamed from POST /api/review
export type SSEEvent =
  | { type: 'stateChange'; state: AppView }
  | { type: 'agentUpdate'; agent: AgentStatus }
  | { type: 'report'; findings: ReviewFinding[]; markdown: string }
  | { type: 'error'; message: string };

// ─── Auth ─────────────────────────────────────────────────────────────────────

export interface AuthStatus {
  github: boolean;
  githubUser?: string;
}
