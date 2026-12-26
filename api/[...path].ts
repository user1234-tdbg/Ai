import app from '../server.ts';

// Vercel may pass either the full /api/... pathname or the path relative to
// this catch-all function. Normalize it so Express always receives /api/...
// and its existing route definitions continue to work unchanged.
export default function handler(req: any, res: any) {
  const url = typeof req.url === 'string' ? req.url : '/';
  if (url !== '/api' && !url.startsWith('/api/')) {
    req.url = url.startsWith('/') ? `/api${url}` : `/api/${url}`;
  }
  return app(req, res);
}
