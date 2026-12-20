import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';

// Called (debounced) from the checkout page whenever the shopper has an
// email address filled in and items in their cart. Upserts a row in
// abandoned_carts so the recovery cron can email them later if they never
// complete checkout.
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const email = (body?.email as string | undefined)?.trim() || null;
  // Optional — only present once the shopper has also typed a phone number.
  // Stored so the admin panel can offer a free "Send WhatsApp" (wa.me)
  // recovery action alongside the existing recovery email.
  const phone = (body?.phone as string | undefined)?.trim() || null;
  const items = Array.isArray(body?.items) ? body.items : [];
  const cartValue = Number(body?.cartValue) || 0;

  // A cart can now be captured with just a valid 10-digit phone number (no
  // email yet) so shoppers who fill the phone but leave before typing an
  // email still show up in Admin > Abandoned Carts for WhatsApp recovery.
  const phoneDigits = (phone || '').replace(/\D/g, '').slice(-10);
  const hasPhone = phoneDigits.length === 10;
  if ((!email && !hasPhone) || items.length === 0) {
    return NextResponse.json({ skipped: true });
  }

  const supabase = getSupabaseAdmin();

  try {
    // Find this shopper's open cart: by email first, then by phone (last 10
    // digits) so a phone-only cart is updated instead of duplicated, and so
    // an email typed later attaches to the same row.
    let existing: { id: string; email: string | null } | null = null;
    if (email) {
      const { data } = await supabase
        .from('abandoned_carts')
        .select('id, email')
        .eq('email', email)
        .eq('recovered', false)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      existing = data;
    }
    if (!existing && hasPhone) {
      const { data } = await supabase
        .from('abandoned_carts')
        .select('id, email')
        .ilike('phone', `%${phoneDigits}`)
        .eq('recovered', false)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      existing = data;
    }

    if (existing) {
      const { error } = await supabase
        .from('abandoned_carts')
        .update({
          items,
          cart_value: cartValue,
          last_activity_at: new Date().toISOString(),
          // Only overwrite phone once we actually have one — don't blank
          // out a previously-captured number on a later update that fires
          // before the phone field is filled in again.
          ...(phone ? { phone } : {}),
          // Attach the email if it was typed after the phone-only capture.
          ...(email && !existing.email ? { email } : {}),
          // Cart changed again — give it a fresh chance before we email.
          recovery_email_sent: false,
        })
        .eq('id', existing.id);
      if (error) throw error;
    } else {
      const { error } = await supabase.from('abandoned_carts').insert({
        email,
        phone: hasPhone ? phone : null,
        items,
        cart_value: cartValue,
        last_activity_at: new Date().toISOString(),
      });
      if (error) throw error;
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    // Never block checkout because of a tracking failure.
    return NextResponse.json({ success: false }, { status: 200 });
  }
}
