import { createTdbgServer } from '../server.ts';

// One Node.js HTTP server handles the existing Express REST API and /api/live WebSocket.
export const config = {
  maxDuration: 300,
};

const server = await createTdbgServer({ serveFrontend: false });

export default server;
