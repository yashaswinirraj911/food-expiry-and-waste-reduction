# Cloud Deployment Guide — FreshGuard AI (Smart Food Expiry & Waste Minimization System)

## Architecture Overview

1. **PWA Frontend** (`index.html`, `css/`, `js/`, `manifest.json`, `service-worker.js`, `icons/`):
   - Runs in any laptop or Android Chrome browser over **HTTPS**.
   - Installable on Android home screen & desktop.
   - Uses rear camera (`facingMode: environment`) + `BarcodeDetector` / ZXing + Tesseract OCR + Open Food Facts API v2.
2. **Node.js Backend REST API** (`server.js`, `backend/dbAdapter.js`):
   - Exposes `/api/health`, `/api/inventory`, `/api/products`, `/api/products/:id`, `/api/products/:id/consume`, `/api/settings`.
   - Keeps all database credentials strictly in server environment variables (`process.env`).
3. **Cloud Database (Supabase PostgreSQL)** (`supabase/schema.sql`):
   - Stores `products`, `consumption_events`, and `app_settings` so laptops and Android phones stay synchronized across any network.

---

## Step 1: Set Up Supabase Cloud Database

1. Sign in at [https://supabase.com](https://supabase.com) and create a new free project.
2. Open **SQL Editor** in your Supabase project, paste the contents of `supabase/schema.sql`, and click **Run**.
3. Open **Project Settings → API** and copy:
   - **Project URL** (`SUPABASE_URL`)
   - **`service_role` secret key** (`SUPABASE_SERVICE_ROLE_KEY`) — *never put this in frontend JS*.

---

## Step 2: Deploy Public HTTPS App + Backend on Render (Recommended Single-Host Setup)

1. Push this project folder to a GitHub repository (`.gitignore` automatically excludes `.env`, `certs/`, and `data/`).
2. Sign in at [https://render.com](https://render.com) → **New + → Web Service** (or **Blueprint** using `render.yaml`).
3. Connect your GitHub repository:
   - **Runtime:** `Node`
   - **Build Command:** *(leave empty — zero external npm dependencies required)*
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
4. Under **Environment Variables**, add:
   - `SUPABASE_URL` = your Supabase Project URL
   - `SUPABASE_SERVICE_ROLE_KEY` = your Supabase `service_role` key
   - `ALLOWED_ORIGIN` = `*` (or your frontend domain)
5. Click **Deploy Web Service**. Render provisions a public **`https://your-app.onrender.com`** URL automatically.

---

## Optional Step 3: Split Frontend on Vercel + Backend on Render

If you prefer hosting the static PWA on **Vercel** (`vercel.json` included) while keeping the Node API on **Render**:
1. Set `API_BASE_URL` in `js/config.js` to your Render HTTPS URL (e.g., `'https://your-app.onrender.com'`).
2. On Render, set `ALLOWED_ORIGIN` to your Vercel URL (e.g., `'https://your-app.vercel.app'`).
3. Deploy the project folder to Vercel (`vercel --prod` or via Vercel GitHub import).

---

## Step 4: Test & Install on Android Phone (Any Network)

1. Open your public **`https://...`** URL in **Chrome on Android** (over mobile data or any Wi-Fi).
2. Tap **Install App** (or Chrome **⋮ → Install app**).
3. Open **QR / Barcode Scanner**, allow camera access, and scan a real food product barcode.
4. Enter or OCR-scan the printed expiry date and tap **Save to Inventory**.
5. Open the same URL on your **laptop** (or tap **Settings → Sync Now**) to verify the product syncs across devices.
