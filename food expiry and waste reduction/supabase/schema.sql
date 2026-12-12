-- ============================================================================
-- Smart Food Expiry Prediction & Waste Minimization System (FreshGuard AI)
-- Supabase PostgreSQL Schema
-- Run this script once in your Supabase Dashboard -> SQL Editor.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  brand TEXT DEFAULT '',
  barcode TEXT DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Pantry',
  quantity DOUBLE PRECISION NOT NULL DEFAULT 1,
  unit TEXT NOT NULL DEFAULT 'pcs',
  purchase_date DATE NOT NULL,
  expiry_date DATE NOT NULL,
  storage_location TEXT NOT NULL DEFAULT 'Refrigerator',
  unit_price DOUBLE PRECISION NOT NULL DEFAULT 0,
  low_stock_threshold DOUBLE PRECISION NOT NULL DEFAULT 2,
  image_url TEXT DEFAULT '',
  ingredients TEXT DEFAULT '',
  packaging TEXT DEFAULT '',
  source_api TEXT DEFAULT 'Manual',
  created_at BIGINT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_expiry_date ON public.products (expiry_date ASC);
CREATE INDEX IF NOT EXISTS idx_products_created_at ON public.products (created_at DESC);

CREATE TABLE IF NOT EXISTS public.consumption_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('consumed', 'disposed')),
  product_name TEXT NOT NULL,
  category TEXT NOT NULL,
  quantity DOUBLE PRECISION NOT NULL,
  unit TEXT NOT NULL,
  amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_events_timestamp ON public.consumption_events (timestamp DESC);

CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  near_expiry_days INTEGER NOT NULL DEFAULT 3,
  currency TEXT NOT NULL DEFAULT '$',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.app_settings (key, near_expiry_days, currency)
VALUES ('preferences', 3, '$')
ON CONFLICT (key) DO NOTHING;

-- Enable Row Level Security (backend uses SUPABASE_SERVICE_ROLE_KEY server-side only)
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consumption_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
