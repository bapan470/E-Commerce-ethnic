import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifyAdminToken, ADMIN_SESSION_COOKIE } from '@/lib/admin-auth';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { parseCostPrice } from '@/lib/order-profit';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// PUT { cost_price: number | null } -- save (or clear with null/empty) the
// admin-only cost price of an order. Needs the SQL in
// supabase/migrations/20261201000000_orders_cost_price.sql.
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  const cookie = cookies().get(ADMIN_SESSION_COOKIE)?.value ?? null;
  const verified = await verifyAdminToken(cookie);
  if (!verified.valid) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!UUID_RE.test(params.id)) return NextResponse.json({ error: 'Invalid order id' }, { status: 400 });

  const body = await req.json().catch(() => ({}));
  const cost = parseCostPrice(body?.cost_price);
  if (typeof cost === 'string') return NextResponse.json({ error: cost }, { status: 400 });

  try {
    const { data, error } = await getSupabaseAdmin()
      .from('orders')
      .update({ cost_price: cost })
      .eq('id', params.id)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    return NextResponse.json({ success: true, cost_price: cost });
  } catch (err: any) {
    console.error('[cost-price PUT]', err);
    const missing = err?.code === '42703' || /cost_price/.test(String(err?.message));
    return NextResponse.json(
      { error: missing ? 'Pehle Supabase me SQL chalayein: ALTER TABLE orders ADD COLUMN IF NOT EXISTS cost_price numeric(12,2);' : 'Save nahi ho paya' },
      { status: 500 },
    );
  }
}
