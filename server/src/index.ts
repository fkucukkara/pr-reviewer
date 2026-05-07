import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import session from 'express-session';
import rateLimit from 'express-rate-limit';
import { authRouter } from './routes/auth';
import { reviewRouter } from './routes/review';

// tsconfig rootDir is '..' so compiled output lands at server/dist/server/src/index.js.
// In dev (ts-node-dev) __dirname = server/src — only 1 level up to reach server/.
// In prod (compiled)   __dirname = server/dist/server/src — 3 levels up to reach server/.
const isCompiled = path.normalize(__dirname).split(path.sep).includes('dist');
const serverDir  = isCompiled
  ? path.resolve(__dirname, '../../..')
  : path.resolve(__dirname, '..');
const repoRoot = path.resolve(serverDir, '..');

for (const envPath of [
  path.join(repoRoot, '.env'),
  path.join(repoRoot, '.env.local'),
  path.join(serverDir, '.env'),
  path.join(serverDir, '.env.local'),
]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, override: false });
  }
}

// ─── Startup Validation ───────────────────────────────────────────────────────

const apiKey = process.env.ANTHROPIC_API_KEY?.trim() ?? '';
if (!apiKey) {
  console.error('[server] FATAL: ANTHROPIC_API_KEY is not set. All review requests will fail.');
  console.error('[server] Add ANTHROPIC_API_KEY=sk-ant-... to your .env file and restart.');
}

const sessionSecret = process.env.SESSION_SECRET ?? '';
if (!sessionSecret || sessionSecret === 'change-me-in-production') {
  console.warn('[server] WARNING: SESSION_SECRET is using the default insecure value.');
  console.warn('[server] Set a strong random SESSION_SECRET in production:');
  console.warn('[server]   node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
}

// ─── Rate Limiters ────────────────────────────────────────────────────────────

const reviewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many review requests. Please wait a minute and try again.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication requests. Please wait and try again.' },
});

// ─── App ──────────────────────────────────────────────────────────────────────

const app = express();
const PORT = parseInt(process.env.PORT ?? '3001', 10);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN ?? 'http://localhost:5173';

// ─── Middleware ────────────────────────────────────────────────────────────────

app.use(cors({
  origin: CLIENT_ORIGIN,
  credentials: true,
}));

app.use(express.json());

app.use(session({
  secret: process.env.SESSION_SECRET ?? 'change-me-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
  },
}));

// ─── Routes ───────────────────────────────────────────────────────────────────

app.use('/auth', authLimiter, authRouter);
app.use('/api/review', reviewLimiter, reviewRouter);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// ─── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`[server] Running at http://localhost:${PORT}`);
  console.log(`[server] Accepting requests from ${CLIENT_ORIGIN}`);
});

export default app;
