import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import { Server as SocketIOServer } from 'socket.io';
import firebaseConfig from './firebase-applet-config.json';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!getApps().length) {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

const adminAuth = getAuth();

interface AuthenticatedRequest extends Request {
  authUser?: DecodedIdToken;
}

interface TelemetryRecord {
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

const activeTracking = new Map<string, TelemetryRecord>();
const rateBucket = new Map<string, { count: number; resetAt: number }>();

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const entry = rateBucket.get(ip);
    if (!entry || now > entry.resetAt) {
      rateBucket.set(ip, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (entry.count >= maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }
    entry.count += 1;
    return next();
  };
}

async function requireFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing Authorization Bearer token' });
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.authUser = decoded;
    return next();
  } catch (err) {
    console.error('Token verification failed:', err);
    return res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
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

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: true,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'vervemart-api', timestamp: new Date().toISOString() });
  });

  app.get('/api/config/public', (_req, res) => {
    const mapsApiKey = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
    const razorpayKeyId = process.env.RAZORPAY_KEY_ID || '';
    const razorpaySecret = process.env.RAZORPAY_KEY_SECRET || '';
    res.json({
      mapsApiKey,
      razorpayConfigured: Boolean(razorpayKeyId && razorpaySecret),
      razorpayKeyId,
    });
  });

  app.post('/api/auth/verify', requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      uid: req.authUser?.uid,
      email: req.authUser?.email || null,
      emailVerified: Boolean(req.authUser?.email_verified),
      name: req.authUser?.name || null,
    });
  });

  // Server-side Geocoding Proxy (prevents CORS issues and protects key usage)
  app.post('/api/maps/geocode', rateLimit(60, 60_000), async (req, res) => {
    const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
    if (!address || address.length > 300) {
      return res.status(400).json({ error: 'Valid address string is required.' });
    }
    const apiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';
    if (!apiKey) {
      return res.status(503).json({ error: 'Google Maps API key not configured on server.' });
    }
    try {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${encodeURIComponent(apiKey)}`;
      const upstream = await fetch(url);
      if (upstream.status === 429) {
        return res.status(429).json({ quotaExceeded: true, error: 'Google Maps quota exceeded' });
      }
      const data = (await upstream.json()) as any;
      if (data.status === 'OVER_QUERY_LIMIT' || data.error?.status === 'RESOURCE_EXHAUSTED') {
        return res.status(429).json({ quotaExceeded: true, error: data.error_message || 'Quota exceeded' });
      }
      return res.json(data);
    } catch (err) {
      console.error('Geocode proxy error:', err);
      return res.status(500).json({ error: 'Failed to geocode address' });
    }
  });

  app.post('/api/maps/reverse-geocode', rateLimit(60, 60_000), async (req, res) => {
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return res.status(400).json({ error: 'Valid lat/lng coordinates are required.' });
    }
    const apiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';
    if (!apiKey) {
      return res.status(503).json({ error: 'Google Maps API key not configured on server.' });
    }
    try {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(apiKey)}`;
      const upstream = await fetch(url);
      if (upstream.status === 429) {
        return res.status(429).json({ quotaExceeded: true, error: 'Google Maps quota exceeded' });
      }
      const data = (await upstream.json()) as any;
      if (data.status === 'OVER_QUERY_LIMIT' || data.error?.status === 'RESOURCE_EXHAUSTED') {
        return res.status(429).json({ quotaExceeded: true, error: data.error_message || 'Quota exceeded' });
      }
      return res.json(data);
    } catch (err) {
      console.error('Reverse geocode proxy error:', err);
      return res.status(500).json({ error: 'Failed to reverse geocode coordinates' });
    }
  });

  // Server-side Routes API v2 proxy with deterministic Haversine fallback
  app.post('/api/maps/compute-route', rateLimit(60, 60_000), async (req, res) => {
    const { origin, destination } = req.body || {};
    if (
      !origin ||
      !destination ||
      !Number.isFinite(Number(origin.lat)) ||
      !Number.isFinite(Number(origin.lng)) ||
      !Number.isFinite(Number(destination.lat)) ||
      !Number.isFinite(Number(destination.lng))
    ) {
      return res.status(400).json({ error: 'Valid origin and destination {lat, lng} required.' });
    }
    const oLat = Number(origin.lat);
    const oLng = Number(origin.lng);
    const dLat = Number(destination.lat);
    const dLng = Number(destination.lng);

    const apiKey = process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '';
    if (apiKey) {
      try {
        const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
          },
          body: JSON.stringify({
            origin: { location: { latLng: { latitude: oLat, longitude: oLng } } },
            destination: { location: { latLng: { latitude: dLat, longitude: dLng } } },
            travelMode: 'DRIVE',
            routingPreference: 'TRAFFIC_AWARE',
          }),
        });
        if (response.status === 429) {
          return res.status(429).json({ quotaExceeded: true, error: 'Routes API quota exceeded' });
        }
        if (response.ok) {
          const data = (await response.json()) as any;
          if (data.routes?.[0]) {
            const route = data.routes[0];
            const distanceKm = Number(((route.distanceMeters || 0) / 1000).toFixed(2));
            const seconds = parseInt(String(route.duration || '0s').replace('s', ''), 10) || 0;
            const durationMin = Math.max(1, Math.round(seconds / 60));
            return res.json({
              source: 'google_routes_api',
              distanceKm,
              durationMin,
              encodedPolyline: route.polyline?.encodedPolyline || null,
            });
          }
        }
      } catch (err) {
        console.warn('Routes API REST fallback triggered:', err);
      }
    }

    const straightKm = haversineKm(oLat, oLng, dLat, dLng);
    const roadKm = Number((straightKm * 1.28).toFixed(2));
    const durationMin = Math.max(3, Math.round((roadKm / 22) * 60) + 4);
    return res.json({
      source: 'distance_estimate',
      distanceKm: roadKm,
      durationMin,
      encodedPolyline: null,
    });
  });

  // Payment Gateway (Razorpay Live or Explicitly Labeled Demo Mode)
  app.post('/api/payments/razorpay/create-order', requireFirebaseAuth, rateLimit(30, 60_000), async (req: AuthenticatedRequest, res) => {
    const amountInr = Number(req.body?.amountInr);
    const receipt = typeof req.body?.receipt === 'string' ? req.body.receipt.slice(0, 40) : `vm_${Date.now()}`;
    if (!Number.isFinite(amountInr) || amountInr <= 0 || amountInr > 500_000) {
      return res.status(400).json({ error: 'Valid order amount required.' });
    }
    const amountPaise = Math.round(amountInr * 100);
    const keyId = process.env.RAZORPAY_KEY_ID || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET || '';

    if (keyId && keySecret) {
      try {
        const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
        const rpRes = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: amountPaise,
            currency: 'INR',
            receipt,
            notes: { uid: req.authUser?.uid || '' },
          }),
        });
        const rpData = (await rpRes.json()) as any;
        if (!rpRes.ok) {
          return res.status(502).json({ error: rpData?.error?.description || 'Razorpay order creation failed' });
        }
        return res.json({
          mode: 'live',
          orderId: rpData.id,
          amount: rpData.amount,
          currency: rpData.currency,
          keyId,
        });
      } catch (err) {
        console.error('Razorpay error:', err);
        return res.status(500).json({ error: 'Payment gateway unavailable' });
      }
    }

    return res.json({
      mode: 'demo',
      orderId: `order_demo_${crypto.randomBytes(6).toString('hex')}`,
      amount: amountPaise,
      currency: 'INR',
      keyId: 'rzp_demo_mode',
    });
  });

  app.post('/api/payments/razorpay/verify', requireFirebaseAuth, rateLimit(30, 60_000), (req: AuthenticatedRequest, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, mode } = req.body || {};
    const keySecret = process.env.RAZORPAY_KEY_SECRET || '';

    if (keySecret && mode === 'live') {
      if (
        typeof razorpay_order_id !== 'string' ||
        typeof razorpay_payment_id !== 'string' ||
        typeof razorpay_signature !== 'string'
      ) {
        return res.status(400).json({ verified: false, error: 'Missing Razorpay verification fields' });
      }
      const expected = crypto
        .createHmac('sha256', keySecret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');
      const valid =
        expected.length === razorpay_signature.length &&
        crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(razorpay_signature));
      if (!valid) {
        return res.status(400).json({ verified: false, error: 'Payment signature verification failed' });
      }
      return res.json({
        verified: true,
        mode: 'live',
        transactionId: razorpay_payment_id,
      });
    }

    if (mode === 'demo' && typeof razorpay_order_id === 'string' && razorpay_order_id.startsWith('order_demo_')) {
      return res.json({
        verified: true,
        mode: 'demo',
        transactionId: `pay_demo_${crypto.randomBytes(6).toString('hex')}`,
      });
    }

    return res.status(400).json({ verified: false, error: 'Invalid payment verification payload' });
  });

  app.post('/api/payments/refund', requireFirebaseAuth, rateLimit(20, 60_000), async (req: AuthenticatedRequest, res) => {
    const { transactionId, amountInr, mode } = req.body || {};
    if (!transactionId || !Number.isFinite(Number(amountInr))) {
      return res.status(400).json({ error: 'Transaction ID and refund amount required.' });
    }
    const keyId = process.env.RAZORPAY_KEY_ID || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET || '';

    if (keyId && keySecret && mode === 'live') {
      try {
        const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
        const rpRes = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(String(transactionId))}/refund`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ amount: Math.round(Number(amountInr) * 100) }),
        });
        const data = (await rpRes.json()) as any;
        if (!rpRes.ok) {
          return res.status(502).json({ error: data?.error?.description || 'Refund failed' });
        }
        return res.json({ status: 'refunded', mode: 'live', refundId: data.id });
      } catch (err) {
        console.error('Refund error:', err);
        return res.status(500).json({ error: 'Refund gateway error' });
      }
    }

    return res.json({
      status: 'refunded',
      mode: 'demo',
      refundId: `rfnd_demo_${crypto.randomBytes(5).toString('hex')}`,
    });
  });

  // Socket.IO Real-Time Tracking & Order Coordination
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token === 'string' && token.length > 20) {
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        socket.data.user = decoded;
      } catch {
        // Allow read-only connection when guest or expired; mutations check socket.data.user
      }
    }
    next();
  });

  io.on('connection', (socket) => {
    socket.on('join:order', (orderId: string) => {
      if (typeof orderId === 'string' && orderId.length <= 128) {
        socket.join(`order:${orderId}`);
        const latest = activeTracking.get(orderId);
        if (latest) {
          socket.emit('order:location', latest);
        }
      }
    });

    socket.on('leave:order', (orderId: string) => {
      if (typeof orderId === 'string') {
        socket.leave(`order:${orderId}`);
      }
    });

    socket.on('join:store', (storeId: string) => {
      if (typeof storeId === 'string' && storeId.length <= 128) {
        socket.join(`store:${storeId}`);
      }
    });

    socket.on('join:partners', () => {
      socket.join('partners:available');
    });

    socket.on('join:admin', () => {
      if (socket.data.user?.email === 'abhisheksoraon9@gmail.com' || socket.data.user?.uid) {
        socket.join('admin:monitoring');
        socket.emit('admin:active_deliveries', Array.from(activeTracking.values()));
      }
    });

    socket.on('partner:gps:emit', (payload: any) => {
      if (!socket.data.user) return;
      const {
        orderId,
        orderNumber,
        storeName,
        partnerId,
        partnerName,
        lat,
        lng,
        heading,
        speed,
        accuracy,
        destinationLat,
        destinationLng,
        isDemo,
      } = payload || {};

      if (
        typeof orderId !== 'string' ||
        !Number.isFinite(Number(lat)) ||
        !Number.isFinite(Number(lng))
      ) {
        return;
      }

      const dLat = Number.isFinite(Number(destinationLat)) ? Number(destinationLat) : Number(lat);
      const dLng = Number.isFinite(Number(destinationLng)) ? Number(destinationLng) : Number(lng);
      const remainingDistanceKm = Number((haversineKm(Number(lat), Number(lng), dLat, dLng) * 1.25).toFixed(2));
      const speedKmh = Number.isFinite(Number(speed)) && Number(speed) > 1 ? Number(speed) * 3.6 : 24;
      const estimatedMinutes = Math.max(1, Math.round((remainingDistanceKm / speedKmh) * 60));

      const record: TelemetryRecord = {
        orderId,
        orderNumber: typeof orderNumber === 'string' ? orderNumber : undefined,
        storeName: typeof storeName === 'string' ? storeName : undefined,
        partnerId: typeof partnerId === 'string' ? partnerId : socket.data.user.uid,
        partnerName: typeof partnerName === 'string' ? partnerName : 'Delivery Partner',
        lat: Number(lat),
        lng: Number(lng),
        heading: Number.isFinite(Number(heading)) ? Number(heading) : undefined,
        speed: Number.isFinite(Number(speed)) ? Number(speed) : undefined,
        accuracy: Number.isFinite(Number(accuracy)) ? Number(accuracy) : undefined,
        remainingDistanceKm,
        estimatedMinutes,
        isDemo: Boolean(isDemo),
        updatedAt: new Date().toISOString(),
      };

      activeTracking.set(orderId, record);
      io.to(`order:${orderId}`).emit('order:location', record);
      io.to('admin:monitoring').emit('order:location', record);
    });

    socket.on('partner:gps:stop', (orderId: string) => {
      if (!socket.data.user || typeof orderId !== 'string') return;
      activeTracking.delete(orderId);
      io.to(`order:${orderId}`).emit('order:tracking_stopped', { orderId });
      io.to('admin:monitoring').emit('order:tracking_stopped', { orderId });
    });

    socket.on('order:status:emit', (payload: any) => {
      if (!socket.data.user || !payload?.orderId) return;
      io.to(`order:${payload.orderId}`).emit('order:status', payload);
      if (payload.storeId) {
        io.to(`store:${payload.storeId}`).emit('order:status', payload);
      }
      io.to('admin:monitoring').emit('order:status', payload);
      if (payload.status === 'ready_for_pickup') {
        io.to('partners:available').emit('order:ready_for_pickup', payload);
      }
      if (['delivered', 'cancelled', 'refunded'].includes(payload.status)) {
        activeTracking.delete(payload.orderId);
      }
    });

    socket.on('order:created:emit', (payload: any) => {
      if (!socket.data.user || !payload?.orderId) return;
      if (payload.storeId) {
        io.to(`store:${payload.storeId}`).emit('order:new', payload);
      }
      io.to('admin:monitoring').emit('order:new', payload);
    });

    socket.on('substitution:emit', (payload: any) => {
      if (!socket.data.user || !payload?.orderId) return;
      io.to(`order:${payload.orderId}`).emit('order:substitution', payload);
      if (payload.storeId) {
        io.to(`store:${payload.storeId}`).emit('order:substitution', payload);
      }
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`VerveMart server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
