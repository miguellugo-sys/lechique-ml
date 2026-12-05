-- Soporte de persistencia de comandero de repostería en shift_comandas
ALTER TABLE public.shift_comandas
  ADD COLUMN IF NOT EXISTS dessert_board jsonb;
