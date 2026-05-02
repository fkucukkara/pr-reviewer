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

// ─── GitHub OAuth ─────────────────────────────────────────────────────────────

authRouter.get('/github', (_req: Request, res: Response) => {
  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  if (!clientId) {
    res.status(500).send('GITHUB_CLIENT_ID is not configured. Add it to your .env file.');
    return;
  }
  const callbackBase = process.env.SERVER_ORIGIN ?? `http://localhost:${process.env.PORT ?? 3001}`;
  const params = new URLSearchParams({
    client_id: clientId,
    scope: 'repo read:user',
    redirect_uri: `${callbackBase}/auth/github/callback`,
  });
  res.redirect(`https://github.com/login/oauth/authorize?${params}`);
});

authRouter.get('/github/callback', async (req: Request, res: Response) => {
  const code = req.query['code'] as string | undefined;
  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
  const clientOrigin = process.env.CLIENT_ORIGIN ?? 'http://localhost:5173';

  if (!code || !clientId || !clientSecret) {
    res.redirect(`${clientOrigin}?auth_error=1`);
    return;
  }

  try {
    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'pr-reviewer/1.0',
      },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
    });
    const tokenData = await tokenRes.json() as Record<string, string>;
    const accessToken = tokenData['access_token'];
    if (!accessToken) {
      res.redirect(`${clientOrigin}?auth_error=1`);
      return;
    }

    const userRes = await fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': 'pr-reviewer/1.0' },
    });
    const user = await userRes.json() as Record<string, string>;
    req.session.githubToken = accessToken;
    req.session.githubUser = user['login'] ?? 'github-user';
    res.redirect(clientOrigin);
  } catch (err) {
    console.error('[auth] GitHub OAuth callback error:', err);
    res.redirect(`${clientOrigin}?auth_error=1`);
  }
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
