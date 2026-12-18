import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getSupabaseAdmin } from '@/lib/supabase-admin';

// Meta Conversions API (server-side Purchase) -- sits next to the browser
// Pixel "Purchase" and is de-duplicated by Meta using event_id = order id.
// Helps when Instagram/Facebook in-app browsers, iOS or ad-blockers drop the
// browser pixel. Needs env: META_CAPI_ACCESS_TOKEN (Events Manager > Pixel >
// Settings > Conversions API > Generate access token). Optional:
// META_PIXEL_ID (falls back to Admin > Marketing pixel id),
// META_TEST_EVENT_CODE (only while testing in Events Manager).
export const dynamic = 'force-dynamic';

const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
const norm = (v?: string | null) => (v ?? '').trim().toLowerCase();

function phoneDigits(raw?: string | null): string {
  const d = (raw ?? '').replace(/\D/g, '');
  if (d.length === 10) return `91${d}`;
  if (d.length === 11 && d.startsWith('0')) return `91${d.slice(1)}`;
  if (d.length === 12 && d.startsWith('91')) return d;
  return '';
}

export async function POST(req: NextRequest) {
  try {
    const token = process.env.META_CAPI_ACCESS_TOKEN;
    if (!token) return NextResponse.json({ ok: false, reason: 'capi-not-configured' });

    const { orderId, fbp, fbc, sourceUrl } = (await req.json()) as {
      orderId?: string;
      fbp?: string;
      fbc?: string;
      sourceUrl?: string;
    };
    if (!orderId || typeof orderId !== 'string') {
      return NextResponse.json({ ok: false, reason: 'orderId required' }, { status: 400 });
    }

    // Everything (value, items, contact) is read from the DB, never trusted
    // from the browser -- so nobody can inject fake purchases into the pixel.
    const supabase = getSupabaseAdmin();
    const { data: order } = await supabase.from('orders').select('*').eq('id', orderId).single();
    if (!order) return NextResponse.json({ ok: false, reason: 'order-not-found' }, { status: 404 });

    const unpaidOnline = order.status === 'pending' && order.payment_method !== 'cod';
    if (order.status === 'cancelled' || order.status === 'failed' || unpaidOnline) {
      return NextResponse.json({ ok: false, reason: 'order-not-purchase' });
    }
    // Only orders from the last 2 days (Meta accepts events up to 7 days old).
    if (Date.now() - new Date(order.created_at).getTime() > 2 * 24 * 3600 * 1000) {
      return NextResponse.json({ ok: false, reason: 'too-old' });
    }

    let pixelId = process.env.META_PIXEL_ID || '';
    if (!pixelId) {
      const { data: s } = await supabase.from('settings').select('value').eq('key', 'analytics_settings').maybeSingle();
      pixelId = String((s?.value as any)?.meta_pixel_id ?? '').trim();
    }
    if (!pixelId) return NextResponse.json({ ok: false, reason: 'no-pixel-id' });

    const items: any[] = Array.isArray(order.items) ? order.items : [];

    const contents = items.map((i: any) => ({
      id: String(i.feed_item_id ?? i.product_id ?? i.product_name),
      quantity: Number(i.quantity) || 1,
      item_price: Number(i.price) || 0,
    }));

    const addr = (order.shipping_address ?? {}) as Record<string, any>;
    const [fn, ...rest] = String(order.customer_name ?? '').trim().split(/\s+/).filter(Boolean);
    const ph = phoneDigits(order.customer_phone);

    const userData: Record<string, unknown> = {
      client_ip_address: (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || undefined,
      client_user_agent: req.headers.get('user-agent') || undefined,
      country: [sha256('in')],
    };
    if (order.customer_email) userData.em = [sha256(norm(order.customer_email))];
    if (ph) userData.ph = [sha256(ph)];
    if (fn) userData.fn = [sha256(norm(fn))];
    if (rest.length) userData.ln = [sha256(norm(rest.join(' ')))];
    if (addr.city) userData.ct = [sha256(norm(addr.city).replace(/\s+/g, ''))];
    if (addr.state) userData.st = [sha256(norm(addr.state).replace(/\s+/g, ''))];
    if (addr.pincode) userData.zp = [sha256(norm(String(addr.pincode)).replace(/\s+/g, ''))];
    userData.external_id = [sha256(String(order.user_id ?? order.customer_email ?? order.id))];
    if (fbp) userData.fbp = fbp;
    if (fbc) userData.fbc = fbc;

    const payload: Record<string, unknown> = {
      data: [
        {
          event_name: 'Purchase',
          event_time: Math.floor(Date.now() / 1000),
          event_id: order.id, // same as browser pixel eventID => deduped
          action_source: 'website',
          event_source_url: sourceUrl || undefined,
          user_data: userData,
          custom_data: {
            currency: 'INR',
            value: Number(order.total_amount) || 0,
            content_type: 'product',
            content_ids: contents.map((c) => c.id),
            contents,
            num_items: contents.reduce((n, c) => n + c.quantity, 0),
            order_id: order.id,
          },
        },
      ],
    };
    if (process.env.META_TEST_EVENT_CODE) payload.test_event_code = process.env.META_TEST_EVENT_CODE;

    const res = await fetch(`https://graph.facebook.com/v21.0/${pixelId}/events?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    return NextResponse.json({ ok: res.ok, status: res.status, meta: res.ok ? undefined : body });
  } catch (err: any) {
    return NextResponse.json({ ok: false, reason: err?.message || 'error' }, { status: 500 });
  }
}
