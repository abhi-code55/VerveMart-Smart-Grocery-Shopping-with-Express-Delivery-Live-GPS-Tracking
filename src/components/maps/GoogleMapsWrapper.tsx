// Adapted from Google Maps Platform React framework patterns (routes & places)
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useApiIsLoaded,
  useApiLoadingStatus,
  APILoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Navigation, Store as StoreIcon, MapPin, Truck } from 'lucide-react';

interface LatLng {
  lat: number;
  lng: number;
}

interface PolylineInstance {
  setMap: (map: unknown) => void;
  setOptions: (opts: Record<string, unknown>) => void;
}

interface PlaceSuggestionItem {
  placePrediction?: {
    text: { text: string };
    toPlace: () => {
      fetchFields: (opts: { fields: string[] }) => Promise<void>;
      formattedAddress?: string;
      location?: { lat: () => number; lng: () => number };
      addressComponents?: Array<{ types: string[]; longText?: string }>;
    };
  };
}

export const MapsQuotaBanner: React.FC<{ visible: boolean; onDismiss?: () => void }> = ({
  visible,
  onDismiss,
}) => {
  if (!visible) return null;
  return (
    <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm flex items-center justify-center gap-3">
      <span>
        Google Maps Platform quota reached. If you are the app owner, visit{' '}
        <a
          href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
          target="_blank"
          rel="noopener noreferrer"
          className="underline font-semibold text-amber-950 hover:text-amber-800"
        >
          maps developer site
        </a>{' '}
        for instructions to update your account.
      </span>
      {onDismiss && (
        <button
          onClick={onDismiss}
          className="text-amber-900 hover:text-amber-950 font-semibold px-2 py-0.5 rounded"
        >
          Dismiss
        </button>
      )}
    </div>
  );
};

export const MapsProvider: React.FC<{ apiKey: string; children: React.ReactNode }> = ({
  apiKey,
  children,
}) => {
  if (!apiKey) {
    return <>{children}</>;
  }
  return (
    <APIProvider
      apiKey={apiKey}
      libraries={['marker', 'places', 'routes']}
      language="en"
      region="IN"
    >
      {children}
    </APIProvider>
  );
};

function RoutePolylineLayer({
  origin,
  destination,
  onRouteStats,
}: {
  origin?: LatLng | null;
  destination?: LatLng | null;
  onRouteStats?: (distanceKm: number, durationMin: number) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<PolylineInstance[]>([]);

  useEffect(() => {
    if (!map || !routesLib || !origin || !destination) return;
    let cancelled = false;

    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    const request = {
      origin: { lat: origin.lat, lng: origin.lng },
      destination: { lat: destination.lat, lng: destination.lng },
      travelMode: 'DRIVING',
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    };

    const routeClass = routesLib.Route as any;
    if (routeClass && typeof routeClass.computeRoutes === 'function') {
      routeClass
        .computeRoutes(request)
        .then(({ routes }: { routes: any[] }) => {
          if (cancelled || !routes || routes.length === 0) return;
          const primaryRoute = routes[0];
          const newPolylines: PolylineInstance[] = primaryRoute.createPolylines();
          newPolylines.forEach((polyline) => {
            polyline.setOptions({
              strokeColor: '#059669',
              strokeWeight: 5,
              strokeOpacity: 0.9,
            });
            polyline.setMap(map);
          });
          polylinesRef.current = newPolylines;
          if (primaryRoute.viewport) {
            map.fitBounds(primaryRoute.viewport);
          }
          if (onRouteStats) {
            const km = Number(((primaryRoute.distanceMeters || 0) / 1000).toFixed(2));
            const min = Math.max(1, Math.round((primaryRoute.durationMillis || 60000) / 60000));
            onRouteStats(km, min);
          }
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('OVER_QUERY_LIMIT') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          console.warn('Route calculation unavailable:', msg);
        });
    }

    return () => {
      cancelled = true;
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [map, routesLib, origin?.lat, origin?.lng, destination?.lat, destination?.lng, onRouteStats]);

  return null;
}

export const LiveTrackingMap: React.FC<{
  apiKey: string;
  storeLocation: LatLng;
  storeName: string;
  customerLocation: LatLng;
  customerLabel: string;
  partnerLocation?: LatLng | null;
  partnerName?: string;
  trackingMode: 'unavailable' | 'live_gps' | 'demo';
  onRouteStats?: (distanceKm: number, durationMin: number) => void;
  heightClass?: string;
}> = ({
  apiKey,
  storeLocation,
  storeName,
  customerLocation,
  customerLabel,
  partnerLocation,
  partnerName,
  trackingMode,
  onRouteStats,
  heightClass = 'h-[380px]',
}) => {
  const isLoaded = useApiIsLoaded();
  const status = useApiLoadingStatus();
  const [selectedPin, setSelectedPin] = useState<'store' | 'customer' | 'partner' | null>(null);

  const routeOrigin = partnerLocation || storeLocation;

  if (!apiKey || status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div
        className={`${heightClass} w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 p-5 flex flex-col justify-between`}
      >
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Live GPS Coordinate Telemetry
          </span>
          <span className="text-xs font-mono text-slate-500">
            {trackingMode === 'live_gps'
              ? 'Live Device GPS'
              : trackingMode === 'demo'
              ? 'Demo Tracking Mode'
              : 'GPS Unavailable'}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <StoreIcon className="w-3.5 h-3.5 text-emerald-600" /> Store Origin
            </div>
            <div className="text-slate-500 mt-1 truncate">{storeName}</div>
            <div className="font-mono text-slate-700 dark:text-slate-300 mt-1 tabular-nums">
              {storeLocation.lat.toFixed(4)}, {storeLocation.lng.toFixed(4)}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Truck className="w-3.5 h-3.5 text-amber-600" /> Delivery Partner
            </div>
            <div className="text-slate-500 mt-1 truncate">{partnerName || 'Awaiting assignment'}</div>
            <div className="font-mono text-slate-700 dark:text-slate-300 mt-1 tabular-nums">
              {partnerLocation
                ? `${partnerLocation.lat.toFixed(4)}, ${partnerLocation.lng.toFixed(4)}`
                : 'Awaiting GPS ping'}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-rose-600" /> Customer Dropoff
            </div>
            <div className="text-slate-500 mt-1 truncate">{customerLabel}</div>
            <div className="font-mono text-slate-700 dark:text-slate-300 mt-1 tabular-nums">
              {customerLocation.lat.toFixed(4)}, {customerLocation.lng.toFixed(4)}
            </div>
          </div>
        </div>
        <p className="text-xs text-slate-500">
          Interactive Google Map renders automatically when a Google Maps Platform API key is active.
        </p>
      </div>
    );
  }

  return (
    <div className={`${heightClass} w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 relative`}>
      {!isLoaded && (
        <div className="absolute inset-0 bg-slate-100 dark:bg-slate-900 flex items-center justify-center z-10 text-sm text-slate-500">
          Loading Google Maps...
        </div>
      )}
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={partnerLocation || storeLocation}
        defaultZoom={13}
        gestureHandling="greedy"
        disableDefaultUI={false}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
      >
        <RoutePolylineLayer
          origin={routeOrigin}
          destination={customerLocation}
          onRouteStats={onRouteStats}
        />

        <AdvancedMarker
          position={storeLocation}
          title={storeName}
          onClick={() => setSelectedPin('store')}
        >
          <Pin background="#059669" borderColor="#065f46" glyphColor="#ffffff" />
        </AdvancedMarker>

        <AdvancedMarker
          position={customerLocation}
          title={customerLabel}
          onClick={() => setSelectedPin('customer')}
        >
          <Pin background="#e11d48" borderColor="#9f1239" glyphColor="#ffffff" />
        </AdvancedMarker>

        {partnerLocation && (
          <AdvancedMarker
            position={partnerLocation}
            title={partnerName || 'Delivery Partner'}
            onClick={() => setSelectedPin('partner')}
          >
            <div className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white shadow-lg border border-emerald-400 flex items-center gap-1.5 text-xs font-semibold">
              <Navigation className="w-3.5 h-3.5 text-emerald-400" />
              <span>{partnerName || 'Rider'}</span>
            </div>
          </AdvancedMarker>
        )}

        {selectedPin === 'store' && (
          <InfoWindow position={storeLocation} onCloseClick={() => setSelectedPin(null)}>
            <div className="text-xs text-slate-900 font-medium">{storeName} (Pickup Hub)</div>
          </InfoWindow>
        )}
        {selectedPin === 'customer' && (
          <InfoWindow position={customerLocation} onCloseClick={() => setSelectedPin(null)}>
            <div className="text-xs text-slate-900 font-medium">{customerLabel} (Delivery Dropoff)</div>
          </InfoWindow>
        )}
        {selectedPin === 'partner' && partnerLocation && (
          <InfoWindow position={partnerLocation} onCloseClick={() => setSelectedPin(null)}>
            <div className="text-xs text-slate-900 font-medium">
              {partnerName || 'Delivery Partner'} ·{' '}
              {trackingMode === 'live_gps' ? 'Live Device GPS' : 'Demo Tracking Mode'}
            </div>
          </InfoWindow>
        )}
      </GoogleMap>
    </div>
  );
};

export const PlacesAutocompleteInput: React.FC<{
  apiKey: string;
  placeholder?: string;
  onPlaceSelected: (place: {
    formattedAddress: string;
    lat: number;
    lng: number;
    locality?: string;
    city?: string;
    state?: string;
    postalCode?: string;
  }) => void;
}> = ({ apiKey, placeholder = 'Search street, building, or locality...', onPlaceSelected }) => {
  const placesLib = useMapsLibrary('places');
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestionItem[]>([]);
  const sessionTokenRef = useRef<unknown>(null);

  useEffect(() => {
    if (!placesLib || !query.trim() || query.trim().length < 3) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib as any;
    if (!sessionTokenRef.current && AutocompleteSessionToken) {
      sessionTokenRef.current = new AutocompleteSessionToken();
    }

    const timer = setTimeout(async () => {
      try {
        const res = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: query,
          sessionToken: sessionTokenRef.current,
        });
        if (!cancelled) {
          setSuggestions(res.suggestions || []);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('OVER_QUERY_LIMIT') || msg.includes('RESOURCE_EXHAUSTED')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        if (!cancelled) setSuggestions([]);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [placesLib, query]);

  const handleSelect = useCallback(
    async (suggestion: PlaceSuggestionItem) => {
      if (!suggestion.placePrediction) return;
      try {
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['formattedAddress', 'location', 'addressComponents'],
        });
        const loc = place.location;
        if (!loc) return;
        let locality = '';
        let city = '';
        let state = '';
        let postalCode = '';
        for (const comp of place.addressComponents || []) {
          if (comp.types.includes('sublocality_level_1') || comp.types.includes('sublocality')) {
            locality = comp.longText || locality;
          }
          if (comp.types.includes('locality')) {
            city = comp.longText || city;
          }
          if (comp.types.includes('administrative_area_level_1')) {
            state = comp.longText || state;
          }
          if (comp.types.includes('postal_code')) {
            postalCode = comp.longText || postalCode;
          }
        }
        onPlaceSelected({
          formattedAddress: place.formattedAddress || suggestion.placePrediction.text.text,
          lat: loc.lat(),
          lng: loc.lng(),
          locality: locality || city,
          city,
          state,
          postalCode,
        });
        setQuery(place.formattedAddress || suggestion.placePrediction.text.text);
        setSuggestions([]);
        sessionTokenRef.current = null;
      } catch (err) {
        console.error('Place detail fetch failed:', err);
      }
    },
    [onPlaceSelected]
  );

  if (!apiKey) {
    return null;
  }

  return (
    <div className="relative">
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={placeholder}
        className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
      />
      {suggestions.length > 0 && (
        <ul className="absolute left-0 right-0 mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg z-40 max-h-56 overflow-y-auto">
          {suggestions.map((s, idx) => (
            <li key={idx}>
              <button
                type="button"
                onClick={() => handleSelect(s)}
                className="w-full text-left px-3.5 py-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 border-b border-slate-100 dark:border-slate-800 last:border-b-0"
              >
                {s.placePrediction?.text.text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const AddressPickerMap: React.FC<{
  apiKey: string;
  center: LatLng;
  onSelectCoords: (coords: LatLng) => void;
}> = ({ apiKey, center, onSelectCoords }) => {
  const status = useApiLoadingStatus();
  if (!apiKey || status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="h-44 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 p-4 flex flex-col justify-center text-xs text-slate-600 dark:text-slate-400">
        <div className="font-semibold text-slate-800 dark:text-slate-200 mb-1">
          Selected Coordinates
        </div>
        <div className="font-mono tabular-nums">
          Lat: {center.lat.toFixed(5)} · Lng: {center.lng.toFixed(5)}
        </div>
        <div className="mt-2 text-slate-500">
          Use "Detect Current GPS" or enter coordinates directly below.
        </div>
      </div>
    );
  }

  return (
    <div className="h-52 w-full rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        center={center}
        defaultZoom={14}
        gestureHandling="greedy"
        disableDefaultUI
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
        onClick={(e) => {
          if (e.detail?.latLng) {
            onSelectCoords({ lat: e.detail.latLng.lat, lng: e.detail.latLng.lng });
          }
        }}
      >
        <AdvancedMarker position={center} title="Selected Delivery Location">
          <Pin background="#059669" borderColor="#065f46" glyphColor="#ffffff" />
        </AdvancedMarker>
      </GoogleMap>
    </div>
  );
};

export const AdminFleetMap: React.FC<{
  apiKey: string;
  stores: Array<{ id: string; name: string; lat: number; lng: number }>;
  activeDeliveries: Array<{
    orderId: string;
    orderNumber: string;
    lat: number;
    lng: number;
    partnerName: string;
    isDemo: boolean;
  }>;
}> = ({ apiKey, stores, activeDeliveries }) => {
  const status = useApiLoadingStatus();
  const center = activeDeliveries[0]
    ? { lat: activeDeliveries[0].lat, lng: activeDeliveries[0].lng }
    : stores[0]
    ? { lat: stores[0].lat, lng: stores[0].lng }
    : { lat: 12.9716, lng: 77.5946 };

  if (!apiKey || status === APILoadingStatus.FAILED || status === APILoadingStatus.AUTH_FAILURE) {
    return (
      <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 p-5 flex flex-col justify-between">
        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Fleet Telemetry Overview ({activeDeliveries.length} active)
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 overflow-y-auto max-h-48">
          {activeDeliveries.length === 0 ? (
            <div className="text-xs text-slate-500">
              No active delivery partner GPS streams right now.
            </div>
          ) : (
            activeDeliveries.map((d) => (
              <div
                key={d.orderId}
                className="p-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
              >
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {d.orderNumber} · {d.partnerName}
                </div>
                <div className="font-mono text-slate-500 mt-1 tabular-nums">
                  {d.lat.toFixed(5)}, {d.lng.toFixed(5)} · {d.isDemo ? 'Demo' : 'Live GPS'}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-80 w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={center}
        defaultZoom={11}
        gestureHandling="greedy"
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
      >
        {stores.map((s) => (
          <AdvancedMarker key={s.id} position={{ lat: s.lat, lng: s.lng }} title={s.name}>
            <Pin background="#059669" borderColor="#065f46" glyphColor="#ffffff" />
          </AdvancedMarker>
        ))}
        {activeDeliveries.map((d) => (
          <AdvancedMarker key={d.orderId} position={{ lat: d.lat, lng: d.lng }} title={d.orderNumber}>
            <div className="px-2 py-1 rounded bg-slate-900 text-white text-xs font-medium border border-amber-400 shadow">
              {d.orderNumber} · {d.partnerName}
            </div>
          </AdvancedMarker>
        ))}
      </GoogleMap>
    </div>
  );
};
