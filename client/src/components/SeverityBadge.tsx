import { type Severity } from '../types';

const SEVERITY_CONFIG = {
  high: { label: 'High', color: 'var(--color-high, #f85149)', bg: 'rgba(248,81,73,0.12)' },
  medium: { label: 'Medium', color: 'var(--color-medium, #e3b341)', bg: 'rgba(227,179,65,0.12)' },
  low: { label: 'Low', color: 'var(--color-low, #3fb950)', bg: 'rgba(63,185,80,0.12)' },
};

const SEVERITY_EMOJI: Record<Severity, string> = {
  high: '🔴',
  medium: '🟡',
  low: '🟢',
};

interface Props {
  severity: Severity;
  showEmoji?: boolean;
}

export default function SeverityBadge({ severity, showEmoji = false }: Props) {
  const config = SEVERITY_CONFIG[severity];

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '3px',
        fontSize: '10px',
        fontWeight: 600,
        padding: '2px 7px',
        borderRadius: '20px',
        background: config.bg,
        color: config.color,
        letterSpacing: '0.03em',
        textTransform: 'uppercase',
        flexShrink: 0,
      }}
    >
      {showEmoji && SEVERITY_EMOJI[severity]}
      {config.label}
    </span>
  );
}
