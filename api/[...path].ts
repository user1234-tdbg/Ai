import app from '../server/apiApp.ts';

// Single catch-all Vercel Function for the existing Express API.
// The Express app already defines the /api/* endpoints used by the client.
export const config = {
  maxDuration: 60,
};

export default app;
