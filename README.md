# Alcovia: Zero-Touch Student Onboarding Engine

NestJS + MongoDB API, React admin, all providers mocked.

**Live demo:** https://alcovia-engine.onrender.com · **Video (40 s):** https://drive.google.com/file/d/1-QQELGkUYzSLHwSNkQMfNLjJG5rhx_kq/view

**Run** (Node 20+, Docker for MongoDB)
```bash
docker compose up --build        # app + Mongo on http://localhost:3000
# or for development:
docker compose up -d mongo && npm install && npm run dev   # admin on http://localhost:5173
npm test                         # 42 tests, in-memory MongoDB
```
Admin token: `dev-admin-token`. Hosting: set `NODE_ENV=production` plus `MONGO_URI`, `PUBLIC_BASE_URL`, `ADMIN_TOKEN`, `LINK_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (see `.env.example`).

**Try it**
1. *Add student*: send a payment webhook (delivered 3x in parallel, one onboarding starts) or grant a trial.
2. Use the demo bar to move engine time (+4 h, next event) and watch reminders, quiet hours and escalation in the **Outbox**.
3. Open the parent form from the student page, then log in at `/app` with the student's phone and OTP `123456`.
4. Test data: phones ending `0000` invalid, `1111` no WhatsApp (falls back to SMS), `2222` rate-limited twice; emails containing `bounce` bounce. Toggle provider outages in the demo bar.

**Assumptions**: quiet hours 8 AM to 8 PM IST apply to every automatic message (the first link too); a manual resend is sent immediately. Reminders every 4 h, up to 6, CRO asked to call at reminder 3, escalation and stop after 6 (all configurable). "Installed" means first login in the app. Payment notes carry student/parent details (set on the Razorpay order).
