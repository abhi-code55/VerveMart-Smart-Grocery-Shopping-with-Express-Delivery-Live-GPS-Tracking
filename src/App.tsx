import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Compass,
  LogIn,
  LogOut,
  Moon,
  Shield,
  ShoppingBag,
  Store as StoreIcon,
  Sun,
  Truck,
  User,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, User as FirebaseUser } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ADMIN_EMAIL,
  auth,
  db,
  googleAuthProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from './lib/firebase';
import { checkServiceability } from './lib/geo';
import { getSocket, updateSocketAuth } from './lib/socket';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_COUPONS,
  DEFAULT_PRODUCTS,
  DEFAULT_SLOTS,
  DEFAULT_STORES,
  DEFAULT_ZONES,
  seedFirestoreCatalogIfAdmin,
} from './data/seedData';
import {
  Address,
  AppNotification,
  AppView,
  CartItem,
  Category,
  Coupon,
  DeliveryPartner,
  DeliverySlot,
  Order,
  PaymentMethod,
  Product,
  ServiceZone,
  Store,
  SubstitutionPreference,
  SupportTicket,
  UserProfile,
} from './types';
import { MapsProvider, MapsQuotaBanner } from './components/maps/GoogleMapsWrapper';
import { AddressModal } from './components/location/AddressModal';
import { CartDrawer } from './components/cart/CartDrawer';
import { CheckoutModal } from './components/checkout/CheckoutModal';
import { StorefrontView } from './components/storefront/StorefrontView';
import { OrderTrackingView } from './components/tracking/OrderTrackingView';
import { DeliveryPartnerView } from './components/partner/DeliveryPartnerView';
import { StoreOwnerView } from './components/store/StoreOwnerView';
import { CustomerDashboardView } from './components/customer/CustomerDashboardView';
import { AdminDashboardView } from './components/admin/AdminDashboardView';

interface ToastItem {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

const DEFAULT_GUEST_ADDRESS: Address = {
  id: 'guest_indiranagar',
  userId: 'guest',
  fullName: 'Guest Shopper',
  phone: '+91 9876543210',
  houseNumber: '42',
  street: '100 Feet Road, HAL 2nd Stage',
  locality: 'Indiranagar',
  city: 'Bengaluru',
  state: 'Karnataka',
  postalCode: '560038',
  country: 'India',
  type: 'Home',
  lat: 12.9784,
  lng: 77.6408,
  isDefault: true,
};

export default function App() {
  const [view, setView] = useState<AppView>('shop');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('vervemart_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [mapsApiKey, setMapsApiKey] = useState<string>(
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''
  );
  const [razorpayConfigured, setRazorpayConfigured] = useState(false);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [stores, setStores] = useState<Store[]>(DEFAULT_STORES as Store[]);
  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES as Category[]);
  const [products, setProducts] = useState<Product[]>(DEFAULT_PRODUCTS as Product[]);
  const [coupons, setCoupons] = useState<Coupon[]>(DEFAULT_COUPONS as Coupon[]);
  const [zones, setZones] = useState<ServiceZone[]>(DEFAULT_ZONES as ServiceZone[]);
  const [slots, setSlots] = useState<DeliverySlot[]>(DEFAULT_SLOTS as DeliverySlot[]);

  const [addresses, setAddresses] = useState<Address[]>([DEFAULT_GUEST_ADDRESS]);
  const [selectedAddress, setSelectedAddress] = useState<Address | null>(DEFAULT_GUEST_ADDRESS);
  const [wishlistIds, setWishlistIds] = useState<string[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [partnerProfile, setPartnerProfile] = useState<DeliveryPartner | null>(null);
  const [allPartners, setAllPartners] = useState<DeliveryPartner[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const raw = localStorage.getItem('vervemart_cart');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [appliedCoupon, setAppliedCoupon] = useState<Coupon | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  // Theme sync
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('vervemart_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore
    }
  }, [darkMode]);

  // Persist cart locally
  useEffect(() => {
    try {
      localStorage.setItem('vervemart_cart', JSON.stringify(cart));
    } catch {
      // Ignore
    }
  }, [cart]);

  // Maps quota listener
  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Fetch public server config & test Firestore connection
  useEffect(() => {
    testFirestoreConnection();
    fetch('/api/config/public')
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cfg) return;
        if (cfg.mapsApiKey && !mapsApiKey) {
          setMapsApiKey(cfg.mapsApiKey);
        }
        setRazorpayConfigured(Boolean(cfg.razorpayConfigured));
      })
      .catch(() => {
        // Non-fatal
      });
  }, []);

  const isAdmin = Boolean(
    firebaseUser?.emailVerified &&
      (firebaseUser.email === ADMIN_EMAIL || userProfile?.role === 'admin')
  );

  // Firebase Auth listener + UserProfile bootstrap
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        setUserProfile(null);
        setAddresses([DEFAULT_GUEST_ADDRESS]);
        setSelectedAddress(DEFAULT_GUEST_ADDRESS);
        setWishlistIds([]);
        setOrders([]);
        setPartnerProfile(null);
        setNotifications([]);
        setTickets([]);
        updateSocketAuth(undefined);
        return;
      }

      try {
        const token = await user.getIdToken();
        getSocket(token);
        updateSocketAuth(token);

        const userRef = doc(db, 'users', user.uid);
        const snap = await getDoc(userRef);
        const isTokenAdmin = user.emailVerified && user.email === ADMIN_EMAIL;

        if (!snap.exists()) {
          const newProfile: UserProfile = {
            uid: user.uid,
            displayName: user.displayName || 'VerveMart User',
            email: user.email || '',
            role: isTokenAdmin ? 'admin' : 'customer',
            ...(user.photoURL ? { photoUrl: user.photoURL } : {}),
          };
          await setDoc(userRef, {
            ...newProfile,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setUserProfile(newProfile);
        } else {
          setUserProfile(snap.data() as UserProfile);
        }

        if (isTokenAdmin) {
          const seeded = await seedFirestoreCatalogIfAdmin(true, user.uid);
          if (seeded) {
            notify('Storefront catalog seeded to Firestore.', 'success');
          }
        }
      } catch (err) {
        console.error('Profile sync error:', err);
      }
    });
    return () => unsub();
  }, [notify]);

  // Public Catalog Subscriptions
  useEffect(() => {
    if (!authReady) return;

    const unsubStores = onSnapshot(
      collection(db, 'stores'),
      (snap) => {
        if (!snap.empty) {
          setStores(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Store, 'id'>) })));
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'stores');
        } catch {
          // Keep default seed fallback in UI
        }
      }
    );

    const unsubCategories = onSnapshot(
      collection(db, 'categories'),
      (snap) => {
        if (!snap.empty) {
          setCategories(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Category, 'id'>) })));
        }
      },
      () => {}
    );

    const unsubProducts = onSnapshot(
      collection(db, 'products'),
      (snap) => {
        if (!snap.empty) {
          setProducts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) })));
        }
      },
      () => {}
    );

    const unsubCoupons = onSnapshot(
      collection(db, 'coupons'),
      (snap) => {
        if (!snap.empty) {
          setCoupons(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Coupon, 'id'>) })));
        }
      },
      () => {}
    );

    const unsubZones = onSnapshot(
      collection(db, 'serviceZones'),
      (snap) => {
        if (!snap.empty) {
          setZones(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceZone, 'id'>) })));
        }
      },
      () => {}
    );

    const unsubSlots = onSnapshot(
      collection(db, 'deliverySlots'),
      (snap) => {
        if (!snap.empty) {
          setSlots(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DeliverySlot, 'id'>) })));
        }
      },
      () => {}
    );

    return () => {
      unsubStores();
      unsubCategories();
      unsubProducts();
      unsubCoupons();
      unsubZones();
      unsubSlots();
    };
  }, [authReady]);

  // Authenticated User Subscriptions
  useEffect(() => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;

    const unsubAddr = onSnapshot(
      collection(db, 'users', uid, 'addresses'),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Address, 'id'>) }));
        if (list.length > 0) {
          setAddresses(list);
          const def = list.find((a) => a.isDefault) || list[0];
          setSelectedAddress((prev) =>
            prev && list.some((a) => a.id === prev.id) ? prev : def
          );
        } else {
          setAddresses([]);
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `users/${uid}/addresses`);
        } catch {
          // Ignore
        }
      }
    );

    const unsubWish = onSnapshot(
      collection(db, 'users', uid, 'wishlist'),
      (snap) => setWishlistIds(snap.docs.map((d) => d.id)),
      () => {}
    );

    const unsubPartner = onSnapshot(
      doc(db, 'deliveryPartners', uid),
      (snap) => {
        if (snap.exists()) {
          setPartnerProfile({ id: snap.id, ...(snap.data() as Omit<DeliveryPartner, 'id'>) });
        } else {
          setPartnerProfile(null);
        }
      },
      () => {}
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('userId', '==', uid), orderBy('createdAt', 'desc')),
      (snap) =>
        setNotifications(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) }))
        ),
      () => {}
    );

    const unsubTickets = isAdmin
      ? onSnapshot(
          query(collection(db, 'supportTickets'), orderBy('createdAt', 'desc')),
          (snap) =>
            setTickets(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicket, 'id'>) }))
            ),
          () => {}
        )
      : onSnapshot(
          query(collection(db, 'supportTickets'), where('userId', '==', uid)),
          (snap) =>
            setTickets(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SupportTicket, 'id'>) }))
            ),
          () => {}
        );

    return () => {
      unsubAddr();
      unsubWish();
      unsubPartner();
      unsubNotifs();
      unsubTickets();
    };
  }, [firebaseUser, isAdmin]);

  // Orders Subscription (Customer, Store Owner, Partner, Ready Queue, Admin)
  useEffect(() => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const orderMap = new Map<string, Order>();

    const publishMerged = () => {
      const merged = Array.from(orderMap.values()).sort((a, b) => {
        const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
        const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
        return tb - ta;
      });
      setOrders(merged);
    };

    const unsubs: Array<() => void> = [];

    if (isAdmin) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'orders'), orderBy('createdAt', 'desc')),
          (snap) => {
            setOrders(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) })));
          },
          () => {}
        )
      );
      unsubs.push(
        onSnapshot(collection(db, 'deliveryPartners'), (snap) => {
          setAllPartners(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DeliveryPartner, 'id'>) }))
          );
        })
      );
      unsubs.push(
        onSnapshot(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc')), (snap) => {
          setAuditLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        })
      );
    } else {
      const queries = [
        query(collection(db, 'orders'), where('customerId', '==', uid)),
        query(collection(db, 'orders'), where('storeOwnerId', '==', uid)),
        query(collection(db, 'orders'), where('deliveryPartnerId', '==', uid)),
        query(
          collection(db, 'orders'),
          where('status', '==', 'ready_for_pickup'),
          where('deliveryPartnerId', '==', '')
        ),
      ];
      for (const q of queries) {
        unsubs.push(
          onSnapshot(
            q,
            (snap) => {
              snap.docChanges().forEach((chg) => {
                if (chg.type === 'removed') {
                  orderMap.delete(chg.doc.id);
                } else {
                  orderMap.set(chg.doc.id, {
                    id: chg.doc.id,
                    ...(chg.doc.data() as Omit<Order, 'id'>),
                  });
                }
              });
              publishMerged();
            },
            () => {}
          )
        );
      }
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [firebaseUser, isAdmin]);

  const handleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleAuthProvider);
      notify('Signed in successfully.', 'success');
    } catch (err) {
      console.error(err);
      notify('Sign-in was cancelled or blocked by popup settings.', 'error');
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    notify('Signed out.', 'info');
  };

  const serviceability = useMemo(() => {
    if (!selectedAddress) {
      return {
        serviceable: false,
        nearestStore: stores[0] || null,
        distanceKm: 0,
        estimatedMinutes: 15,
        deliveryFee: 25,
      };
    }
    const subtotal = cart.reduce((s, i) => s + i.product.price * i.quantity, 0);
    return checkServiceability(selectedAddress.lat, selectedAddress.lng, stores, zones, subtotal);
  }, [selectedAddress, stores, zones, cart]);

  const handleAddToCart = (product: Product) => {
    if (product.availableQty <= 0) {
      notify('This item is currently out of stock.', 'error');
      return;
    }
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        if (existing.quantity >= product.availableQty) {
          notify(`Max available stock (${product.availableQty}) reached.`, 'info');
          return prev;
        }
        return prev.map((i) =>
          i.product.id === product.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
    notify(`Added ${product.name} to basket.`, 'success');
  };

  const handleUpdateQty = (productId: string, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((i) => (i.product.id === productId ? { ...i, quantity: qty } : i))
    );
  };

  const handleToggleWishlist = async (productId: string) => {
    if (!firebaseUser) {
      notify('Sign in to save items to your wishlist.', 'info');
      return;
    }
    const uid = firebaseUser.uid;
    const ref = doc(db, 'users', uid, 'wishlist', productId);
    try {
      if (wishlistIds.includes(productId)) {
        await deleteDoc(ref);
        notify('Removed from wishlist.', 'info');
      } else {
        await setDoc(ref, {
          userId: uid,
          productId,
          createdAt: serverTimestamp(),
        });
        notify('Saved to wishlist.', 'success');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/wishlist/${productId}`);
    }
  };

  const handleSaveAddress = async (
    form: Omit<Address, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
    existingId?: string
  ) => {
    if (!firebaseUser) {
      const guestAddr: Address = {
        ...form,
        id: existingId || `guest_${Date.now()}`,
        userId: 'guest',
      };
      setAddresses((prev) => {
        const next = existingId
          ? prev.map((a) => (a.id === existingId ? guestAddr : a))
          : [guestAddr, ...prev];
        return next;
      });
      setSelectedAddress(guestAddr);
      notify('Delivery location updated for this session.', 'success');
      return;
    }

    const uid = firebaseUser.uid;
    const addrId = existingId || `addr_${Date.now()}`;
    const payload = {
      userId: uid,
      fullName: form.fullName,
      phone: form.phone,
      houseNumber: form.houseNumber,
      ...(form.apartment ? { apartment: form.apartment } : {}),
      ...(form.building ? { building: form.building } : {}),
      street: form.street,
      locality: form.locality,
      city: form.city,
      state: form.state,
      postalCode: form.postalCode,
      country: form.country,
      ...(form.landmark ? { landmark: form.landmark } : {}),
      ...(form.instructions ? { instructions: form.instructions } : {}),
      type: form.type,
      lat: form.lat,
      lng: form.lng,
      isDefault: form.isDefault,
      updatedAt: serverTimestamp(),
    };

    try {
      if (existingId) {
        await updateDoc(doc(db, 'users', uid, 'addresses', existingId), payload);
      } else {
        await setDoc(doc(db, 'users', uid, 'addresses', addrId), {
          ...payload,
          createdAt: serverTimestamp(),
        });
      }
      setSelectedAddress({ id: addrId, ...payload });
      notify('Address saved.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/addresses/${addrId}`);
    }
  };

  const handleDeleteAddress = async (addressId: string) => {
    if (!firebaseUser) return;
    try {
      await deleteDoc(doc(db, 'users', firebaseUser.uid, 'addresses', addressId));
      notify('Address deleted.', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${firebaseUser.uid}/addresses/${addressId}`);
    }
  };

  const handleSetDefaultAddress = async (addressId: string) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    try {
      await Promise.all(
        addresses.map((a) =>
          updateDoc(doc(db, 'users', uid, 'addresses', a.id), {
            isDefault: a.id === addressId,
            updatedAt: serverTimestamp(),
          })
        )
      );
      const target = addresses.find((a) => a.id === addressId);
      if (target) setSelectedAddress({ ...target, isDefault: true });
      notify('Default address updated.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/addresses`);
    }
  };

  const handleConfirmOrder = async (payload: {
    slot: DeliverySlot;
    scheduledDate: string;
    paymentMethod: PaymentMethod;
    substitutionPreference: SubstitutionPreference;
    paymentMode: 'live' | 'demo';
    transactionId: string;
    paymentStatus: 'paid' | 'pending';
  }) => {
    if (!firebaseUser || !selectedAddress) return;

    // Group cart items by storeId (supports multi-store carts cleanly)
    const groupedByStore: Record<string, CartItem[]> = {};
    for (const item of cart) {
      const sid = item.product.storeId;
      if (!groupedByStore[sid]) groupedByStore[sid] = [];
      groupedByStore[sid].push(item);
    }

    const storeIds = Object.keys(groupedByStore);
    let lastCreatedOrderId = '';

    for (const sid of storeIds) {
      const storeItems = groupedByStore[sid];
      const store = stores.find((s) => s.id === sid) || stores[0];
      const subtotal = storeItems.reduce((sum, i) => sum + i.product.price * i.quantity, 0);
      let discount = 0;
      if (appliedCoupon && subtotal >= appliedCoupon.minOrderAmount) {
        discount =
          appliedCoupon.discountType === 'percentage'
            ? Math.min(appliedCoupon.maxDiscount, Math.round((subtotal * appliedCoupon.value) / 100))
            : Math.min(appliedCoupon.maxDiscount, appliedCoupon.value);
      }
      const deliveryFee = (serviceability.deliveryFee ?? 25) + (payload.slot.fee || 0);
      const serviceFee = 9;
      const tax = Math.round(subtotal * 0.05);
      const totalAmount = Math.max(0, subtotal - discount + deliveryFee + serviceFee + tax);
      const orderId = `ord_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`;
      const orderNumber = `VM-${String(Date.now()).slice(-6)}`;
      const otp = String(Math.floor(1000 + Math.random() * 9000));

      const orderDoc = {
        orderNumber,
        customerId: firebaseUser.uid,
        customerName: selectedAddress.fullName || firebaseUser.displayName || 'Customer',
        customerPhone: selectedAddress.phone || '+91 9876543210',
        ...(firebaseUser.email ? { customerEmail: firebaseUser.email } : {}),
        storeId: store.id,
        storeOwnerId: store.ownerUid,
        storeName: store.name,
        storeLocation: { lat: store.lat, lng: store.lng, address: store.address },
        deliveryAddress: {
          fullName: selectedAddress.fullName,
          phone: selectedAddress.phone,
          formatted: `${selectedAddress.houseNumber}, ${selectedAddress.street}, ${selectedAddress.locality}, ${selectedAddress.city} - ${selectedAddress.postalCode}`,
          locality: selectedAddress.locality,
          city: selectedAddress.city,
          postalCode: selectedAddress.postalCode,
          ...(selectedAddress.instructions ? { instructions: selectedAddress.instructions } : {}),
          lat: selectedAddress.lat,
          lng: selectedAddress.lng,
          type: selectedAddress.type,
        },
        items: storeItems.map((i) => ({
          productId: i.product.id,
          name: i.product.name,
          brand: i.product.brand,
          weight: i.product.weight,
          unit: i.product.unit,
          price: i.product.price,
          quantity: i.quantity,
          ...(i.product.imageUrl ? { imageUrl: i.product.imageUrl } : {}),
        })),
        subtotal,
        discount,
        ...(appliedCoupon ? { couponCode: appliedCoupon.code } : {}),
        deliveryFee,
        serviceFee,
        tax,
        totalAmount,
        paymentMethod: payload.paymentMethod,
        paymentStatus: payload.paymentStatus,
        transactionId: payload.transactionId,
        paymentMode: payload.paymentMode,
        deliverySlot: payload.slot.label,
        scheduledFor: payload.scheduledDate,
        substitutionPreference: payload.substitutionPreference,
        status: payload.paymentStatus === 'paid' ? 'order_confirmed' : 'order_placed',
        deliveryOtp: otp,
        deliveryPartnerId: '',
        trackingMode: 'unavailable',
        estimatedMinutes: serviceability.estimatedMinutes,
        remainingDistanceKm: serviceability.distanceKm,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(doc(db, 'orders', orderId), orderDoc);
      lastCreatedOrderId = orderId;

      // Update inventory stock safely in Firestore
      for (const item of storeItems) {
        const prodRef = doc(db, 'products', item.product.id);
        const nextQty = Math.max(0, item.product.availableQty - item.quantity);
        const nextStatus =
          nextQty === 0
            ? 'out_of_stock'
            : nextQty <= (item.product.lowStockThreshold ?? 8)
            ? 'low_stock'
            : 'in_stock';
        try {
          await updateDoc(prodRef, {
            availableQty: nextQty,
            soldQty: (item.product.soldQty || 0) + item.quantity,
            stockStatus: nextStatus,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Non-fatal if catalog wasn't seeded to Firestore yet
        }
      }

      // Increment slot booking
      try {
        await updateDoc(doc(db, 'deliverySlots', payload.slot.id), {
          bookedOrders: payload.slot.bookedOrders + 1,
        });
      } catch {
        // Non-fatal
      }

      // Create notification
      try {
        await addDoc(collection(db, 'notifications'), {
          userId: firebaseUser.uid,
          title: `Order ${orderNumber} Confirmed`,
          message: `Your groceries from ${store.name} are queued for packing.`,
          type: 'order',
          orderId,
          isRead: false,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-fatal
      }

      getSocket().emit('order:created:emit', {
        orderId,
        orderNumber,
        storeId: store.id,
      });
    }

    setCart([]);
    setAppliedCoupon(null);
    if (lastCreatedOrderId) {
      setSelectedOrderId(lastCreatedOrderId);
    }
    notify('Order confirmed! Switching to Live Tracker.', 'success');
  };

  const handleRepeatOrder = (order: Order) => {
    let added = 0;
    let skipped = 0;
    const nextCart = [...cart];

    for (const item of order.items) {
      const liveProd = products.find((p) => p.id === item.productId);
      if (!liveProd || liveProd.availableQty <= 0) {
        skipped += 1;
        continue;
      }
      const qtyToAdd = Math.min(item.quantity, liveProd.availableQty);
      const existing = nextCart.find((c) => c.product.id === liveProd.id);
      if (existing) {
        existing.quantity = Math.min(liveProd.availableQty, existing.quantity + qtyToAdd);
      } else {
        nextCart.push({ product: liveProd, quantity: qtyToAdd });
      }
      added += 1;
    }

    setCart(nextCart);
    setCartOpen(true);
    notify(
      skipped > 0
        ? `Added ${added} items at current prices (${skipped} out-of-stock item skipped).`
        : `Added ${added} items from ${order.orderNumber} to your basket.`,
      'info'
    );
  };

  const cartItemCount = cart.reduce((sum, i) => sum + i.quantity, 0);
  const cartTotalPreview = cart.reduce((sum, i) => sum + i.product.price * i.quantity, 0);

  return (
    <MapsProvider apiKey={mapsApiKey}>
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-20 md:pb-10">
        <MapsQuotaBanner visible={mapsQuotaExceeded} onDismiss={() => setMapsQuotaExceeded(false)} />

        {/* 3-Zone Responsive Header */}
        <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            {/* Zone 1: Brand Wordmark */}
            <button
              type="button"
              onClick={() => setView('shop')}
              className="flex items-center gap-2 text-left shrink-0"
            >
              <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-display font-bold text-lg">
                V
              </div>
              <div>
                <span className="font-display font-bold text-lg tracking-tight text-slate-900 dark:text-slate-100">
                  VerveMart
                </span>
              </div>
            </button>

            {/* Zone 2: Concise Desktop Navigation */}
            <nav className="hidden md:flex items-center gap-1" aria-label="Main navigation">
              {(
                [
                  ['shop', 'Groceries'],
                  ['track', 'Live Track'],
                  ['partner', 'Partner App'],
                  ['store', 'Store Hub'],
                  ['account', 'Account'],
                  ...(isAdmin ? ([['admin', 'Admin']] as const) : []),
                ] as Array<[AppView, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setView(key)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                    view === key
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>

            {/* Zone 3: Theme, Auth & Primary Basket CTA */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setDarkMode((v) => !v)}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Toggle color theme"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              {authReady && (
                firebaseUser ? (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSignIn}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <LogIn className="w-3.5 h-3.5 text-emerald-600" />
                    Sign In
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => setCartOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap transition-colors"
              >
                <ShoppingBag className="w-4 h-4" />
                <span className="font-mono tabular-nums">
                  {cartItemCount > 0 ? `${cartItemCount} · ₹${cartTotalPreview}` : 'Basket'}
                </span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Workspace */}
        <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
          {view === 'shop' && (
            <StorefrontView
              stores={stores}
              categories={categories}
              products={products}
              cart={cart}
              wishlistIds={wishlistIds}
              recentOrders={orders}
              selectedAddress={selectedAddress}
              nearestStore={serviceability.nearestStore}
              estimatedMinutes={serviceability.estimatedMinutes}
              serviceable={serviceability.serviceable}
              userId={firebaseUser?.uid}
              userName={userProfile?.displayName || firebaseUser?.displayName || undefined}
              onOpenAddressModal={() => setAddressModalOpen(true)}
              onAddToCart={handleAddToCart}
              onUpdateQty={handleUpdateQty}
              onToggleWishlist={handleToggleWishlist}
              onNotify={notify}
            />
          )}

          {view === 'track' && (
            <OrderTrackingView
              apiKey={mapsApiKey}
              orders={orders}
              selectedOrderId={selectedOrderId}
              onSelectOrderId={setSelectedOrderId}
              userId={firebaseUser?.uid}
              userEmail={firebaseUser?.email || undefined}
              onNotify={notify}
            />
          )}

          {view === 'partner' && (
            <DeliveryPartnerView
              apiKey={mapsApiKey}
              userId={firebaseUser?.uid}
              userName={userProfile?.displayName || firebaseUser?.displayName || undefined}
              userEmail={firebaseUser?.email || undefined}
              partnerProfile={partnerProfile}
              orders={orders}
              onNotify={notify}
            />
          )}

          {view === 'store' && (
            <StoreOwnerView
              userId={firebaseUser?.uid}
              isAdmin={isAdmin}
              stores={stores}
              categories={categories}
              products={products}
              orders={orders}
              onNotify={notify}
            />
          )}

          {view === 'account' && (
            <CustomerDashboardView
              profile={userProfile}
              addresses={addresses}
              orders={orders}
              products={products}
              wishlistIds={wishlistIds}
              coupons={coupons}
              notifications={notifications}
              tickets={tickets}
              onOpenAddressModal={() => setAddressModalOpen(true)}
              onTrackOrder={(orderId) => {
                setSelectedOrderId(orderId);
                setView('track');
              }}
              onRepeatOrder={handleRepeatOrder}
              onAddToCart={handleAddToCart}
              onToggleWishlist={handleToggleWishlist}
              onNotify={notify}
            />
          )}

          {view === 'admin' && (
            <AdminDashboardView
              apiKey={mapsApiKey}
              isAdmin={isAdmin}
              stores={stores}
              categories={categories}
              orders={orders}
              partners={allPartners}
              coupons={coupons}
              zones={zones}
              slots={slots}
              tickets={tickets}
              auditLogs={auditLogs}
              onNotify={notify}
            />
          )}
        </main>

        {/* Compact Mobile Bottom Navigation (<=15% viewport height) */}
        <nav
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-5"
          aria-label="Mobile navigation"
        >
          {(
            [
              ['shop', 'Shop', ShoppingBag],
              ['track', 'Track', Compass],
              ['partner', 'Rider', Truck],
              ['store', 'Store', StoreIcon],
              [isAdmin ? 'admin' : 'account', isAdmin ? 'Admin' : 'Account', isAdmin ? Shield : User],
            ] as Array<[AppView, string, React.ComponentType<{ className?: string }>]>
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setView(key)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                view === key ? 'text-emerald-600' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        {/* Modals & Drawers */}
        <AddressModal
          isOpen={addressModalOpen}
          onClose={() => setAddressModalOpen(false)}
          apiKey={mapsApiKey}
          userId={firebaseUser?.uid}
          addresses={addresses}
          selectedAddress={selectedAddress}
          stores={stores}
          zones={zones}
          onSelectAddress={(addr) => setSelectedAddress(addr)}
          onSaveAddress={handleSaveAddress}
          onDeleteAddress={handleDeleteAddress}
          onSetDefaultAddress={handleSetDefaultAddress}
          onNotify={notify}
        />

        <CartDrawer
          isOpen={cartOpen}
          onClose={() => setCartOpen(false)}
          items={cart}
          coupons={coupons}
          appliedCoupon={appliedCoupon}
          onApplyCoupon={setAppliedCoupon}
          onUpdateQty={handleUpdateQty}
          onRemoveItem={(id) => setCart((prev) => prev.filter((i) => i.product.id !== id))}
          selectedAddress={selectedAddress}
          stores={stores}
          zones={zones}
          onOpenAddressModal={() => setAddressModalOpen(true)}
          onProceedCheckout={() => {
            setCartOpen(false);
            setCheckoutOpen(true);
          }}
        />

        <CheckoutModal
          isOpen={checkoutOpen}
          onClose={() => {
            setCheckoutOpen(false);
            if (selectedOrderId) {
              setView('track');
            }
          }}
          items={cart}
          selectedAddress={selectedAddress}
          stores={stores}
          zones={zones}
          slots={slots}
          appliedCoupon={appliedCoupon}
          razorpayConfigured={razorpayConfigured}
          isAuthenticated={Boolean(firebaseUser)}
          onRequireAuth={handleSignIn}
          onOpenAddressModal={() => setAddressModalOpen(true)}
          onConfirmOrder={handleConfirmOrder}
        />

        {/* Toast Stack */}
        <div className="fixed bottom-16 md:bottom-5 right-4 z-50 space-y-2 max-w-xs w-full pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto px-4 py-3 rounded-xl shadow-lg border text-xs font-medium ${
                t.type === 'error'
                  ? 'bg-rose-600 text-white border-rose-700'
                  : t.type === 'success'
                  ? 'bg-emerald-700 text-white border-emerald-800'
                  : 'bg-slate-900 text-white border-slate-800'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      </div>
    </MapsProvider>
  );
}
