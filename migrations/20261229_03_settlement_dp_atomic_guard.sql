-- Prevent a concurrent settlement from marking a shipment PAID when
-- another transaction consumed part of the same customer's DP balance.
-- This migration changes the function only; it does not execute settlement
-- operations or modify existing DP rows.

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
  SELECT * INTO v_shipment
  FROM bukupo.shipments
  WHERE id = p_shipment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pengiriman tidak ditemukan';
  END IF;
  IF v_shipment.status = 'PAID' THEN
    RAISE EXCEPTION 'Nota pengiriman sudah LUNAS';
  END IF;

  SELECT * INTO v_order
  FROM bukupo.orders
  WHERE id = v_shipment.order_id
  FOR UPDATE;

  v_need := v_shipment.subtotal - v_cash;
  IF v_need < 0 THEN
    RAISE EXCEPTION 'Pembayaran tunai melebihi nilai nota';
  END IF;
  IF v_dp <> v_need THEN
    RAISE EXCEPTION 'Pembayaran tunai dan DP harus tepat sama dengan nilai nota. Kekurangan DP: %', v_need;
  END IF;

  SELECT COALESCE(SUM(GREATEST(amount - used_amount, 0)), 0)
  INTO v_available
  FROM bukupo.deposits
  WHERE customer_id = v_order.customer_id;

  IF v_available < v_dp THEN
    RAISE EXCEPTION 'Saldo DP pelanggan tidak mencukupi';
  END IF;

  FOR v_deposit IN
    SELECT *
    FROM bukupo.deposits
    WHERE customer_id = v_order.customer_id
      AND amount > used_amount
    ORDER BY date ASC, id ASC
    FOR UPDATE
  LOOP
    EXIT WHEN v_dp <= 0;

    v_take := LEAST(v_dp, v_deposit.amount - v_deposit.used_amount);
    UPDATE bukupo.deposits
    SET used_amount = used_amount + v_take
    WHERE id = v_deposit.id;

    INSERT INTO bukupo.shipment_deposit_allocations(id, shipment_id, deposit_id, amount)
    VALUES (gen_random_uuid()::text, p_shipment_id, v_deposit.id, v_take);

    v_dp := v_dp - v_take;
  END LOOP;

  -- A row may have been consumed while this transaction waited for its lock.
  -- Abort the whole transaction instead of recording an underfunded settlement.
  IF v_dp > 0 THEN
    RAISE EXCEPTION 'Saldo DP berubah saat pelunasan. Silakan muat ulang dan coba lagi';
  END IF;

  IF v_cash > 0 THEN
    INSERT INTO bukupo.shipment_payments(id, shipment_id, amount, method, note)
    VALUES (
      gen_random_uuid()::text,
      p_shipment_id,
      v_cash,
      'TRANSFER',
      'Pembayaran pengiriman ' || v_shipment.invoice_number
    );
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
