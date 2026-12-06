import React, { useState } from 'react';
import { Minus, Plus, ShoppingBag, Tag, Trash2, X, AlertCircle } from 'lucide-react';
import { Address, CartItem, Coupon, ServiceZone, Store } from '../../types';
import { checkServiceability } from '../../lib/geo';

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  items: CartItem[];
  coupons: Coupon[];
  appliedCoupon: Coupon | null;
  onApplyCoupon: (coupon: Coupon | null) => void;
  onUpdateQty: (productId: string, qty: number) => void;
  onRemoveItem: (productId: string) => void;
  selectedAddress: Address | null;
  stores: Store[];
  zones: ServiceZone[];
  onOpenAddressModal: () => void;
  onProceedCheckout: () => void;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  isOpen,
  onClose,
  items,
  coupons,
  appliedCoupon,
  onApplyCoupon,
  onUpdateQty,
  onRemoveItem,
  selectedAddress,
  stores,
  zones,
  onOpenAddressModal,
  onProceedCheckout,
}) => {
  const [couponInput, setCouponInput] = useState('');
  const [couponError, setCouponError] = useState('');

  if (!isOpen) return null;

  const subtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const mrpTotal = items.reduce((sum, item) => sum + item.product.originalPrice * item.quantity, 0);
  const productSavings = Math.max(0, mrpTotal - subtotal);

  const uniqueStoreIds = Array.from(new Set(items.map((i) => i.product.storeId)));
  const isMultiStore = uniqueStoreIds.length > 1;

  const serviceability = selectedAddress
    ? checkServiceability(selectedAddress.lat, selectedAddress.lng, stores, zones, subtotal)
    : null;

  const deliveryFee = items.length === 0 ? 0 : (serviceability?.deliveryFee ?? 25) * Math.max(1, uniqueStoreIds.length);
  const serviceFee = items.length === 0 ? 0 : 9;
  const tax = Math.round(subtotal * 0.05);

  let couponDiscount = 0;
  if (appliedCoupon && subtotal >= appliedCoupon.minOrderAmount) {
    couponDiscount =
      appliedCoupon.discountType === 'percentage'
        ? Math.min(appliedCoupon.maxDiscount, Math.round((subtotal * appliedCoupon.value) / 100))
        : Math.min(appliedCoupon.maxDiscount, appliedCoupon.value);
  }

  const total = Math.max(0, subtotal - couponDiscount + deliveryFee + serviceFee + tax);

  const handleApplyCouponCode = () => {
    setCouponError('');
    const code = couponInput.trim().toUpperCase();
    const found = coupons.find((c) => c.code.toUpperCase() === code && c.isActive);
    if (!found) {
      setCouponError('Invalid or expired coupon code.');
      return;
    }
    if (subtotal < found.minOrderAmount) {
      setCouponError(`Minimum order ₹${found.minOrderAmount} required for ${found.code}.`);
      return;
    }
    onApplyCoupon(found);
    setCouponInput('');
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex justify-end">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 h-full flex flex-col border-l border-slate-200 dark:border-slate-800 shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-5 h-5 text-emerald-600" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Your Basket ({items.reduce((acc, i) => acc + i.quantity, 0)} items)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close cart"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {selectedAddress ? (
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Delivering to {selectedAddress.type} · {selectedAddress.locality}
                </div>
                <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                  {serviceability?.serviceable
                    ? `ETA ${serviceability.estimatedMinutes} mins`
                    : 'Outside active delivery area'}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenAddressModal}
                className="text-xs font-medium text-emerald-600 hover:underline shrink-0"
              >
                Change
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAddressModal}
              className="w-full p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-left text-xs text-amber-900 dark:text-amber-300 font-medium"
            >
              Select delivery address to check availability and delivery fee
            </button>
          )}

          {isMultiStore && (
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-600 dark:text-slate-400 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Your cart has items from {uniqueStoreIds.length} stores. Checkout will split them into{' '}
                {uniqueStoreIds.length} store fulfillment orders with individual live tracking.
              </span>
            </div>
          )}

          {items.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <ShoppingBag className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto" />
              <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Your grocery basket is empty
              </div>
              <p className="text-xs text-slate-500">
                Add fresh vegetables, dairy, pantry staples, or cold beverages to begin.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {items.map(({ product, quantity }) => (
                <div
                  key={product.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center gap-3"
                >
                  <img
                    src={product.imageUrl || '/src/assets/images/cat_fresh_produce_1795882231113.jpg'}
                    alt={product.name}
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 rounded-lg object-cover bg-slate-100 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {product.name}
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {product.weight} · {product.storeName}
                    </div>
                    <div className="flex items-center gap-2 mt-1 font-mono tabular-nums text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        ₹{product.price * quantity}
                      </span>
                      {product.originalPrice > product.price && (
                        <span className="text-slate-400 line-through">
                          ₹{product.originalPrice * quantity}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <div className="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-lg">
                      <button
                        type="button"
                        onClick={() => onUpdateQty(product.id, quantity - 1)}
                        className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-2.5 text-xs font-mono font-semibold tabular-nums">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateQty(product.id, Math.min(product.availableQty, quantity + 1))}
                        disabled={quantity >= product.availableQty}
                        className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveItem(product.id)}
                      className="text-xs text-rose-600 hover:underline inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" /> Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {items.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-emerald-600" />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Apply Coupon Code
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value)}
                  placeholder="Enter code (e.g. FRESH20)"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs uppercase font-mono"
                />
                <button
                  type="button"
                  onClick={handleApplyCouponCode}
                  className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold"
                >
                  Apply
                </button>
              </div>
              {couponError && <p className="text-xs text-rose-600">{couponError}</p>}
              {appliedCoupon && (
                <div className="flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 rounded-lg">
                  <span>
                    {appliedCoupon.code} applied (-₹{couponDiscount})
                  </span>
                  <button
                    type="button"
                    onClick={() => onApplyCoupon(null)}
                    className="underline font-medium"
                  >
                    Remove
                  </button>
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {coupons
                  .filter((c) => c.isActive)
                  .slice(0, 3)
                  .map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        if (subtotal >= c.minOrderAmount) {
                          setCouponError('');
                          onApplyCoupon(c);
                        } else {
                          setCouponError(`Add ₹${c.minOrderAmount - subtotal} more to use ${c.code}`);
                        }
                      }}
                      className="text-xs font-mono px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-500"
                    >
                      {c.code}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </div>

        {items.length > 0 && (
          <div className="p-5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">₹{subtotal}</span>
              </div>
              {productSavings > 0 && (
                <div className="flex justify-between text-emerald-600">
                  <span>Catalog Discount</span>
                  <span className="font-mono tabular-nums">-₹{productSavings}</span>
                </div>
              )}
              {couponDiscount > 0 && (
                <div className="flex justify-between text-emerald-600">
                  <span>Coupon ({appliedCoupon?.code})</span>
                  <span className="font-mono tabular-nums">-₹{couponDiscount}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Delivery Fee</span>
                <span className="font-mono tabular-nums">{deliveryFee === 0 ? 'FREE' : `₹${deliveryFee}`}</span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>Handling & Platform Fee + GST (5%)</span>
                <span className="font-mono tabular-nums">₹{serviceFee + tax}</span>
              </div>
              <div className="flex justify-between text-sm font-bold text-slate-900 dark:text-slate-100 pt-1.5 border-t border-slate-200 dark:border-slate-800">
                <span>Total Payable</span>
                <span className="font-mono tabular-nums">₹{total}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={onProceedCheckout}
              className="w-full py-3 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors"
            >
              Proceed to Checkout · ₹{total}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
