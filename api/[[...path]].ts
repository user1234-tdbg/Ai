/**
 * Vercel serverless entry point for the TDBG AI API.
 *
 * The Express application contains the actual /api/* routes in
 * server/apiApp.ts. This optional catch-all function makes those routes
 * available on Vercel instead of relying on the long-running server.ts
 * process (which Vercel does not start for a static Vite deployment).
 */
import app from '../server/apiApp.ts';

export default app;
