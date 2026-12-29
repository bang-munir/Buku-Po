-- Atomic customer-level DP allocation/refund for legacy order payments.
-- This migration defines the operation only; it does not change existing DP rows.

CREATE OR REPLACE FUNCTION bukupo.adjust_customer_deposit_usage(
  p_customer_id text,
  p_delta numeric
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_deposit bukupo.deposits%ROWTYPE;
  v_remaining numeric(14,2);
  v_take numeric(14,2);
  v_available numeric(14,2);
  v_used numeric(14,2);
  v_allocations jsonb := '[]'::jsonb;
BEGIN
  IF p_customer_id IS NULL OR btrim(p_customer_id) = '' THEN
    RAISE EXCEPTION 'Pelanggan DP tidak valid';
  END IF;
  IF p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'Perubahan pemakaian DP tidak valid';
  END IF;

  -- Lock every deposit for this customer in a stable order.
  -- This serializes allocations/refunds across all of the customer's DP rows.
  PERFORM 1
  FROM bukupo.deposits
  WHERE customer_id = p_customer_id
  ORDER BY date ASC, id ASC
  FOR UPDATE;

  IF p_delta > 0 THEN
    SELECT COALESCE(SUM(GREATEST(amount - used_amount, 0)), 0)
      INTO v_available
    FROM bukupo.deposits
    WHERE customer_id = p_customer_id;
    IF v_available < p_delta THEN
      RAISE EXCEPTION 'Saldo DP pelanggan tidak mencukupi. Tersedia: %, diminta: %', v_available, p_delta;
    END IF;
  ELSE
    SELECT COALESCE(SUM(GREATEST(used_amount, 0)), 0)
      INTO v_used
    FROM bukupo.deposits
    WHERE customer_id = p_customer_id;
    IF v_used < ABS(p_delta) THEN
      RAISE EXCEPTION 'DP terpakai tidak mencukupi untuk dikembalikan. Terpakai: %, diminta: %', v_used, ABS(p_delta);
    END IF;
  END IF;

  v_remaining := ABS(p_delta);
  FOR v_deposit IN
    SELECT *
    FROM bukupo.deposits
    WHERE customer_id = p_customer_id
      AND CASE WHEN p_delta > 0 THEN amount > used_amount ELSE used_amount > 0 END
    ORDER BY
      CASE WHEN p_delta > 0 THEN date END ASC,
      CASE WHEN p_delta > 0 THEN id END ASC,
      CASE WHEN p_delta < 0 THEN date END DESC,
      CASE WHEN p_delta < 0 THEN id END DESC
  LOOP
    EXIT WHEN v_remaining <= 0;
    v_take := LEAST(
      v_remaining,
      CASE WHEN p_delta > 0
        THEN v_deposit.amount - v_deposit.used_amount
        ELSE v_deposit.used_amount
      END
    );

    UPDATE bukupo.deposits
    SET used_amount = used_amount + CASE WHEN p_delta > 0 THEN v_take ELSE -v_take END
    WHERE id = v_deposit.id;

    v_allocations := v_allocations || jsonb_build_array(
      jsonb_build_object('deposit_id', v_deposit.id, 'amount', v_take)
    );
    v_remaining := v_remaining - v_take;
  END LOOP;

  IF v_remaining > 0 THEN
    RAISE EXCEPTION 'Saldo DP berubah saat diproses. Tidak ada perubahan yang disimpan.';
  END IF;

  RETURN jsonb_build_object(
    'customer_id', p_customer_id,
    'adjusted_amount', ABS(p_delta),
    'direction', CASE WHEN p_delta > 0 THEN 'USED' ELSE 'REFUNDED' END,
    'allocations', v_allocations
  );
END;
$$;
