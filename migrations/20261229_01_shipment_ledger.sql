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


-- Create a shipment atomically: reserve the next suffix and move only its quantities.
CREATE OR REPLACE FUNCTION bukupo.create_shipment(
  p_order_id text,
  p_quantities jsonb
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_order bukupo.orders%ROWTYPE;
  v_item bukupo.order_items%ROWTYPE;
  v_shipment_id text := gen_random_uuid()::text;
  v_sequence integer;
  v_invoice_number text;
  v_qty integer;
  v_subtotal numeric(14,2) := 0;
  v_entry jsonb;
BEGIN
  SELECT * INTO v_order
  FROM bukupo.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'PO tidak ditemukan'; END IF;
  IF EXISTS (
    SELECT 1 FROM bukupo.shipments
    WHERE order_id = p_order_id AND status <> 'PAID'
  ) THEN
    RAISE EXCEPTION 'Pengiriman sebelumnya belum LUNAS';
  END IF;

  v_sequence := COALESCE((SELECT MAX(sequence) + 1 FROM bukupo.shipments WHERE order_id = p_order_id), 1);
  v_invoice_number := CASE WHEN v_sequence = 1 THEN v_order.invoice_number
                           ELSE v_order.invoice_number || '-' || v_sequence::text END;

  IF EXISTS (SELECT 1 FROM bukupo.shipments WHERE invoice_number = v_invoice_number) THEN
    RAISE EXCEPTION 'Nomor nota pengiriman sudah digunakan: %', v_invoice_number;
  END IF;

  IF jsonb_typeof(p_quantities) <> 'array' OR jsonb_array_length(p_quantities) = 0 THEN
    RAISE EXCEPTION 'Daftar QTY pengiriman kosong';
  END IF;

  INSERT INTO bukupo.shipments(id, order_id, invoice_number, sequence, subtotal)
  VALUES (v_shipment_id, p_order_id, v_invoice_number, v_sequence, 0);

  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_quantities)
  LOOP
    SELECT * INTO v_item
    FROM bukupo.order_items
    WHERE id = v_entry->>'order_item_id' AND order_id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Barang PO tidak ditemukan'; END IF;
    v_qty := (v_entry->>'quantity')::integer;
    IF v_qty <= 0 OR v_item.processing_quantity < v_qty
       OR v_item.shipped_quantity + v_qty > v_item.quantity THEN
      RAISE EXCEPTION 'QTY pengiriman tidak valid untuk %', v_item.name;
    END IF;

    INSERT INTO bukupo.shipment_items(
      id, shipment_id, order_item_id, product_id, name, quantity, unit_price, line_total
    ) VALUES (
      gen_random_uuid()::text, v_shipment_id, v_item.id, v_item.product_id, v_item.name,
      v_qty, v_item.unit_price, v_qty * v_item.unit_price
    );

    UPDATE bukupo.order_items
    SET processing_quantity = processing_quantity - v_qty,
        shipped_quantity = shipped_quantity + v_qty
    WHERE id = v_item.id;

    v_subtotal := v_subtotal + (v_qty * v_item.unit_price);
  END LOOP;

  UPDATE bukupo.shipments SET subtotal = v_subtotal WHERE id = v_shipment_id;

  RETURN jsonb_build_object(
    'id', v_shipment_id,
    'order_id', p_order_id,
    'invoice_number', v_invoice_number,
    'sequence', v_sequence,
    'status', 'PENDING_PAYMENT',
    'subtotal', v_subtotal
  );
END;
$$;

-- Settle one shipment only. Cash plus explicitly selected DP must cover its exact subtotal.
-- Existing DP is consumed oldest-first; the remaining balance stays in bukupo.deposits.
CREATE OR REPLACE FUNCTION bukupo.settle_shipment(
  p_shipment_id text,
  p_cash_received numeric,
  p_deposit_amount numeric
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_shipment bukupo.shipments%ROWTYPE;
  v_order bukupo.orders%ROWTYPE;
  v_deposit bukupo.deposits%ROWTYPE;
  v_cash numeric(14,2) := GREATEST(COALESCE(p_cash_received, 0), 0);
  v_dp numeric(14,2) := GREATEST(COALESCE(p_deposit_amount, 0), 0);
  v_need numeric(14,2);
  v_available numeric(14,2);
  v_take numeric(14,2);
BEGIN
  SELECT * INTO v_shipment FROM bukupo.shipments
  WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pengiriman tidak ditemukan'; END IF;
  IF v_shipment.status = 'PAID' THEN RAISE EXCEPTION 'Nota pengiriman sudah LUNAS'; END IF;

  SELECT * INTO v_order FROM bukupo.orders WHERE id = v_shipment.order_id FOR UPDATE;
  v_need := v_shipment.subtotal - v_cash;
  IF v_need < 0 THEN RAISE EXCEPTION 'Pembayaran tunai melebihi nilai nota'; END IF;
  IF v_dp <> v_need THEN
    RAISE EXCEPTION 'Pembayaran tunai dan DP harus tepat sama dengan nilai nota. Kekurangan DP: %', v_need;
  END IF;

  SELECT COALESCE(SUM(amount - used_amount), 0) INTO v_available
  FROM bukupo.deposits
  WHERE customer_id = v_order.customer_id;
  IF v_available < v_dp THEN RAISE EXCEPTION 'Saldo DP pelanggan tidak mencukupi'; END IF;

  FOR v_deposit IN
    SELECT * FROM bukupo.deposits
    WHERE customer_id = v_order.customer_id AND amount > used_amount
    ORDER BY date ASC, id ASC
    FOR UPDATE
  LOOP
    EXIT WHEN v_dp <= 0;
    v_take := LEAST(v_dp, v_deposit.amount - v_deposit.used_amount);
    UPDATE bukupo.deposits SET used_amount = used_amount + v_take WHERE id = v_deposit.id;
    INSERT INTO bukupo.shipment_deposit_allocations(id, shipment_id, deposit_id, amount)
    VALUES (gen_random_uuid()::text, p_shipment_id, v_deposit.id, v_take);
    v_dp := v_dp - v_take;
  END LOOP;

  IF v_cash > 0 THEN
    INSERT INTO bukupo.shipment_payments(id, shipment_id, amount, method, note)
    VALUES (gen_random_uuid()::text, p_shipment_id, v_cash, 'TRANSFER', 'Pembayaran pengiriman ' || v_shipment.invoice_number);
  END IF;

  UPDATE bukupo.shipments
  SET status = 'PAID',
      cash_received = v_cash,
      deposit_applied = v_need,
      settled_at = now()
  WHERE id = p_shipment_id;

  RETURN jsonb_build_object(
    'id', p_shipment_id,
    'invoice_number', v_shipment.invoice_number,
    'subtotal', v_shipment.subtotal,
    'cash_received', v_cash,
    'deposit_applied', v_need,
    'status', 'PAID'
  );
END;
$$;
