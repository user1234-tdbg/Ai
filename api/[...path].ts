import app from '../server.ts';

// Vercel routes every /api/* request through the existing Express API.
// Keep the handlers in server.ts as the single source of truth.
export default app;
