import React, { useState } from 'react';
import { Check, CreditCard, ShieldCheck, Truck, X, AlertTriangle, Clock } from 'lucide-react';
import {
  Address,
  CartItem,
  Coupon,
  DeliverySlot,
  PaymentMethod,
  ServiceZone,
  Store,
  SubstitutionPreference,
} from '../../types';
import { checkServiceability } from '../../lib/geo';

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: CartItem[];
  selectedAddress: Address | null;
  stores: Store[];
  zones: ServiceZone[];
  slots: DeliverySlot[];
  appliedCoupon: Coupon | null;
  razorpayConfigured: boolean;
  isAuthenticated: boolean;
  onRequireAuth: () => Promise<void>;
  onOpenAddressModal: () => void;
  onConfirmOrder: (payload: {
    slot: DeliverySlot;
    scheduledDate: string;
    paymentMethod: PaymentMethod;
    substitutionPreference: SubstitutionPreference;
    paymentMode: 'live' | 'demo';
    transactionId: string;
    paymentStatus: 'paid' | 'pending';
  }) => Promise<void>;
}

const PAYMENT_OPTIONS: Array<{ id: PaymentMethod; label: string; detail: string }> = [
  { id: 'UPI', label: 'UPI (Any App)', detail: 'Instant verification via UPI ID' },
  { id: 'GooglePay', label: 'Google Pay', detail: 'One-tap UPI checkout' },
  { id: 'PhonePe', label: 'PhonePe', detail: 'Verified UPI partner' },
  { id: 'Paytm', label: 'Paytm UPI / Wallet', detail: 'Instant UPI or wallet' },
  { id: 'Card', label: 'Credit / Debit Card', detail: 'Tokenized Razorpay card flow' },
  { id: 'NetBanking', label: 'Net Banking', detail: 'Major Indian banks supported' },
  { id: 'COD', label: 'Cash on Delivery', detail: 'Pay cash or UPI upon doorstep arrival' },
];

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  isOpen,
  onClose,
  items,
  selectedAddress,
  stores,
  zones,
  slots,
  appliedCoupon,
  razorpayConfigured,
  isAuthenticated,
  onRequireAuth,
  onOpenAddressModal,
  onConfirmOrder,
}) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);
  const [selectedSlotId, setSelectedSlotId] = useState<string>(slots[0]?.id || 'slot_asap');
  const [scheduledDate, setScheduledDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [substitutionPref, setSubstitutionPref] = useState<SubstitutionPreference>('customer_approval');
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen) return null;

  const subtotal = items.reduce((sum, i) => sum + i.product.price * i.quantity, 0);
  const uniqueStores = Array.from(new Set(items.map((i) => i.product.storeId)));
  const serviceability = selectedAddress
    ? checkServiceability(selectedAddress.lat, selectedAddress.lng, stores, zones, subtotal)
    : null;
  const selectedSlot = slots.find((s) => s.id === selectedSlotId) || slots[0];

  let couponDiscount = 0;
  if (appliedCoupon && subtotal >= appliedCoupon.minOrderAmount) {
    couponDiscount =
      appliedCoupon.discountType === 'percentage'
        ? Math.min(appliedCoupon.maxDiscount, Math.round((subtotal * appliedCoupon.value) / 100))
        : Math.min(appliedCoupon.maxDiscount, appliedCoupon.value);
  }
  const deliveryFee =
    ((serviceability?.deliveryFee ?? 25) + (selectedSlot?.fee || 0)) * Math.max(1, uniqueStores.length);
  const serviceFee = 9;
  const tax = Math.round(subtotal * 0.05);
  const total = Math.max(0, subtotal - couponDiscount + deliveryFee + serviceFee + tax);

  const handlePlaceOrder = async () => {
    setErrorMsg('');
    if (!isAuthenticated) {
      await onRequireAuth();
      return;
    }
    if (!selectedAddress || !serviceability?.serviceable) {
      setErrorMsg('Delivery address must be inside an active service area before order confirmation.');
      return;
    }
    if (!selectedSlot || selectedSlot.bookedOrders >= selectedSlot.maxOrders) {
      setErrorMsg('Selected delivery slot is full. Please choose another window.');
      return;
    }

    setProcessing(true);
    try {
      let paymentMode: 'live' | 'demo' = razorpayConfigured ? 'live' : 'demo';
      let transactionId = '';
      let paymentStatus: 'paid' | 'pending' = 'pending';

      if (paymentMethod === 'COD') {
        paymentStatus = 'pending';
        transactionId = `cod_${Date.now()}`;
      } else {
        const { auth } = await import('../../lib/firebase');
        const idToken = await auth.currentUser?.getIdToken();
        if (!idToken) throw new Error('Please sign in to authorize payment.');

        const createRes = await fetch('/api/payments/razorpay/create-order', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ amountInr: total, receipt: `vm_${Date.now()}` }),
        });
        const orderData = await createRes.json();
        if (!createRes.ok) {
          throw new Error(orderData.error || 'Failed to initiate payment order.');
        }

        paymentMode = orderData.mode === 'live' ? 'live' : 'demo';
        if (paymentMode === 'live') {
          throw new Error(
            'Live Razorpay key is active; open Razorpay Checkout widget or switch to Demo / Cash on Delivery.'
          );
        }

        const verifyRes = await fetch('/api/payments/razorpay/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            mode: 'demo',
            razorpay_order_id: orderData.orderId,
          }),
        });
        const verifyData = await verifyRes.json();
        if (!verifyRes.ok || !verifyData.verified) {
          throw new Error(verifyData.error || 'Payment verification failed.');
        }
        transactionId = verifyData.transactionId;
        paymentStatus = 'paid';
      }

      await onConfirmOrder({
        slot: selectedSlot,
        scheduledDate,
        paymentMethod,
        substitutionPreference: substitutionPref,
        paymentMode,
        transactionId,
        paymentStatus,
      });
      setStep(6);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Checkout failed.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Checkout · Step {step} of 6
            </h2>
            <div className="text-xs text-slate-500 mt-0.5">
              1. Cart · 2. Address · 3. Schedule · 4. Payment · 5. Review · 6. Confirmed
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close checkout"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                1. Review Cart Items ({items.length} SKUs)
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {items.map(({ product, quantity }) => (
                  <div key={product.id} className="p-3.5 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {product.name} × {quantity}
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {product.weight} · {product.storeName} · Stock: {product.availableQty}
                      </div>
                    </div>
                    <div className="font-mono font-semibold tabular-nums">
                      ₹{product.price * quantity}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  2. Confirm Delivery Address & Service Area
                </h3>
                <button
                  type="button"
                  onClick={onOpenAddressModal}
                  className="text-xs font-medium text-emerald-600 hover:underline"
                >
                  Change / Add Address
                </button>
              </div>
              {selectedAddress ? (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {selectedAddress.type} · {selectedAddress.fullName} ({selectedAddress.phone})
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {selectedAddress.houseNumber}, {selectedAddress.street}, {selectedAddress.locality},{' '}
                    {selectedAddress.city}, {selectedAddress.state} - {selectedAddress.postalCode}
                  </div>
                  <div
                    className={`text-xs font-medium ${
                      serviceability?.serviceable ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {serviceability?.serviceable
                      ? `Verified in delivery zone · ETA ~${serviceability.estimatedMinutes} mins`
                      : serviceability?.reason || 'Outside active delivery area.'}
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300">
                  No delivery address selected yet. Click "Change / Add Address" above.
                </div>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                3. Choose Delivery Schedule & Substitution Preference
              </h3>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Delivery Date
                </label>
                <input
                  type="date"
                  value={scheduledDate}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {slots
                  .filter((s) => s.isActive)
                  .map((slot) => {
                    const remaining = slot.maxOrders - slot.bookedOrders;
                    const full = remaining <= 0;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        disabled={full}
                        onClick={() => setSelectedSlotId(slot.id)}
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          selectedSlotId === slot.id
                            ? 'border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/20'
                            : 'border-slate-200 dark:border-slate-800'
                        } ${full ? 'opacity-50 cursor-not-allowed' : ''}`}
                      >
                        <div className="flex items-center justify-between text-xs font-semibold text-slate-900 dark:text-slate-100">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-emerald-600" />
                            {slot.label}
                          </span>
                          <span className="font-mono">{slot.fee === 0 ? 'Free' : `+₹${slot.fee}`}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                          {full ? 'Slot full' : `${remaining} capacity remaining`}
                        </div>
                      </button>
                    );
                  })}
              </div>

              <div className="pt-2">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  If an item is unavailable at packing:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { id: 'customer_approval' as const, title: 'Ask My Approval', desc: 'Approve substitute in live tracker' },
                    { id: 'store_selected' as const, title: 'Store Best Match', desc: 'Store picks equivalent item' },
                    { id: 'none' as const, title: 'Refund Item', desc: 'Do not substitute; refund difference' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSubstitutionPref(opt.id)}
                      className={`p-3 rounded-xl border text-left text-xs ${
                        substitutionPref === opt.id
                          ? 'border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{opt.title}</div>
                      <div className="text-slate-500 mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                4. Select Payment Method
              </h3>
              {!razorpayConfigured && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
                  Demo Payment Verification Mode: Razorpay API keys are not configured in environment secrets, so online payments run through a clearly labeled server-verified demo transaction flow. Raw card/CVV fields are never collected.
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {PAYMENT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPaymentMethod(opt.id)}
                    className={`p-3.5 rounded-xl border text-left transition-colors ${
                      paymentMethod === opt.id
                        ? 'border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/20'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <CreditCard className="w-3.5 h-3.5 text-emerald-600" />
                      {opt.label}
                    </div>
                    <div className="text-xs text-slate-500 mt-1">{opt.detail}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                5. Review & Confirm Order
              </h3>
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Customer & Phone</span>
                  <span className="font-medium">{selectedAddress?.fullName} · {selectedAddress?.phone}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Delivery Window</span>
                  <span className="font-medium">{scheduledDate} · {selectedSlot?.label}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Payment Method</span>
                  <span className="font-medium">
                    {paymentMethod} {!razorpayConfigured && paymentMethod !== 'COD' ? '(Demo Payment Mode)' : ''}
                  </span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-sm font-bold">
                  <span>Final Amount</span>
                  <span className="font-mono tabular-nums">₹{total}</span>
                </div>
              </div>
              {!isAuthenticated && (
                <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300">
                  Clicking "Confirm Order" will ask you to sign in with Google so your order and live tracking link are saved securely.
                </div>
              )}
            </div>
          )}

          {step === 6 && (
            <div className="py-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-600 flex items-center justify-center mx-auto">
                <Check className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Order Confirmed
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-sm mx-auto">
                Your order has been sent to the store for packing. Live GPS tracking is ready in your tracker view.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700"
              >
                Open Live Order Tracker
              </button>
            </div>
          )}
        </div>

        {step < 6 && (
          <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => (step === 1 ? onClose() : setStep((s) => (s - 1) as any))}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {step === 1 ? 'Cancel' : 'Back'}
            </button>
            {step < 5 ? (
              <button
                type="button"
                onClick={() => {
                  if (step === 2 && (!selectedAddress || !serviceability?.serviceable)) {
                    setErrorMsg('Please select a serviceable delivery address first.');
                    return;
                  }
                  setErrorMsg('');
                  setStep((s) => (s + 1) as any);
                }}
                className="px-5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5"
              >
                Continue
                <Truck className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                disabled={processing}
                onClick={handlePlaceOrder}
                className="px-5 py-2.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4" />
                {processing ? 'Processing...' : isAuthenticated ? `Confirm & Pay ₹${total}` : 'Sign In & Confirm'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
