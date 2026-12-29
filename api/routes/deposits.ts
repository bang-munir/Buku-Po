import { Hono } from 'hono';
import { neonQuery } from '../db';

export const depositsRouter = new Hono();

depositsRouter.get('/', async (c) => {
  try {
    const sql = neonQuery();
    const deposits = (await sql`
      SELECT id, customer_id, customer_name, amount, used_amount, date, notes
      FROM bukupo.deposits
      ORDER BY date DESC
    `) as Record<string, any>[];
    const mapped = deposits.map((d: any) => ({
      id: d.id,
      customerId: d.customer_id,
      customerName: d.customer_name,
      amount: d.amount,
      usedAmount: d.used_amount,
      date: d.date,
      notes: d.notes
    }));
    return c.json(mapped);
  } catch {
    console.error('Failed to load deposits');
    return c.json({ error: 'Terjadi kesalahan saat memuat data deposit' }, 500);
  }
});

depositsRouter.post('/', async (c) => {
  try {
    const body = await c.req.json();
    const { id, customer_id, customer_name, amount, date, notes } = body;
    if (!id) return c.json({ error: 'id wajib diisi' }, 400);
    const depositAmount = Number(amount);
    if (!Number.isFinite(depositAmount) || depositAmount <= 0) return c.json({ error: 'Nominal DP harus lebih besar dari nol' }, 400);
    const sql = neonQuery();
    const result = await sql`
      INSERT INTO bukupo.deposits (id, customer_id, customer_name, amount, used_amount, date, notes)
      VALUES (${id}, ${customer_id || ''}, ${customer_name || ''}, ${depositAmount}, 0, ${date || new Date().toISOString()}, ${notes || ''})
      ON CONFLICT (id) DO UPDATE SET
        customer_id = EXCLUDED.customer_id,
        customer_name = EXCLUDED.customer_name,
        amount = EXCLUDED.amount,
        date = EXCLUDED.date,
        notes = EXCLUDED.notes
      WHERE EXCLUDED.amount >= bukupo.deposits.used_amount
        AND EXCLUDED.customer_id = bukupo.deposits.customer_id
      RETURNING id
    `;
    if (result.length === 0) return c.json({ error: 'Nominal DP tidak boleh di bawah DP terpakai atau dipindahkan ke pelanggan lain' }, 409);
    return c.json({ ok: true });
  } catch {
    console.error('Failed to upsert deposit');
    return c.json({ error: 'Terjadi kesalahan saat memproses deposit' }, 500);
  }
});

depositsRouter.post('/:id/usage', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const delta = Number(body.delta);
    if (!Number.isFinite(delta) || delta === 0) return c.json({ error: 'Perubahan pemakaian DP tidak valid' }, 400);
    const sql = neonQuery();
    const result = await sql`
      UPDATE bukupo.deposits
      SET used_amount = used_amount + ${delta}
      WHERE id = ${id} AND used_amount + ${delta} >= 0 AND used_amount + ${delta} <= amount
      RETURNING id, used_amount
    `;
    if (result.length === 0) return c.json({ error: 'Saldo DP berubah atau tidak mencukupi. Muat ulang data lalu coba lagi.' }, 409);
    return c.json({ ok: true, usedAmount: result[0].used_amount });
  } catch {
    console.error('Failed to adjust deposit usage');
    return c.json({ error: 'Terjadi kesalahan saat memperbarui pemakaian DP' }, 500);
  }
});

depositsRouter.delete('/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const sql = neonQuery();
    const result = await sql`
      DELETE FROM bukupo.deposits
      WHERE id = ${id} AND used_amount = 0
      RETURNING id
    `;
    if (result.length === 0) {
      return c.json({ error: 'DP yang sudah terpakai tidak dapat dihapus. Kembalikan pemakaiannya terlebih dahulu.' }, 409);
    }
    return c.json({ ok: true });
  } catch {
    console.error('Failed to delete deposit');
    return c.json({ error: 'Terjadi kesalahan saat memproses deposit' }, 500);
  }
});

depositsRouter.post('/customer-usage', async (c) => {
  try {
    const body = await c.req.json();
    const customerId = String(body.customer_id || '').trim();
    const delta = Number(body.delta);
    if (!customerId) return c.json({ error: 'customer_id wajib diisi' }, 400);
    if (!Number.isFinite(delta) || delta === 0) return c.json({ error: 'Perubahan pemakaian DP tidak valid' }, 400);

    const sql = neonQuery();
    const rows = await sql`
      SELECT bukupo.adjust_customer_deposit_usage(${customerId}, ${delta}) AS adjustment
    `;
    return c.json(rows[0]?.adjustment || {});
  } catch (err: any) {
    const message = err?.message || 'Gagal memperbarui saldo DP pelanggan';
    const status = /Saldo DP pelanggan tidak mencukupi|DP terpakai tidak mencukupi/i.test(message) ? 409 : 400;
    console.error('Failed to adjust customer deposit usage', err);
    return c.json({ error: message }, status);
  }
});
