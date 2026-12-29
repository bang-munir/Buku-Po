-- Preserve legacy shipped quantities separately from the shipment ledger.
ALTER TABLE bukupo.order_items
  ADD COLUMN IF NOT EXISTS opening_shipped_quantity integer NOT NULL DEFAULT 0
  CHECK (opening_shipped_quantity >= 0);

-- Existing shipped quantities not represented by a shipment row are the legacy opening balance.
UPDATE bukupo.order_items oi
SET opening_shipped_quantity = GREATEST(oi.shipped_quantity - COALESCE((
  SELECT SUM(si.quantity) FROM bukupo.shipment_items si WHERE si.order_item_id = oi.id
), 0), 0);

-- Rebuild the mirror from the preserved legacy baseline plus the official shipment ledger.
UPDATE bukupo.order_items oi
SET shipped_quantity = oi.opening_shipped_quantity + COALESCE((
  SELECT SUM(si.quantity) FROM bukupo.shipment_items si WHERE si.order_item_id = oi.id
), 0)
WHERE oi.shipped_quantity <> oi.opening_shipped_quantity + COALESCE((
  SELECT SUM(si.quantity) FROM bukupo.shipment_items si WHERE si.order_item_id = oi.id
), 0);

-- PO-6263: confirmed original quantity 100, only first shipment 50.
-- Correct only the quantity mirror; preserve Nota, payment, and DP rows.
UPDATE bukupo.order_items
SET opening_shipped_quantity = 0, shipped_quantity = 50
WHERE id = 'item_1797413501586_u2es0lq'
  AND order_id = 'ord_1797413501586_tv813fk'
  AND quantity = 100 AND shipped_quantity = 100
  AND (SELECT COALESCE(SUM(si.quantity), 0) FROM bukupo.shipment_items si
       WHERE si.order_item_id = bukupo.order_items.id) = 50;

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
       OR v_item.opening_shipped_quantity
          + COALESCE((SELECT SUM(si.quantity) FROM bukupo.shipment_items si WHERE si.order_item_id = v_item.id), 0)
          + v_qty > v_item.quantity THEN
      RAISE EXCEPTION 'QTY pengiriman tidak valid untuk %', v_item.name;
    END IF;

    INSERT INTO bukupo.shipment_items(
      id, shipment_id, order_item_id, product_id, name, quantity, unit_price, line_total
    ) VALUES (
      gen_random_uuid()::text, v_shipment_id, v_item.id, v_item.product_id, v_item.name,
      v_qty, v_item.unit_price, v_qty * v_item.unit_price
    );

    UPDATE bukupo.order_items oi
    SET processing_quantity = oi.processing_quantity - v_qty,
        shipped_quantity = oi.opening_shipped_quantity
          + (SELECT COALESCE(SUM(si.quantity), 0)
             FROM bukupo.shipment_items si WHERE si.order_item_id = oi.id)
    WHERE oi.id = v_item.id;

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

