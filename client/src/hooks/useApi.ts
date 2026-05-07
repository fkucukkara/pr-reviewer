import type { ReviewFinding, AgentStatus, AuthStatus, SSEEvent } from '../types';

const BASE = '';

// ─── Auth ─────────────────────────────────────────────────────────────────────

export function loginWithGitHub(): void {
  window.location.href = `${BASE}/auth/github`;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch(`${BASE}/auth/status`, { credentials: 'include' });
  if (!res.ok) throw new Error('Failed to fetch auth status.');
  return res.json() as Promise<AuthStatus>;
}

export async function setAdoPat(pat: string): Promise<void> {
  const res = await fetch(`${BASE}/auth/ado-pat`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pat }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? 'Failed to save ADO PAT.');
  }
}

export async function clearAdoPat(): Promise<void> {
  await fetch(`${BASE}/auth/ado-pat`, { method: 'DELETE', credentials: 'include' });
}

export async function logout(): Promise<void> {
  await fetch(`${BASE}/auth/logout`, { method: 'POST', credentials: 'include' });
}

// ─── PR Review (SSE) ──────────────────────────────────────────────────────────

export interface ReviewCallbacks {
  onStateChange: (state: 'fetching' | 'reviewing') => void;
  onAgentUpdate: (agent: AgentStatus) => void;
  onReport: (findings: ReviewFinding[], markdown: string) => void;
  onError: (message: string) => void;
}

export function startReview(
  url: string,
  adoPat: string | undefined,
  callbacks: ReviewCallbacks
): () => void {
  const controller = new AbortController();

  const run = async () => {
    let response: Response;
    try {
      response = await fetch(`${BASE}/api/review`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, adoPat }),
        signal: controller.signal,
      });
    } catch (err) {
      // AbortError is expected when the user cancels — don't surface it as an error.
      if ((err as Error).name !== 'AbortError') {
        callbacks.onError((err as Error).message);
      }
      return;
    }

    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!controller.signal.aborted) {
        callbacks.onError(body.error ?? `Request failed: ${response.status}`);
      }
      return;
    }

    const reader = response.body?.getReader();
    if (!reader) { callbacks.onError('No response stream.'); return; }

    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      let done: boolean;
      let value: Uint8Array | undefined;
      try {
        ({ done, value } = await reader.read());
      } catch (err) {
        // AbortError is expected when the user cancels — don't surface it as an error.
        if ((err as Error).name !== 'AbortError') {
          callbacks.onError((err as Error).message ?? 'Stream read error.');
        }
        break;
      }
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        try {
          const event = JSON.parse(line.slice(6)) as SSEEvent;
          switch (event.type) {
            case 'stateChange':
              if (event.state === 'fetching' || event.state === 'reviewing') {
                callbacks.onStateChange(event.state);
              }
              break;
            case 'agentUpdate':
              callbacks.onAgentUpdate(event.agent);
              break;
            case 'report':
              callbacks.onReport(event.findings, event.markdown);
              break;
            case 'error':
              callbacks.onError(event.message);
              break;
          }
        } catch {
          // Ignore malformed SSE frames
        }
      }
    }
  };

  run();

  return () => controller.abort();
}
