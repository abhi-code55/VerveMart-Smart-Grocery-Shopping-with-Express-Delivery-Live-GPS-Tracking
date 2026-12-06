import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Navigation,
  PackageCheck,
  Power,
  Radio,
  ShieldCheck,
  Truck,
  Wallet,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getSocket } from '../../lib/socket';
import { LiveTrackingMap } from '../maps/GoogleMapsWrapper';
import { DeliveryPartner, Order, OrderStatus } from '../../types';

interface DeliveryPartnerViewProps {
  apiKey: string;
  userId?: string;
  userName?: string;
  userEmail?: string;
  partnerProfile: DeliveryPartner | null;
  orders: Order[];
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const DeliveryPartnerView: React.FC<DeliveryPartnerViewProps> = ({
  apiKey,
  userId,
  userName,
  userEmail,
  partnerProfile,
  orders,
  onNotify,
}) => {
  const [regForm, setRegForm] = useState({
    fullName: userName || '',
    phone: '+91 9876543210',
    address: 'Indiranagar, Bengaluru',
    vehicleType: 'EV' as DeliveryPartner['vehicleType'],
    vehicleNumber: 'KA-01-EV-4821',
    licenseNumber: 'KA01-2021-88912',
    bankLast4: '4421',
  });
  const [savingProfile, setSavingProfile] = useState(false);

  const [gpsConsent, setGpsConsent] = useState(false);
  const [gpsStreaming, setGpsStreaming] = useState(false);
  const [gpsMode, setGpsMode] = useState<'unavailable' | 'live_gps' | 'demo'>('unavailable');
  const [gpsIntervalMs, setGpsIntervalMs] = useState<number>(5000);
  const [gpsStatusNote, setGpsStatusNote] = useState<string>('GPS stream idle');
  const [otpInput, setOtpInput] = useState('');
  const [proofNote, setProofNote] = useState('Handed to customer at main door');
  const [demoStep, setDemoStep] = useState(0);

  const watchIdRef = useRef<number | null>(null);
  const lastEmitRef = useRef<number>(0);

  const availableOrders = orders.filter(
    (o) => o.status === 'ready_for_pickup' && !o.deliveryPartnerId
  );
  const assignedOrders = orders.filter(
    (o) =>
      o.deliveryPartnerId === userId &&
      !['delivered', 'cancelled', 'refunded'].includes(o.status)
  );
  const activeDelivery = assignedOrders[0] || null;
  const completedHistory = orders.filter(
    (o) => o.deliveryPartnerId === userId && o.status === 'delivered'
  );

  useEffect(() => {
    const socket = getSocket();
    socket.emit('join:partners');
  }, []);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  if (!userId) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
        <Truck className="w-8 h-8 text-emerald-600 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
          Delivery Partner Portal
        </h2>
        <p className="text-xs text-slate-500">
          Sign in with Google to register as a rider, stream real GPS telemetry, and complete deliveries with OTP verification.
        </p>
      </div>
    );
  }

  const handleRegisterPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await setDoc(doc(db, 'deliveryPartners', userId), {
        uid: userId,
        fullName: regForm.fullName.trim() || userName || 'Partner',
        phone: regForm.phone.trim(),
        email: userEmail || 'partner@vervemart.app',
        address: regForm.address.trim(),
        vehicleType: regForm.vehicleType,
        vehicleNumber: regForm.vehicleNumber.trim(),
        licenseNumber: regForm.licenseNumber.trim(),
        bankLast4: regForm.bankLast4.trim(),
        verificationStatus: 'pending',
        isOnline: false,
        rating: 4.9,
        completedDeliveries: 0,
        totalEarnings: 0,
        totalTips: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onNotify('Partner onboarding submitted. Admin can verify your profile in Admin Dashboard.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `deliveryPartners/${userId}`);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleToggleOnline = async () => {
    if (!partnerProfile) return;
    try {
      await updateDoc(doc(db, 'deliveryPartners', userId), {
        isOnline: !partnerProfile.isOnline,
        updatedAt: serverTimestamp(),
      });
      onNotify(!partnerProfile.isOnline ? 'You are now Online for deliveries.' : 'You are now Offline.', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `deliveryPartners/${userId}`);
    }
  };

  const handleAcceptOrder = async (order: Order) => {
    if (!partnerProfile) return;
    try {
      await updateDoc(doc(db, 'orders', order.id), {
        deliveryPartnerId: userId,
        deliveryPartnerName: partnerProfile.fullName,
        deliveryPartnerPhone: partnerProfile.phone,
        deliveryPartnerVehicle: `${partnerProfile.vehicleType} (${partnerProfile.vehicleNumber})`,
        status: 'partner_assigned',
        updatedAt: serverTimestamp(),
      });
      getSocket().emit('order:status:emit', {
        orderId: order.id,
        storeId: order.storeId,
        status: 'partner_assigned',
      });
      onNotify(`Accepted order ${order.orderNumber}. Head to ${order.storeName}.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${order.id}`);
    }
  };

  const emitPartnerCoordinate = async (
    order: Order,
    lat: number,
    lng: number,
    isDemo: boolean,
    heading?: number,
    speed?: number,
    accuracy?: number
  ) => {
    const destLat = order.deliveryAddress?.lat ?? order.storeLocation?.lat ?? lat;
    const destLng = order.deliveryAddress?.lng ?? order.storeLocation?.lng ?? lng;
    getSocket().emit('partner:gps:emit', {
      orderId: order.id,
      orderNumber: order.orderNumber,
      storeName: order.storeName,
      partnerId: userId,
      partnerName: partnerProfile?.fullName || userName || 'Partner',
      lat,
      lng,
      heading,
      speed,
      accuracy,
      destinationLat: destLat,
      destinationLng: destLng,
      isDemo,
    });

    try {
      await updateDoc(doc(db, 'orders', order.id), {
        partnerLocation: {
          lat,
          lng,
          ...(Number.isFinite(heading) ? { heading } : {}),
          ...(Number.isFinite(speed) ? { speed } : {}),
          updatedAt: new Date().toISOString(),
        },
        trackingMode: isDemo ? 'demo' : 'live_gps',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Socket telemetry continues even if throttled
    }
  };

  const handleStartRealGps = () => {
    if (!activeDelivery) return;
    if (!gpsConsent) {
      onNotify('Please confirm device GPS broadcasting consent first.', 'error');
      return;
    }
    if (!navigator.geolocation) {
      setGpsStatusNote('Device geolocation API unavailable — use Demo Route Step for testing.');
      return;
    }
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }

    setGpsStreaming(true);
    setGpsMode('live_gps');
    setGpsStatusNote('Requesting live device GPS coordinates...');

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastEmitRef.current < gpsIntervalMs) return;
        lastEmitRef.current = now;
        const { latitude, longitude, heading, speed, accuracy } = pos.coords;
        setGpsStatusNote(
          `Live GPS active (${latitude.toFixed(4)}, ${longitude.toFixed(4)} · ±${Math.round(accuracy)}m)`
        );
        emitPartnerCoordinate(
          activeDelivery,
          latitude,
          longitude,
          false,
          heading ?? undefined,
          speed ?? undefined,
          accuracy
        );
      },
      (err) => {
        setGpsStreaming(false);
        setGpsMode('unavailable');
        setGpsStatusNote(`GPS denied/unavailable (${err.message}). Use Demo Route Step for desktop testing.`);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
  };

  const handleStopGps = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setGpsStreaming(false);
    setGpsMode('unavailable');
    setGpsStatusNote('GPS broadcasting paused');
    if (activeDelivery) {
      getSocket().emit('partner:gps:stop', activeDelivery.id);
    }
  };

  const handleDemoRouteStep = async () => {
    if (!activeDelivery) return;
    const storeLat = activeDelivery.storeLocation?.lat ?? 12.9784;
    const storeLng = activeDelivery.storeLocation?.lng ?? 77.6408;
    const custLat = activeDelivery.deliveryAddress?.lat ?? 12.9716;
    const custLng = activeDelivery.deliveryAddress?.lng ?? 77.6412;

    const nextStep = (demoStep + 1) % 6;
    const progress = nextStep === 0 ? 0.15 : nextStep / 5;
    const lat = storeLat + (custLat - storeLat) * progress;
    const lng = storeLng + (custLng - storeLng) * progress;

    setDemoStep(nextStep);
    setGpsMode('demo');
    setGpsStatusNote(`Demo Tracking Mode · Route step ${Math.round(progress * 100)}%`);
    await emitPartnerCoordinate(activeDelivery, lat, lng, true, 90, 7.5, 10);
  };

  const handleAdvanceStatus = async (status: OrderStatus) => {
    if (!activeDelivery) return;
    try {
      await updateDoc(doc(db, 'orders', activeDelivery.id), {
        status,
        updatedAt: serverTimestamp(),
      });
      getSocket().emit('order:status:emit', {
        orderId: activeDelivery.id,
        storeId: activeDelivery.storeId,
        status,
      });
      onNotify(`Order status updated to ${status.replace(/_/g, ' ')}`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${activeDelivery.id}`);
    }
  };

  const handleCompleteWithOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDelivery || !partnerProfile) return;
    if (otpInput.trim() !== activeDelivery.deliveryOtp) {
      onNotify('Invalid delivery OTP. Ask the customer for the 4-digit OTP on their tracker.', 'error');
      return;
    }
    try {
      await updateDoc(doc(db, 'orders', activeDelivery.id), {
        status: 'delivered',
        paymentStatus: 'paid',
        deliveryProofNote: proofNote.trim() || 'Delivered with OTP verification',
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'deliveryPartners', userId), {
        completedDeliveries: (partnerProfile.completedDeliveries || 0) + 1,
        totalEarnings: (partnerProfile.totalEarnings || 0) + Math.max(35, activeDelivery.deliveryFee || 40),
        updatedAt: serverTimestamp(),
      });
      getSocket().emit('order:status:emit', {
        orderId: activeDelivery.id,
        storeId: activeDelivery.storeId,
        status: 'delivered',
      });
      handleStopGps();
      setOtpInput('');
      onNotify(`Order ${activeDelivery.orderNumber} marked Delivered!`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${activeDelivery.id}`);
    }
  };

  if (!partnerProfile) {
    return (
      <div className="max-w-xl mx-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Delivery Partner Registration
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Submit your vehicle and license details to receive neighborhood grocery delivery dispatches.
          </p>
        </div>

        <form onSubmit={handleRegisterPartner} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Full Name</label>
              <input
                required
                value={regForm.fullName}
                onChange={(e) => setRegForm({ ...regForm, fullName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Phone Number</label>
              <input
                required
                value={regForm.phone}
                onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Vehicle Type</label>
              <select
                value={regForm.vehicleType}
                onChange={(e) => setRegForm({ ...regForm, vehicleType: e.target.value as any })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="EV">EV Scooter</option>
                <option value="Bike">Motorbike</option>
                <option value="Scooter">Scooter</option>
                <option value="Cycle">E-Cycle</option>
                <option value="Van">Delivery Van</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Vehicle Registration</label>
              <input
                required
                value={regForm.vehicleNumber}
                onChange={(e) => setRegForm({ ...regForm, vehicleNumber: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Driving License / ID</label>
              <input
                required
                value={regForm.licenseNumber}
                onChange={(e) => setRegForm({ ...regForm, licenseNumber: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Payout Account Last 4</label>
              <input
                maxLength={4}
                value={regForm.bankLast4}
                onChange={(e) => setRegForm({ ...regForm, bankLast4: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Base Zone / Address</label>
            <input
              value={regForm.address}
              onChange={(e) => setRegForm({ ...regForm, address: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
          >
            {savingProfile ? 'Submitting...' : 'Submit Partner Registration'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Online Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              {partnerProfile.fullName}
            </h1>
            <span className="text-xs font-medium text-slate-500">
              · {partnerProfile.vehicleType} ({partnerProfile.vehicleNumber}) · Verification:{' '}
              <span
                className={
                  partnerProfile.verificationStatus === 'verified'
                    ? 'text-emerald-600 font-semibold'
                    : 'text-amber-600 font-semibold'
                }
              >
                {partnerProfile.verificationStatus}
              </span>
            </span>
          </div>
          <div className="text-xs text-slate-500 mt-1 flex items-center gap-4 font-mono tabular-nums">
            <span>Rating: {partnerProfile.rating.toFixed(1)} ★</span>
            <span>Completed: {partnerProfile.completedDeliveries}</span>
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
              <Wallet className="w-3.5 h-3.5" /> Earnings: ₹{partnerProfile.totalEarnings}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleToggleOnline}
          className={`px-4 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
            partnerProfile.isOnline
              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
              : 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
          }`}
        >
          <Power className="w-4 h-4" />
          {partnerProfile.isOnline ? 'Online · Receiving Orders' : 'Offline · Tap to Go Online'}
        </button>
      </div>

      {/* Active Delivery Workspace */}
      {activeDelivery ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <LiveTrackingMap
              apiKey={apiKey}
              storeLocation={{
                lat: activeDelivery.storeLocation?.lat ?? 12.9784,
                lng: activeDelivery.storeLocation?.lng ?? 77.6408,
              }}
              storeName={activeDelivery.storeName}
              customerLocation={{
                lat: activeDelivery.deliveryAddress?.lat ?? 12.9716,
                lng: activeDelivery.deliveryAddress?.lng ?? 77.6412,
              }}
              customerLabel={activeDelivery.deliveryAddress?.formatted || 'Customer Dropoff'}
              partnerLocation={activeDelivery.partnerLocation || null}
              partnerName={partnerProfile.fullName}
              trackingMode={gpsMode}
            />

            {/* GPS Broadcasting Controls */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Radio className="w-4 h-4 text-emerald-600" />
                  Live GPS Broadcast Controls
                </div>
                <select
                  value={gpsIntervalMs}
                  onChange={(e) => setGpsIntervalMs(Number(e.target.value))}
                  className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                >
                  <option value={5000}>Every 5s</option>
                  <option value={15000}>Every 15s</option>
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={gpsConsent}
                  onChange={(e) => setGpsConsent(e.target.checked)}
                  className="accent-emerald-600"
                />
                I consent to sharing my live location with customer & dispatch while delivering {activeDelivery.orderNumber}.
              </label>

              <div className="flex flex-wrap items-center gap-2">
                {!gpsStreaming ? (
                  <button
                    type="button"
                    onClick={handleStartRealGps}
                    className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5"
                  >
                    <Navigation className="w-3.5 h-3.5" /> Start Live Device GPS
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStopGps}
                    className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                  >
                    Stop GPS Broadcast
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleDemoRouteStep}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Demo Route Step (Desktop Test)
                </button>
              </div>
              <div className="text-xs font-mono text-slate-500">{gpsStatusNote}</div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm text-slate-900 dark:text-slate-100">
                  {activeDelivery.orderNumber}
                </span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  ₹{activeDelivery.totalAmount} ({activeDelivery.paymentMethod})
                </span>
              </div>
              <div>
                <div className="font-semibold text-slate-700 dark:text-slate-300">Pickup Hub</div>
                <div className="text-slate-500">{activeDelivery.storeName}</div>
              </div>
              <div>
                <div className="font-semibold text-slate-700 dark:text-slate-300">Dropoff Customer</div>
                <div className="text-slate-500">
                  {activeDelivery.customerName} ({activeDelivery.customerPhone})
                </div>
                <div className="text-slate-500 mt-0.5">
                  {activeDelivery.deliveryAddress?.formatted}
                </div>
                {activeDelivery.deliveryAddress && (
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${activeDelivery.deliveryAddress.lat},${activeDelivery.deliveryAddress.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-600 font-medium mt-1 hover:underline"
                  >
                    Open Google Maps Turn-by-Turn <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="font-semibold text-slate-700 dark:text-slate-300">Update Trip Milestone</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['partner_arriving_store', 'Arriving at Store'],
                      ['picked_up', 'Picked Up'],
                      ['out_for_delivery', 'Out for Delivery'],
                      ['arriving_soon', 'Arriving Soon'],
                    ] as Array<[OrderStatus, string]>
                  ).map(([statusKey, label]) => (
                    <button
                      key={statusKey}
                      type="button"
                      onClick={() => handleAdvanceStatus(statusKey)}
                      className={`px-2.5 py-2 rounded-lg border text-left font-medium ${
                        activeDelivery.status === statusKey
                          ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* OTP Delivery Completion */}
            <form
              onSubmit={handleCompleteWithOtp}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 text-xs"
            >
              <div className="font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" /> Complete Delivery via OTP
              </div>
              <input
                required
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value)}
                placeholder="Enter 4-digit customer OTP"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tracking-widest"
              />
              <input
                value={proofNote}
                onChange={(e) => setProofNote(e.target.value)}
                placeholder="Delivery proof note"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 inline-flex items-center justify-center gap-1.5"
              >
                <PackageCheck className="w-4 h-4" /> Verify OTP & Complete
              </button>
            </form>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Ready-for-Pickup Dispatch Queue ({availableOrders.length})
          </h2>
          {availableOrders.length === 0 ? (
            <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500">
              No orders are waiting for pickup right now. Mark an order &quot;Ready for Pickup&quot; in the Store Owner Dashboard to claim it here.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {availableOrders.map((order) => (
                <div
                  key={order.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4"
                >
                  <div className="space-y-1 text-xs">
                    <div className="font-bold text-sm text-slate-900 dark:text-slate-100">
                      {order.orderNumber} · {order.storeName}
                    </div>
                    <div className="text-slate-500">
                      Dropoff: {order.deliveryAddress?.locality}, {order.deliveryAddress?.city}
                    </div>
                    <div className="font-mono text-emerald-700 dark:text-emerald-400">
                      Payout Est: ₹{Math.max(35, order.deliveryFee || 40)} · {order.items.length} items
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAcceptOrder(order)}
                    className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 shrink-0"
                  >
                    Accept Trip
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Completed Delivery History */}
      {completedHistory.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Recent Completed Deliveries ({completedHistory.length})
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {completedHistory.slice(0, 8).map((o) => (
              <div key={o.id} className="py-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span className="font-semibold">{o.orderNumber}</span>
                  <span className="text-slate-500">· {o.deliveryAddress?.locality}</span>
                </div>
                <span className="font-mono tabular-nums font-medium">
                  +₹{Math.max(35, o.deliveryFee || 40)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
