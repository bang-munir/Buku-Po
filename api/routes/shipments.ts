import { Hono } from 'hono';
import { neonQuery } from '../db';

export const shipmentsRouter = new Hono();

shipmentsRouter.get('/order/:orderId', async (c) => {
  try {
    const orderId = c.req.param('orderId');
    const sql = neonQuery();
    const rows = await sql`
      SELECT s.id, s.order_id, s.invoice_number, s.sequence, s.status,
             s.subtotal, s.cash_received, s.deposit_applied, s.created_at, s.settled_at,
             COALESCE((
               SELECT json_agg(json_build_object(
                 'id', si.id, 'order_item_id', si.order_item_id, 'product_id', si.product_id,
                 'name', si.name, 'quantity', si.quantity, 'unit_price', si.unit_price,
                 'line_total', si.line_total
               ) ORDER BY si.id)
               FROM bukupo.shipment_items si WHERE si.shipment_id = s.id
             ), '[]'::json) AS items,
             COALESCE((
               SELECT json_agg(json_build_object(
                 'id', sp.id, 'amount', sp.amount, 'method', sp.method,
                 'note', sp.note, 'paid_at', sp.paid_at
               ) ORDER BY sp.paid_at)
               FROM bukupo.shipment_payments sp WHERE sp.shipment_id = s.id
             ), '[]'::json) AS payments,
             COALESCE((
               SELECT json_agg(json_build_object(
                 'deposit_id', da.deposit_id, 'amount', da.amount,
                 'receipt_number', d.receipt_number, 'date', d.date
               ) ORDER BY d.date, da.id)
               FROM bukupo.shipment_deposit_allocations da
               JOIN bukupo.deposits d ON d.id = da.deposit_id
               WHERE da.shipment_id = s.id
             ), '[]'::json) AS deposit_allocations
      FROM bukupo.shipments s
      WHERE s.order_id = ${orderId}
      ORDER BY s.sequence
    `;
    return c.json(rows);
  } catch (err) {
    console.error('Failed to load shipment ledger', err);
    return c.json({ error: 'Gagal memuat riwayat pengiriman' }, 500);
  }
});

shipmentsRouter.post('/', async (c) => {
  try {
    const body = await c.req.json();
    if (!body.order_id || !Array.isArray(body.quantities)) {
      return c.json({ error: 'order_id dan quantities wajib diisi' }, 400);
    }
    const sql = neonQuery();
    const rows = await sql`
      SELECT bukupo.create_shipment(${body.order_id}, ${JSON.stringify(body.quantities)}::jsonb) AS shipment
    `;
    return c.json(rows[0]?.shipment || {}, 201);
  } catch (err: any) {
    console.error('Failed to create shipment', err);
    return c.json({ error: err?.message || 'Gagal membuat nota pengiriman' }, 400);
  }
});

shipmentsRouter.post('/:id/settle', async (c) => {
  try {
    const body = await c.req.json();
    const cash = Number(body.cash_received);
    const dp = Number(body.deposit_amount);
    if (!Number.isFinite(cash) || cash < 0 || !Number.isFinite(dp) || dp < 0) {
      return c.json({ error: 'Nominal transfer dan DP tidak valid' }, 400);
    }
    const sql = neonQuery();
    const rows = await sql`
      SELECT bukupo.settle_shipment(${c.req.param('id')}, ${cash}, ${dp}) AS settlement
    `;
    return c.json(rows[0]?.settlement || {});
  } catch (err: any) {
    console.error('Failed to settle shipment', err);
    return c.json({ error: err?.message || 'Gagal melunasi nota pengiriman' }, 400);
  }
});
