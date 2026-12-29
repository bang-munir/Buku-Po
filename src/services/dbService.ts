import { Customer, Product, Order, CustomerDeposit, Category } from '@/types';

export const dbService = {
  // --- CUSTOMERS ---
  async getCustomers(): Promise<Customer[]> {
    const res = await fetch('/api/customers');
    if (!res.ok) throw new Error('Gagal memuat data pelanggan');
    const data = await res.json();
    return data || [];
  },

  async upsertCustomer(customer: Customer) {
    const res = await fetch('/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: customer.id || gen_uuid(),
        name: customer.name,
        address: customer.address || '',
        email: customer.email || '',
        type: customer.type || 'Jakarta'
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal simpan customer');
    }
  },

  async deleteCustomer(id: string) {
    const res = await fetch(`/api/customers/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal hapus customer');
    }
  },

  // --- CATEGORIES ---
  async getCategories(): Promise<Category[]> {
    const res = await fetch('/api/categories');
    if (!res.ok) throw new Error('Gagal memuat data kategori');
    const data = await res.json();
    return data || [];
  },

  async upsertCategory(category: Category) {
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: category.id || gen_uuid(),
        name: category.name
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal simpan kategori');
    }
  },

  async deleteCategory(id: string) {
    const res = await fetch(`/api/categories/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal hapus kategori');
    }
  },

  // --- DEPOSITS ---
  async getDeposits(): Promise<CustomerDeposit[]> {
    const res = await fetch('/api/deposits');
    if (!res.ok) throw new Error('Gagal memuat data deposit');
    const data = await res.json();
    return (data || []).map((d: any) => ({
      ...d,
      customerId: d.customerId,
      customerName: d.customerName,
      amount: Number(d.amount) || 0,
      usedAmount: Number(d.usedAmount) || 0
    }));
  },

  async upsertDeposit(deposit: CustomerDeposit) {
    const res = await fetch('/api/deposits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: deposit.id || gen_uuid(),
        customer_id: deposit.customerId,
        customer_name: deposit.customerName,
        amount: Number(deposit.amount) || 0,
        date: deposit.date || new Date().toISOString(),
        notes: deposit.notes || ''
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal simpan deposit');
    }
  },

  async adjustDepositUsage(id: string, delta: number) {
    const res = await fetch(`/api/deposits/${id}/usage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delta })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal memperbarui pemakaian DP');
    }
  },

  async adjustCustomerDepositUsage(customerId: string, delta: number) {
    const res = await fetch('/api/deposits/customer-usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer_id: customerId, delta })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal memperbarui saldo DP pelanggan');
    return data;
  },

  async deleteDeposit(id: string) {
    const res = await fetch(`/api/deposits/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal hapus deposit');
    }
  },

  // --- PRODUCTS ---
  async getProducts(): Promise<Product[]> {
    const res = await fetch('/api/products');
    if (!res.ok) throw new Error('Gagal memuat data produk');
    const data = await res.json();
    return (data || []).map((p: any) => ({
      ...p,
      categoryId: p.category_id,
      costPrice: Number(p.cost_price) || 0,
      priceJakarta: Number(p.price_jakarta) || 0,
      priceLuarKota: Number(p.price_luar_kota) || 0
    }));
  },

  async upsertProduct(product: Product) {
    const res = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: product.id || gen_uuid(),
        name: product.name,
        description: product.description || '',
        category_id: (product.categoryId && product.categoryId.trim() !== '') ? product.categoryId : null,
        cost_price: Number(product.costPrice) || 0,
        price_jakarta: Number(product.priceJakarta) || 0,
        price_luar_kota: Number(product.priceLuarKota) || 0
      })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal simpan produk');
    }
  },

  async deleteProduct(id: string) {
    const res = await fetch(`/api/products/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal hapus produk');
    }
  },

  // --- ORDERS ---
  async getOrders(): Promise<Order[]> {
    const res = await fetch('/api/orders/all');
    if (!res.ok) throw new Error('Gagal memuat data PO');
    const data = await res.json();

    return (data || []).map((o: any) => ({
      id: o.id,
      invoiceNumber: o.invoice_number,
      customerId: o.customer_id,
      customerName: o.customer_name,
      customerType: o.customer_type,
      customerAddress: o.customer_address,
      orderDate: o.order_date,
      status: o.status,
      subtotal: Number(o.subtotal) || 0,
      downPayment: Number(o.down_payment) || 0,
      depositUsed: Number(o.deposit_used) || 0,
      total: Number(o.total) || 0,
      notes: o.notes,
      items: (o.items || []).map((i: any) => ({
        id: i.id,
        productId: i.product_id,
        name: i.name,
        quantity: Number(i.quantity) || 0,
        processingQuantity: Number(i.processing_quantity) || 0,
        shippedQuantity: Number(i.shipped_quantity) || 0,
        unitPrice: Number(i.unit_price) || 0,
        costPrice: Number(i.cost_price) || 0
      })),
      payments: (o.payments || []).map((p: any) => ({
        id: p.id,
        amount: Number(p.amount) || 0,
        date: p.date,
        note: p.note
      })),
      // API lama / payload tanpa field ini tetap aman: selalu jadi array kosong.
      documents: {
        surat_jalan: (((o.documents || {}).surat_jalan) || []).map((s: any) => ({
          id: s.id,
          nomor: s.nomor,
          tanggal: s.tanggal,
          created_at: s.created_at,
          order_id: s.order_id ?? null,
          invoice_number: s.invoice_number ?? null,
          nota: (s.nota || []).map((n: any) => ({
            id: n.id,
            nomor: n.nomor,
            surat_jalan_id: n.surat_jalan_id ?? null,
            surat_jalan_nomor: n.surat_jalan_nomor,
            tanggal: n.tanggal,
            created_at: n.created_at
          }))
        }))
      }
    }));
  },

  async upsertOrder(order: Order) {
    try {
      const orderId = order.id || gen_uuid();
      console.log('Menyimpan pesanan:', order.invoiceNumber || '(nomor baru)', 'ID:', orderId);

      const payload = {
        id: orderId,
        invoice_number: order.invoiceNumber || '',
        customer_id: order.customerId,
        customer_name: order.customerName || '',
        customer_type: order.customerType || 'Jakarta',
        customer_address: order.customerAddress || '',
        order_date: order.orderDate || new Date().toISOString(),
        status: order.status || 'PENDING',
        subtotal: Number(order.subtotal) || 0,
        down_payment: Number(order.downPayment) || 0,
        deposit_used: Number(order.depositUsed) || 0,
        total: Number(order.total) || 0,
        notes: order.notes || '',
        items: (order.items || []).map(i => ({
          id: i.id && i.id.length > 10 ? i.id : gen_uuid(),
          product_id: i.productId,
          name: i.name,
          quantity: Number(i.quantity) || 0,
          processing_quantity: Number(i.processingQuantity) || 0,
          shipped_quantity: Number(i.shippedQuantity) || 0,
          unit_price: Number(i.unitPrice) || 0,
          cost_price: Number(i.costPrice) || 0
        })),
        expected_payment_ids: expectedPaymentIds,
        payments: (order.payments || []).map(p => ({
          id: p.id && p.id.length > 10 ? p.id : gen_uuid(),
          amount: Number(p.amount) || 0,
          date: p.date || new Date().toISOString(),
          note: p.note || ''
        }))
      };

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Gagal simpan order');
      }

      const saved = await res.json().catch(() => ({}));
      const savedInvoiceNumber = saved.invoice_number || order.invoiceNumber;
      console.log('BERHASIL SIMPAN:', savedInvoiceNumber);
      return { invoice_number: savedInvoiceNumber };
    } catch (error: any) {
      console.error('FATAL SAVE ERROR:', error);
      throw error;
    }
  },

  async saveOrderPaymentAtomic(order: Order, expectedPaymentIds: string[], dpDelta = 0, cashRefund = 0, cashRefundNote = '') {
    const res = await fetch('/api/orders/payment-adjustment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: order.id,
        customer_id: order.customerId,
        customer_name: order.customerName || '',
        down_payment: Number(order.downPayment) || 0,
        deposit_used: Number(order.depositUsed) || 0,
        subtotal: Number(order.subtotal) || 0,
        total: Number(order.total) || 0,
        status: order.status,
        expected_payment_ids: expectedPaymentIds,
        payments: (order.payments || []).map(p => ({
          id: p.id,
          amount: Number(p.amount) || 0,
          date: p.date || new Date().toISOString(),
          note: p.note || ''
        })),
        dp_delta: Number(dpDelta) || 0,
        cash_refund: Number(cashRefund) || 0,
        cash_refund_note: cashRefundNote
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan pembayaran secara atomik');
    return data;
  },

  async createShipment(orderId: string, quantities: Record<string, number>) {
    const payload = {
      order_id: orderId,
      quantities: Object.entries(quantities)
        .filter(([, quantity]) => quantity > 0)
        .map(([order_item_id, quantity]) => ({ order_item_id, quantity }))
    };
    const res = await fetch('/api/shipments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal membuat nota pengiriman');
    return data;
  },

  async getShipments(orderId: string) {
    const res = await fetch(`/api/shipments/order/${encodeURIComponent(orderId)}`);
    const data = await res.json().catch(() => []);
    if (!res.ok) throw new Error(data.error || 'Gagal memuat riwayat pengiriman');
    return data || [];
  },

  async settleShipment(shipmentId: string, cashReceived: number, depositAmount: number) {
    const res = await fetch(`/api/shipments/${encodeURIComponent(shipmentId)}/settle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cash_received: cashReceived, deposit_amount: depositAmount })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal melunasi nota pengiriman');
    return data;
  },

  async deleteOrderWithRefund(id: string, customerId: string, customerName: string, dpRefund: number, cashRefund: number, note: string) {
    const res = await fetch(`/api/orders/${encodeURIComponent(id)}/delete-with-refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_id: customerId,
        customer_name: customerName,
        dp_refund: Number(dpRefund) || 0,
        cash_refund: Number(cashRefund) || 0,
        cash_refund_note: note
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal menghapus PO dan mengembalikan pembayaran');
    return data;
  },

  async deleteOrder(id: string) {
    const res = await fetch(`/api/orders/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal hapus order');
    }
  },

  formatErrorMessage(error: any, action: string): string {
    const msg = error.message || '';
    return `Gagal ${action}: ${msg}`;
  }
};

function gen_uuid() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback to manual generation
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}
