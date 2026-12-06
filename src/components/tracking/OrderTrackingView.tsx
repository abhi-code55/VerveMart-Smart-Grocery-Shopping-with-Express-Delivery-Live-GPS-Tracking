import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  KeyRound,
  MessageSquareWarning,
  Navigation,
  Package,
  Phone,
  RefreshCw,
  Truck,
} from 'lucide-react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getSocket } from '../../lib/socket';
import { LiveTrackingMap } from '../maps/GoogleMapsWrapper';
import { Order, OrderStatus, TelemetryUpdate } from '../../types';

interface OrderTrackingViewProps {
  apiKey: string;
  orders: Order[];
  selectedOrderId: string | null;
  onSelectOrderId: (id: string) => void;
  userId?: string;
  userEmail?: string;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const TRACKING_STAGES: Array<{ key: OrderStatus; label: string }> = [
  { key: 'order_placed', label: 'Order Placed' },
  { key: 'order_confirmed', label: 'Order Confirmed' },
  { key: 'store_accepted', label: 'Store Accepted' },
  { key: 'preparing_order', label: 'Preparing Order' },
  { key: 'packing', label: 'Packing' },
  { key: 'ready_for_pickup', label: 'Ready for Pickup' },
  { key: 'partner_assigned', label: 'Partner Assigned' },
  { key: 'partner_arriving_store', label: 'Partner at Store' },
  { key: 'picked_up', label: 'Picked Up' },
  { key: 'out_for_delivery', label: 'Out for Delivery' },
  { key: 'arriving_soon', label: 'Arriving Soon' },
  { key: 'delivered', label: 'Delivered' },
];

export const OrderTrackingView: React.FC<OrderTrackingViewProps> = ({
  apiKey,
  orders,
  selectedOrderId,
  onSelectOrderId,
  userId,
  userEmail,
  onNotify,
}) => {
  const [liveTelemetry, setLiveTelemetry] = useState<TelemetryUpdate | null>(null);
  const [routeDistanceKm, setRouteDistanceKm] = useState<number | null>(null);
  const [routeDurationMin, setRouteDurationMin] = useState<number | null>(null);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueSubject, setIssueSubject] = useState('');
  const [issueMessage, setIssueMessage] = useState('');
  const [submittingIssue, setSubmittingIssue] = useState(false);
  const [processingAction, setProcessingAction] = useState(false);

  const activeOrder =
    orders.find((o) => o.id === selectedOrderId) ||
    orders.find((o) => !['delivered', 'cancelled', 'refunded'].includes(o.status)) ||
    orders[0] ||
    null;

  useEffect(() => {
    if (!activeOrder) return;
    setLiveTelemetry(null);
    const socket = getSocket();
    socket.emit('join:order', activeOrder.id);

    const handleLocation = (data: TelemetryUpdate) => {
      if (data.orderId === activeOrder.id) {
        setLiveTelemetry(data);
      }
    };
    const handleStopped = (data: { orderId: string }) => {
      if (data.orderId === activeOrder.id) {
        setLiveTelemetry(null);
      }
    };

    socket.on('order:location', handleLocation);
    socket.on('order:tracking_stopped', handleStopped);

    return () => {
      socket.emit('leave:order', activeOrder.id);
      socket.off('order:location', handleLocation);
      socket.off('order:tracking_stopped', handleStopped);
    };
  }, [activeOrder?.id]);

  if (!userId) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
        <Truck className="w-8 h-8 text-emerald-600 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
          Sign in to Track Live Orders
        </h2>
        <p className="text-xs text-slate-500">
          Your live GPS delivery map, ETA updates, and delivery OTP appear here after checkout.
        </p>
      </div>
    );
  }

  if (!activeOrder) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
        <Package className="w-8 h-8 text-slate-400 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">No Orders Found Yet</h2>
        <p className="text-xs text-slate-500">
          Add groceries to your basket and complete checkout to watch real-time store packing and rider GPS tracking.
        </p>
      </div>
    );
  }

  const storeLoc = activeOrder.storeLocation || { lat: 12.9784, lng: 77.6408, address: activeOrder.storeName };
  const customerLoc = activeOrder.deliveryAddress
    ? { lat: activeOrder.deliveryAddress.lat, lng: activeOrder.deliveryAddress.lng }
    : { lat: 12.9716, lng: 77.6412 };

  const partnerLoc = liveTelemetry
    ? { lat: liveTelemetry.lat, lng: liveTelemetry.lng }
    : activeOrder.partnerLocation
    ? { lat: activeOrder.partnerLocation.lat, lng: activeOrder.partnerLocation.lng }
    : null;

  const effectiveMode: 'unavailable' | 'live_gps' | 'demo' = liveTelemetry
    ? liveTelemetry.isDemo
      ? 'demo'
      : 'live_gps'
    : activeOrder.trackingMode || 'unavailable';

  const displayDistKm =
    liveTelemetry?.remainingDistanceKm ?? routeDistanceKm ?? activeOrder.remainingDistanceKm ?? null;
  const displayEtaMin =
    liveTelemetry?.estimatedMinutes ?? routeDurationMin ?? activeOrder.estimatedMinutes ?? null;

  const currentStageIdx = TRACKING_STAGES.findIndex((s) => s.key === activeOrder.status);
  const isTerminal = ['delivered', 'cancelled', 'refunded'].includes(activeOrder.status);

  const handleSubstitutionResponse = async (approved: boolean) => {
    if (!activeOrder.substitutionRequest) return;
    setProcessingAction(true);
    try {
      const sub = activeOrder.substitutionRequest;
      const updatedSub = { ...sub, status: approved ? ('approved' as const) : ('rejected' as const) };
      let nextTotal = activeOrder.totalAmount;
      let nextItems = activeOrder.items;

      if (approved) {
        nextItems = activeOrder.items.map((item) =>
          item.productId === sub.originalProductId
            ? {
                ...item,
                productId: sub.substituteProductId,
                name: sub.substituteProductName,
                price: sub.substitutePrice,
              }
            : item
        );
        nextTotal = Math.max(0, activeOrder.totalAmount + (sub.substitutePrice - sub.originalPrice));
      } else {
        const remaining = activeOrder.items.filter((i) => i.productId !== sub.originalProductId);
        if (remaining.length > 0) {
          nextItems = remaining;
          nextTotal = Math.max(0, activeOrder.totalAmount - sub.originalPrice);
        }
      }

      await updateDoc(doc(db, 'orders', activeOrder.id), {
        substitutionRequest: updatedSub,
        items: nextItems,
        totalAmount: nextTotal,
        updatedAt: serverTimestamp(),
      });

      getSocket().emit('substitution:emit', {
        orderId: activeOrder.id,
        storeId: activeOrder.storeId,
        status: updatedSub.status,
      });
      onNotify(approved ? 'Substitution approved.' : 'Substitution rejected; order adjusted.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${activeOrder.id}`);
    } finally {
      setProcessingAction(false);
    }
  };

  const handleCancelOrder = async () => {
    if (isTerminal || !['order_placed', 'order_confirmed', 'store_accepted'].includes(activeOrder.status)) {
      onNotify('Orders already being packed or out for delivery cannot be self-cancelled.', 'info');
      return;
    }
    setProcessingAction(true);
    try {
      const nextStatus: OrderStatus =
        activeOrder.paymentStatus === 'paid' ? 'refund_processing' : 'cancelled';
      const nextPaymentStatus =
        activeOrder.paymentStatus === 'paid' ? 'refund_processing' : activeOrder.paymentStatus;
      await updateDoc(doc(db, 'orders', activeOrder.id), {
        status: nextStatus,
        paymentStatus: nextPaymentStatus,
        updatedAt: serverTimestamp(),
      });
      getSocket().emit('order:status:emit', {
        orderId: activeOrder.id,
        storeId: activeOrder.storeId,
        status: nextStatus,
      });
      onNotify(
        nextStatus === 'refund_processing'
          ? 'Order cancelled and refund initiated.'
          : 'Order cancelled.',
        'info'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${activeOrder.id}`);
    } finally {
      setProcessingAction(false);
    }
  };

  const handleReportIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId || issueSubject.trim().length < 3 || issueMessage.trim().length < 5) {
      onNotify('Please enter a subject (3+ chars) and issue details (5+ chars).', 'error');
      return;
    }
    setSubmittingIssue(true);
    try {
      await addDoc(collection(db, 'supportTickets'), {
        userId,
        ...(userEmail ? { userEmail } : {}),
        orderId: activeOrder.id,
        category: 'Order Issue',
        subject: issueSubject.trim(),
        message: issueMessage.trim(),
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setIssueSubject('');
      setIssueMessage('');
      setIssueOpen(false);
      onNotify('Support ticket created for this order.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'supportTickets');
    } finally {
      setSubmittingIssue(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Live Order Tracking
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Real-time Socket.IO GPS telemetry, Google Maps route polyline, and doorstep OTP verification.
          </p>
        </div>

        <select
          aria-label="Select order to track"
          value={activeOrder.id}
          onChange={(e) => onSelectOrderId(e.target.value)}
          className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
        >
          {orders.map((o) => (
            <option key={o.id} value={o.id}>
              {o.orderNumber} · {o.status.replace(/_/g, ' ')} · ₹{o.totalAmount}
            </option>
          ))}
        </select>
      </div>

      {/* Telemetry Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Order Status</div>
          <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-1 capitalize">
            {activeOrder.status.replace(/_/g, ' ')}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-0.5">{activeOrder.orderNumber}</div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Live ETA & Distance</div>
          <div className="text-sm font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
            {displayEtaMin ? `${displayEtaMin} mins` : activeOrder.deliverySlot}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
            {displayDistKm !== null ? `${displayDistKm} km remaining` : 'Calculating route'}
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">GPS Stream Mode</div>
          <div className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-1 inline-flex items-center gap-1.5">
            <Navigation className="w-3.5 h-3.5 text-emerald-600" />
            {effectiveMode === 'live_gps'
              ? 'Live Device GPS'
              : effectiveMode === 'demo'
              ? 'Demo Tracking Mode'
              : 'Awaiting Partner GPS'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {liveTelemetry?.updatedAt
              ? `Updated ${new Date(liveTelemetry.updatedAt).toLocaleTimeString()}`
              : 'Subscribed to Socket.IO room'}
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="text-xs text-slate-500">Delivery OTP</div>
          <div className="text-lg font-bold font-mono tracking-widest text-slate-900 dark:text-slate-100 mt-0.5 inline-flex items-center gap-1.5">
            <KeyRound className="w-4 h-4 text-amber-600" />
            {activeOrder.deliveryOtp}
          </div>
          <div className="text-[11px] text-slate-500">Share with rider on arrival</div>
        </div>
      </div>

      {/* Pending Substitution Alert */}
      {activeOrder.substitutionRequest?.status === 'pending' && (
        <div className="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 text-xs">
            <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
              <RefreshCw className="w-4 h-4" /> Store Proposed Product Substitution
            </div>
            <p className="text-amber-800 dark:text-amber-300">
              <span className="line-through">{activeOrder.substitutionRequest.originalProductName}</span>{' '}
              (₹{activeOrder.substitutionRequest.originalPrice}) →{' '}
              <span className="font-semibold">{activeOrder.substitutionRequest.substituteProductName}</span>{' '}
              (₹{activeOrder.substitutionRequest.substitutePrice})
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={processingAction}
              onClick={() => handleSubstitutionResponse(true)}
              className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
            >
              Approve Substitute
            </button>
            <button
              type="button"
              disabled={processingAction}
              onClick={() => handleSubstitutionResponse(false)}
              className="px-3.5 py-2 rounded-lg border border-rose-300 text-rose-700 dark:text-rose-300 text-xs font-semibold"
            >
              Reject & Refund Item
            </button>
          </div>
        </div>
      )}

      {/* Map + Details Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <LiveTrackingMap
            apiKey={apiKey}
            storeLocation={{ lat: storeLoc.lat, lng: storeLoc.lng }}
            storeName={activeOrder.storeName}
            customerLocation={customerLoc}
            customerLabel={activeOrder.deliveryAddress?.locality || 'Delivery Dropoff'}
            partnerLocation={partnerLoc}
            partnerName={liveTelemetry?.partnerName || activeOrder.deliveryPartnerName}
            trackingMode={effectiveMode}
            onRouteStats={(km, min) => {
              setRouteDistanceKm(km);
              setRouteDurationMin(min);
            }}
          />

          {/* 12-Step Live Lifecycle Stepper */}
          <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Fulfillment Timeline
            </h3>
            {['cancelled', 'refund_processing', 'refunded'].includes(activeOrder.status) ? (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 font-medium">
                Order status: {activeOrder.status.replace(/_/g, ' ')}{' '}
                {activeOrder.rejectionReason ? `· ${activeOrder.rejectionReason}` : ''}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {TRACKING_STAGES.map((stage, idx) => {
                  const completed = currentStageIdx >= idx;
                  const current = currentStageIdx === idx;
                  return (
                    <div
                      key={stage.key}
                      className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${
                        current
                          ? 'border-emerald-600 bg-emerald-50/50 dark:bg-emerald-950/30 font-semibold text-emerald-800 dark:text-emerald-300'
                          : completed
                          ? 'border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                          : 'border-slate-100 dark:border-slate-800/60 text-slate-400'
                      }`}
                    >
                      {completed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate">{stage.label}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Partner, Items, Actions */}
        <div className="space-y-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Delivery Partner
            </div>
            {activeOrder.deliveryPartnerId ? (
              <div className="space-y-1 text-xs">
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {activeOrder.deliveryPartnerName || 'Assigned Rider'}
                </div>
                <div className="text-slate-500">{activeOrder.deliveryPartnerVehicle || 'Delivery Fleet'}</div>
                {activeOrder.deliveryPartnerPhone && (
                  <div className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-mono">
                    <Phone className="w-3.5 h-3.5" /> {activeOrder.deliveryPartnerPhone}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Store is packing your items. A nearby verified delivery partner will be assigned once packed.
              </p>
            )}
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Order Summary ({activeOrder.items.length} items)
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {activeOrder.items.map((item, idx) => (
                <div key={`${item.productId}_${idx}`} className="py-2 flex justify-between gap-2">
                  <span className="text-slate-700 dark:text-slate-300">
                    {item.name} × {item.quantity}
                  </span>
                  <span className="font-mono tabular-nums font-medium">
                    ₹{item.price * item.quantity}
                  </span>
                </div>
              ))}
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex justify-between text-sm font-bold">
              <span>Total ({activeOrder.paymentMethod})</span>
              <span className="font-mono tabular-nums">₹{activeOrder.totalAmount}</span>
            </div>
            {activeOrder.deliveryProofNote && (
              <div className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 p-2.5 rounded-lg">
                Proof Note: {activeOrder.deliveryProofNote}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            {!isTerminal && ['order_placed', 'order_confirmed', 'store_accepted'].includes(activeOrder.status) && (
              <button
                type="button"
                disabled={processingAction}
                onClick={handleCancelOrder}
                className="w-full py-2.5 rounded-xl border border-rose-300 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30"
              >
                Cancel Order
              </button>
            )}
            <button
              type="button"
              onClick={() => setIssueOpen((v) => !v)}
              className="w-full py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
            >
              <MessageSquareWarning className="w-4 h-4 text-amber-600" />
              Report Order Issue
            </button>
          </div>

          {issueOpen && (
            <form
              onSubmit={handleReportIssue}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5 text-xs"
            >
              <input
                required
                value={issueSubject}
                onChange={(e) => setIssueSubject(e.target.value)}
                placeholder="Issue subject (e.g. Missing item or delay)"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <textarea
                required
                rows={3}
                value={issueMessage}
                onChange={(e) => setIssueMessage(e.target.value)}
                placeholder="Describe what happened with this order..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={submittingIssue}
                className="w-full py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold"
              >
                {submittingIssue ? 'Submitting...' : 'Submit Support Ticket'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
