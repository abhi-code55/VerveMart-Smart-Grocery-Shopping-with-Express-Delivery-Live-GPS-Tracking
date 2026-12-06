import React, { useEffect, useState } from 'react';
import {
  Activity,
  Check,
  MapPin,
  Shield,
  Tag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getSocket } from '../../lib/socket';
import { CATEGORY_IMAGES } from '../../data/seedData';
import { AdminFleetMap } from '../maps/GoogleMapsWrapper';
import {
  Category,
  Coupon,
  DeliveryPartner,
  DeliverySlot,
  Order,
  ServiceZone,
  Store,
  SupportTicket,
  TelemetryUpdate,
} from '../../types';

interface AdminDashboardViewProps {
  apiKey: string;
  isAdmin: boolean;
  stores: Store[];
  categories: Category[];
  orders: Order[];
  partners: DeliveryPartner[];
  coupons: Coupon[];
  zones: ServiceZone[];
  slots: DeliverySlot[];
  tickets: SupportTicket[];
  auditLogs: Array<{ id: string; actorEmail?: string; action: string; targetType: string; targetId: string; details: string }>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  apiKey,
  isAdmin,
  stores,
  categories,
  orders,
  partners,
  coupons,
  zones,
  slots,
  tickets,
  auditLogs,
  onNotify,
}) => {
  const [tab, setTab] = useState<'fleet' | 'orders' | 'partners' | 'categories' | 'zones' | 'coupons' | 'tickets' | 'audit'>('fleet');
  const [liveFleet, setLiveFleet] = useState<TelemetryUpdate[]>([]);

  const [newCat, setNewCat] = useState({ name: '', group: 'Fresh Produce', sortOrder: 40 });
  const [newZone, setNewZone] = useState({
    name: '',
    city: 'Bengaluru',
    centerLat: 12.9716,
    centerLng: 77.5946,
    radiusKm: 20,
    baseFee: 25,
    perKmFee: 6,
  });
  const [newCoupon, setNewCoupon] = useState({
    code: '',
    title: '',
    discountType: 'percentage' as 'percentage' | 'fixed',
    value: 15,
    minOrderAmount: 299,
    maxDiscount: 120,
  });
  const [newSlot, setNewSlot] = useState({
    label: '',
    startTime: '20:00',
    endTime: '22:00',
    maxOrders: 40,
    fee: 0,
  });
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isAdmin) return;
    const socket = getSocket();
    socket.emit('join:admin');

    const handleSnapshot = (list: TelemetryUpdate[]) => setLiveFleet(list || []);
    const handleLocation = (rec: TelemetryUpdate) => {
      setLiveFleet((prev) => {
        const filtered = prev.filter((item) => item.orderId !== rec.orderId);
        return [rec, ...filtered];
      });
    };
    const handleStop = ({ orderId }: { orderId: string }) => {
      setLiveFleet((prev) => prev.filter((item) => item.orderId !== orderId));
    };

    socket.on('admin:active_deliveries', handleSnapshot);
    socket.on('order:location', handleLocation);
    socket.on('order:tracking_stopped', handleStop);

    return () => {
      socket.off('admin:active_deliveries', handleSnapshot);
      socket.off('order:location', handleLocation);
      socket.off('order:tracking_stopped', handleStop);
    };
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
        <Shield className="w-8 h-8 text-amber-600 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Admin Access Restricted</h2>
        <p className="text-xs text-slate-500">
          Platform-wide fleet monitoring, category CRUD, partner verification, and refund controls require administrator credentials.
        </p>
      </div>
    );
  }

  const writeAudit = async (action: string, targetType: string, targetId: string, details: string) => {
    if (!auth.currentUser) return;
    try {
      await addDoc(collection(db, 'auditLogs'), {
        actorUid: auth.currentUser.uid,
        ...(auth.currentUser.email ? { actorEmail: auth.currentUser.email } : {}),
        action,
        targetType,
        targetId,
        details,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal
    }
  };

  const handleVerifyPartner = async (partner: DeliveryPartner, status: 'verified' | 'rejected') => {
    try {
      await updateDoc(doc(db, 'deliveryPartners', partner.id), {
        verificationStatus: status,
        updatedAt: serverTimestamp(),
      });
      await writeAudit(`partner_${status}`, 'deliveryPartner', partner.id, `Set status to ${status}`);
      onNotify(`${partner.fullName} marked ${status}.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `deliveryPartners/${partner.id}`);
    }
  };

  const handleProcessRefund = async (order: Order) => {
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;
      const res = await fetch('/api/payments/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          transactionId: order.transactionId || `tx_${order.id}`,
          amountInr: order.totalAmount,
          mode: order.paymentMode || 'demo',
        }),
      });
      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.error || 'Refund failed');
      }
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'refunded',
        paymentStatus: 'refunded',
        updatedAt: serverTimestamp(),
      });
      await writeAudit('order_refunded', 'order', order.id, `Refunded ₹${order.totalAmount}`);
      onNotify(`Refunded ₹${order.totalAmount} for ${order.orderNumber}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Refund error', 'error');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = newCat.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const id = `cat_${slug.replace(/-/g, '_')}_${Date.now()}`;
    try {
      await setDoc(doc(db, 'categories', id), {
        name: newCat.name.trim(),
        slug,
        group: newCat.group,
        sortOrder: Number(newCat.sortOrder),
        imageUrl: CATEGORY_IMAGES.produce,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setNewCat({ name: '', group: 'Fresh Produce', sortOrder: 40 });
      onNotify('Category added.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'categories');
    }
  };

  const handleMoveCategory = async (cat: Category, delta: number) => {
    try {
      await updateDoc(doc(db, 'categories', cat.id), {
        sortOrder: Math.max(0, cat.sortOrder + delta),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `categories/${cat.id}`);
    }
  };

  const handleDeleteCategory = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'categories', id));
      onNotify('Category deleted.', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `categories/${id}`);
    }
  };

  const handleAddZone = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = `zone_${Date.now()}`;
    try {
      await setDoc(doc(db, 'serviceZones', id), {
        name: newZone.name.trim(),
        city: newZone.city.trim(),
        centerLat: Number(newZone.centerLat),
        centerLng: Number(newZone.centerLng),
        radiusKm: Number(newZone.radiusKm),
        baseFee: Number(newZone.baseFee),
        perKmFee: Number(newZone.perKmFee),
        isActive: true,
        createdAt: serverTimestamp(),
      });
      setNewZone((p) => ({ ...p, name: '' }));
      onNotify('Service zone added.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'serviceZones');
    }
  };

  const handleAddSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = `slot_${Date.now()}`;
    try {
      await setDoc(doc(db, 'deliverySlots', id), {
        label: newSlot.label.trim(),
        startTime: newSlot.startTime,
        endTime: newSlot.endTime,
        maxOrders: Number(newSlot.maxOrders),
        bookedOrders: 0,
        fee: Number(newSlot.fee),
        isAsap: false,
        isActive: true,
        createdAt: serverTimestamp(),
      });
      setNewSlot((p) => ({ ...p, label: '' }));
      onNotify('Delivery slot created.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'deliverySlots');
    }
  };

  const handleAddCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = `coupon_${Date.now()}`;
    try {
      await setDoc(doc(db, 'coupons', id), {
        code: newCoupon.code.trim().toUpperCase(),
        title: newCoupon.title.trim(),
        discountType: newCoupon.discountType,
        value: Number(newCoupon.value),
        minOrderAmount: Number(newCoupon.minOrderAmount),
        maxDiscount: Number(newCoupon.maxDiscount),
        isActive: true,
        createdAt: serverTimestamp(),
      });
      setNewCoupon((p) => ({ ...p, code: '', title: '' }));
      onNotify('Coupon published.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'coupons');
    }
  };

  const handleReplyTicket = async (ticket: SupportTicket) => {
    const reply = (replyDrafts[ticket.id] || '').trim();
    if (!reply) return;
    try {
      await updateDoc(doc(db, 'supportTickets', ticket.id), {
        adminReply: reply,
        status: 'resolved',
        updatedAt: serverTimestamp(),
      });
      await writeAudit('ticket_resolved', 'supportTicket', ticket.id, 'Replied & resolved ticket');
      onNotify('Ticket resolved.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `supportTickets/${ticket.id}`);
    }
  };

  const gmv = orders
    .filter((o) => o.status !== 'cancelled' && o.status !== 'refunded')
    .reduce((sum, o) => sum + o.totalAmount, 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          Platform Admin Control Center
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Real-time fleet monitoring, refunds, category ordering, service zones, coupons, and audit trails.
        </p>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Platform GMV</div>
          <div className="text-2xl font-bold font-mono tabular-nums mt-1">₹{gmv}</div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Live Active Riders</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 mt-1">
            {liveFleet.length}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Stores / Categories</div>
          <div className="text-2xl font-bold font-mono tabular-nums mt-1">
            {stores.length} / {categories.length}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Open Support Tickets</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 mt-1">
            {tickets.filter((t) => t.status !== 'resolved').length}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        {(
          [
            ['fleet', 'Live Fleet Map', Activity],
            ['orders', `Orders & Refunds (${orders.length})`, Truck],
            ['partners', `Partners (${partners.length})`, Shield],
            ['categories', `Categories (${categories.length})`, Tag],
            ['zones', 'Zones & Slots', MapPin],
            ['coupons', 'Coupons', Tag],
            ['tickets', `Tickets (${tickets.length})`, Activity],
            ['audit', 'Audit Logs', Shield],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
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

      {tab === 'fleet' && (
        <div className="space-y-4">
          <AdminFleetMap
            apiKey={apiKey}
            stores={stores}
            activeDeliveries={liveFleet.map((d) => ({
              ...d,
              orderNumber: d.orderNumber || d.orderId,
            }))}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {liveFleet.map((d) => (
              <div
                key={d.orderId}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs flex justify-between"
              >
                <div>
                  <div className="font-bold">{d.orderNumber || d.orderId}</div>
                  <div className="text-slate-500">
                    {d.partnerName} · {d.isDemo ? 'Demo Tracking Mode' : 'Live Device GPS'}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div>{d.remainingDistanceKm} km</div>
                  <div className="text-emerald-600">{d.estimatedMinutes} min ETA</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'orders' && (
        <div className="space-y-2.5">
          {orders.map((o) => (
            <div
              key={o.id}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div>
                <div className="font-bold text-sm">
                  {o.orderNumber} · {o.storeName}
                </div>
                <div className="text-slate-500">
                  {o.customerName} · {o.status.replace(/_/g, ' ')} · Payment: {o.paymentStatus} · ₹{o.totalAmount}
                </div>
              </div>
              {o.paymentStatus !== 'refunded' && o.paymentMethod !== 'COD' && (
                <button
                  type="button"
                  onClick={() => handleProcessRefund(o)}
                  className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 dark:text-rose-300 font-semibold"
                >
                  Approve & Process Refund
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'partners' && (
        <div className="space-y-2.5">
          {partners.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No delivery partners registered yet.</div>
          ) : (
            partners.map((p) => (
              <div
                key={p.id}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <div className="font-bold text-sm">{p.fullName}</div>
                  <div className="text-slate-500 font-mono">
                    {p.vehicleType} ({p.vehicleNumber}) · License {p.licenseNumber} · Status: {p.verificationStatus}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleVerifyPartner(p, 'verified')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold inline-flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" /> Verify
                  </button>
                  <button
                    type="button"
                    onClick={() => handleVerifyPartner(p, 'rejected')}
                    className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 dark:text-rose-300 font-semibold inline-flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'categories' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddCategory}
            className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap gap-2 text-xs"
          >
            <input
              required
              value={newCat.name}
              onChange={(e) => setNewCat({ ...newCat, name: e.target.value })}
              placeholder="New Category Name"
              className="flex-1 min-w-44 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              required
              value={newCat.group}
              onChange={(e) => setNewCat({ ...newCat, group: e.target.value })}
              placeholder="Group"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              type="number"
              value={newCat.sortOrder}
              onChange={(e) => setNewCat({ ...newCat, sortOrder: Number(e.target.value) })}
              className="w-20 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
            <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold">
              Add Category
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {categories
              .slice()
              .sort((a, b) => a.sortOrder - b.sortOrder)
              .map((c) => (
                <div
                  key={c.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between text-xs"
                >
                  <div>
                    <span className="font-mono text-slate-400 mr-2">#{c.sortOrder}</span>
                    <span className="font-semibold">{c.name}</span>
                    <span className="text-slate-500 ml-2">({c.group})</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleMoveCategory(c, -1)}
                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveCategory(c, 1)}
                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCategory(c.id)}
                      className="p-1.5 text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {tab === 'zones' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <div className="space-y-3">
            <h3 className="text-sm font-bold">Service Zones ({zones.length})</h3>
            <form
              onSubmit={handleAddZone}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-2 gap-2"
            >
              <input
                required
                value={newZone.name}
                onChange={(e) => setNewZone({ ...newZone, name: e.target.value })}
                placeholder="Zone Name"
                className="col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                required
                value={newZone.city}
                onChange={(e) => setNewZone({ ...newZone, city: e.target.value })}
                placeholder="City"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                type="number"
                value={newZone.radiusKm}
                onChange={(e) => setNewZone({ ...newZone, radiusKm: Number(e.target.value) })}
                placeholder="Radius km"
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
              <button type="submit" className="col-span-2 py-2 rounded-lg bg-emerald-600 text-white font-semibold">
                Add Service Zone
              </button>
            </form>
            {zones.map((z) => (
              <div
                key={z.id}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex justify-between"
              >
                <div>
                  <div className="font-semibold">{z.name} ({z.city})</div>
                  <div className="font-mono text-slate-500">
                    Radius {z.radiusKm} km · Base ₹{z.baseFee} + ₹{z.perKmFee}/km
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-bold">Delivery Time Slots ({slots.length})</h3>
            <form
              onSubmit={handleAddSlot}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-2 gap-2"
            >
              <input
                required
                value={newSlot.label}
                onChange={(e) => setNewSlot({ ...newSlot, label: e.target.value })}
                placeholder="Slot Label (e.g. Late Night 8-10 PM)"
                className="col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <input
                value={newSlot.startTime}
                onChange={(e) => setNewSlot({ ...newSlot, startTime: e.target.value })}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
              <input
                value={newSlot.endTime}
                onChange={(e) => setNewSlot({ ...newSlot, endTime: e.target.value })}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
              <button type="submit" className="col-span-2 py-2 rounded-lg bg-emerald-600 text-white font-semibold">
                Add Delivery Slot
              </button>
            </form>
            {slots.map((sl) => (
              <div
                key={sl.id}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex justify-between"
              >
                <span className="font-semibold">{sl.label}</span>
                <span className="font-mono text-slate-500">
                  {sl.bookedOrders}/{sl.maxOrders} booked
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'coupons' && (
        <div className="space-y-4 text-xs">
          <form
            onSubmit={handleAddCoupon}
            className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-2 sm:grid-cols-5 gap-2"
          >
            <input
              required
              value={newCoupon.code}
              onChange={(e) => setNewCoupon({ ...newCoupon, code: e.target.value })}
              placeholder="CODE"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono uppercase"
            />
            <input
              required
              value={newCoupon.title}
              onChange={(e) => setNewCoupon({ ...newCoupon, title: e.target.value })}
              placeholder="Title"
              className="col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              type="number"
              value={newCoupon.value}
              onChange={(e) => setNewCoupon({ ...newCoupon, value: Number(e.target.value) })}
              placeholder="Discount"
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
            />
            <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold">
              Add Coupon
            </button>
          </form>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {coupons.map((c) => (
              <div
                key={c.id}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
              >
                <div className="font-mono font-bold text-emerald-600">{c.code}</div>
                <div className="font-semibold mt-0.5">{c.title}</div>
                <div className="text-slate-500 font-mono mt-1">
                  Min ₹{c.minOrderAmount} · Max ₹{c.maxDiscount}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'tickets' && (
        <div className="space-y-3 text-xs">
          {tickets.map((t) => (
            <div
              key={t.id}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2"
            >
              <div className="flex justify-between font-bold">
                <span>{t.subject} ({t.userEmail || t.userId})</span>
                <span className="uppercase font-mono text-emerald-600">{t.status}</span>
              </div>
              <p className="text-slate-500">{t.message}</p>
              {t.status !== 'resolved' && (
                <div className="flex gap-2">
                  <input
                    value={replyDrafts[t.id] || ''}
                    onChange={(e) => setReplyDrafts({ ...replyDrafts, [t.id]: e.target.value })}
                    placeholder="Write resolution reply..."
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    onClick={() => handleReplyTicket(t)}
                    className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold"
                  >
                    Resolve
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-2 text-xs">
          {auditLogs.map((log) => (
            <div
              key={log.id}
              className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex justify-between gap-3"
            >
              <div>
                <span className="font-mono font-semibold text-emerald-600">{log.action}</span> ·{' '}
                <span>{log.details}</span>
              </div>
              <div className="font-mono text-slate-400">{log.actorEmail || log.targetId}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
