# KUNCI — Pedasan Kunchung

React 18, Vite, Tailwind CSS, Express, Midtrans Snap Sandbox, and SQLite locally or PostgreSQL when `DATABASE_URL` is configured.

## Run locally

1. Copy `server/.env.example` to `server/.env` if it does not exist. Keep `MIDTRANS_IS_PRODUCTION=false` and enter only your Midtrans Sandbox Client Key and Server Key. Set `FRONTEND_URL` to the customer app URL (default `http://localhost:5180`). Never put the Server Key in frontend code or expose it in logs.
2. Install dependencies with `npm install`.
3. Start the website, payment API, and local-only admin API with `npm run dev:full`.
4. Open the customer portal at `http://localhost:5180/`. Admin login is at `http://localhost:5180/admin/login`; the protected dashboard is at `/admin/dashboard`.
5. To explore the temporary operations workspace without changing stored operational data, open `http://localhost:5180/demo` directly.

The temporary workspace uses illustrative in-memory stock and orders. Its stock, status, and payment controls reset on refresh and never call Midtrans or send email.

The public API, notification webhook, and authenticated admin routes share port 3001. The Vite development proxy sends `/api` requests to that port, so no additional admin port is required. The checked-in Vite configuration uses port 5180 (strict port); it has not been changed to 5173.

## Initial administrator and access control

There is no public registration page. From the `kunci` project directory, create the first SUPER_ADMIN by providing `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` only to the bootstrap process. For an interactive PowerShell setup:

```powershell
$env:BOOTSTRAP_ADMIN_EMAIL = Read-Host "Initial SUPER_ADMIN email"
$securePassword = Read-Host "Initial SUPER_ADMIN password" -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
  $env:BOOTSTRAP_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  npm run admin:bootstrap
} finally {
  Remove-Item Env:BOOTSTRAP_ADMIN_EMAIL, Env:BOOTSTRAP_ADMIN_PASSWORD -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
}
```

The password must be at least 12 characters and no more than 72 UTF-8 bytes. The bootstrap command writes only a bcrypt password hash, creates the user in the configured database, and refuses to create another SUPER_ADMIN while one is already active. Do not commit the bootstrap environment values or place them in frontend code. To create or reset staff accounts later, use **Staff Management** in the SUPER_ADMIN dashboard; the one-time temporary password is shown once, and the staff member must replace it at first login.

Admin sessions use random opaque tokens whose hashes are stored in the configured database, eight-hour expiry, HttpOnly/SameSite=Lax cookies, Secure cookies when `NODE_ENV=production`, CSRF tokens, login rate limiting, and security headers. Configure `FRONTEND_ORIGINS` to the exact trusted origins when deploying. The admin API checks role permissions on the server for every protected route:

- `SUPER_ADMIN`: all admin functions and staff management.
- `ADMIN`: product, inventory, order, sales-report, and audit-log access.
- `INVENTORY_STAFF`: read products and manage stock only.
- `ORDER_STAFF`: read and manage orders only.

Admin routes share the backend port but require authentication and server-checked role permissions. Do not expose the Vite development server directly to the internet. This project does not provide SSO, MFA, centralized identity, or multi-region operation, so further deployment controls and operational review are required before treating it as a production enterprise service.

## Product management

SUPER_ADMIN and ADMIN users can manage products in **Produk**. Creating a product also creates its first flavor/package-size variant; additional variants can be added from the same page. Product names are unique, and a product cannot contain the same flavor and package size twice. Products and variants are deactivated rather than deleted, preserving inventory and order history. Active catalog data is served from the configured database to both the admin dashboard and customer catalog.

## Sandbox checkout and webhook

The backend calculates transaction totals using the current database variant prices and reserves stock before requesting a Snap token. Midtrans credentials and production mode are not changed by this feature.

For Snap's **Kembali ke merchant** action, set the Sandbox Dashboard's **Settings → Snap Preference → System Settings → Finish Redirect URL** to the same URL as `FRONTEND_URL`. New Snap transactions also include this finish URL. Existing Snap tokens keep their original redirect configuration.

For local webhook testing, expose port 3001 only through a trusted HTTPS tunnel and configure the Sandbox Payment Notification URL as `https://<tunnel-host>/api/payments/notification`. Port 3001 also serves the protected admin API, so keep admin authentication enabled and do not expose the Vite development server. The backend verifies Midtrans's notification signature and checks the order ID and amount before applying the signed transaction status. Browser callbacks are only used to refresh the displayed status; a locally running backend must be reachable over HTTPS for Midtrans to deliver notifications.

Pending orders retain their stock reservation. Verified denied, cancelled, or expired payments release the reservation once. A Midtrans payment success does not depend on email delivery; a failed email is logged separately and does not undo the payment.

## Customer payment email notifications

The backend sends a payment confirmation only after Midtrans Sandbox reports a paid status that the backend verifies. Checkout creation and browser callbacks do not send email. The message includes the order number/date, item quantities and subtotals, total, payment status, and fulfillment status. It is explicitly identified as a Sandbox notification and is not proof of a production payment. An email failure does not change the payment or order status.

Email uses Gmail SMTP (port 465, TLS) with a Gmail App Password. No Gmail API, Google Cloud project, OAuth flow, or paid email provider is used.

1. In Google Account security settings, enable **2-Step Verification** for the Gmail account.
2. From the same account's **App Passwords** page, create an app password. This option is only available to eligible accounts after 2-Step Verification is enabled. Do not share or commit the generated password.
3. Add the values to the ignored `server/.env` file:

   ```dotenv
   GMAIL_USER=your-account@gmail.com
   GMAIL_APP_PASSWORD=your-16-character-app-password
   ```

   Spaces in a pasted App Password are removed by the backend. The checked-in `server/.env.example` contains blank placeholders only.
4. Restart the backend so it loads the new variables. From the project directory, `npm run dev:full` starts the frontend and backend together; `npm run server` starts only the backend.
5. To verify the SMTP connection and send a test email to `GMAIL_USER`, run:

   ```powershell
   npm run email:test
   ```

   This command sends a real test message to the configured Gmail account. Automated tests use a fake SMTP transport and never send email.
6. Admins can view a payment notification's status and safe error summary in the order detail. The `email_logs` table records `PENDING`, `SENT`, or `FAILED`, the recipient, message ID, attempts, and timestamps.
7. To retry a failed payment notification, run this from the project directory:

   ```powershell
   npm run email:retry -- KUNCI-ORDER-NUMBER
   ```

   Retry accepts only an existing paid online order with a `FAILED` notification. It uses the order's stored email address; it cannot change the recipient or send arbitrary messages. A `SENT` or in-flight `PENDING` notification is not sent again. If a process stops while SMTP delivery is in flight, inspect the log before taking action; SMTP does not provide an exactly-once delivery guarantee if a server accepts a message but its acknowledgement is lost.

## Inventory and partner orders

The local dashboard provides:

- Product variants, availability, editable price/minimum stock, and per-variant stock counts.
- A central stock list showing each product, variant, current balance, minimum, and status; search by product/variant and filter by either.
- One-time opening stock, stock-in, stock-out, and absolute stock adjustment with actor, timestamp, reason, previous/new balance, and quantity recorded for each manual movement.
- Inventory history can be filtered by variant. Stock-out above the available balance is rejected, and an opening balance cannot be recorded twice or after another movement.
- Dashboard restock warnings list every variant at or below its minimum (including zero stock), show the current and minimum quantities, and clear when stock rises above the threshold.
- The dashboard stock summary separately counts safe, low, and out-of-stock variants; low stock excludes zero-stock variants so the three statuses remain distinct.
- Dashboard totals and stock status: Aman when stock is above minimum, Menipis when stock is above zero and at or below minimum, and Habis at zero.
- Partner directory with unique codes, editable contact details, search, and ACTIVE/INACTIVE status. Inactive partners cannot be selected for new orders; existing orders remain available.
- Multi-item partner order entry requires an active directory partner. The server calculates totals and reserves stock atomically once; order items keep immutable unit-price snapshots.
- Fulfillment status transitions: Baru → Diproses → Siap Dikirim → Selesai. Cancellation is allowed before Siap Dikirim; reserved stock is restored once, while payment status remains unchanged. Refunds are not automatic.
- Order details, status timestamps/history, search by order number or partner name, and status/date filters that can be combined.

The three current 250-gram variants are seeded with opening stock 0 and minimum stock 5. Existing SQLite rows are not reset when the server restarts.

## Hosted deployment: Vercel, Render, and Neon

The frontend is a Vercel Vite deployment. The Express API runs as a Render Node service and stores shared data in Neon PostgreSQL. Vercel's `/api/*` function proxies requests to Render so admin cookies remain same-origin. A Render free web service can sleep while idle, so the first request after inactivity may be slow.

1. Create a Neon PostgreSQL database. Before starting the Render service, import the existing local database from the project directory:

   ```powershell
   $env:DATABASE_URL = Read-Host "Neon PostgreSQL connection string"
   try {
     npm run db:migrate:postgres -- --source server/data/kunci.sqlite
     if ($LASTEXITCODE -ne 0) { throw "Database migration failed." }
   } finally {
     Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
   }
   ```

   The importer makes a consistent SQLite snapshot, preserves IDs and history, refuses a non-empty PostgreSQL target by default, and verifies row counts. Do not use the paired `--replace-target --confirm-replace-target` flags unless you intentionally want to delete existing target rows. The local SQLite database is not modified.

2. Deploy the frontend on Vercel with the repository root as the project root and note its site origin.
3. Deploy the repository's `render.yaml` blueprint. Set `DATABASE_URL` to the same Neon connection string, `FRONTEND_URL` to the Vercel site origin, and `FRONTEND_ORIGINS` to the exact trusted Vercel origin(s). Add the Midtrans Sandbox keys and optional Gmail SMTP credentials directly in Render's environment settings.
4. Set Vercel's `BACKEND_URL` to the Render service's HTTPS origin (for example, `https://kunci-api.onrender.com`, with no path), then redeploy. Configure Midtrans Sandbox's Payment Notification URL to the Render service's direct URL ending in `/api/payments/notification`. `FRONTEND_URL` should remain the Vercel origin so checkout returns to the hosted site.

Never put database, Midtrans Server Key, Gmail App Password, or admin bootstrap credentials in frontend variables, source control, or chat. Production Midtrans payments are intentionally disabled; this deployment accepts Sandbox credentials only.

## Data storage and limitations

The initial product catalog metadata is seeded from `shared/products.js`; product and variant definitions, partner directory, editable prices, stocks, stock movements, online payment orders, partner orders, order items, status history, email notification logs, admin users, sessions, login rate-limit counters, and audit logs are stored in SQLite by default or PostgreSQL when `DATABASE_URL` is set. Production startup requires `DATABASE_URL` to prevent data loss on an ephemeral host. SQLite migrations `server/migrations/001_admin_auth.sql` through `server/migrations/006_email_logs.sql` add their tables and indexes; the PostgreSQL schema is in `server/migrations/postgres/001_initial.sql`. Existing partner orders are linked to a generated legacy directory entry by partner name and phone when possible; unmatched orders remain readable with their original details and number. Existing inventory history is retained; older movements have no actor attribution and are shown as not recorded. Products, variants, and partners are never hard-deleted by the admin interface. The local SQLite database and PostgreSQL connection strings are not committed to Git. Configure backups and review the selected providers' free-tier limits before handling real orders.

Audit events include login successes/failures, logout, product/price changes, stock changes, order creation/status changes, and staff account changes. Passwords, session tokens, and temporary passwords are not written to audit logs.

Production payments remain disabled.

## Tests and build

```powershell
npm test
npm run build
```

Tests use a temporary in-memory SQLite database and mocked Midtrans responses; they do not charge real money or send email.
