ALTER TABLE public.shift_comandas
  ADD COLUMN IF NOT EXISTS service_date date,
  ADD COLUMN IF NOT EXISTS descuento integer,
  ADD COLUMN IF NOT EXISTS bebida text,
  ADD COLUMN IF NOT EXISTS bebida_monto numeric(12, 2),
  ADD COLUMN IF NOT EXISTS barra text,
  ADD COLUMN IF NOT EXISTS vip_tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS payload jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.shift_comandas
SET service_date = fecha
WHERE service_date IS NULL;

CREATE INDEX IF NOT EXISTS shift_comandas_service_date_turno_idx
  ON public.shift_comandas (service_date, turno);
