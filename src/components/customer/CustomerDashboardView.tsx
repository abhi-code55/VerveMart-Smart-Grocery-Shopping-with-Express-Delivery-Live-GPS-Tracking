import React, { useMemo, useState } from 'react';
import {
  Bell,
  Heart,
  HelpCircle,
  MapPin,
  Package,
  RefreshCw,
  Tag,
  TrendingUp,
  User,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  Address,
  AppNotification,
  Coupon,
  Order,
  Product,
  SupportTicket,
  UserProfile,
} from '../../types';

interface CustomerDashboardViewProps {
  profile: UserProfile | null;
  addresses: Address[];
  orders: Order[];
  products: Product[];
  wishlistIds: string[];
  coupons: Coupon[];
  notifications: AppNotification[];
  tickets: SupportTicket[];
  onOpenAddressModal: () => void;
  onTrackOrder: (orderId: string) => void;
  onRepeatOrder: (order: Order) => void;
  onAddToCart: (product: Product) => void;
  onToggleWishlist: (productId: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const FAQS = [
  {
    q: 'How is live GPS delivery tracking verified?',
    a: 'When a delivery partner enables location sharing on an active trip, GPS coordinates stream over Socket.IO directly into your Google Map tracker with live distance and ETA.',
  },
  {
    q: 'What happens if an item goes out of stock while packing?',
    a: 'If you selected "Ask My Approval" at checkout, the store sends an instant substitution prompt in your order tracker where you can approve or reject for an automatic difference adjustment.',
  },
  {
    q: 'How do repeat orders handle price or stock changes?',
    a: 'Clicking Repeat Order validates each item against live catalog inventory, skips out-of-stock SKUs, and applies current store pricing before adding to your basket.',
  },
];

interface MonthlySpendingPoint {
  key: string;
  month: string;
  totalSpent: number;
  orderCount: number;
}

const MONTH_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  month: 'short',
  year: '2-digit',
});

function resolveOrderDate(order: Order): Date | null {
  const raw = order.createdAt;
  if (raw) {
    if (typeof raw.toDate === 'function') {
      const d = raw.toDate();
      if (!Number.isNaN(d.getTime())) return d;
    }
    if (typeof raw.seconds === 'number') {
      const d = new Date(raw.seconds * 1000);
      if (!Number.isNaN(d.getTime())) return d;
    }
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
      return raw;
    }
    if (typeof raw === 'string' || typeof raw === 'number') {
      const d = new Date(raw);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  if (order.scheduledFor) {
    const d = new Date(order.scheduledFor);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

export const CustomerDashboardView: React.FC<CustomerDashboardViewProps> = ({
  profile,
  addresses,
  orders,
  products,
  wishlistIds,
  coupons,
  notifications,
  tickets,
  onOpenAddressModal,
  onTrackOrder,
  onRepeatOrder,
  onAddToCart,
  onToggleWishlist,
  onNotify,
}) => {
  const [tab, setTab] = useState<'orders' | 'profile' | 'wishlist' | 'coupons' | 'notifications' | 'support'>('orders');
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [ticketForm, setTicketForm] = useState({
    category: 'General Support',
    subject: '',
    message: '',
  });
  const [submittingTicket, setSubmittingTicket] = useState(false);

  const [monthsRange, setMonthsRange] = useState<6 | 12 | 'all'>(6);
  const [orderFilter, setOrderFilter] = useState<'all' | 'active' | 'completed' | 'cancelled'>('all');

  const customerOrders = useMemo(
    () => (profile ? orders.filter((o) => o.customerId === profile.uid) : []),
    [orders, profile]
  );

  const orderFilterBuckets = useMemo(() => {
    const active: Order[] = [];
    const completed: Order[] = [];
    const cancelled: Order[] = [];

    for (const order of customerOrders) {
      if (order.status === 'delivered') {
        completed.push(order);
      } else if (
        order.status === 'cancelled' ||
        order.status === 'refund_processing' ||
        order.status === 'refunded'
      ) {
        cancelled.push(order);
      } else {
        active.push(order);
      }
    }

    return {
      all: customerOrders,
      active,
      completed,
      cancelled,
    };
  }, [customerOrders]);

  const filteredOrders = orderFilterBuckets[orderFilter];

  const spendingSummary = useMemo(() => {
    const validOrders = customerOrders.filter(
      (o) => !['cancelled', 'refunded'].includes(o.status)
    );
    const monthAgg: Record<string, { total: number; count: number }> = {};
    let latestDate = new Date();
    let earliestDate = new Date();

    for (const order of validOrders) {
      const dt = resolveOrderDate(order) || new Date();
      if (dt.getTime() > latestDate.getTime()) {
        latestDate = dt;
      }
      if (dt.getTime() < earliestDate.getTime()) {
        earliestDate = dt;
      }
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      if (!monthAgg[key]) {
        monthAgg[key] = { total: 0, count: 0 };
      }
      monthAgg[key].total += Number(order.totalAmount || 0);
      monthAgg[key].count += 1;
    }

    const anchorYear = latestDate.getFullYear();
    const anchorMonth = latestDate.getMonth();
    let totalMonths = monthsRange === 'all'
      ? Math.max(
          6,
          (anchorYear - earliestDate.getFullYear()) * 12 +
            (anchorMonth - earliestDate.getMonth()) +
            1
        )
      : monthsRange;
    if (totalMonths > 36) totalMonths = 36;

    const chartData: MonthlySpendingPoint[] = [];

    for (let offset = totalMonths - 1; offset >= 0; offset -= 1) {
      const d = new Date(anchorYear, anchorMonth - offset, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const agg = monthAgg[key] || { total: 0, count: 0 };
      chartData.push({
        key,
        month: MONTH_FORMATTER.format(d),
        totalSpent: Math.round(agg.total),
        orderCount: agg.count,
      });
    }

    const totalSpend = chartData.reduce((sum, pt) => sum + pt.totalSpent, 0);
    const qualifyingCount = chartData.reduce((sum, pt) => sum + pt.orderCount, 0);
    const currentKey = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    const currentMonthSpend = Math.round(monthAgg[currentKey]?.total || 0);
    const avgOrderValue = qualifyingCount > 0 ? Math.round(totalSpend / qualifyingCount) : 0;

    return {
      chartData,
      totalSpend,
      currentMonthSpend,
      avgOrderValue,
      qualifyingCount,
    };
  }, [customerOrders, monthsRange]);

  if (!profile) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
        <User className="w-8 h-8 text-emerald-600 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Customer Account</h2>
        <p className="text-xs text-slate-500">
          Sign in with Google to view your saved addresses, order history, wishlist, coupons, and support tickets.
        </p>
      </div>
    );
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        displayName: displayName.trim() || profile.displayName,
        phone: phone.trim(),
        updatedAt: serverTimestamp(),
      });
      onNotify('Profile updated.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleMarkNotificationRead = async (notifId: string) => {
    try {
      await updateDoc(doc(db, 'notifications', notifId), { isRead: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${notifId}`);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ticketForm.subject.trim().length < 3 || ticketForm.message.trim().length < 5) {
      onNotify('Enter a clear subject and message.', 'error');
      return;
    }
    setSubmittingTicket(true);
    try {
      await addDoc(collection(db, 'supportTickets'), {
        userId: profile.uid,
        userEmail: profile.email,
        category: ticketForm.category,
        subject: ticketForm.subject.trim(),
        message: ticketForm.message.trim(),
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTicketForm({ category: 'General Support', subject: '', message: '' });
      onNotify('Support ticket submitted.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'supportTickets');
    } finally {
      setSubmittingTicket(false);
    }
  };

  const wishlistProducts = products.filter((p) => wishlistIds.includes(p.id));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">{profile.displayName}</h1>
          <div className="text-xs text-slate-500 mt-0.5">
            {profile.email} · {addresses.length} Saved Addresses · {customerOrders.length} Orders
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenAddressModal}
          className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <MapPin className="w-3.5 h-3.5 text-emerald-600" />
          Manage Addresses
        </button>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        {(
          [
            ['orders', `Orders & Spending (${customerOrders.length})`, Package],
            ['wishlist', `Wishlist (${wishlistProducts.length})`, Heart],
            ['coupons', `Coupons (${coupons.length})`, Tag],
            ['notifications', `Alerts (${notifications.filter((n) => !n.isRead).length})`, Bell],
            ['support', 'Help & Support', HelpCircle],
            ['profile', 'Profile Settings', User],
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

      {tab === 'orders' && (
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 inline-flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                  Monthly Spending Pattern
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Monthly order totals aggregated from your purchase history
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {([
                  [6, '6 Months'],
                  [12, '12 Months'],
                  ['all', 'All Time'],
                ] as const).map(([range, label]) => (
                  <button
                    key={String(range)}
                    type="button"
                    onClick={() => setMonthsRange(range)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                      monthsRange === range
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800 py-3">
              <div className="py-1 sm:pr-4">
                <div className="text-xs text-slate-500">
                  {monthsRange === 'all' ? 'All-Time Total' : `${monthsRange}-Month Total`}
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  ₹{spendingSummary.totalSpend.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="py-1 sm:px-4">
                <div className="text-xs text-slate-500">This Month</div>
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                  ₹{spendingSummary.currentMonthSpend.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="py-1 sm:px-4">
                <div className="text-xs text-slate-500">Avg. Order Total</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  ₹{spendingSummary.avgOrderValue.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="py-1 sm:pl-4">
                <div className="text-xs text-slate-500">Orders in Range</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {spendingSummary.qualifyingCount}
                </div>
              </div>
            </div>

            {spendingSummary.qualifyingCount === 0 ? (
              <div className="h-56 flex flex-col items-center justify-center text-center px-4">
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                  No order spending history yet
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-sm">
                  Once you place your first grocery order, your monthly spending trend line will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="h-64 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <LineChart data={spendingSummary.chartData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.22} vertical={false} />
                    <XAxis
                      dataKey="month"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={{ stroke: '#cbd5e1', strokeOpacity: 0.4 }}
                      tickLine={false}
                    />
                    <YAxis
                      tickFormatter={(val: number) => `₹${val}`}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                      width={58}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const point = payload[0].payload as MonthlySpendingPoint;
                        return (
                          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 shadow-md text-xs space-y-1">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">{point.month}</div>
                            <div className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-bold">
                              ₹{point.totalSpent.toLocaleString('en-IN')}
                            </div>
                            <div className="text-slate-500 font-mono tabular-nums">
                              {point.orderCount} {point.orderCount === 1 ? 'order' : 'orders'}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="totalSpent"
                      name="Monthly Total"
                      stroke="#059669"
                      strokeWidth={2.5}
                      dot={{ r: 4, fill: '#059669', strokeWidth: 2, stroke: '#ffffff' }}
                      activeDot={{ r: 6, fill: '#059669', stroke: '#d1fae5', strokeWidth: 3 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">Order History</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Showing {filteredOrders.length} of {customerOrders.length}{' '}
                  {customerOrders.length === 1 ? 'order' : 'orders'}
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Filter order history by status"
                className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg"
              >
                {([
                  ['all', 'All', orderFilterBuckets.all.length],
                  ['active', 'Active', orderFilterBuckets.active.length],
                  ['completed', 'Completed', orderFilterBuckets.completed.length],
                  ['cancelled', 'Cancelled', orderFilterBuckets.cancelled.length],
                ] as const).map(([key, label, count]) => (
                  <button
                    key={key}
                    id={`order-filter-tab-${key}`}
                    type="button"
                    role="tab"
                    aria-selected={orderFilter === key}
                    aria-controls="customer-order-history-panel"
                    onClick={() => setOrderFilter(key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${
                      orderFilter === key
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <span>{label}</span>
                    <span
                      className={`font-mono tabular-nums text-[11px] ${
                        orderFilter === key
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div
              id="customer-order-history-panel"
              role="tabpanel"
              aria-labelledby={`order-filter-tab-${orderFilter}`}
              className="space-y-3"
            >
              {customerOrders.length === 0 ? (
                <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500">
                  You have not placed any grocery orders yet.
                </div>
              ) : filteredOrders.length === 0 ? (
                <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    No {orderFilter} orders found.
                  </p>
                  <button
                    type="button"
                    onClick={() => setOrderFilter('all')}
                    className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                  >
                    Show all orders
                  </button>
                </div>
              ) : (
                filteredOrders.map((o) => {
                  const isCompleted = o.status === 'delivered';
                  const isCancelled =
                    o.status === 'cancelled' ||
                    o.status === 'refund_processing' ||
                    o.status === 'refunded';

                  return (
                    <div
                      key={o.id}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-4"
                    >
                      <div className="space-y-1 text-xs">
                        <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                          {o.orderNumber} · {o.storeName}
                        </div>
                        <div className="text-slate-500">
                          {o.items.map((i) => `${i.name} × ${i.quantity}`).join(', ')}
                        </div>
                        <div className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                          Status:{' '}
                          <span
                            className={`font-semibold capitalize ${
                              isCompleted
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : isCancelled
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {o.status.replace(/_/g, ' ')}
                          </span>{' '}
                          · Payment: {o.paymentMethod} ({o.paymentStatus}) · Total: ₹{o.totalAmount}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onTrackOrder(o.id)}
                          className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                        >
                          {isCompleted || isCancelled ? 'View Details' : 'Track Live'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRepeatOrder(o)}
                          className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <RefreshCw className="w-3.5 h-3.5" /> Repeat
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      )}

      {tab === 'wishlist' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {wishlistProducts.length === 0 ? (
            <div className="col-span-full p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500">
              No saved wishlist items yet.
            </div>
          ) : (
            wishlistProducts.map((p) => (
              <div
                key={p.id}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-3"
              >
                <div className="text-xs min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{p.name}</div>
                  <div className="text-slate-500 font-mono">₹{p.price} · {p.weight}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onAddToCart(p)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleWishlist(p.id)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-rose-600"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'coupons' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {coupons.map((c) => (
            <div
              key={c.id}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1.5 text-xs"
            >
              <div className="font-mono font-bold text-sm text-emerald-700 dark:text-emerald-400">{c.code}</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100">{c.title}</div>
              <div className="text-slate-500">{c.description}</div>
              <div className="text-slate-400 font-mono">Min order ₹{c.minOrderAmount}</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'notifications' && (
        <div className="space-y-2.5">
          {notifications.length === 0 ? (
            <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500">
              No notifications yet.
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                  n.isRead
                    ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                }`}
              >
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">{n.title}</div>
                  <div className="text-slate-500 mt-0.5">{n.message}</div>
                </div>
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={() => handleMarkNotificationRead(n.id)}
                    className="text-emerald-600 font-semibold hover:underline shrink-0"
                  >
                    Mark read
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Submit a Support Ticket</h3>
            <form
              onSubmit={handleCreateTicket}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 text-xs"
            >
              <select
                value={ticketForm.category}
                onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="General Support">General Support</option>
                <option value="Order Issue">Order Issue</option>
                <option value="Payment & Refund">Payment & Refund</option>
                <option value="Freshness Guarantee">Freshness Guarantee</option>
              </select>
              <input
                required
                value={ticketForm.subject}
                onChange={(e) => setTicketForm({ ...ticketForm, subject: e.target.value })}
                placeholder="Subject"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <textarea
                required
                rows={4}
                value={ticketForm.message}
                onChange={(e) => setTicketForm({ ...ticketForm, message: e.target.value })}
                placeholder="How can our support team help?"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={submittingTicket}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold"
              >
                {submittingTicket ? 'Submitting...' : 'Submit Ticket'}
              </button>
            </form>

            <div className="space-y-2.5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Your Support Tickets ({tickets.length})
              </h4>
              {tickets.map((t) => (
                <div
                  key={t.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs space-y-1"
                >
                  <div className="flex justify-between font-semibold">
                    <span>{t.subject}</span>
                    <span className="uppercase font-mono text-emerald-600">{t.status}</span>
                  </div>
                  <p className="text-slate-500">{t.message}</p>
                  {t.adminReply && (
                    <div className="p-2 rounded bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 mt-1">
                      Support Reply: {t.adminReply}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Frequently Asked Questions</h3>
            {FAQS.map((item) => (
              <div
                key={item.q}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1 text-xs"
              >
                <div className="font-semibold text-slate-900 dark:text-slate-100">{item.q}</div>
                <p className="text-slate-500 leading-relaxed">{item.a}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'profile' && (
        <form
          onSubmit={handleSaveProfile}
          className="max-w-md p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 text-xs"
        >
          <div>
            <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Display Name</label>
            <input
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Phone Number</label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 9876543210"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold"
          >
            {savingProfile ? 'Saving...' : 'Update Profile'}
          </button>
        </form>
      )}
    </div>
  );
};
