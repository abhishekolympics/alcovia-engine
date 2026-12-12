/**
 * Runtime environment. Read lazily so tests can set process.env before the app boots.
 * In production every secret must be set explicitly (assertProductionEnv).
 */
const read = (key: string, fallback: string) => process.env[key] ?? fallback;

export const env = {
  get nodeEnv() { return read('NODE_ENV', 'development'); },
  get port() { return Number(read('PORT', '3000')); },
  get mongoUri() { return read('MONGO_URI', 'mongodb://localhost:27017/alcovia'); },
  /** Base URL used to build links inside messages (onboarding form, APK redirect). */
  get publicBaseUrl() { return read('PUBLIC_BASE_URL', 'http://localhost:3000').replace(/\/$/, ''); },
  get adminToken() { return read('ADMIN_TOKEN', 'dev-admin-token'); },
  /** HMAC key for onboarding/APK link tokens and app sessions. */
  get linkSecret() { return read('LINK_SECRET', 'dev-link-secret-change-me'); },
  get razorpayWebhookSecret() { return read('RAZORPAY_WEBHOOK_SECRET', 'dev-razorpay-secret'); },
  /** Enables the fast-forward clock, payment simulator and data reset. Never on in real production. */
  get demoMode() { return read('DEMO_MODE', 'true') === 'true'; },
  get workerEnabled() { return read('WORKER_ENABLED', 'true') === 'true'; },
  get workerIntervalMs() { return Number(read('WORKER_INTERVAL_MS', '2000')); },
  get mockOtp() { return read('MOCK_OTP', '123456'); },
  /** Set when running behind a reverse proxy, so rate limits see the client's IP. */
  get trustProxy() { return read('TRUST_PROXY', 'false') === 'true'; },
  get adminDistPath() { return process.env.ADMIN_DIST; },
  /** Optional LLM for free-text answers. Both must be set, otherwise the keyword extractor is used. */
  get llmApiKey() { return process.env.LLM_API_KEY; },
  get llmModel() { return process.env.LLM_MODEL; },
};

export function assertProductionEnv() {
  if (env.nodeEnv !== 'production') return;
  const missing = ['ADMIN_TOKEN', 'LINK_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'MONGO_URI', 'PUBLIC_BASE_URL']
    .filter((k) => !process.env[k]);
  if (missing.length) throw new Error(`Missing required env in production: ${missing.join(', ')}`);
}
