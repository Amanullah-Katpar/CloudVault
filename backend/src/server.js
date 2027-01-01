import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { files } from './files.js';
import { folders } from './folders.js';
import { share } from './share.js';

const verifier = CognitoJwtVerifier.create({
  userPoolId: process.env.USER_POOL_ID,
  clientId: process.env.CLIENT_ID,
  tokenUse: 'access',
});

async function auth(req, res, next) {
  try {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    req.userId = (await verifier.verify(token)).sub;
  } catch {
    return res.status(401).json({ error: 'Please sign in again.' });
  }
  next();
}

const allowedOrigins = (process.env.ALLOWED_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const app = express();
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error('CORS blocked'));
  },
}));
app.use(rateLimit({ windowMs: 60_000, limit: 120 }));
app.use(express.json({ limit: '10kb' }));
app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/share', share);
app.use('/api/files', auth, files);
app.use('/api/folders', auth, folders);

app.use((err, req, res, next) => {
  if (err.name === 'ZodError') return res.status(400).json({ error: 'Invalid request.' });
  console.error(err.name, err.message);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong.' });
});

if (!process.env.AWS_LAMBDA_FUNCTION_NAME) {
  app.listen(process.env.PORT || 4000, () => console.log('API running'));
}
