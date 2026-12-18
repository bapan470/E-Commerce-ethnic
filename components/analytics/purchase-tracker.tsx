'use client';

import { useEffect } from 'react';
import { setGtagUserData, fireMetaEvent } from '@/lib/gtag-track';

interface PurchaseTrackerItem {
  product_id: string | null;
  product_name: string;
  price: number;
  quantity: number;
  // Colour/size-matched id from the Merchant Center feed (see
  // lib/gtag-track.ts's feedMatchedItemId). Falls back to product_id for
  // orders placed before this field existed.
  feed_item_id?: string | null;
}

interface PurchaseTrackerProps {
  orderId: string;
  value: number;
  shipping?: number;
  tax?: number;
  couponCode?: string | null;
  items: PurchaseTrackerItem[];
  // Enhanced Conversions — customer data used to improve conversion
  // match rate in Google Ads. All optional; omit whatever isn't
  // available and Google Ads will use what it gets.
  customerEmail?: string | null;
  customerPhone?: string | null;
  customerName?: string | null;
  shippingCity?: string | null;
  shippingState?: string | null;
  shippingPostalCode?: string | null;
}

/**
 * Fires the GA4 ecommerce "purchase" event once the order-confirmation
 * page loads. Renders nothing — it's a side-effect-only component.
 *
 * Guarded with sessionStorage so refreshing this page (or the user
 * coming back to it later) never reports the same order twice.
 *
 * The GA4 script tag loads with Next's `afterInteractive` strategy, which
 * can finish loading slightly *after* this component's effect runs on the
 * very first paint. So instead of giving up when `window.gtag` isn't ready
 * yet, we retry for a few seconds — and only set the "already tracked"
 * flag once the event has actually been sent.
 */
export default function PurchaseTracker({
  orderId,
  value,
  shipping,
  tax,
  couponCode,
  items,
  customerEmail,
  customerPhone,
  customerName,
  shippingCity,
  shippingState,
  shippingPostalCode,
}: PurchaseTrackerProps) {
  // Meta Pixel "Purchase" — independent of GA4 so it still fires if gtag is
  // off. Deduped per order (sessionStorage) and sent with eventID = orderId
  // so Meta also de-duplicates it against any server-side (CAPI) copy.
  useEffect(() => {
    const metaKey = `meta_purchase_${orderId}`;
    try {
      if (sessionStorage.getItem(metaKey)) return;
      sessionStorage.setItem(metaKey, '1');
    } catch {
      // sessionStorage unavailable — fall through and track anyway.
    }
    fireMetaEvent(
      'Purchase',
      {
        content_ids: items
          .map((i) => String(i.feed_item_id ?? i.product_id ?? ''))
          .filter(Boolean),
        content_type: 'product',
        contents: items.map((i) => ({
          id: String(i.feed_item_id ?? i.product_id ?? i.product_name),
          quantity: i.quantity,
          item_price: i.price,
        })),
        num_items: items.reduce((n, i) => n + (i.quantity || 1), 0),
        value,
        currency: 'INR',
      },
      orderId
    );

    // Server-side copy (Meta Conversions API). Same event_id => Meta dedupes
    // it against the browser event above. Silent no-op unless
    // META_CAPI_ACCESS_TOKEN is set on the server.
    const cookie = (n: string) =>
      document.cookie.split('; ').find((c) => c.startsWith(n + '='))?.split('=').slice(1).join('=');
    let fbc = cookie('_fbc');
    if (!fbc) {
      const fbclid = new URLSearchParams(window.location.search).get('fbclid');
      if (fbclid) fbc = `fb.1.${Date.now()}.${fbclid}`;
    }
    fetch('/api/meta/capi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, fbp: cookie('_fbp'), fbc, sourceUrl: window.location.href }),
      keepalive: true,
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  useEffect(() => {
    const dedupeKey = `ga4_purchase_${orderId}`;
    try {
      if (sessionStorage.getItem(dedupeKey)) return;
    } catch {
      // sessionStorage unavailable (e.g. private mode) — fall through and track anyway.
    }

    let attempts = 0;
    const maxAttempts = 20; // ~10s total at 500ms apart — gtag.js is on a slow connection at worst.
    let timer: ReturnType<typeof setTimeout>;

    const tryFire = () => {
      const gtag = (window as any).gtag;
      if (typeof gtag === 'function') {
        // Enhanced Conversions: set customer data *before* firing the
        // conversion event so this "purchase" carries it. gtag.js hashes
        // email/phone (SHA256) itself — we send plain values.
        const [firstName, ...rest] = (customerName ?? '').trim().split(/\s+/).filter(Boolean);
        const lastName = rest.join(' ') || undefined;
        setGtagUserData({
          email: customerEmail,
          phone: customerPhone,
          firstName: firstName || undefined,
          lastName,
          city: shippingCity,
          region: shippingState,
          postalCode: shippingPostalCode,
        });

        gtag('event', 'purchase', {
          transaction_id: orderId,
          value,
          currency: 'INR',
          shipping: shipping ?? 0,
          tax: tax ?? 0,
          coupon: couponCode ?? undefined,
          items: items.map((item) => ({
            // Feed-matched id first, so this event lines up with
            // view_item/add_to_cart's item_id and Google Ads can match this
            // purchase back to the exact Merchant Center feed item (needed
            // for retail audience "already purchased" exclusion and
            // dynamic remarketing accuracy).
            item_id: item.feed_item_id ?? item.product_id ?? item.product_name,
            item_name: item.product_name,
            price: item.price,
            quantity: item.quantity,
          })),
        });
        try {
          sessionStorage.setItem(dedupeKey, '1');
        } catch {
          // ignore
        }
        return;
      }

      attempts += 1;
      if (attempts < maxAttempts) {
        timer = setTimeout(tryFire, 500);
      }
    };

    tryFire();

    return () => clearTimeout(timer);
  }, [
    orderId,
    value,
    shipping,
    tax,
    couponCode,
    items,
    customerEmail,
    customerPhone,
    customerName,
    shippingCity,
    shippingState,
    shippingPostalCode,
  ]);

  return null;
}
