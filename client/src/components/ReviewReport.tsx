import { useState, useMemo, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Copy, Check, RotateCcw, FileCode } from 'lucide-react';
import { type ReviewFinding, type Category, type Severity, type SeverityFilter, type CategoryFilter } from '../types';
import SeverityBadge from './SeverityBadge';

interface Props {
  findings: ReviewFinding[];
  markdown: string;
  severityFilter: SeverityFilter;
  categoryFilter: CategoryFilter;
  onSeverityFilter: (f: SeverityFilter) => void;
  onCategoryFilter: (f: CategoryFilter) => void;
  onNewReview: () => void;
}

const SEVERITIES: SeverityFilter[] = ['all', 'high', 'medium', 'low'];
const CATEGORIES: CategoryFilter[] = ['all', 'security', 'performance', 'scale', 'reliability', 'maintainability', 'correctness'];

const CATEGORY_LABELS: Record<CategoryFilter, string> = {
  all: 'All',
  security: 'Security',
  performance: 'Performance',
  scale: 'Scale',
  reliability: 'Reliability',
  maintainability: 'Maintainability',
  correctness: 'Correctness',
};

const SEVERITY_EMOJIS: Record<SeverityFilter, string> = {
  all: '',
  high: '🔴',
  medium: '🟡',
  low: '🟢',
};

type ViewMode = 'report' | 'findings';

export default function ReviewReport({
  findings,
  markdown,
  severityFilter,
  categoryFilter,
  onSeverityFilter,
  onCategoryFilter,
  onNewReview,
}: Props) {
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('report');

  const handleCopy = useCallback(async () => {
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [markdown]);

  const filtered = useMemo(() => {
    return findings.filter((f) => {
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
      return true;
    });
  }, [findings, severityFilter, categoryFilter]);

  const counts: Record<Severity, number> = useMemo(
    () => ({
      high: findings.filter((f) => f.severity === 'high').length,
      medium: findings.filter((f) => f.severity === 'medium').length,
      low: findings.filter((f) => f.severity === 'low').length,
    }),
    [findings]
  );

  return (
    <div className="flex flex-col gap-2 h-full">
      {/* Toolbar */}
      <div className="flex items-center gap-2" style={{ flexShrink: 0 }}>
        <button
          className="btn-secondary"
          style={{ padding: '3px 8px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px' }}
          onClick={onNewReview}
        >
          <RotateCcw size={12} />
          New Review
        </button>
        <div style={{ flex: 1 }} />
        {/* View toggle */}
        <div className="flex" style={{ background: 'var(--vscode-textBlockQuote-background, rgba(255,255,255,0.05))', borderRadius: '4px', overflow: 'hidden', border: '1px solid var(--vscode-panel-border, rgba(255,255,255,0.08))' }}>
          {(['report', 'findings'] as ViewMode[]).map((mode) => (
            <button
              key={mode}
              onClick={() => setViewMode(mode)}
              style={{
                padding: '3px 8px',
                fontSize: '11px',
                background: viewMode === mode ? 'var(--vscode-button-background, #0e639c)' : 'transparent',
                color: viewMode === mode ? 'var(--vscode-button-foreground, #fff)' : 'var(--vscode-foreground)',
                border: 'none',
                cursor: 'pointer',
                fontFamily: 'inherit',
                textTransform: 'capitalize',
              }}
            >
              {mode}
            </button>
          ))}
        </div>
        <button
          className="btn-secondary"
          style={{ padding: '3px 8px', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px' }}
          onClick={handleCopy}
          title="Copy Markdown report"
        >
          {copied ? <Check size={12} style={{ color: 'var(--color-low, #3fb950)' }} /> : <Copy size={12} />}
          {copied ? 'Copied!' : 'Copy MD'}
        </button>
      </div>

      {/* Summary badges */}
      <div className="flex items-center gap-2" style={{ flexShrink: 0 }}>
        {(['high', 'medium', 'low'] as Severity[]).map((s) => (
          <div key={s} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px' }}>
            <SeverityBadge severity={s} showEmoji />
            <span style={{ color: 'var(--vscode-descriptionForeground)' }}>{counts[s]}</span>
          </div>
        ))}
        <span style={{ fontSize: '11px', color: 'var(--vscode-descriptionForeground)', marginLeft: 'auto' }}>
          {findings.length} total
        </span>
      </div>

      {/* Filters (only shown in findings view) */}
      {viewMode === 'findings' && (
        <div className="flex flex-col gap-1" style={{ flexShrink: 0 }}>
          {/* Severity filter */}
          <div className="flex flex-wrap gap-1">
            {SEVERITIES.map((s) => (
              <FilterChip
                key={s}
                label={s === 'all' ? 'All Severities' : `${SEVERITY_EMOJIS[s]} ${s.charAt(0).toUpperCase() + s.slice(1)}`}
                active={severityFilter === s}
                onClick={() => onSeverityFilter(s)}
              />
            ))}
          </div>
          {/* Category filter */}
          <div className="flex flex-wrap gap-1">
            {CATEGORIES.map((c) => (
              <FilterChip
                key={c}
                label={CATEGORY_LABELS[c]}
                active={categoryFilter === c}
                onClick={() => onCategoryFilter(c)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Content */}
      <div className="flex-1 overflow-auto min-h-0">
        {viewMode === 'report' ? (
          <div className="report-content" style={{ fontSize: '12px', lineHeight: 1.6 }}>
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {markdown}
            </ReactMarkdown>
          </div>
        ) : (
          <FindingsList findings={filtered} />
        )}
      </div>
    </div>
  );
}

// ─── Filter Chip ──────────────────────────────────────────────────────────────

function FilterChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        fontSize: '10px',
        padding: '2px 8px',
        borderRadius: '20px',
        background: active
          ? 'var(--vscode-button-background, #0e639c)'
          : 'var(--vscode-textBlockQuote-background, rgba(255,255,255,0.06))',
        color: active
          ? 'var(--vscode-button-foreground, #fff)'
          : 'var(--vscode-foreground)',
        border: `1px solid ${active ? 'transparent' : 'var(--vscode-panel-border, rgba(255,255,255,0.08))'}`,
        cursor: 'pointer',
        fontFamily: 'inherit',
        fontWeight: active ? 600 : 400,
        transition: 'all 0.1s',
      }}
    >
      {label}
    </button>
  );
}

// ─── Findings List ────────────────────────────────────────────────────────────

function FindingsList({ findings }: { findings: ReviewFinding[] }) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const toggle = (idx: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      return next;
    });
  };

  if (findings.length === 0) {
    return (
      <div
        style={{
          textAlign: 'center',
          padding: '32px 16px',
          color: 'var(--vscode-descriptionForeground)',
          fontSize: '12px',
        }}
      >
        <p>✅ No findings match the current filters.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      {findings.map((f, idx) => (
        <div
          key={idx}
          style={{
            background: 'var(--vscode-textBlockQuote-background, rgba(255,255,255,0.03))',
            border: '1px solid var(--vscode-panel-border, rgba(255,255,255,0.08))',
            borderRadius: '6px',
            overflow: 'hidden',
          }}
        >
          {/* Row header */}
          <button
            onClick={() => toggle(idx)}
            style={{
              width: '100%',
              padding: '8px 10px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              textAlign: 'left',
              color: 'var(--vscode-foreground)',
              fontFamily: 'inherit',
              fontSize: '12px',
            }}
          >
            <SeverityBadge severity={f.severity} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, marginBottom: '2px' }}>{f.title}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '3px', fontSize: '11px', color: 'var(--vscode-descriptionForeground)' }}>
                  <FileCode size={10} />
                  {f.file}{f.line ? `:${f.line}` : ''}
                </span>
                <CategoryBadge category={f.category} />
              </div>
            </div>
            <span style={{ color: 'var(--vscode-descriptionForeground)', fontSize: '10px', flexShrink: 0 }}>
              {expanded.has(idx) ? '▲' : '▼'}
            </span>
          </button>

          {/* Expanded detail */}
          {expanded.has(idx) && (
            <div
              style={{
                padding: '0 10px 10px',
                borderTop: '1px solid var(--vscode-panel-border, rgba(255,255,255,0.06))',
                fontSize: '12px',
              }}
            >
              <div style={{ marginTop: '8px', lineHeight: 1.6 }}>
                <p style={{ color: 'var(--vscode-descriptionForeground)', fontSize: '11px', fontWeight: 600, marginBottom: '3px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Issue</p>
                <p>{f.explanation}</p>
              </div>
              <div style={{ marginTop: '10px', lineHeight: 1.6 }}>
                <p style={{ color: 'var(--vscode-descriptionForeground)', fontSize: '11px', fontWeight: 600, marginBottom: '3px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Suggestion</p>
                <p style={{ color: 'var(--vscode-textLink-foreground, #3794ff)' }}>{f.suggestion}</p>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ─── Category Badge ───────────────────────────────────────────────────────────

const CATEGORY_COLORS: Record<Category, string> = {
  security: '#f85149',
  performance: '#e3b341',
  scale: '#8b949e',
  reliability: '#58a6ff',
  maintainability: '#bc8cff',
  correctness: '#3fb950',
};

function CategoryBadge({ category }: { category: Category }) {
  return (
    <span
      style={{
        fontSize: '10px',
        padding: '1px 6px',
        borderRadius: '20px',
        background: `${CATEGORY_COLORS[category]}1a`,
        color: CATEGORY_COLORS[category],
        fontWeight: 500,
        textTransform: 'capitalize',
      }}
    >
      {category}
    </span>
  );
}
