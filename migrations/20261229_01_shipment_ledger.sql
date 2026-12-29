-- Buku-Po: ledger nota dan pelunasan per pengiriman.
-- Scope: schema bukupo only. Does not alter existing PO, payment, or DP rows.

CREATE TABLE IF NOT EXISTS bukupo.shipments (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES bukupo.orders(id) ON DELETE CASCADE,
  invoice_number text NOT NULL UNIQUE,
  sequence integer NOT NULL CHECK (sequence > 0),
  status text NOT NULL DEFAULT 'PENDING_PAYMENT'
    CHECK (status IN ('PENDING_PAYMENT', 'PAID')),
  subtotal numeric(14,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  cash_received numeric(14,2) NOT NULL DEFAULT 0 CHECK (cash_received >= 0),
  deposit_applied numeric(14,2) NOT NULL DEFAULT 0 CHECK (deposit_applied >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  CONSTRAINT shipments_order_sequence_key UNIQUE (order_id, sequence)
);

CREATE INDEX IF NOT EXISTS idx_shipments_order_created
  ON bukupo.shipments (order_id, created_at);

CREATE TABLE IF NOT EXISTS bukupo.shipment_items (
  id text PRIMARY KEY,
  shipment_id text NOT NULL REFERENCES bukupo.shipments(id) ON DELETE CASCADE,
  order_item_id text NOT NULL REFERENCES bukupo.order_items(id) ON DELETE RESTRICT,
  product_id text,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(14,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  line_total numeric(14,2) NOT NULL CHECK (line_total >= 0),
  CONSTRAINT shipment_items_shipment_order_item_key UNIQUE (shipment_id, order_item_id)
);

CREATE TABLE IF NOT EXISTS bukupo.shipment_payments (
  id text PRIMARY KEY,
  shipment_id text NOT NULL REFERENCES bukupo.shipments(id) ON DELETE CASCADE,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL DEFAULT 'TRANSFER',
  note text NOT NULL DEFAULT '',
  paid_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shipment_payments_shipment
  ON bukupo.shipment_payments (shipment_id);

CREATE TABLE IF NOT EXISTS bukupo.shipment_deposit_allocations (
  id text PRIMARY KEY,
  shipment_id text NOT NULL REFERENCES bukupo.shipments(id) ON DELETE CASCADE,
  deposit_id text NOT NULL REFERENCES bukupo.deposits(id) ON DELETE RESTRICT,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shipment_deposit_allocations_unique UNIQUE (shipment_id, deposit_id)
);

CREATE INDEX IF NOT EXISTS idx_shipment_deposit_allocations_deposit
  ON bukupo.shipment_deposit_allocations (deposit_id);
