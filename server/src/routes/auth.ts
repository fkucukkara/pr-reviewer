import { Router, Request, Response } from 'express';
import type { AuthStatus } from '../../../shared/types';

declare module 'express-session' {
  interface SessionData {
    githubToken?: string;
    githubUser?: string;
    adoPat?: string;
  }
}

export const authRouter = Router();

// ─── GitHub PAT ───────────────────────────────────────────────────────────────

authRouter.post('/github-pat', async (req: Request, res: Response) => {
  const pat = (req.body as Record<string, unknown>)['pat'];
  if (typeof pat !== 'string' || !pat.trim()) {
    res.status(400).json({ error: 'PAT must be a non-empty string.' });
    return;
  }

  // Validate the PAT and fetch the username
  try {
    const userRes = await fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${pat.trim()}`, 'User-Agent': 'pr-reviewer/1.0' },
    });
    if (!userRes.ok) {
      res.status(401).json({ error: 'Invalid GitHub PAT. Make sure it has the "repo" and "read:user" scopes.' });
      return;
    }
    const user = await userRes.json() as Record<string, string>;
    req.session.githubToken = pat.trim();
    req.session.githubUser = user['login'] ?? 'github-user';
    res.json({ success: true, user: req.session.githubUser });
  } catch (err) {
    console.error('[auth] GitHub PAT validation error:', err);
    res.status(500).json({ error: 'Failed to validate GitHub PAT.' });
  }
});

authRouter.delete('/github-pat', (req: Request, res: Response) => {
  delete req.session.githubToken;
  delete req.session.githubUser;
  res.json({ success: true });
});

// ─── ADO PAT ─────────────────────────────────────────────────────────────────

authRouter.post('/ado-pat', (req: Request, res: Response) => {
  const pat = (req.body as Record<string, unknown>)['pat'];
  if (typeof pat !== 'string' || !pat.trim()) {
    res.status(400).json({ error: 'PAT must be a non-empty string.' });
    return;
  }
  req.session.adoPat = pat.trim();
  res.json({ success: true });
});

authRouter.delete('/ado-pat', (req: Request, res: Response) => {
  delete req.session.adoPat;
  res.json({ success: true });
});

// ─── Status ───────────────────────────────────────────────────────────────────

authRouter.get('/status', (req: Request, res: Response) => {
  const status: AuthStatus = {
    github: Boolean(req.session.githubToken),
    githubUser: req.session.githubUser,
  };
  res.json(status);
});

// ─── Logout ───────────────────────────────────────────────────────────────────

authRouter.post('/logout', (req: Request, res: Response) => {
  req.session.destroy(() => {
    res.json({ success: true });
  });
});
