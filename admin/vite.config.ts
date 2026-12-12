import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In dev the admin runs on :5173 and forwards API calls to Nest on :3000.
// In production Nest serves the built files itself, so there is one origin and no CORS.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': process.env.API_URL ?? 'http://localhost:3000' } },
});
