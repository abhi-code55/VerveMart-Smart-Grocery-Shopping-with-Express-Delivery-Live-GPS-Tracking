import React, { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Filter,
  Heart,
  MapPin,
  Mic,
  Minus,
  Plus,
  QrCode,
  Search,
  Star,
  Store as StoreIcon,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { HERO_BANNER_IMAGE, CATEGORY_IMAGES } from '../../data/seedData';
import { Address, CartItem, Category, Order, Product, ProductReview, Store } from '../../types';

interface StorefrontViewProps {
  stores: Store[];
  categories: Category[];
  products: Product[];
  cart: CartItem[];
  wishlistIds: string[];
  recentOrders: Order[];
  selectedAddress: Address | null;
  nearestStore: Store | null;
  estimatedMinutes: number;
  serviceable: boolean;
  userId?: string;
  userName?: string;
  onOpenAddressModal: () => void;
  onAddToCart: (product: Product) => void;
  onUpdateQty: (productId: string, qty: number) => void;
  onToggleWishlist: (productId: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const POPULAR_SEARCHES = [
  'Heirloom Tomatoes',
  'A2 Milk',
  'Alphonso Mangoes',
  'Sourdough',
  'Cold Brew',
  'Toor Dal',
  'Avocado',
  'Dark Chocolate',
];

type SortOption =
  | 'relevance'
  | 'price_asc'
  | 'price_desc'
  | 'rating'
  | 'discount'
  | 'popularity';

export const StorefrontView: React.FC<StorefrontViewProps> = ({
  stores,
  categories,
  products,
  cart,
  wishlistIds,
  recentOrders,
  selectedAddress,
  nearestStore,
  estimatedMinutes,
  serviceable,
  userId,
  userName,
  onOpenAddressModal,
  onAddToCart,
  onUpdateQty,
  onToggleWishlist,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('vervemart_search_history');
      return saved ? JSON.parse(saved) : ['Organic Milk', 'Basmati Rice'];
    } catch {
      return [];
    }
  });
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [listeningVoice, setListeningVoice] = useState(false);
  const [barcodeInputOpen, setBarcodeInputOpen] = useState(false);
  const [barcodeValue, setBarcodeValue] = useState('');

  const [selectedGroup, setSelectedGroup] = useState<string>('All');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [selectedStoreId, setSelectedStoreId] = useState<string>('all');
  const [selectedBrand, setSelectedBrand] = useState<string>('all');
  const [maxPrice, setMaxPrice] = useState<number>(600);
  const [minRating, setMinRating] = useState<number>(0);
  const [minDiscount, setMinDiscount] = useState<number>(0);
  const [organicOnly, setOrganicOnly] = useState<boolean>(false);
  const [inStockOnly, setInStockOnly] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<SortOption>('relevance');
  const [showFilters, setShowFilters] = useState(false);

  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewComment, setReviewComment] = useState<string>('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const activeCategories = useMemo(
    () => categories.filter((c) => c.isActive).sort((a, b) => a.sortOrder - b.sortOrder),
    [categories]
  );

  const categoryGroups = useMemo(() => {
    const groups = Array.from(new Set(activeCategories.map((c) => c.group)));
    return ['All', ...groups];
  }, [activeCategories]);

  const visibleCategories = useMemo(() => {
    if (selectedGroup === 'All') return activeCategories;
    return activeCategories.filter((c) => c.group === selectedGroup);
  }, [activeCategories, selectedGroup]);

  const brands = useMemo(() => {
    return Array.from(new Set(products.map((p) => p.brand))).sort();
  }, [products]);

  const cartQtyMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of cart) {
      map[item.product.id] = item.quantity;
    }
    return map;
  }, [cart]);

  const recentlyPurchasedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const o of recentOrders) {
      for (const item of o.items || []) {
        ids.add(item.productId);
      }
    }
    return Array.from(ids);
  }, [recentOrders]);

  const recordSearchTerm = (term: string) => {
    const cleaned = term.trim();
    if (!cleaned) return;
    setSearchHistory((prev) => {
      const next = [cleaned, ...prev.filter((t) => t.toLowerCase() !== cleaned.toLowerCase())].slice(0, 6);
      try {
        localStorage.setItem('vervemart_search_history', JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleVoiceSearch = () => {
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      onNotify('Voice search is not supported in this browser.', 'info');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    setListeningVoice(true);
    rec.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setSearchQuery(transcript);
        recordSearchTerm(transcript);
      }
      setListeningVoice(false);
    };
    rec.onerror = () => {
      setListeningVoice(false);
      onNotify('Voice capture ended without speech.', 'info');
    };
    rec.onend = () => setListeningVoice(false);
    rec.start();
  };

  const handleBarcodeLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeValue.trim();
    if (!code) return;
    const match = products.find(
      (p) => p.barcode === code || p.sku.toLowerCase() === code.toLowerCase()
    );
    if (match) {
      setDetailProduct(match);
      setBarcodeInputOpen(false);
      setBarcodeValue('');
    } else {
      setSearchQuery(code);
      onNotify(`No exact barcode match for "${code}" — showing search results.`, 'info');
    }
  };

  const autocompleteMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const prodMatches = products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.brand.toLowerCase().includes(q) ||
          p.categoryName.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.includes(q)) ||
          (p.tags && p.tags.some((t) => t.toLowerCase().includes(q)))
      )
      .slice(0, 6)
      .map((p) => ({ label: p.name, sub: `${p.brand} · ${p.categoryName}`, product: p }));
    return prodMatches;
  }, [searchQuery, products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products.filter((p) => {
      if (q) {
        const matchesText =
          p.name.toLowerCase().includes(q) ||
          p.brand.toLowerCase().includes(q) ||
          p.categoryName.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.includes(q)) ||
          (p.tags && p.tags.some((t) => t.toLowerCase().includes(q)));
        if (!matchesText) return false;
      }
      if (selectedCategoryId !== 'all' && p.categoryId !== selectedCategoryId) return false;
      if (selectedGroup !== 'All') {
        const cat = activeCategories.find((c) => c.id === p.categoryId);
        if (cat && cat.group !== selectedGroup) return false;
      }
      if (selectedStoreId !== 'all' && p.storeId !== selectedStoreId) return false;
      if (selectedBrand !== 'all' && p.brand !== selectedBrand) return false;
      if (p.price > maxPrice) return false;
      if (p.rating < minRating) return false;
      if ((p.discountPercent || 0) < minDiscount) return false;
      if (organicOnly && !p.isOrganic) return false;
      if (inStockOnly && (p.stockStatus === 'out_of_stock' || p.availableQty <= 0)) return false;
      return true;
    });

    switch (sortBy) {
      case 'price_asc':
        return [...list].sort((a, b) => a.price - b.price);
      case 'price_desc':
        return [...list].sort((a, b) => b.price - a.price);
      case 'rating':
        return [...list].sort((a, b) => b.rating - a.rating);
      case 'discount':
        return [...list].sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0));
      case 'popularity':
        return [...list].sort((a, b) => (b.soldQty || 0) - (a.soldQty || 0));
      default:
        return list;
    }
  }, [
    products,
    searchQuery,
    selectedCategoryId,
    selectedGroup,
    activeCategories,
    selectedStoreId,
    selectedBrand,
    maxPrice,
    minRating,
    minDiscount,
    organicOnly,
    inStockOnly,
    sortBy,
  ]);

  const todaysDeals = useMemo(
    () => products.filter((p) => p.tags?.includes('today_deal') || (p.discountPercent || 0) >= 18).slice(0, 4),
    [products]
  );

  const bestSellers = useMemo(
    () => [...products].sort((a, b) => (b.soldQty || 0) - (a.soldQty || 0)).slice(0, 4),
    [products]
  );

  const newAndTrending = useMemo(
    () => products.filter((p) => p.tags?.includes('new') || p.tags?.includes('trending')).slice(0, 4),
    [products]
  );

  useEffect(() => {
    if (!detailProduct) {
      setReviews([]);
      return;
    }
    const q = query(
      collection(db, 'products', detailProduct.id, 'reviews'),
      orderBy('createdAt', 'desc')
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setReviews(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ProductReview, 'id'>),
          }))
        );
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, `products/${detailProduct.id}/reviews`);
        } catch {
          setReviews([]);
        }
      }
    );
    return () => unsub();
  }, [detailProduct]);

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailProduct) return;
    if (!userId) {
      onNotify('Please sign in with Google to post a product review.', 'info');
      return;
    }
    if (reviewComment.trim().length < 2) {
      onNotify('Please enter at least a short review comment.', 'error');
      return;
    }
    setSubmittingReview(true);
    try {
      const reviewId = `rev_${userId}_${Date.now()}`;
      await setDoc(doc(db, 'products', detailProduct.id, 'reviews', reviewId), {
        userId,
        userName: userName || 'Verified Shopper',
        rating: reviewRating,
        comment: reviewComment.trim(),
        createdAt: serverTimestamp(),
      });
      setReviewComment('');
      onNotify('Review published.', 'success');
    } catch (err) {
      console.error(err);
      onNotify('Could not submit review right now.', 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  const renderProductCard = (product: Product) => {
    const qty = cartQtyMap[product.id] || 0;
    const isWished = wishlistIds.includes(product.id);
    const outOfStock = product.stockStatus === 'out_of_stock' || product.availableQty <= 0;

    return (
      <div
        key={product.id}
        className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col justify-between transition-shadow hover:shadow-md"
      >
        <div>
          <div className="relative aspect-[4/3] bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setDetailProduct(product)}
              className="w-full h-full block text-left"
            >
              <img
                src={product.imageUrl || CATEGORY_IMAGES.produce}
                alt={product.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover group-hover:scale-103 transition-transform duration-300"
              />
            </button>
            <button
              type="button"
              onClick={() => onToggleWishlist(product.id)}
              aria-label={isWished ? 'Remove from wishlist' : 'Save to wishlist'}
              className="absolute top-2.5 right-2.5 p-2 rounded-lg bg-white/90 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 shadow-xs hover:text-rose-600"
            >
              <Heart className={`w-4 h-4 ${isWished ? 'fill-rose-600 text-rose-600' : ''}`} />
            </button>
          </div>

          <div className="p-3.5 space-y-1.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate">
              <span>{product.brand}</span>
              <span>·</span>
              <span>{product.categoryName}</span>
              {product.isOrganic && (
                <>
                  <span>·</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Organic</span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setDetailProduct(product)}
              className="text-left block w-full"
            >
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug hover:text-emerald-700 dark:hover:text-emerald-400">
                {product.name}
              </h3>
            </button>

            <div className="text-xs text-slate-500 flex items-center gap-2 font-mono tabular-nums">
              <span>{product.weight}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                <Star className="w-3 h-3 fill-current" />
                {product.rating.toFixed(1)}
              </span>
              {product.stockStatus === 'low_stock' && !outOfStock && (
                <>
                  <span>·</span>
                  <span className="text-amber-600 font-sans font-medium">
                    Only {product.availableQty} left
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="px-3.5 pb-3.5 pt-2 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800/70">
          <div className="font-mono tabular-nums">
            <div className="flex items-baseline gap-1.5">
              <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                ₹{product.price}
              </span>
              {product.originalPrice > product.price && (
                <span className="text-xs text-slate-400 line-through">₹{product.originalPrice}</span>
              )}
            </div>
            {(product.discountPercent || 0) > 0 && (
              <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                {product.discountPercent}% OFF
              </div>
            )}
          </div>

          {outOfStock ? (
            <span className="text-xs font-medium text-rose-600">Out of stock</span>
          ) : qty === 0 ? (
            <button
              type="button"
              onClick={() => onAddToCart(product)}
              className="px-3.5 py-2 rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white text-xs font-semibold transition-colors"
            >
              Add
            </button>
          ) : (
            <div className="inline-flex items-center rounded-lg bg-emerald-600 text-white">
              <button
                type="button"
                onClick={() => onUpdateQty(product.id, qty - 1)}
                className="p-1.5 hover:bg-emerald-700 rounded-l-lg"
                aria-label="Decrease quantity"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="px-2.5 text-xs font-mono font-semibold tabular-nums">{qty}</span>
              <button
                type="button"
                onClick={() => onUpdateQty(product.id, Math.min(product.availableQty, qty + 1))}
                disabled={qty >= product.availableQty}
                className="p-1.5 hover:bg-emerald-700 rounded-r-lg disabled:opacity-50"
                aria-label="Increase quantity"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-8">
      {/* Slim Delivery & Store Selector Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onOpenAddressModal}
          className="flex items-center gap-2.5 text-left hover:opacity-80"
        >
          <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
          <div className="text-xs sm:text-sm">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {selectedAddress
                ? `${selectedAddress.type}: ${selectedAddress.locality}, ${selectedAddress.city}`
                : 'Select Delivery Location'}
            </span>
            <span className="text-slate-400 mx-2">·</span>
            <span className={serviceable ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-rose-600 font-medium'}>
              {selectedAddress
                ? serviceable
                  ? `Delivery in ${estimatedMinutes} mins from ${nearestStore?.name || 'nearest hub'}`
                  : 'Outside active delivery radius'
                : 'Tap to detect GPS or choose city'}
            </span>
          </div>
        </button>

        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <StoreIcon className="w-3.5 h-3.5 text-slate-400" />
          <select
            aria-label="Filter by store"
            value={selectedStoreId}
            onChange={(e) => setSelectedStoreId(e.target.value)}
            className="bg-transparent font-medium text-slate-800 dark:text-slate-200 focus:outline-none"
          >
            <option value="all" className="dark:bg-slate-900">All Neighborhood Stores ({stores.length})</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id} className="dark:bg-slate-900">
                {s.name} ({s.city})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Editorial Hero Banner */}
      <section className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900 text-white">
        <img
          src={HERO_BANNER_IMAGE}
          alt="Fresh local groceries delivered fast"
          className="w-full h-64 sm:h-72 object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-950/65 to-transparent flex flex-col justify-center p-6 sm:p-10 max-w-2xl space-y-3">
          <div className="text-xs font-mono uppercase tracking-wider text-emerald-400">
            {serviceable ? `Express Dispatch · ~${estimatedMinutes} Min ETA` : 'Check Service Area Above'}
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold tracking-tight leading-tight">
            Farm-fresh produce, dairy & daily pantry delivered live to your door.
          </h1>
          <p className="text-xs sm:text-sm text-slate-200 max-w-lg">
            Use code <span className="font-mono font-semibold text-emerald-300">FRESH20</span> for 20% off fresh harvests or <span className="font-mono font-semibold text-emerald-300">SUPER100</span> on pantry baskets.
          </p>
          <div className="pt-1 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setMinDiscount(15);
                setSortBy('discount');
              }}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              Shop Today&apos;s Deals
            </button>
            <button
              type="button"
              onClick={() => {
                setOrganicOnly(true);
                setMinDiscount(0);
              }}
              className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs sm:text-sm font-medium backdrop-blur-xs transition-colors"
            >
              Browse Organic Harvest
            </button>
          </div>
        </div>
      </section>

      {/* Search, Voice, Barcode & Filters */}
      <section className="space-y-3">
        <div className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  recordSearchTerm(searchQuery);
                  setShowSuggestions(false);
                }
              }}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tomatoes, A2 milk, brands, categories, or barcodes..."
              className="w-full pl-10 pr-24 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="p-1.5 text-slate-400 hover:text-slate-600"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={handleVoiceSearch}
                title="Voice Search"
                className={`p-1.5 rounded-lg ${
                  listeningVoice ? 'text-rose-600 bg-rose-50 dark:bg-rose-950/30' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Mic className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setBarcodeInputOpen((v) => !v)}
                title="Search by Barcode / SKU"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <QrCode className="w-4 h-4" />
              </button>
            </div>

            {showSuggestions && (searchQuery.trim() ? autocompleteMatches.length > 0 : true) && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl z-30 p-3 space-y-3">
                {searchQuery.trim() ? (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-1">
                      Matching Products
                    </div>
                    {autocompleteMatches.map((m) => (
                      <button
                        key={m.product.id}
                        type="button"
                        onMouseDown={() => {
                          setSearchQuery(m.label);
                          recordSearchTerm(m.label);
                          setDetailProduct(m.product);
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between text-xs"
                      >
                        <span className="font-medium text-slate-900 dark:text-slate-100">{m.label}</span>
                        <span className="text-slate-500">{m.sub}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5 flex items-center gap-1">
                        <Clock className="w-3 h-3" /> Recent Searches
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {searchHistory.map((term) => (
                          <button
                            key={term}
                            type="button"
                            onMouseDown={() => setSearchQuery(term)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-emerald-500"
                          >
                            {term}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                        Popular Searches
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {POPULAR_SEARCHES.map((term) => (
                          <button
                            key={term}
                            type="button"
                            onMouseDown={() => {
                              setSearchQuery(term);
                              recordSearchTerm(term);
                            }}
                            className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-emerald-600"
                          >
                            {term}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
            >
              <Filter className="w-3.5 h-3.5" />
              Filters
            </button>
            <select
              aria-label="Sort products"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="relevance">Sort: Featured</option>
              <option value="popularity">Popularity</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="discount">Highest Discount</option>
              <option value="rating">Customer Rating</option>
            </select>
          </div>
        </div>

        {barcodeInputOpen && (
          <form
            onSubmit={handleBarcodeLookup}
            className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2"
          >
            <QrCode className="w-4 h-4 text-emerald-600 shrink-0" />
            <input
              value={barcodeValue}
              onChange={(e) => setBarcodeValue(e.target.value)}
              placeholder="Enter barcode (e.g. 8901234000011) or SKU (e.g. VM-MLK-007)"
              className="flex-1 text-xs bg-transparent focus:outline-none font-mono"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
            >
              Lookup
            </button>
          </form>
        )}

        {showFilters && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Brand</label>
              <select
                value={selectedBrand}
                onChange={(e) => setSelectedBrand(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="all">All Brands</option>
                {brands.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                Max Price: <span className="font-mono">₹{maxPrice}</span>
              </label>
              <input
                type="range"
                min={50}
                max={600}
                step={25}
                value={maxPrice}
                onChange={(e) => setMaxPrice(Number(e.target.value))}
                className="w-full accent-emerald-600"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Minimum Rating</label>
              <select
                value={minRating}
                onChange={(e) => setMinRating(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value={0}>Any Rating</option>
                <option value={4.5}>4.5 ★ & above</option>
                <option value={4.8}>4.8 ★ & above</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Minimum Discount</label>
              <select
                value={minDiscount}
                onChange={(e) => setMinDiscount(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value={0}>Any Discount</option>
                <option value={15}>15% or more</option>
                <option value={20}>20% or more</option>
              </select>
            </div>
            <div className="flex flex-col justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={organicOnly}
                  onChange={(e) => setOrganicOnly(e.target.checked)}
                  className="accent-emerald-600"
                />
                Organic only
              </label>
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={inStockOnly}
                  onChange={(e) => setInStockOnly(e.target.checked)}
                  className="accent-emerald-600"
                />
                In stock only
              </label>
              <button
                type="button"
                onClick={() => {
                  setSelectedCategoryId('all');
                  setSelectedGroup('All');
                  setSelectedStoreId('all');
                  setSelectedBrand('all');
                  setMaxPrice(600);
                  setMinRating(0);
                  setMinDiscount(0);
                  setOrganicOnly(false);
                  setInStockOnly(false);
                  setSearchQuery('');
                }}
                className="text-left text-emerald-600 hover:underline font-medium"
              >
                Reset all filters
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Category Group Tabs & 36 Categories Strip */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Browse Aisles ({activeCategories.length} Categories)
          </h2>
          {selectedCategoryId !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedCategoryId('all')}
              className="text-xs font-medium text-emerald-600 hover:underline"
            >
              Show All Categories
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {categoryGroups.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => {
                setSelectedGroup(g);
                setSelectedCategoryId('all');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                selectedGroup === g
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {g}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-9 gap-2.5">
          {visibleCategories.map((cat) => {
            const active = selectedCategoryId === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(active ? 'all' : cat.id)}
                className={`p-2.5 rounded-xl border text-center transition-colors ${
                  active
                    ? 'border-emerald-600 bg-emerald-50/50 dark:bg-emerald-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300'
                }`}
              >
                <img
                  src={cat.imageUrl || CATEGORY_IMAGES.produce}
                  alt={cat.name}
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-lg object-cover mx-auto mb-1.5"
                />
                <div className="text-[11px] font-medium text-slate-800 dark:text-slate-200 line-clamp-2 leading-tight">
                  {cat.name}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recently Purchased (only when customer has prior orders) */}
      {recentlyPurchasedIds.length > 0 && !searchQuery && selectedCategoryId === 'all' && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            Buy Again from Recent Orders
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {products
              .filter((p) => recentlyPurchasedIds.includes(p.id))
              .slice(0, 4)
              .map(renderProductCard)}
          </div>
        </section>
      )}

      {/* Curated Rows when viewing full storefront */}
      {!searchQuery && selectedCategoryId === 'all' && selectedGroup === 'All' && !organicOnly && minDiscount === 0 && (
        <>
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Today&apos;s Deals</h2>
              <button
                type="button"
                onClick={() => {
                  setMinDiscount(18);
                  setSortBy('discount');
                }}
                className="text-xs font-medium text-emerald-600 hover:underline"
              >
                View all deals
              </button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">{todaysDeals.map(renderProductCard)}</div>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Best Sellers & Daily Essentials
            </h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">{bestSellers.map(renderProductCard)}</div>
          </section>

          <section className="space-y-3">
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">New & Trending</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">{newAndTrending.map(renderProductCard)}</div>
          </section>
        </>
      )}

      {/* Main Filterable Catalog Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            All Groceries ({filteredProducts.length})
          </h2>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="py-12 px-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No matching grocery items found
            </div>
            <p className="text-xs text-slate-500">
              Try clearing active price, organic, or category filters to explore our full catalog.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {filteredProducts.map(renderProductCard)}
          </div>
        )}
      </section>

      {/* Product Detail Modal */}
      {detailProduct && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="text-xs font-medium text-slate-500">
                {detailProduct.brand} · {detailProduct.categoryName} · SKU {detailProduct.sku}
              </div>
              <button
                type="button"
                onClick={() => setDetailProduct(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <img
                  src={detailProduct.imageUrl || CATEGORY_IMAGES.produce}
                  alt={detailProduct.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-56 object-cover rounded-xl bg-slate-100"
                />
                <div className="space-y-3">
                  <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                    {detailProduct.name}
                  </h3>
                  <div className="flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                    <span>{detailProduct.weight}</span>
                    <span>·</span>
                    <span>{detailProduct.unit}</span>
                    <span>·</span>
                    <span className="text-amber-600 inline-flex items-center gap-0.5">
                      <Star className="w-3.5 h-3.5 fill-current" /> {detailProduct.rating.toFixed(1)} ({detailProduct.reviewCount})
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {detailProduct.description}
                  </p>
                  <div className="flex items-baseline gap-2 font-mono tabular-nums pt-1">
                    <span className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                      ₹{detailProduct.price}
                    </span>
                    {detailProduct.originalPrice > detailProduct.price && (
                      <span className="text-sm text-slate-400 line-through">
                        ₹{detailProduct.originalPrice}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500">
                    Fulfilled by <span className="font-medium text-slate-700 dark:text-slate-300">{detailProduct.storeName}</span> ·{' '}
                    Available Qty: <span className="font-mono">{detailProduct.availableQty}</span>
                  </div>
                  <div className="pt-2 flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={detailProduct.availableQty <= 0}
                      onClick={() => onAddToCart(detailProduct)}
                      className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {detailProduct.availableQty <= 0 ? 'Out of Stock' : 'Add to Basket'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleWishlist(detailProduct.id)}
                      className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700"
                    >
                      <Heart
                        className={`w-4 h-4 ${
                          wishlistIds.includes(detailProduct.id) ? 'fill-rose-600 text-rose-600' : 'text-slate-500'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs border-y border-slate-200 dark:border-slate-800 py-4">
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300">Shelf Life / Expiry</div>
                  <div className="text-slate-500 mt-0.5">{detailProduct.expiryDate || 'Fresh harvest batch'}</div>
                </div>
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300">Ingredients</div>
                  <div className="text-slate-500 mt-0.5">{detailProduct.ingredients || '100% single-origin produce'}</div>
                </div>
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300">Nutrition Info</div>
                  <div className="text-slate-500 mt-0.5">{detailProduct.nutritionInfo || 'Natural whole food'}</div>
                </div>
              </div>

              {/* Reviews Section */}
              <div className="space-y-3">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Customer Reviews ({reviews.length})
                </h4>
                <form onSubmit={handleSubmitReview} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Write a review</span>
                    <select
                      value={reviewRating}
                      onChange={(e) => setReviewRating(Number(e.target.value))}
                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    >
                      <option value={5}>5 ★ Excellent</option>
                      <option value={4}>4 ★ Good</option>
                      <option value={3}>3 ★ Average</option>
                      <option value={2}>2 ★ Fair</option>
                      <option value={1}>1 ★ Poor</option>
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder="Share freshness, packaging, or taste feedback..."
                      className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={submittingReview}
                      className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-50"
                    >
                      Post
                    </button>
                  </div>
                </form>

                <div className="space-y-2">
                  {reviews.length === 0 ? (
                    <div className="text-xs text-slate-500">No reviews yet — be the first to rate this item.</div>
                  ) : (
                    reviews.map((rev) => (
                      <div key={rev.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">{rev.userName}</span>
                          <span className="font-mono text-amber-600">{rev.rating} ★</span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-400">{rev.comment}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
