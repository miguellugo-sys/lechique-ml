ALTER TABLE public.shift_comandas
  ADD COLUMN IF NOT EXISTS turno text,
  ADD COLUMN IF NOT EXISTS shift text,
  ADD COLUMN IF NOT EXISTS comandas jsonb,
  ADD COLUMN IF NOT EXISTS comandas_data jsonb,
  ADD COLUMN IF NOT EXISTS reservas jsonb,
  ADD COLUMN IF NOT EXISTS report_data jsonb,
  ADD COLUMN IF NOT EXISTS cancelled_comandas jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_by_name text;

UPDATE public.shift_comandas
SET service_date = fecha
WHERE service_date IS NULL;
