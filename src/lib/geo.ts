import { ServiceZone, Store } from '../types';

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface ServiceabilityResult {
  serviceable: boolean;
  matchedZone: ServiceZone | null;
  nearestStore: Store | null;
  distanceKm: number;
  estimatedMinutes: number;
  deliveryFee: number;
  reason?: string;
}

export function checkServiceability(
  lat: number,
  lng: number,
  stores: Store[],
  zones: ServiceZone[],
  subtotal = 0
): ServiceabilityResult {
  const activeZones = zones.filter((z) => z.isActive);
  let matchedZone: ServiceZone | null = null;
  let minZoneDist = Infinity;

  for (const zone of activeZones) {
    const dist = haversineKm(lat, lng, zone.centerLat, zone.centerLng);
    if (dist <= zone.radiusKm && dist < minZoneDist) {
      matchedZone = zone;
      minZoneDist = dist;
    }
  }

  let nearestStore: Store | null = null;
  let minStoreDist = Infinity;
  for (const store of stores) {
    const dist = haversineKm(lat, lng, store.lat, store.lng);
    if (dist < minStoreDist) {
      minStoreDist = dist;
      nearestStore = store;
    }
  }

  if (!nearestStore) {
    return {
      serviceable: false,
      matchedZone: null,
      nearestStore: null,
      distanceKm: 0,
      estimatedMinutes: 0,
      deliveryFee: 0,
      reason: 'No active grocery stores configured yet.',
    };
  }

  const withinStoreRadius = minStoreDist <= nearestStore.serviceRadiusKm;
  const serviceable = Boolean(matchedZone) || withinStoreRadius;
  const distanceKm = Number(minStoreDist.toFixed(2));
  const travelMin = Math.round((distanceKm / 20) * 60);
  const estimatedMinutes = Math.max(8, nearestStore.deliveryTimeBaseMin + travelMin);

  let deliveryFee = nearestStore.baseDeliveryFee;
  if (matchedZone) {
    deliveryFee = Math.round(matchedZone.baseFee + Math.max(0, distanceKm - 2) * matchedZone.perKmFee);
  }
  if (subtotal >= nearestStore.freeDeliveryThreshold && nearestStore.freeDeliveryThreshold > 0) {
    deliveryFee = 0;
  }

  return {
    serviceable,
    matchedZone,
    nearestStore,
    distanceKm,
    estimatedMinutes,
    deliveryFee,
    reason: serviceable
      ? undefined
      : `Location is ${distanceKm} km away — outside active ${nearestStore.serviceRadiusKm} km delivery zone.`,
  };
}
