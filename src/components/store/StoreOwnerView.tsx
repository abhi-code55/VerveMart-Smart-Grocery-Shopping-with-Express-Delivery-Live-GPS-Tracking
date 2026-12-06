import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Package,
  Plus,
  RefreshCw,
  Store as StoreIcon,
  Trash2,
  Users,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getSocket } from '../../lib/socket';
import { CATEGORY_IMAGES } from '../../data/seedData';
import { Category, Order, OrderStatus, Product, ProductUnit, Store } from '../../types';

interface StoreOwnerViewProps {
  userId?: string;
  isAdmin: boolean;
  stores: Store[];
  categories: Category[];
  products: Product[];
  orders: Order[];
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const UNITS: ProductUnit[] = [
  'Gram',
  'Kilogram',
  'Millilitre',
  'Litre',
  'Piece',
  'Packet',
  'Box',
  'Bottle',
  'Bundle',
];

export const StoreOwnerView: React.FC<StoreOwnerViewProps> = ({
  userId,
  isAdmin,
  stores,
  categories,
  products,
  orders,
  onNotify,
}) => {
  const ownedStores = useMemo(
    () => (isAdmin ? stores : stores.filter((s) => s.ownerUid === userId)),
    [stores, userId, isAdmin]
  );

  const [selectedStoreId, setSelectedStoreId] = useState<string>(ownedStores[0]?.id || '');
  const activeStore = ownedStores.find((s) => s.id === selectedStoreId) || ownedStores[0] || null;

  const [tab, setTab] = useState<'orders' | 'inventory' | 'settings' | 'staff' | 'analytics'>('orders');
  const [creatingStore, setCreatingStore] = useState(false);
  const [newStoreForm, setNewStoreForm] = useState({
    name: '',
    description: 'Neighborhood fresh produce, dairy, and grocery essentials hub.',
    address: 'Indiranagar 12th Main, Bengaluru',
    city: 'Bengaluru',
    lat: 12.9718,
    lng: 77.6412,
    serviceRadiusKm: 15,
    operatingHours: '07:00 AM - 11:00 PM',
  });

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [productForm, setProductForm] = useState({
    name: '',
    brand: '',
    description: '',
    categoryId: categories[0]?.id || 'cat_vegetables',
    price: 99,
    originalPrice: 120,
    availableQty: 25,
    unit: 'Packet' as ProductUnit,
    weight: '250 g',
    sku: `VM-${Math.floor(1000 + Math.random() * 9000)}`,
    barcode: '',
    isOrganic: false,
    expiryDate: '7 days',
  });

  const [subModalOrder, setSubModalOrder] = useState<Order | null>(null);
  const [subOriginalProdId, setSubOriginalProdId] = useState('');
  const [subAltProdId, setSubAltProdId] = useState('');

  const [staffForm, setStaffForm] = useState({
    uid: '',
    name: '',
    email: '',
    role: 'order_staff' as 'store_manager' | 'inventory_staff' | 'order_staff' | 'packing_staff',
  });

  if (!userId) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
        <StoreIcon className="w-8 h-8 text-emerald-600 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Store Owner Dashboard</h2>
        <p className="text-xs text-slate-500">
          Sign in with Google to open a neighborhood grocery store, manage SKUs, process orders, and coordinate deliveries.
        </p>
      </div>
    );
  }

  const handleCreateStore = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingStore(true);
    try {
      const storeId = `store_${userId.slice(0, 8)}_${Date.now()}`;
      await setDoc(doc(db, 'stores', storeId), {
        name: newStoreForm.name.trim(),
        ownerUid: userId,
        description: newStoreForm.description.trim(),
        address: newStoreForm.address.trim(),
        city: newStoreForm.city.trim(),
        lat: Number(newStoreForm.lat),
        lng: Number(newStoreForm.lng),
        serviceRadiusKm: Number(newStoreForm.serviceRadiusKm),
        operatingHours: newStoreForm.operatingHours.trim(),
        isOpen: true,
        rating: 4.8,
        deliveryTimeBaseMin: 12,
        baseDeliveryFee: 25,
        freeDeliveryThreshold: 499,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSelectedStoreId(storeId);
      setNewStoreForm((p) => ({ ...p, name: '' }));
      onNotify('Store created and activated!', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'stores');
    } finally {
      setCreatingStore(false);
    }
  };

  if (!activeStore) {
    return (
      <div className="max-w-xl mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Launch Your VerveMart Store
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Create your neighborhood store to add grocery inventory and fulfill real-time customer orders.
          </p>
        </div>
        <form onSubmit={handleCreateStore} className="space-y-3 text-xs">
          <input
            required
            value={newStoreForm.name}
            onChange={(e) => setNewStoreForm({ ...newStoreForm, name: e.target.value })}
            placeholder="Store Name (e.g. GreenBasket Indiranagar)"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <input
            required
            value={newStoreForm.address}
            onChange={(e) => setNewStoreForm({ ...newStoreForm, address: e.target.value })}
            placeholder="Street Address"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <div className="grid grid-cols-2 gap-3">
            <input
              required
              value={newStoreForm.city}
              onChange={(e) => setNewStoreForm({ ...newStoreForm, city: e.target.value })}
              placeholder="City"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              required
              type="number"
              min={1}
              max={50}
              value={newStoreForm.serviceRadiusKm}
              onChange={(e) => setNewStoreForm({ ...newStoreForm, serviceRadiusKm: Number(e.target.value) })}
              placeholder="Service Radius (km)"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={creatingStore}
            className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
          >
            {creatingStore ? 'Creating Store...' : 'Create Store'}
          </button>
        </form>
      </div>
    );
  }

  const storeProducts = products.filter((p) => p.storeId === activeStore.id);
  const lowStockProducts = storeProducts.filter(
    (p) => p.availableQty <= (p.lowStockThreshold ?? 8)
  );
  const storeOrders = orders.filter((o) => o.storeId === activeStore.id);

  const handleOrderStatus = async (order: Order, nextStatus: OrderStatus, reason?: string) => {
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        status: nextStatus,
        ...(reason ? { rejectionReason: reason } : {}),
        ...(nextStatus === 'cancelled' && order.paymentStatus === 'paid'
          ? { paymentStatus: 'refund_processing' }
          : {}),
        updatedAt: serverTimestamp(),
      });
      getSocket().emit('order:status:emit', {
        orderId: order.id,
        storeId: order.storeId,
        status: nextStatus,
      });
      onNotify(`Order ${order.orderNumber} → ${nextStatus.replace(/_/g, ' ')}`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const cat = categories.find((c) => c.id === productForm.categoryId) || categories[0];
    const price = Number(productForm.price);
    const originalPrice = Math.max(price, Number(productForm.originalPrice));
    const discountPercent =
      originalPrice > price ? Math.round(((originalPrice - price) / originalPrice) * 100) : 0;
    const qty = Math.max(0, Number(productForm.availableQty));
    const stockStatus = qty === 0 ? 'out_of_stock' : qty <= 8 ? 'low_stock' : 'in_stock';

    try {
      const prodId = `prod_${Date.now()}`;
      await setDoc(doc(db, 'products', prodId), {
        name: productForm.name.trim(),
        description: productForm.description.trim() || `${productForm.name.trim()} fresh grocery item.`,
        brand: productForm.brand.trim() || activeStore.name,
        categoryId: cat?.id || 'cat_vegetables',
        categoryName: cat?.name || 'Vegetables',
        storeId: activeStore.id,
        storeOwnerId: activeStore.ownerUid,
        storeName: activeStore.name,
        price,
        originalPrice,
        discountPercent,
        availableQty: qty,
        reservedQty: 0,
        soldQty: 0,
        unit: productForm.unit,
        weight: productForm.weight.trim() || '500 g',
        sku: productForm.sku.trim(),
        ...(productForm.barcode.trim() ? { barcode: productForm.barcode.trim() } : {}),
        stockStatus,
        rating: 4.8,
        reviewCount: 0,
        isOrganic: productForm.isOrganic,
        expiryDate: productForm.expiryDate.trim(),
        imageUrl: cat?.imageUrl || CATEGORY_IMAGES.produce,
        deliveryAvailable: true,
        lowStockThreshold: 8,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setProductModalOpen(false);
      onNotify('Product added to store inventory.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'products');
    }
  };

  const handleAdjustStock = async (prod: Product, delta: number) => {
    const nextQty = Math.max(0, prod.availableQty + delta);
    const nextStatus = nextQty === 0 ? 'out_of_stock' : nextQty <= (prod.lowStockThreshold ?? 8) ? 'low_stock' : 'in_stock';
    try {
      await updateDoc(doc(db, 'products', prod.id), {
        availableQty: nextQty,
        stockStatus: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `products/${prod.id}`);
    }
  };

  const handleDeleteProduct = async (prodId: string) => {
    try {
      await deleteDoc(doc(db, 'products', prodId));
      onNotify('Product removed from catalog.', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `products/${prodId}`);
    }
  };

  const handleSendSubstitution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subModalOrder) return;
    const orig = subModalOrder.items.find((i) => i.productId === subOriginalProdId) || subModalOrder.items[0];
    const alt = storeProducts.find((p) => p.id === subAltProdId);
    if (!orig || !alt) {
      onNotify('Select both the unavailable item and a replacement SKU.', 'error');
      return;
    }
    try {
      await updateDoc(doc(db, 'orders', subModalOrder.id), {
        substitutionRequest: {
          originalProductId: orig.productId,
          originalProductName: orig.name,
          originalPrice: orig.price,
          substituteProductId: alt.id,
          substituteProductName: alt.name,
          substitutePrice: alt.price,
          status: 'pending',
          requestedAt: new Date().toISOString(),
        },
        updatedAt: serverTimestamp(),
      });
      getSocket().emit('substitution:emit', {
        orderId: subModalOrder.id,
        storeId: subModalOrder.storeId,
        status: 'pending',
      });
      setSubModalOrder(null);
      onNotify('Substitution request sent to customer for approval.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${subModalOrder.id}`);
    }
  };

  const handleToggleStoreOpen = async () => {
    try {
      await updateDoc(doc(db, 'stores', activeStore.id), {
        isOpen: !activeStore.isOpen,
        updatedAt: serverTimestamp(),
      });
      onNotify(!activeStore.isOpen ? 'Store is now Open.' : 'Store paused (Closed).', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `stores/${activeStore.id}`);
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffForm.uid || !staffForm.name || !staffForm.email) return;
    try {
      await setDoc(doc(collection(db, 'stores', activeStore.id, 'staff'), staffForm.uid.trim()), {
        uid: staffForm.uid.trim(),
        name: staffForm.name.trim(),
        email: staffForm.email.trim(),
        role: staffForm.role,
        permissions: [staffForm.role],
        createdAt: serverTimestamp(),
      });
      setStaffForm({ uid: '', name: '', email: '', role: 'order_staff' });
      onNotify('Store staff member added with RBAC role.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `stores/${activeStore.id}/staff`);
    }
  };

  const totalRevenue = storeOrders
    .filter((o) => o.status !== 'cancelled' && o.status !== 'refunded')
    .reduce((sum, o) => sum + o.totalAmount, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">{activeStore.name}</h1>
            <span className={`text-xs font-semibold ${activeStore.isOpen ? 'text-emerald-600' : 'text-rose-600'}`}>
              · {activeStore.isOpen ? 'Open' : 'Paused'}
            </span>
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {activeStore.address} · Radius {activeStore.serviceRadiusKm} km · {activeStore.operatingHours}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ownedStores.length > 1 && (
            <select
              value={activeStore.id}
              onChange={(e) => setSelectedStoreId(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium"
            >
              {ownedStores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={handleToggleStoreOpen}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold"
          >
            {activeStore.isOpen ? 'Pause Store' : 'Open Store'}
          </button>
          <button
            type="button"
            onClick={() => setProductModalOpen(true)}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> Add Product
          </button>
        </div>
      </div>

      {/* Low Stock Alert */}
      {lowStockProducts.length > 0 && (
        <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Low stock alert on {lowStockProducts.length} item(s):{' '}
            {lowStockProducts.map((p) => `${p.name} (${p.availableQty})`).join(', ')}
          </span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        {(
          [
            ['orders', `Orders (${storeOrders.length})`, Package],
            ['inventory', `Inventory (${storeProducts.length})`, StoreIcon],
            ['analytics', 'Revenue & Analytics', BarChart3],
            ['staff', 'Staff RBAC', Users],
            ['settings', 'Store Settings', RefreshCw],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
              tab === key
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Orders Tab */}
      {tab === 'orders' && (
        <div className="space-y-3">
          {storeOrders.length === 0 ? (
            <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500">
              No orders assigned to {activeStore.name} yet.
            </div>
          ) : (
            storeOrders.map((order) => (
              <div
                key={order.id}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                      {order.orderNumber}
                    </span>
                    <span className="text-slate-400 mx-2">·</span>
                    <span className="text-slate-600 dark:text-slate-400">
                      {order.customerName} ({order.customerPhone})
                    </span>
                    <span className="text-slate-400 mx-2">·</span>
                    <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                      ₹{order.totalAmount}
                    </span>
                  </div>
                  <div className="font-mono uppercase text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    {order.status.replace(/_/g, ' ')}
                  </div>
                </div>

                <div className="text-xs text-slate-500">
                  Items: {order.items.map((i) => `${i.name} × ${i.quantity}`).join(', ')}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {(
                    [
                      ['store_accepted', 'Accept'],
                      ['preparing_order', 'Prepare'],
                      ['packing', 'Pack'],
                      ['ready_for_pickup', 'Ready for Pickup'],
                    ] as Array<[OrderStatus, string]>
                  ).map(([st, lbl]) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => handleOrderStatus(order, st)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium ${
                        order.status === st
                          ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={() => {
                      setSubModalOrder(order);
                      setSubOriginalProdId(order.items[0]?.productId || '');
                      setSubAltProdId(storeProducts[0]?.id || '');
                    }}
                    className="px-3 py-1.5 rounded-lg border border-amber-300 text-amber-800 dark:text-amber-300 text-xs font-medium"
                  >
                    Propose Substitution
                  </button>

                  {!['delivered', 'cancelled', 'refunded'].includes(order.status) && (
                    <button
                      type="button"
                      onClick={() => handleOrderStatus(order, 'cancelled', 'Out of stock at store')}
                      className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 dark:text-rose-300 text-xs font-medium"
                    >
                      Reject Order
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Inventory Tab */}
      {tab === 'inventory' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="p-3.5 font-semibold">Product</th>
                <th className="p-3.5 font-semibold">SKU / Barcode</th>
                <th className="p-3.5 font-semibold">Price</th>
                <th className="p-3.5 font-semibold">Stock</th>
                <th className="p-3.5 font-semibold">Status</th>
                <th className="p-3.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {storeProducts.map((p) => (
                <tr key={p.id}>
                  <td className="p-3.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{p.name}</div>
                    <div className="text-slate-500">
                      {p.brand} · {p.categoryName} · {p.weight}
                    </div>
                  </td>
                  <td className="p-3.5 font-mono text-slate-500">
                    <div>{p.sku}</div>
                    <div>{p.barcode || '—'}</div>
                  </td>
                  <td className="p-3.5 font-mono tabular-nums font-semibold">₹{p.price}</td>
                  <td className="p-3.5">
                    <div className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                      <button
                        type="button"
                        onClick={() => handleAdjustStock(p, -1)}
                        className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700"
                      >
                        -
                      </button>
                      <span className="w-8 text-center font-semibold">{p.availableQty}</span>
                      <button
                        type="button"
                        onClick={() => handleAdjustStock(p, 5)}
                        className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700"
                      >
                        +5
                      </button>
                    </div>
                  </td>
                  <td className="p-3.5 font-medium capitalize">{p.stockStatus.replace(/_/g, ' ')}</td>
                  <td className="p-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleDeleteProduct(p.id)}
                      className="p-1.5 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      aria-label="Delete product"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Analytics Tab */}
      {tab === 'analytics' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="text-xs text-slate-500">Gross Store Revenue</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              ₹{totalRevenue}
            </div>
          </div>
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="text-xs text-slate-500">Total Store Orders</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {storeOrders.length}
            </div>
          </div>
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="text-xs text-slate-500">Active SKUs</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {storeProducts.length}
            </div>
          </div>
        </div>
      )}

      {/* Staff RBAC Tab */}
      {tab === 'staff' && (
        <form
          onSubmit={handleAddStaff}
          className="max-w-lg p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 text-xs"
        >
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Assign Store Staff Role (RBAC)
          </h3>
          <input
            required
            value={staffForm.uid}
            onChange={(e) => setStaffForm({ ...staffForm, uid: e.target.value })}
            placeholder="Staff User UID"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
          />
          <input
            required
            value={staffForm.name}
            onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })}
            placeholder="Full Name"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <input
            required
            type="email"
            value={staffForm.email}
            onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })}
            placeholder="Staff Email"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <select
            value={staffForm.role}
            onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value as any })}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="store_manager">Store Manager</option>
            <option value="inventory_staff">Inventory Staff</option>
            <option value="order_staff">Order Staff</option>
            <option value="packing_staff">Packing Staff</option>
          </select>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
          >
            Save Staff Member
          </button>
        </form>
      )}

      {/* Store Settings Tab */}
      {tab === 'settings' && (
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2 text-xs">
          <div className="font-bold text-sm text-slate-900 dark:text-slate-100">Store Configuration</div>
          <div>Operating Hours: {activeStore.operatingHours}</div>
          <div>Service Radius: {activeStore.serviceRadiusKm} km</div>
          <div>Base Delivery Fee: ₹{activeStore.baseDeliveryFee} (Free above ₹{activeStore.freeDeliveryThreshold})</div>
        </div>
      )}

      {/* Add Product Modal */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateProduct}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-6 space-y-3 text-xs"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">Add New Grocery SKU</h3>
            <div className="grid grid-cols-2 gap-3">
              <input
                required
                value={productForm.name}
                onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                placeholder="Product Name"
                className="col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                required
                value={productForm.brand}
                onChange={(e) => setProductForm({ ...productForm, brand: e.target.value })}
                placeholder="Brand"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <select
                value={productForm.categoryId}
                onChange={(e) => setProductForm({ ...productForm, categoryId: e.target.value })}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                required
                type="number"
                min={1}
                value={productForm.price}
                onChange={(e) => setProductForm({ ...productForm, price: Number(e.target.value) })}
                placeholder="Selling Price ₹"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
              <input
                required
                type="number"
                min={1}
                value={productForm.originalPrice}
                onChange={(e) => setProductForm({ ...productForm, originalPrice: Number(e.target.value) })}
                placeholder="MRP ₹"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
              <input
                required
                type="number"
                min={0}
                value={productForm.availableQty}
                onChange={(e) => setProductForm({ ...productForm, availableQty: Number(e.target.value) })}
                placeholder="Available Stock Qty"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
              <select
                value={productForm.unit}
                onChange={(e) => setProductForm({ ...productForm, unit: e.target.value as ProductUnit })}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
              <input
                required
                value={productForm.weight}
                onChange={(e) => setProductForm({ ...productForm, weight: e.target.value })}
                placeholder="Weight / Pack Size (e.g. 500 g)"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                required
                value={productForm.sku}
                onChange={(e) => setProductForm({ ...productForm, sku: e.target.value })}
                placeholder="SKU"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={productForm.isOrganic}
                onChange={(e) => setProductForm({ ...productForm, isOrganic: e.target.checked })}
                className="accent-emerald-600"
              />
              Certified Organic
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold"
              >
                Save Product
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Substitution Modal */}
      {subModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSendSubstitution}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 text-xs"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Propose Product Substitution ({subModalOrder.orderNumber})
            </h3>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                Unavailable Item
              </label>
              <select
                value={subOriginalProdId}
                onChange={(e) => setSubOriginalProdId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {subModalOrder.items.map((item) => (
                  <option key={item.productId} value={item.productId}>
                    {item.name} (₹{item.price})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                Replacement Store SKU
              </label>
              <select
                value={subAltProdId}
                onChange={(e) => setSubAltProdId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {storeProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (₹{p.price} · Stock {p.availableQty})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSubModalOrder(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold"
              >
                Send to Customer
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
