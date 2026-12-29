import React, { useState, useMemo, useEffect, useRef } from 'react';
import { 
  Plus, Trash2, Search,
  Edit2, X, AlertCircle, Wallet, Clock, Calendar,
  Users, RotateCcw
} from 'lucide-react';
import { AppState, Order, OrderItem, Product, OrderStatus, LocationType, CustomerDeposit } from '@/types';
// Fix: Remove unused dbService import
// import { dbService } from '@/services/dbService';

interface Props {
  state: AppState;
  editingOrderExtern?: Order | null;
  setEditingOrderExtern?: (o: Order | null) => void;
  onAddOrder: (o: Order) => Promise<any>;
  onUpdateOrder: (o: Order) => Promise<any>;
  onCreateShipment: (orderId: string, quantities: Record<string, number>) => Promise<any>;
  onGetShipments: (orderId: string) => Promise<any[]>;
  onSettleShipment: (shipmentId: string, cash: number, dp: number) => Promise<any>;
  onSettlementCompleted: () => void;
  onDeleteOrder: (id: string) => Promise<any>;
  onUpdateDeposit: (d: CustomerDeposit) => Promise<any>;
  onViewInvoice: (o: Order) => void;
  onViewShippingInvoice: (o: Order, lastShipmentQtys?: Record<string, number>, lastShipmentDP?: number) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info' | 'warning') => void;
  requestConfirm?: (title: string, message: string, onConfirm: () => void, type?: 'danger' | 'info') => void;
}

type TabType = 'masuk' | 'dikerjakan' | 'dikirim';

const OrderManager: React.FC<Props> = ({ 
  state, 
  editingOrderExtern,
  setEditingOrderExtern,
  onAddOrder, 
  onUpdateOrder, 
  onCreateShipment,
  onGetShipments,
  onSettleShipment,
  onSettlementCompleted,
  onDeleteOrder, 
  onViewInvoice, 
  onViewShippingInvoice,
  onNotify,
  requestConfirm
}) => {
  const [activeTab, setActiveTab] = useState<TabType>('masuk');
  const [shipmentsByOrder, setShipmentsByOrder] = useState<Record<string, any[]>>({});
  const [settlingShipmentId, setSettlingShipmentId] = useState<string | null>(null);
  const [settlementTarget, setSettlementTarget] = useState<{ shipment: any; order: Order } | null>(null);
  const [settlementCash, setSettlementCash] = useState('');
  const [shipmentsLoaded, setShipmentsLoaded] = useState(false);
  const [shipmentLoadError, setShipmentLoadError] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  useEffect(() => {
    let cancelled = false;
    setShipmentsLoaded(false);
    Promise.all(state.orders.filter(o => o.status !== OrderStatus.CANCELLED).map(async o => {
      try { return { id: o.id, rows: await onGetShipments(o.id), failed: false }; }
      catch { return { id: o.id, rows: [], failed: true }; }
    })).then(entries => {
      if (!cancelled) {
        setShipmentsByOrder(Object.fromEntries(entries.map(entry => [entry.id, entry.rows])));
        setShipmentLoadError(entries.some(entry => entry.failed));
        setShipmentsLoaded(true);
      }
    });
    return () => { cancelled = true; };
  }, [state.orders]);

  const handleSettleShipment = async (shipment: any, order: Order) => {
    if (shipment.status === 'PAID' || settlingShipmentId) return;
    setSettlementTarget({ shipment, order });
    setSettlementCash(String(Number(shipment.subtotal) || 0));
  };

  const submitShipmentSettlement = async () => {
    if (!settlementTarget || settlingShipmentId) return;
    const { shipment, order } = settlementTarget;
    const subtotal = Number(shipment.subtotal) || 0;
    const cash = Number(settlementCash);
    if (!Number.isFinite(cash) || cash < 0 || cash > subtotal) { onNotify('Nominal transfer harus antara Rp 0 dan subtotal nota.', 'error'); return; }
    const dp = subtotal - cash;
    const availableDP = state.deposits.filter(d => d.customerId === order.customerId).reduce((sum, d) => sum + Math.max(0, Number(d.amount || 0) - Number(d.usedAmount || 0)), 0);
    if (dp > availableDP) { onNotify(`Saldo DP tidak cukup. Dibutuhkan Rp ${dp.toLocaleString('id-ID')}, tersedia Rp ${availableDP.toLocaleString('id-ID')}.`, 'error'); return; }
    setSettlingShipmentId(shipment.id);
    try {
      await onSettleShipment(shipment.id, cash, dp);
      const rows = await onGetShipments(order.id);
      setShipmentsByOrder(prev => ({ ...prev, [order.id]: rows }));
      setSettlementTarget(null);
      setSettlementCash('');
      setActiveTab('dikirim');
      onNotify(`Nota ${shipment.invoice_number} berhasil LUNAS dan dipindahkan ke Buku Nota.`, 'success');
      onSettlementCompleted();
    } catch (err: any) { onNotify(err.message || 'Gagal melunasi nota.', 'error'); }
    finally { setSettlingShipmentId(null); }
  };  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);

  useEffect(() => {
    if (editingOrderExtern) {
      setEditingOrder(editingOrderExtern);
    }
  }, [editingOrderExtern]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  
  // States for Order Form
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [orderItems, setOrderItems] = useState<{ productId: string, qty: number | string, name: string, price: number }[]>([]);
  const [notes, setNotes] = useState('');
  const [orderDate, setOrderDate] = useState(new Date().toISOString().split('T')[0]);
  const [downPayment, setDownPayment] = useState<number | ''>('');
  const [productSearch, setProductSearch] = useState('');
  const [showProductDropdown, setShowProductDropdown] = useState(false);
  const [selectedFormCategory, setSelectedFormCategory] = useState<string>('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close product dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setShowProductDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  // States for Progress Modal (Kerjakan/Kirim)
  const [progressOrder, setProgressOrder] = useState<Order | null>(null);
  const [progressQtys, setProgressQtys] = useState<Record<string, number | string>>({});
  const [progressMode, setProgressMode] = useState<'START' | 'SHIP'>('START');

  useEffect(() => {
    if (editingOrder) {
      setSelectedCustomerId(editingOrder.customerId || '');
      setOrderItems(editingOrder.items ? editingOrder.items.map(i => ({ 
        productId: i.productId, 
        qty: i.quantity,
        name: i.name,
        price: i.unitPrice
      })) : []);
      setNotes(editingOrder.notes || '');
      setOrderDate(new Date(editingOrder.orderDate).toISOString().split('T')[0]);
      setDownPayment(editingOrder.downPayment || '');
      setIsFormOpen(true);
    }
  }, [editingOrder]);

  const selectedCustomer = useMemo(() => 
    state.customers.find(c => c.id === selectedCustomerId), 
    [state.customers, selectedCustomerId]
  );

  const totalBelanja = useMemo(() => {
    return orderItems.reduce((sum, item) => sum + (item.price * (Number(item.qty) || 0)), 0);
  }, [orderItems]);

  const sisaTagihan = useMemo(() => {
    // Saat input order baru, sisa = total (Deposit terpakai dipindah ke menu Kirim)
    return Math.max(0, totalBelanja);
  }, [totalBelanja]);

  const addProductToItems = (p: Product) => {
    const existsIndex = orderItems.findIndex(oi => oi.productId === p.id);
    if (existsIndex > -1) {
      const updated = [...orderItems];
      const currentQty = Number(updated[existsIndex].qty) || 0;
      updated[existsIndex].qty = currentQty + 1;
      setOrderItems(updated);
    } else {
      const price = selectedCustomer?.type === LocationType.LUAR_KOTA ? p.priceLuarKota : p.priceJakarta;
      setOrderItems([...orderItems, { productId: p.id, name: p.name, qty: '', price: price }]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!selectedCustomerId || orderItems.length === 0) {
      setFormError("Pilih pelanggan dan minimal satu barang.");
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    try {
      const items: OrderItem[] = orderItems.map(oi => {
        const p = state.products.find(product => product.id === oi.productId);
        const oldItem = editingOrder?.items.find(item => item.productId === oi.productId);
        
        const itemData: any = {
          id: (oldItem?.id && oldItem.id.length > 10) ? oldItem.id : `item_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
          productId: p!.id,
          name: p!.name,
          quantity: Number(oi.qty),
          processingQuantity: oldItem?.processingQuantity || 0,
          shippedQuantity: oldItem?.shippedQuantity || 0,
          unitPrice: oi.price,
          costPrice: Number(p!.costPrice || 0)
        };
        
        return itemData as OrderItem;
      });

      const orderData: any = {
        id: (editingOrder?.id && editingOrder.id.length > 10) ? editingOrder.id : `ord_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
        invoiceNumber: editingOrder ? editingOrder.invoiceNumber : '',
        customerId: selectedCustomerId,
        customerName: selectedCustomer!.name,
        customerType: selectedCustomer!.type,
        customerAddress: selectedCustomer!.address || '',
        orderDate: new Date(orderDate).toISOString(),
        status: editingOrder?.status || OrderStatus.PENDING,
        items: items,
        subtotal: totalBelanja,
        downPayment: Number(downPayment) || 0,
        payments: editingOrder ? editingOrder.payments : [],
        total: totalBelanja - (Number(downPayment) || 0) - (editingOrder?.depositUsed || 0),
        notes: notes.trim(),
        depositUsed: editingOrder?.depositUsed || 0
      };

      if (editingOrder) {
        await onUpdateOrder(orderData);
      } else {
        await onAddOrder(orderData);
      }
      resetForm();
    } catch (err: any) {
      setFormError(`Gagal menyimpan data: ${err.message || 'Error tidak diketahui'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveProgress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!progressOrder || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const sessionQtys: Record<string, number> = {};
      Object.entries(progressQtys).forEach(([id, value]) => {
        const qty = Number(value) || 0;
        const item = progressOrder.items.find(row => row.id === id);
        const available = item ? (progressMode === 'START' ? item.quantity - item.processingQuantity - item.shippedQuantity : item.processingQuantity) : 0;
        if (qty < 0 || !Number.isInteger(qty) || qty > available) throw new Error(`QTY ${item?.name || id} harus bilangan bulat antara 0 dan ${available}.`);
        if (qty > 0) sessionQtys[id] = qty;
      });
      if (Object.keys(sessionQtys).length === 0) {
        throw new Error('Masukkan QTY terlebih dahulu');
      }

      if (progressMode === 'START') {
        const updatedItems = progressOrder.items.map(item => ({
          ...item,
          processingQuantity: item.processingQuantity + (sessionQtys[item.id] || 0)
        }));
        await onUpdateOrder({ ...progressOrder, items: updatedItems });
        onNotify("Berhasil dipindahkan ke produksi", "success");
      } else {
        // Pembuatan nota dan perpindahan QTY dilakukan atomik oleh database.
        // Setelah berhasil, tetap di halaman Order dan langsung buka tab Kirim.
        const shipment = await onCreateShipment(progressOrder.id, sessionQtys);
        onNotify(`Nota pengiriman ${shipment.invoice_number} berhasil dibuat`, "success");
        setActiveTab('dikirim');
      }

      setProgressOrder(null);
      setProgressQtys({});
    } catch (err: any) {
      console.error("Progress update error:", err);
      onNotify(err.message || "Gagal menyimpan proses", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = () => {
    setIsFormOpen(false);
    setSelectedCustomerId('');
    setOrderItems([]);
    setDownPayment('');
    setNotes('');
    setProductSearch('');
    setSelectedFormCategory('');
    setIsSubmitting(false);
    setFormError(null);
    setEditingOrder(null);
    if (setEditingOrderExtern) setEditingOrderExtern(null);
  };

  return (
    <div className="space-y-6 pb-24">
      <div className="flex justify-between items-center bg-white p-2 md:p-3 rounded-2xl border border-slate-100 shadow-sm">
        <h2 className="text-sm font-black text-slate-900 uppercase ml-2">Order</h2>
        <button onClick={() => setIsFormOpen(true)} className="bg-indigo-600 text-white px-4 py-2 rounded-xl font-black text-[9px] uppercase shadow-lg flex items-center gap-1.5">
          <Plus size={14} /> Baru
        </button>
      </div>

      {isFormOpen && (
        <div className="bg-white rounded-[2rem] shadow-2xl border border-slate-100 p-4 md:p-5 space-y-3 animate-in slide-in-from-top-6 duration-700 max-w-4xl mx-auto">
           <div className="flex justify-between items-center border-b border-slate-50 pb-1">
             <div>
               <h3 className="text-sm font-black text-slate-900 uppercase tracking-tighter">Input Order</h3>
             </div>
             <button onClick={resetForm} className="p-1.5 text-slate-300 hover:text-rose-500 hover:bg-rose-50 rounded-xl transition-all"><X size={18}/></button>
           </div>

           {formError && (
             <div className="bg-rose-50 border border-rose-100 p-3 rounded-xl flex items-center gap-2 text-rose-600 animate-in shake duration-300">
               <AlertCircle size={16} className="shrink-0" />
               <p className="text-[10px] font-bold leading-relaxed">{formError}</p>
             </div>
           )}

           <form onSubmit={handleSubmit} className="space-y-4">
             <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 bg-slate-50/50 p-2 rounded-xl border border-slate-50">
                <div className="space-y-1">
                   <label className="text-[8px] font-black text-slate-500 uppercase ml-1 flex items-center gap-1">
                     <Users size={10} className="text-indigo-500" /> Pelanggan
                   </label>
                   <select required className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white outline-none font-bold text-slate-700 text-[10px] appearance-none" value={selectedCustomerId || ''} onChange={e => setSelectedCustomerId(e.target.value)}>
                     <option value="">-- Pilih --</option>
                     {state.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                   </select>
                </div>
                <div className="space-y-1">
                   <label className="text-[8px] font-black text-slate-500 uppercase ml-1 flex items-center gap-1">
                     <Calendar size={10} className="text-indigo-500" /> Tanggal
                   </label>
                   <input 
                     type="date" 
                     className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white outline-none font-bold text-slate-700 text-[10px]" 
                     value={orderDate || ''} 
                     onChange={e => setOrderDate(e.target.value)} 
                   />
                </div>
                <div className="space-y-1">
                   <label className="text-[8px] font-black text-slate-500 uppercase ml-1 flex items-center gap-1">
                     <Wallet size={10} className="text-emerald-500" /> DP (Rp)
                   </label>
                   <div className="relative">
                     <input 
                       type="number" 
                       placeholder="0"
                       className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white outline-none font-bold text-slate-700 text-[10px]" 
                       value={downPayment || ''} 
                       onChange={e => {
                         const val = Number(e.target.value);
                         setDownPayment(isNaN(val) ? 0 : val);
                       }} 
                     />
                   </div>
                </div>
             </div>

              <div className="space-y-2">
                <div className="relative" ref={dropdownRef}>
                  <label className="text-[8px] font-black text-slate-500 uppercase mb-1 block ml-1">Cari Barang</label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-300" size={14} />
                    <input type="text" placeholder="Nama barang..." className="w-full pl-9 pr-4 py-2 rounded-lg border border-slate-200 bg-white outline-none font-bold text-[11px]" value={productSearch} onFocus={() => setShowProductDropdown(true)} onChange={e => setProductSearch(e.target.value)} />
                  </div>
                  {showProductDropdown && (
                    <div className="absolute z-50 w-full mt-1 bg-white border border-slate-100 rounded-xl shadow-xl max-h-40 overflow-y-auto">
                      {state.products.filter(p => (p.name || '').toLowerCase().includes(productSearch.toLowerCase())).map(p => {
                        const orderItem = orderItems.find(oi => oi.productId === p.id);
                        const qtyInOrder = orderItem ? Number(orderItem.qty) || 0 : 0;
                        const price = state.customers.find(c => c.id === selectedCustomerId)?.type === LocationType.LUAR_KOTA ? p.priceLuarKota : p.priceJakarta;
                        return (
                          <button key={p.id} type="button" onClick={() => addProductToItems(p)} className="w-full text-left px-4 py-2 hover:bg-slate-50 border-b border-slate-50 last:border-0 font-bold text-[10px] flex justify-between items-center transition-colors">
                            <span className="text-slate-700 flex items-center gap-1.5">
                              {p.name}
                              {qtyInOrder > 0 && <span className="bg-indigo-600 text-white text-[8px] px-1.5 py-0.5 rounded-full">({qtyInOrder})</span>}
                            </span>
                            <span className="text-[8px] font-black text-indigo-500 uppercase">Rp {price ? price.toLocaleString() : 0}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Quick Catalog Selector */}
                <div className="mt-2 bg-slate-50/50 p-2.5 rounded-xl border border-slate-100">
                  <div className="flex justify-between items-center mb-1.5">
                    <p className="text-[8px] font-black text-slate-500 uppercase tracking-wider ml-1">Pilih Cepat dari Katalog</p>
                    {selectedFormCategory && (
                      <button 
                        type="button" 
                        onClick={() => setSelectedFormCategory('')}
                        className="text-[8px] font-black text-rose-500 uppercase hover:underline"
                      >
                        Reset Kategori
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1 mb-2.5 max-h-20 overflow-y-auto no-scrollbar">
                    <button
                      type="button"
                      onClick={() => setSelectedFormCategory('')}
                      className={`px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-wider border transition-all ${
                        !selectedFormCategory
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                          : 'bg-white text-slate-500 border-slate-150 hover:bg-slate-50'
                      }`}
                    >
                      Semua
                    </button>
                    {state.categories.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedFormCategory(c.id)}
                        className={`px-2.5 py-1 rounded-full text-[8px] font-black uppercase tracking-wider border transition-all ${
                          selectedFormCategory === c.id
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                            : 'bg-white text-slate-500 border-slate-150 hover:bg-slate-50'
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto p-1.5 bg-white rounded-xl border border-slate-100">
                    {state.products
                      .filter(p => !selectedFormCategory || p.categoryId === selectedFormCategory)
                      .map(p => {
                        const orderItem = orderItems.find(oi => oi.productId === p.id);
                        const qtyInOrder = orderItem ? Number(orderItem.qty) || 0 : 0;
                        const price = selectedCustomer?.type === LocationType.LUAR_KOTA ? p.priceLuarKota : p.priceJakarta;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => addProductToItems(p)}
                            className={`p-2 rounded-xl border text-left transition-all flex flex-col justify-between h-14 relative ${
                              qtyInOrder > 0
                                ? 'bg-indigo-50/50 border-indigo-200 shadow-sm'
                                : 'bg-white border-slate-100 hover:bg-slate-50 shadow-sm'
                            }`}
                          >
                            <div className="flex justify-between items-start w-full gap-1">
                              <span className={`text-[9px] font-black uppercase truncate ${qtyInOrder > 0 ? 'text-indigo-900' : 'text-slate-700'}`}>
                                {p.name}
                              </span>
                              {qtyInOrder > 0 && (
                                <span className="bg-indigo-600 text-white text-[8px] font-black px-1.5 py-0.5 rounded-full shrink-0">
                                  {qtyInOrder}
                                </span>
                              )}
                            </div>
                            <span className={`text-[8px] font-black ${qtyInOrder > 0 ? 'text-indigo-600' : 'text-slate-400'}`}>
                              Rp {price ? price.toLocaleString() : 0}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                </div>

                <div className="space-y-1 bg-slate-50 p-2 rounded-xl border border-slate-100 max-h-[250px] overflow-y-auto no-scrollbar">
                   {orderItems.map((item, index) => (
                     <div key={item.productId} className="p-2 bg-white rounded-lg flex items-center justify-between gap-2 shadow-sm">
                        <div className="flex-1 min-w-0"><p className="text-[10px] font-black text-slate-800 uppercase truncate">{item.name}</p></div>
                        <div className="flex items-center gap-2 shrink-0">
                           <input 
                             type="number" 
                             placeholder="QTY" 
                             className="w-12 py-1 text-center bg-slate-50 border border-slate-100 rounded-md font-black text-[10px] outline-none" 
                             value={item.qty ?? ''} 
                             onChange={e => {
                               const val = e.target.value;
                               const num = Number(val);
                               setOrderItems(orderItems.map((oi, i) => i === index ? { ...oi, qty: val === '' ? '' : (isNaN(num) ? 0 : num) } : oi));
                             }} 
                           />
                           <p className="text-[10px] font-black text-indigo-600 min-w-[60px] text-right">Rp {(Number(item.qty)*item.price).toLocaleString()}</p>
                           <button type="button" onClick={() => setOrderItems(orderItems.filter((_, i) => i !== index))} className="p-1 text-slate-200 hover:text-rose-500"><Trash2 size={14}/></button>
                        </div>
                     </div>
                   ))}
                   {orderItems.length === 0 && (
                      <div className="py-8 text-center">
                        <p className="text-[9px] font-black text-slate-400 uppercase italic">Kosong</p>
                      </div>
                   )}
                </div>
             </div>

             <div className="bg-slate-900 p-4 rounded-2xl text-white flex justify-between items-center shadow-lg relative overflow-hidden">
                <div className="relative z-10">
                  <p className="text-[8px] font-black text-indigo-400 uppercase tracking-widest leading-none mb-1">TOTAL TAGIHAN</p>
                  <h4 className="text-xl font-black tracking-tighter">Rp {sisaTagihan.toLocaleString()}</h4>
                </div>
                <div className="flex gap-2 relative z-10">
                    <button type="submit" disabled={isSubmitting || orderItems.length === 0} className="bg-indigo-600 text-white px-5 py-2.5 rounded-lg font-black text-[9px] uppercase tracking-widest shadow-md hover:bg-indigo-500 active:scale-95 disabled:opacity-50">
                       {isSubmitting ? '...' : 'SIMPAN'}
                    </button>
                    <button type="button" onClick={resetForm} className="px-4 py-2.5 rounded-lg bg-slate-800 text-slate-400 font-black text-[9px] uppercase tracking-widest hover:bg-slate-700 transition-all">
                      X
                    </button>
                </div>
             </div>
           </form>
        </div>
      )}

      {/* Main List Section */}
      <div className="bg-white rounded-3xl border border-slate-100 overflow-hidden shadow-sm">
        <div className="p-3 border-b border-slate-50 flex flex-col sm:flex-row gap-2 items-center justify-between">
           <div className="flex bg-slate-50 p-1 rounded-xl gap-1 w-full sm:w-auto">
              {[
                { id: 'masuk', label: 'Masuk' },
                { id: 'dikerjakan', label: 'Kerja' },
                { id: 'dikirim', label: 'Kirim' }
              ].map(t => (
                <button 
                  key={t.id} 
                  onClick={() => setActiveTab(t.id as TabType)} 
                  className={`flex-1 px-4 py-2 rounded-lg font-black text-[8px] uppercase tracking-widest transition-all ${activeTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-400'}`}
                >
                  {t.label}
                </button>
              ))}
           </div>
           <div className="w-full sm:w-40">
              <select 
                className="w-full px-3 py-2 rounded-xl border border-slate-100 bg-slate-50 font-black text-[9px] uppercase tracking-widest outline-none"
                value={categoryFilter}
                onChange={e => setCategoryFilter(e.target.value)}
              >
                <option value="">Semua</option>
                {state.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
           </div>
        </div>
        
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-slate-50 text-slate-400 text-[8px] font-black uppercase tracking-widest border-b border-slate-100">
              <tr>
                <th className="px-5 py-3">Nota</th>
                <th className="px-5 py-3">Info</th>
                <th className="px-5 py-3 text-right">Nilai</th>
                <th className="px-5 py-3 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {state.orders
                .filter(o => o.status !== OrderStatus.CANCELLED)
                .filter(o => {
                  if (activeTab === 'masuk') return o.status !== OrderStatus.COMPLETED && o.items.some(item => item.quantity > (item.processingQuantity + item.shippedQuantity));
                  if (activeTab === 'dikerjakan') return o.status !== OrderStatus.COMPLETED && o.items.some(item => item.processingQuantity > 0);
                  if (activeTab === 'dikirim') return o.status !== OrderStatus.COMPLETED && (shipmentLoadError || (shipmentsByOrder[o.id] || []).some((shipment: any) => shipment.status !== 'PAID'));
                  return true;
                })
                .filter(o => {
                  if (!categoryFilter) return true;
                  return o.items.some(item => state.products.find(p => p.id === item.productId)?.categoryId === categoryFilter);
                })
                .map(o => {
                  const stageItems = o.items.map(item => {
                    let stageQty = 0;
                    if (activeTab === 'masuk') stageQty = item.quantity - item.processingQuantity - item.shippedQuantity;
                    else if (activeTab === 'dikerjakan') stageQty = item.processingQuantity;
                    else if (activeTab === 'dikirim') stageQty = item.shippedQuantity;
                    return { ...item, stageQty };
                  }).filter(i => i.stageQty > 0);
                  const stageTotal = stageItems.reduce((sum, item) => sum + (item.unitPrice * item.stageQty), 0);

                  return (
                    <tr key={o.id} className="hover:bg-slate-50/50 cursor-pointer group text-[10px]" onClick={() => onViewInvoice(o)}>
                    <td className="px-5 py-3 font-black text-slate-800 uppercase tracking-tighter">
                      {o.invoiceNumber}
                    </td>
                    <td className="px-5 py-3">
                      <div className="font-bold text-slate-700 truncate max-w-[100px]">{o.customerName}</div>
                      <div className="mt-1 space-y-0.5">
                        {stageItems.slice(0, 2).map(si => (
                          <div key={si.id} className="flex items-center gap-1 font-bold">
                             <span className="text-[7px] font-black bg-slate-100 px-1 rounded text-slate-500">{si.stageQty}x</span>
                             <span className="text-[8px] text-slate-400 truncate max-w-[80px]">{si.name}</span>
                          </div>
                        ))}
                        {stageItems.length > 2 && <span className="text-[7px] text-indigo-400 font-black">+{stageItems.length - 2} lagi</span>}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-right">
                       <div className="font-black text-indigo-600 leading-none">Rp {stageTotal.toLocaleString()}</div>
                    </td>
                    <td className="px-5 py-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        {activeTab === 'masuk' && (
                          <button 
                            onClick={(e) => { 
                              e.stopPropagation(); 
                              setProgressOrder(o); 
                              setProgressMode('START'); 
                              setProgressQtys(Object.fromEntries(o.items.map(i => [i.id, '']))); 
                            }} 
                            className="bg-emerald-600 text-white px-3 py-1 rounded-lg text-[8px] font-black uppercase shadow-sm hover:bg-emerald-700 transition-all"
                          >
                            Kerja
                          </button>
                        )}
                        {activeTab === 'dikerjakan' && (
                          <div className="flex gap-1">
                            <button 
                              onClick={(e) => { 
                                e.stopPropagation(); 
                                setProgressOrder(o); 
                                setProgressMode('SHIP'); 
                                setProgressQtys(Object.fromEntries(o.items.map(i => [i.id, '']))); 
                              }} 
                              className="bg-indigo-600 text-white px-3 py-1 rounded-lg text-[8px] font-black uppercase shadow-sm hover:bg-indigo-700"
                            >
                              Kirim
                            </button>
                            <button 
                              title="Batal Kerjakan"
                              onClick={async (e) => { 
                                e.stopPropagation(); 
                                if (requestConfirm) {
                                  requestConfirm(
                                    'Reset Antrian',
                                    'Kembalikan semua barang ke antrian Masuk?',
                                    async () => {
                                      const resetItems = o.items.map(i => ({ ...i, processingQuantity: 0 }));
                                      await onUpdateOrder({
                                        ...o,
                                        items: resetItems,
                                        downPayment: 0,
                                        depositUsed: 0,
                                        total: o.subtotal,
                                        payments: []
                                      });
                                      onNotify("Antrian produksi dibatalkan & hitungan direset", "info");
                                    }
                                  );
                                } else if (confirm("Kembalikan semua barang ke antrian Masuk?")) {
                                  const resetItems = o.items.map(i => ({ ...i, processingQuantity: 0 }));
                                  await onUpdateOrder({
                                    ...o,
                                    items: resetItems,
                                    downPayment: 0,
                                    depositUsed: 0,
                                    total: o.subtotal,
                                    payments: []
                                  });
                                  onNotify("Antrian produksi dibatalkan & hitungan direset", "info");
                                }
                              }} 
                              className="bg-slate-100 text-slate-400 p-1 rounded-lg hover:text-amber-600 hover:bg-amber-50 transition-all"
                            >
                              <Clock size={12} />
                            </button>
                          </div>
                        )}
                        {activeTab === 'dikirim' && (
                          <div className="flex gap-1">
                            <div className="flex flex-col gap-1 min-w-[150px]">
                             {(shipmentsByOrder[o.id] || []).filter((shipment: any) => shipment.status !== 'PAID').map((shipment: any) => (
                               <div key={shipment.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1">
                                 <div className="text-left"><div className="font-black text-[8px] text-slate-700">{shipment.invoice_number}</div><div className="text-[7px] text-slate-400">Rp {Number(shipment.subtotal).toLocaleString('id-ID')}</div></div>
                                 {shipment.status === 'PAID' ? <span className="text-[7px] font-black text-emerald-600">LUNAS</span> : <button disabled={settlingShipmentId !== null} onClick={(e) => { e.stopPropagation(); void handleSettleShipment(shipment, o); }} className="bg-emerald-600 text-white px-2.5 py-1 rounded-lg text-[8px] font-black uppercase disabled:opacity-50">{settlingShipmentId === shipment.id ? '...' : 'Lunas'}</button>}
                               </div>
                             ))}
                             {!(shipmentsByOrder[o.id] || []).some((shipment: any) => shipment.status !== 'PAID') && <span className="text-[7px] text-slate-400">Semua nota sudah masuk Buku Nota</span>}
                           </div>
                             <button 
                               title="Batal Kirim (Reset)"
                               disabled={!shipmentsLoaded || shipmentLoadError || (shipmentsByOrder[o.id] || []).length > 0}
                               onClick={async (e) => {
                                 e.stopPropagation();
                                 if (requestConfirm) {
                                   requestConfirm(
                                     'Reset Pengiriman',
                                     'Tarik kembali semua barang yang sudah dikirim? (Status & Hitungan akan direset)',
                                     async () => {
                                       try {
                                         const resetItems = o.items.map(i => ({ 
                                           ...i, 
                                           processingQuantity: i.processingQuantity + i.shippedQuantity,
                                           shippedQuantity: 0 
                                         }));
        
                                         const finalOrder: Order = {
                                           ...o,
                                           items: resetItems,
                                           status: OrderStatus.PENDING,
                                           payments: [],
                                           downPayment: 0,
                                           depositUsed: 0,
                                           total: o.subtotal
                                         };
        
                                         await onUpdateOrder(finalOrder);
                                         onNotify("Pengiriman ditarik & data keuangan direset", "info");
                                       } catch (err: any) {
                                         onNotify(`Gagal reset: ${err.message}`, "error");
                                       }
                                     },
                                     'danger'
                                   );
                                 } else if (confirm("Tarik kembali semua barang yang sudah dikirim? (Status & Hitungan akan direset)")) {
                                   try {
                                     const resetItems = o.items.map(i => ({ 
                                       ...i, 
                                       processingQuantity: i.processingQuantity + i.shippedQuantity,
                                       shippedQuantity: 0 
                                     }));
    
                                     const finalOrder: Order = {
                                       ...o,
                                       items: resetItems,
                                       status: OrderStatus.PENDING,
                                       payments: [],
                                       downPayment: 0,
                                       depositUsed: 0,
                                       total: o.subtotal
                                     };
    
                                     await onUpdateOrder(finalOrder);
                                     onNotify("Pengiriman ditarik & data keuangan direset", "info");
                                   } catch (err: any) {
                                     onNotify("Gagal: " + err.message, "error");
                                   }
                                 }
                               }}

                                className="bg-slate-100 text-slate-400 p-1.5 rounded-lg hover:text-amber-600 hover:bg-amber-50"
                            >
                               <RotateCcw size={13} />
                            </button>
                          </div>
                        )}
                        <div className="w-px h-4 bg-slate-100 mx-1"></div>
                        <button onClick={(e) => { e.stopPropagation(); setEditingOrder(o); setIsFormOpen(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="text-indigo-400 hover:text-indigo-600 p-1.5 hover:bg-indigo-50 rounded-lg transition-all"><Edit2 size={13} /></button>
                        <button onClick={(e) => { e.stopPropagation(); onDeleteOrder(o.id); }} className="text-rose-300 hover:text-rose-600 p-1.5 hover:bg-rose-50 rounded-lg transition-all"><Trash2 size={13}/></button>
                      </div>
                    </td>
                </tr>
                  );
                })}
              </tbody>
          </table>
        </div>
      </div>

      {settlementTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
          <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="border-b border-slate-100 px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="inline-flex rounded-full bg-emerald-50 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700">Pelunasan Nota</span>
                  <h3 className="mt-2 text-lg font-bold text-slate-900">Konfirmasi Pembayaran</h3>
                  <p className="mt-1 text-xs text-slate-500">{settlementTarget.order.customerName} · {settlementTarget.shipment.invoice_number}</p>
                </div>
                <button type="button" disabled={!!settlingShipmentId} onClick={() => setSettlementTarget(null)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={18}/></button>
              </div>
            </div>
            <div className="space-y-4 px-6 py-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Subtotal nota ini</p>
                <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Rp {Number(settlementTarget.shipment.subtotal).toLocaleString('id-ID')}</p>
                <p className="mt-1 text-[11px] text-slate-500">Pelunasan hanya berlaku untuk nota pengiriman ini.</p>
              </div>
              <div>
                <label className="mb-2 block text-xs font-semibold text-slate-700">Transfer diterima (Rp)</label>
                <input type="text" inputMode="numeric" value={settlementCash === '' ? '' : Number(settlementCash).toLocaleString('id-ID')} onChange={e => setSettlementCash(e.target.value.replace(/\D/g, ''))} className="w-full rounded-xl border border-slate-300 px-4 py-3 text-lg font-semibold text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100" placeholder="Contoh: 2.000.000" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-indigo-100 bg-indigo-50 p-3"><p className="text-[10px] font-semibold text-indigo-700">Perkiraan sisa DP</p><p className="mt-1 text-base font-bold text-indigo-900">Rp {Math.max(0, state.deposits.filter(d => d.customerId === settlementTarget.order.customerId).reduce((sum,d) => sum + Math.max(0, Number(d.amount||0)-Number(d.usedAmount||0)),0) - Math.max(0, (Number(settlementTarget.shipment.subtotal)||0) - (Number(settlementCash)||0))).toLocaleString('id-ID')}</p></div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-[10px] font-semibold text-slate-600">Saldo DP tersedia</p><p className="mt-1 text-base font-bold text-slate-900">Rp {state.deposits.filter(d => d.customerId === settlementTarget.order.customerId).reduce((sum,d) => sum + Math.max(0, Number(d.amount||0)-Number(d.usedAmount||0)),0).toLocaleString('id-ID')}</p></div>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500">Perkiraan sisa DP dihitung setelah kekurangan pembayaran nota ditutup dari saldo DP. Nilai akhir mengikuti hasil transaksi. QTY yang masih berada di tab Kerja tidak ikut dilunasi.</p>
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 bg-slate-50/70 px-6 py-4 sm:flex-row sm:justify-end">
              <button type="button" disabled={!!settlingShipmentId} onClick={() => setSettlementTarget(null)} className="rounded-xl border border-slate-200 bg-white px-5 py-3 text-xs font-semibold text-slate-600 hover:bg-slate-100">Batal</button>
              <button type="button" disabled={!!settlingShipmentId || !settlementCash || Number(settlementCash)<0 || Number(settlementCash)>Number(settlementTarget.shipment.subtotal)} onClick={() => void submitShipmentSettlement()} className="rounded-xl bg-emerald-600 px-5 py-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">{settlingShipmentId ? 'Memproses...' : 'Konfirmasi & LUNAS'}</button>
            </div>
          </div>
        </div>
      )}
      {/* Progress Update Modal */}
      {progressOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl overflow-hidden border border-slate-200 animate-in zoom-in-95 duration-200">
            <div className="px-5 py-5 md:px-7 border-b border-slate-100 flex justify-between items-center bg-white">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {progressMode === 'START' ? 'Pindahkan ke Produksi' : 'Kirim Barang'}
                </h3>
                <p className="text-xs text-slate-500 mt-1">{progressOrder.customerName} · Nota {progressOrder.invoiceNumber}</p><p className="text-[11px] text-slate-400 mt-1">{progressMode === 'START' ? 'Tentukan QTY yang akan masuk proses produksi.' : 'Tentukan QTY yang benar-benar akan dikirim. QTY yang tersisa tetap berada di tab Kerja.'}</p>
              </div>
              <button 
                onClick={() => setProgressOrder(null)} 
                className="p-2 text-slate-300 hover:text-rose-500 transition-all rounded-xl hover:bg-rose-50"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleSaveProgress} className="p-5 md:p-7 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="space-y-4">
                {progressOrder.items.map((item) => {
                  const available = progressMode === 'START' 
                    ? item.quantity - item.processingQuantity - item.shippedQuantity
                    : item.processingQuantity;
                  
                  if (available <= 0 && progressMode === 'START') return null;
                  if (available <= 0 && progressMode === 'SHIP') {
                     // Check if it's already shipped but still in "Dikerjakan" tab logic? 
                     // No, if available in processing is 0, we can't ship more.
                     return null;
                  }

                  return (
                    <div key={item.id} className="flex items-center justify-between gap-4 p-4 bg-white border border-slate-200 rounded-xl hover:border-indigo-200 transition-colors">
                      <div className="flex-1">
                        <p className="text-sm font-semibold text-slate-800 mb-1">{item.name}</p>
                        <p className="text-[9px] font-bold text-slate-400 uppercase tracking-tighter">
                          {progressMode === 'START' 
                            ? `Tersisa di Masuk: ${available}` 
                            : `Tersedia di Produksi: ${available}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                         <div className="flex items-center gap-1.5 mr-2">
                           <input 
                             type="checkbox" 
                             id={`all_${item.id}`}
                             className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                             checked={Number(progressQtys[item.id]) === available}
                             onChange={(e) => {
                               if (e.target.checked) {
                                 setProgressQtys({ ...progressQtys, [item.id]: available });
                               } else {
                                 setProgressQtys({ ...progressQtys, [item.id]: '' });
                               }
                             }}
                           />
                           <label htmlFor={`all_${item.id}`} className="text-[9px] font-black text-slate-400 cursor-pointer uppercase">Semua</label>
                         </div>
                         <input 
                           type="number" 
                           max={available}
                           min={0}
                           placeholder="0"
                           className="w-24 px-3 py-2.5 rounded-lg bg-white border border-slate-300 font-semibold text-sm text-center focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                           value={progressQtys[item.id] ?? ''}
                           onChange={e => {
                             const val = e.target.value;
                             const num = Number(val);
                             setProgressQtys({ ...progressQtys, [item.id]: val === '' ? '' : (isNaN(num) ? 0 : Math.min(available, num)) });
                           }}
                         />
                      </div>
                    </div>
                  );
                })}
              </div>



              <div className="pt-4 border-t border-slate-100 flex justify-end">
                 <button 
                   type="submit" 
                   disabled={isSubmitting}
                   className="bg-indigo-600 text-white px-6 py-3 rounded-xl font-bold text-xs shadow-sm hover:bg-indigo-700 transition-all disabled:opacity-50"
                 >
                   {isSubmitting ? 'Menyimpan...' : (progressMode === 'START' ? 'Simpan ke Kerja' : 'Konfirmasi & Buat Nota Pengiriman')}
                 </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default OrderManager;