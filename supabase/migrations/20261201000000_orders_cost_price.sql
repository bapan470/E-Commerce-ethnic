-- Admin-only: what this order's product cost you (all items). Used to show
-- profit = order price - cost price - courier cost (COD 120 / prepaid 65) - GST.
-- NULL = not entered yet. Plain nullable column, safe to run more than once.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cost_price numeric(12,2);

COMMENT ON COLUMN orders.cost_price IS
  'Admin-only cost price of the order. Written only via /api/admin/orders/[id]/cost-price (service role).';
