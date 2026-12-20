import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';

// Meta Conversions API (server-side InitiateCheckout). Sent together with the
// browser Pixel "InitiateCheckout" using the SAME event id (made on the
// checkout page), so Meta de-duplicates the pair and counts it once.
// Uses the same env as app/api/meta/capi/route.ts: META_CAPI_ACCESS_TOKEN
// (required), META_PIXEL_ID (optional), META_TEST_EVENT_CODE (testing only).
// Silent no-op when the token isn't configured.
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const token = process.env.META_CAPI_ACCESS_TOKEN;
    if (!token) return NextResponse.json({ ok: false, reason: 'capi-not-configured' });

    const body = (await req.json().catch(() => ({}))) as {
      eventId?: string;
      value?: number;
      items?: { id?: string; quantity?: number; price?: number }[];
      fbp?: string;
      fbc?: string;
      sourceUrl?: string;
    };

    const eventId = typeof body.eventId === 'string' ? body.eventId.slice(0, 100) : '';
    if (!eventId) return NextResponse.json({ ok: false, reason: 'eventId required' }, { status: 400 });

    // Basic sanity checks -- the browser supplies these, so keep them bounded.
    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    if (rawItems.length === 0) return NextResponse.json({ ok: false, reason: 'no-items' }, { status: 400 });
    const contents = rawItems.map((i) => ({
      id: String(i.id ?? '').slice(0, 100),
      quantity: Math.max(1, Math.min(99, Number(i.quantity) || 1)),
      item_price: Math.max(0, Number(i.price) || 0),
    }));
    const value = Math.max(0, Number(body.value) || 0);

    let pixelId = process.env.META_PIXEL_ID || '';
    if (!pixelId) {
      const supabase = getSupabaseAdmin();
      const { data: s } = await supabase.from('settings').select('value').eq('key', 'analytics_settings').maybeSingle();
      pixelId = String((s?.value as any)?.meta_pixel_id ?? '').trim();
    }
    if (!pixelId) return NextResponse.json({ ok: false, reason: 'no-pixel-id' });

    const userData: Record<string, unknown> = {
      client_ip_address: (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || undefined,
      client_user_agent: req.headers.get('user-agent') || undefined,
    };
    if (body.fbp) userData.fbp = String(body.fbp).slice(0, 200);
    if (body.fbc) userData.fbc = String(body.fbc).slice(0, 300);

    const payload: Record<string, unknown> = {
      data: [
        {
          event_name: 'InitiateCheckout',
          event_time: Math.floor(Date.now() / 1000),
          event_id: eventId,
          action_source: 'website',
          event_source_url: body.sourceUrl || undefined,
          user_data: userData,
          custom_data: {
            currency: 'INR',
            value,
            content_type: 'product',
            content_ids: contents.map((c) => c.id),
            contents,
            num_items: contents.reduce((n, c) => n + c.quantity, 0),
          },
        },
      ],
    };
    if (process.env.META_TEST_EVENT_CODE) payload.test_event_code = process.env.META_TEST_EVENT_CODE;

    const res = await fetch(
      `https://graph.facebook.com/v21.0/${pixelId}/events?access_token=${encodeURIComponent(token)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
    );
    const out = await res.json().catch(() => ({}));
    return NextResponse.json({ ok: res.ok, status: res.status, meta: res.ok ? undefined : out });
  } catch (err: any) {
    return NextResponse.json({ ok: false, reason: err?.message || 'error' }, { status: 500 });
  }
}
