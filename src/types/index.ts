export type UserRole = 'customer' | 'store_owner' | 'delivery_partner' | 'admin';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  role: UserRole;
  photoUrl?: string;
  createdAt?: any;
  updatedAt?: any;
}

export type AddressType = 'Home' | 'Office' | 'Other';

export interface Address {
  id: string;
  userId: string;
  fullName: string;
  phone: string;
  houseNumber: string;
  apartment?: string;
  building?: string;
  street: string;
  locality: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  landmark?: string;
  instructions?: string;
  type: AddressType;
  lat: number;
  lng: number;
  isDefault: boolean;
  createdAt?: any;
  updatedAt?: any;
}

export interface Store {
  id: string;
  name: string;
  ownerUid: string;
  description: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  serviceRadiusKm: number;
  operatingHours: string;
  isOpen: boolean;
  rating: number;
  deliveryTimeBaseMin: number;
  baseDeliveryFee: number;
  freeDeliveryThreshold: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface StoreStaff {
  id: string;
  uid: string;
  name: string;
  email: string;
  role: 'store_owner' | 'store_manager' | 'inventory_staff' | 'order_staff' | 'packing_staff';
  permissions: string[];
  createdAt?: any;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  group: string;
  sortOrder: number;
  imageUrl?: string;
  isActive: boolean;
  createdAt?: any;
  updatedAt?: any;
}

export type ProductUnit =
  | 'Gram'
  | 'Kilogram'
  | 'Millilitre'
  | 'Litre'
  | 'Piece'
  | 'Packet'
  | 'Box'
  | 'Bottle'
  | 'Bundle';

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface Product {
  id: string;
  name: string;
  description: string;
  brand: string;
  categoryId: string;
  categoryName: string;
  subcategory?: string;
  storeId: string;
  storeOwnerId: string;
  storeName: string;
  price: number;
  originalPrice: number;
  discountPercent?: number;
  availableQty: number;
  reservedQty?: number;
  soldQty?: number;
  unit: ProductUnit;
  weight: string;
  sku: string;
  barcode?: string;
  stockStatus: StockStatus;
  rating: number;
  reviewCount: number;
  isOrganic: boolean;
  expiryDate?: string;
  ingredients?: string;
  nutritionInfo?: string;
  tags?: string[];
  imageUrl?: string;
  deliveryAvailable: boolean;
  lowStockThreshold?: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface ProductReview {
  id: string;
  userId: string;
  userName: string;
  rating: number;
  comment: string;
  orderId?: string;
  createdAt?: any;
}

export interface CartItem {
  product: Product;
  quantity: number;
}

export type PaymentMethod =
  | 'UPI'
  | 'GooglePay'
  | 'PhonePe'
  | 'Paytm'
  | 'Card'
  | 'NetBanking'
  | 'Wallet'
  | 'COD';

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refund_processing' | 'refunded';

export type OrderStatus =
  | 'order_placed'
  | 'order_confirmed'
  | 'store_accepted'
  | 'preparing_order'
  | 'packing'
  | 'ready_for_pickup'
  | 'partner_assigned'
  | 'partner_arriving_store'
  | 'picked_up'
  | 'out_for_delivery'
  | 'arriving_soon'
  | 'delivered'
  | 'cancelled'
  | 'refund_processing'
  | 'refunded';

export type SubstitutionPreference = 'none' | 'store_selected' | 'customer_approval';

export interface SubstitutionRequest {
  originalProductId: string;
  originalProductName: string;
  originalPrice: number;
  substituteProductId: string;
  substituteProductName: string;
  substitutePrice: number;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
}

export interface OrderItem {
  productId: string;
  name: string;
  brand: string;
  weight: string;
  unit: ProductUnit;
  price: number;
  quantity: number;
  imageUrl?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  storeId: string;
  storeOwnerId: string;
  storeName: string;
  storeLocation?: { lat: number; lng: number; address: string };
  deliveryAddress?: {
    fullName: string;
    phone: string;
    formatted: string;
    locality: string;
    city: string;
    postalCode: string;
    instructions?: string;
    lat: number;
    lng: number;
    type: AddressType;
  };
  items: OrderItem[];
  subtotal: number;
  discount: number;
  couponCode?: string;
  deliveryFee: number;
  serviceFee?: number;
  tax: number;
  totalAmount: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  transactionId?: string;
  paymentMode?: 'live' | 'demo';
  deliverySlot: string;
  scheduledFor?: string;
  substitutionPreference: SubstitutionPreference;
  substitutionRequest?: SubstitutionRequest;
  status: OrderStatus;
  deliveryOtp: string;
  deliveryPartnerId: string;
  deliveryPartnerName?: string;
  deliveryPartnerPhone?: string;
  deliveryPartnerVehicle?: string;
  partnerLocation?: {
    lat: number;
    lng: number;
    heading?: number;
    speed?: number;
    updatedAt: string;
  };
  trackingMode: 'unavailable' | 'live_gps' | 'demo';
  estimatedMinutes?: number;
  remainingDistanceKm?: number;
  deliveryProofNote?: string;
  rejectionReason?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface DeliveryPartner {
  id: string;
  uid: string;
  fullName: string;
  phone: string;
  email: string;
  address?: string;
  vehicleType: 'Bike' | 'Scooter' | 'EV' | 'Cycle' | 'Van';
  vehicleNumber: string;
  licenseNumber: string;
  bankLast4?: string;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  isOnline: boolean;
  currentLat?: number;
  currentLng?: number;
  rating: number;
  completedDeliveries: number;
  totalEarnings: number;
  totalTips?: number;
  createdAt?: any;
  updatedAt?: any;
}

export interface Coupon {
  id: string;
  code: string;
  title: string;
  description?: string;
  discountType: 'percentage' | 'fixed';
  value: number;
  minOrderAmount: number;
  maxDiscount: number;
  storeId?: string;
  firstOrderOnly?: boolean;
  usageLimit?: number;
  usedCount?: number;
  isActive: boolean;
  createdAt?: any;
}

export interface ServiceZone {
  id: string;
  name: string;
  city: string;
  postalCodes?: string[];
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  baseFee: number;
  perKmFee: number;
  isActive: boolean;
  createdAt?: any;
}

export interface DeliverySlot {
  id: string;
  label: string;
  startTime: string;
  endTime: string;
  maxOrders: number;
  bookedOrders: number;
  fee: number;
  isAsap: boolean;
  isActive: boolean;
  createdAt?: any;
}

export interface AppNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'order' | 'payment' | 'substitution' | 'promo' | 'stock';
  orderId?: string;
  isRead: boolean;
  createdAt?: any;
}

export interface SupportTicket {
  id: string;
  userId: string;
  userEmail?: string;
  orderId?: string;
  category: string;
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  adminReply?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface TelemetryUpdate {
  orderId: string;
  orderNumber?: string;
  storeName?: string;
  partnerId: string;
  partnerName: string;
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  accuracy?: number;
  remainingDistanceKm: number;
  estimatedMinutes: number;
  isDemo: boolean;
  updatedAt: string;
}

export type AppView = 'shop' | 'track' | 'partner' | 'store' | 'account' | 'admin';
