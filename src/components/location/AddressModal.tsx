import React, { useEffect, useState } from 'react';
import { Crosshair, MapPin, Plus, Trash2, Check, X, Edit2, AlertTriangle } from 'lucide-react';
import { Address, AddressType, ServiceZone, Store } from '../../types';
import { checkServiceability } from '../../lib/geo';
import { AddressPickerMap, PlacesAutocompleteInput } from '../maps/GoogleMapsWrapper';

interface AddressModalProps {
  isOpen: boolean;
  onClose: () => void;
  apiKey: string;
  userId?: string;
  addresses: Address[];
  selectedAddress: Address | null;
  stores: Store[];
  zones: ServiceZone[];
  onSelectAddress: (addr: Address) => void;
  onSaveAddress: (addr: Omit<Address, 'id' | 'userId' | 'createdAt' | 'updatedAt'>, existingId?: string) => Promise<void>;
  onDeleteAddress: (addressId: string) => Promise<void>;
  onSetDefaultAddress: (addressId: string) => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const EMPTY_FORM: Omit<Address, 'id' | 'userId' | 'createdAt' | 'updatedAt'> = {
  fullName: '',
  phone: '',
  houseNumber: '',
  apartment: '',
  building: '',
  street: '',
  locality: 'Indiranagar',
  city: 'Bengaluru',
  state: 'Karnataka',
  postalCode: '560038',
  country: 'India',
  landmark: '',
  instructions: '',
  type: 'Home',
  lat: 12.9784,
  lng: 77.6408,
  isDefault: true,
};

export const AddressModal: React.FC<AddressModalProps> = ({
  isOpen,
  onClose,
  apiKey,
  userId,
  addresses,
  selectedAddress,
  stores,
  zones,
  onSelectAddress,
  onSaveAddress,
  onDeleteAddress,
  onSetDefaultAddress,
  onNotify,
}) => {
  const [mode, setMode] = useState<'list' | 'form'>('list');
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [form, setForm] = useState(EMPTY_FORM);
  const [detecting, setDetecting] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMode(addresses.length === 0 ? 'form' : 'list');
    }
  }, [isOpen, addresses.length]);

  if (!isOpen) return null;

  const serviceability = checkServiceability(form.lat, form.lng, stores, zones);

  const handleDetectGps = () => {
    if (!navigator.geolocation) {
      onNotify('Geolocation is not supported by your browser.', 'error');
      return;
    }
    setDetecting(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setForm((prev) => ({ ...prev, lat, lng }));
        try {
          const res = await fetch('/api/maps/reverse-geocode', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lat, lng }),
          });
          if (res.status === 429) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          } else if (res.ok) {
            const data = await res.json();
            const first = data?.results?.[0];
            if (first?.address_components) {
              let street = '';
              let locality = '';
              let city = '';
              let state = '';
              let postalCode = '';
              let country = '';
              for (const c of first.address_components) {
                if (c.types.includes('route')) street = c.long_name;
                if (c.types.includes('sublocality')) locality = c.long_name;
                if (c.types.includes('locality')) city = c.long_name;
                if (c.types.includes('administrative_area_level_1')) state = c.long_name;
                if (c.types.includes('postal_code')) postalCode = c.long_name;
                if (c.types.includes('country')) country = c.long_name;
              }
              setForm((prev) => ({
                ...prev,
                lat,
                lng,
                street: street || prev.street || first.formatted_address,
                locality: locality || city || prev.locality,
                city: city || prev.city,
                state: state || prev.state,
                postalCode: postalCode || prev.postalCode,
                country: country || prev.country,
              }));
            }
          }
          onNotify('GPS coordinates captured.', 'success');
        } catch {
          onNotify('GPS coordinates captured (address lookup unavailable).', 'info');
        } finally {
          setDetecting(false);
        }
      },
      (err) => {
        setDetecting(false);
        onNotify(`Location permission denied or unavailable: ${err.message}`, 'error');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleQuickCityPreset = (preset: {
    locality: string;
    city: string;
    state: string;
    postalCode: string;
    lat: number;
    lng: number;
  }) => {
    setForm((prev) => ({
      ...prev,
      locality: preset.locality,
      city: preset.city,
      state: preset.state,
      postalCode: preset.postalCode,
      lat: preset.lat,
      lng: preset.lng,
      street: prev.street || `${preset.locality} Main Road`,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fullName || !form.phone || !form.houseNumber || !form.street || !form.locality || !form.city || !form.postalCode) {
      onNotify('Please complete all required address fields.', 'error');
      return;
    }
    setSaving(true);
    try {
      await onSaveAddress(form, editingId);
      setMode('list');
      setEditingId(undefined);
      setForm(EMPTY_FORM);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {mode === 'list' ? 'Delivery Location & Saved Addresses' : editingId ? 'Edit Delivery Address' : 'Add New Delivery Address'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Service availability and delivery ETA update automatically from your selected address.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close address modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {mode === 'list' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(undefined);
                    setForm(EMPTY_FORM);
                    setMode('form');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Add New Address
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(undefined);
                    setForm(EMPTY_FORM);
                    setMode('form');
                    setTimeout(() => handleDetectGps(), 100);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Crosshair className="w-4 h-4 text-emerald-600" />
                  Detect Current GPS
                </button>
              </div>

              {!userId && (
                <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300">
                  Sign in with Google to save addresses permanently to your account. You can still test delivery zones below.
                </div>
              )}

              <div className="space-y-3">
                {addresses.map((addr) => {
                  const sv = checkServiceability(addr.lat, addr.lng, stores, zones);
                  const isSelected = selectedAddress?.id === addr.id;
                  return (
                    <div
                      key={addr.id}
                      className={`p-4 rounded-xl border transition-colors ${
                        isSelected
                          ? 'border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectAddress(addr);
                            onClose();
                          }}
                          className="text-left flex-1"
                        >
                          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                            <span>{addr.type}</span>
                            <span className="text-slate-400">·</span>
                            <span>{addr.fullName}</span>
                            {addr.isDefault && (
                              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                Default
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                            {addr.houseNumber}
                            {addr.apartment ? `, ${addr.apartment}` : ''}
                            {addr.building ? `, ${addr.building}` : ''}, {addr.street}, {addr.locality},{' '}
                            {addr.city} - {addr.postalCode}
                          </p>
                          <div className="flex items-center gap-2 text-xs text-slate-500 mt-1.5 font-mono tabular-nums">
                            <span>{addr.phone}</span>
                            <span>·</span>
                            <span className={sv.serviceable ? 'text-emerald-600' : 'text-rose-600'}>
                              {sv.serviceable
                                ? `Serviceable (${sv.estimatedMinutes} mins · ${sv.distanceKm} km)`
                                : 'Outside delivery zone'}
                            </span>
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!addr.isDefault && userId && (
                            <button
                              type="button"
                              onClick={() => onSetDefaultAddress(addr.id)}
                              className="p-2 rounded-lg text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Set as default"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(addr.id);
                              setForm({
                                fullName: addr.fullName,
                                phone: addr.phone,
                                houseNumber: addr.houseNumber,
                                apartment: addr.apartment || '',
                                building: addr.building || '',
                                street: addr.street,
                                locality: addr.locality,
                                city: addr.city,
                                state: addr.state,
                                postalCode: addr.postalCode,
                                country: addr.country,
                                landmark: addr.landmark || '',
                                instructions: addr.instructions || '',
                                type: addr.type,
                                lat: addr.lat,
                                lng: addr.lng,
                                isDefault: addr.isDefault,
                              });
                              setMode('form');
                            }}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Edit address"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          {userId && (
                            <button
                              type="button"
                              onClick={() => onDeleteAddress(addr.id)}
                              className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                              title="Delete address"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleDetectGps}
                  disabled={detecting}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  {detecting ? 'Detecting GPS...' : 'Use Device GPS'}
                </button>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'Indiranagar, BLR', locality: 'Indiranagar', city: 'Bengaluru', state: 'Karnataka', postalCode: '560038', lat: 12.9784, lng: 77.6408 },
                    { label: 'Bandra, MUM', locality: 'Bandra West', city: 'Mumbai', state: 'Maharashtra', postalCode: '400050', lat: 19.0607, lng: 72.8295 },
                    { label: 'CyberHub, GGN', locality: 'DLF Phase 2', city: 'Gurugram', state: 'Haryana', postalCode: '122002', lat: 28.495, lng: 77.0895 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => handleQuickCityPreset(p)}
                      className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {apiKey && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Search Street / Apartment / Locality (Google Places)
                  </label>
                  <PlacesAutocompleteInput
                    apiKey={apiKey}
                    onPlaceSelected={(place) => {
                      setForm((prev) => ({
                        ...prev,
                        lat: place.lat,
                        lng: place.lng,
                        street: place.formattedAddress,
                        locality: place.locality || prev.locality,
                        city: place.city || prev.city,
                        state: place.state || prev.state,
                        postalCode: place.postalCode || prev.postalCode,
                      }));
                    }}
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Pin Exact Entrance on Map (Click map to move pin)
                </label>
                <AddressPickerMap
                  apiKey={apiKey}
                  center={{ lat: form.lat, lng: form.lng }}
                  onSelectCoords={({ lat, lng }) => setForm((prev) => ({ ...prev, lat, lng }))}
                />
              </div>

              <div
                className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                  serviceability.serviceable
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                    : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-300'
                }`}
              >
                {serviceability.serviceable ? (
                  <MapPin className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {serviceability.serviceable
                    ? `Active service area confirmed · Nearest store: ${serviceability.nearestStore?.name} (${serviceability.distanceKm} km · ~${serviceability.estimatedMinutes} mins)`
                    : serviceability.reason}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Full Name *</label>
                  <input
                    required
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Phone Number *</label>
                  <input
                    required
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+91 9876543210"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">House / Flat No *</label>
                  <input
                    required
                    value={form.houseNumber}
                    onChange={(e) => setForm({ ...form, houseNumber: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Apartment / Tower</label>
                  <input
                    value={form.apartment}
                    onChange={(e) => setForm({ ...form, apartment: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Building / Society</label>
                  <input
                    value={form.building}
                    onChange={(e) => setForm({ ...form, building: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Street / Road *</label>
                  <input
                    required
                    value={form.street}
                    onChange={(e) => setForm({ ...form, street: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Locality *</label>
                  <input
                    required
                    value={form.locality}
                    onChange={(e) => setForm({ ...form, locality: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">City *</label>
                  <input
                    required
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">State *</label>
                  <input
                    required
                    value={form.state}
                    onChange={(e) => setForm({ ...form, state: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Postal Code *</label>
                  <input
                    required
                    value={form.postalCode}
                    onChange={(e) => setForm({ ...form, postalCode: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Landmark</label>
                  <input
                    value={form.landmark}
                    onChange={(e) => setForm({ ...form, landmark: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Country</label>
                  <input
                    required
                    value={form.country}
                    onChange={(e) => setForm({ ...form, country: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Delivery Instructions
                </label>
                <input
                  value={form.instructions}
                  onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                  placeholder="Leave with security guard, ring doorbell twice..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
                  {(['Home', 'Office', 'Other'] as AddressType[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setForm({ ...form, type: t })}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                        form.type === t
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={form.isDefault}
                    onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  Set as default address
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                {addresses.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMode('list')}
                    className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    Back
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save & Use Address'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
