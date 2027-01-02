import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { verifyAdminToken, ADMIN_SESSION_COOKIE } from '@/lib/admin-auth';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { feedOfferId } from '@/lib/feed-ids';
import { priceChangeReport, addSoldCounts } from '@/lib/price-change-report';

export const dynamic = 'force-dynamic';
type Db = ReturnType<typeof getSupabaseAdmin>;

async function isAdmin() {
  return (await verifyAdminToken(cookies().get(ADMIN_SESSION_COOKIE)?.value ?? null)).valid;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 150);

async function all(db: Db, table: string, cols: string): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).order('id').range(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}

// Same ids and titles as /api/merchant-feed, with today's live price.
async function feedItems(db: Db) {
  const [products, variants] = await Promise.all([
    all(db, 'products', 'id, name, slug, price, colors, sizes'),
    all(db, 'product_variants', 'id, product_id, color, price_override, product_variant_sizes(size, price_override)'),
  ]);
  const items: { offerId: string; title: string; productId: string; variantId: string | null; size: string | null; label: string; price: number }[] = [];
  for (const p of products) {
    const own = variants.filter((v) => v.product_id === p.id);
    const base = (title: string, label: string) =>
      items.push({ offerId: feedOfferId({ productId: p.id }), title, productId: p.id, variantId: null, size: null, label, price: Number(p.price) });
    if (!own.length) base(p.name, '');
    else {
      const color: string = (p.colors?.[0] ?? '').trim();
      if (color) base(p.name.toLowerCase().includes(color.toLowerCase()) ? p.name : `${p.name} - ${color}`, color);
    }
    for (const v of own) {
      const sizes = v.product_variant_sizes ?? [];
      if (!sizes.length)
        items.push({ offerId: feedOfferId({ productId: p.id, variantId: v.id }), title: `${p.name} - ${v.color}`, productId: p.id, variantId: v.id, size: null, label: v.color, price: Number(v.price_override ?? p.price) });
      for (const s of sizes)
        items.push({ offerId: feedOfferId({ productId: p.id, variantId: v.id, size: s.size }), title: `${p.name} - ${v.color} - ${s.size}`, productId: p.id, variantId: v.id, size: s.size, label: `${v.color} / ${s.size}`, price: Number(s.price_override ?? v.price_override ?? p.price) });
    }
  }
  return items;
}

type Config = { enabled?: boolean; remind_days?: number; last_upload?: string };

async function config(db: Db): Promise<Config> {
  const { data } = await db.from('settings').select('value').eq('key', 'price_suggestions').maybeSingle();
  return (data?.value as Config | null) ?? {};
}
async function saveConfig(db: Db, patch: Config) {
  const value = { ...(await config(db)), ...patch };
  const { error } = await db.from('settings').upsert({ key: 'price_suggestions', value }, { onConflict: 'key' });
  if (error) throw error;
}
const enabled = async (db: Db) => !!(await config(db)).enabled;

export async function GET(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const db = getSupabaseAdmin();
  try {
    if (new URL(req.url).searchParams.has('report')) return NextResponse.json({ report: await priceChangeReport(db) });
    const cfg = await config(db);
    if (!cfg.enabled) return NextResponse.json({ enabled: false, items: [] });
    const { data, error } = await db.from('price_suggestions').select('*');
    if (error) throw error;
    const live = new Map((await feedItems(db)).map((i) => [i.offerId, i.price]));
    const items = (data ?? []).filter((r) => live.has(r.offer_id)).map((r) => ({ ...r, current_price: live.get(r.offer_id) }));
    const lastUpload = cfg.last_upload ?? (data ?? []).map((r) => r.imported_at).sort().pop() ?? null;
    return NextResponse.json({ enabled: true, items: await addSoldCounts(db, items), lastUpload, remindDays: cfg.remind_days ?? 7 });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const db = getSupabaseAdmin();
  const body = await req.json().catch(() => ({}));
  const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

  try {
    if (body.action === 'toggle') {
      await saveConfig(db, { enabled: !!body.enabled });
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'remind') {
      const days = Math.floor(Number(body.days));
      if (!(days >= 1 && days <= 90)) return fail('Din 1 se 90 ke beech rakhein');
      await saveConfig(db, { remind_days: days });
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'import') {
      const items = await feedItems(db);
      const byId = new Map(items.map((i) => [i.offerId, i]));
      const byTitle = new Map<string, (typeof items)[number] | null>();
      for (const i of items) byTitle.set(norm(i.title), byTitle.has(norm(i.title)) ? null : i); // null = duplicate title
      const rows = new Map<string, object>();
      const unmatched: string[] = [];
      for (const r of body.rows ?? []) {
        const item = byId.get(r.offerId) ?? byTitle.get(norm(r.title || ''));
        const price = Number(r.suggestedPrice);
        if (!item || !(price > 0)) { unmatched.push(r.title || r.offerId); continue; }
        rows.set(item.offerId, { offer_id: item.offerId, product_id: item.productId, variant_id: item.variantId, size: item.size, label: item.label, suggested_price: price, click_uplift: r.clicks || null, conversion_uplift: r.conversions || null, effectiveness: r.effectiveness || null, applied_at: null, old_price: null });
      }
      if (!rows.size) return fail('Koi bhi row aapke products se match nahi hui');
      // A new report replaces the old one; applied rows stay so Undo keeps working.
      const del = await db.from('price_suggestions').delete().is('applied_at', null);
      if (del.error) throw del.error;
      const { error } = await db.from('price_suggestions').upsert(Array.from(rows.values()), { onConflict: 'offer_id' });
      if (error) throw error;
      await saveConfig(db, { last_upload: new Date().toISOString() });
      return NextResponse.json({ matched: rows.size, unmatched });
    }

    if (body.action === 'apply' || body.action === 'undo') {
      if (!(await enabled(db))) return fail('Feature disabled hai', 403);
      const { data: s } = await db.from('price_suggestions').select('*').eq('offer_id', body.offerId).maybeSingle();
      if (!s) return fail('Suggestion nahi mila', 404);
      const undo = body.action === 'undo';
      if (undo && !s.applied_at) return fail('Ye apply hi nahi hua');
      if (!undo && s.applied_at) return fail('Pehle se applied hai');
      const price = undo ? s.old_price : Math.floor(Number(body.price ?? s.suggested_price)); // price columns are integer
      if (!undo && !(price > 0)) return fail('Price sahi nahi hai');

      const table = !s.variant_id ? 'products' : s.size ? 'product_variant_sizes' : 'product_variants';
      const column = s.variant_id ? 'price_override' : 'price';
      const where = (q: any) => (!s.variant_id ? q.eq('id', s.product_id) : s.size ? q.eq('variant_id', s.variant_id).eq('size', s.size) : q.eq('id', s.variant_id));

      const before = await where(db.from(table).select(column)).single();
      if (before.error) throw before.error;
      const patch = s.variant_id ? { price_override: price } : { price, final_price: price };
      const upd = await where(db.from(table).update(patch)).select('id');
      if (upd.error) throw upd.error;
      if (!upd.data?.length) return fail('Price update nahi hua', 500);
      const mark = await db.from('price_suggestions').update(undo ? { applied_at: null, old_price: null } : { applied_at: new Date().toISOString(), old_price: (before.data as any)[column] }).eq('offer_id', s.offer_id);
      if (mark.error) throw mark.error;

      const log = undo
        ? await db.from('price_change_log').update({ undone_at: new Date().toISOString() }).eq('offer_id', s.offer_id).is('undone_at', null)
        : await db.from('price_change_log').insert({ offer_id: s.offer_id, product_id: s.product_id, label: s.label, is_variant: !!s.variant_id, size: s.size, old_price: (before.data as any)[column] ?? s.current_price ?? null, new_price: price });
      if (log.error) console.error('price_change_log:', log.error.message);

      revalidatePath('/');
      revalidatePath('/category/[slug]', 'page');
      revalidatePath('/product/[slug]', 'page');
      revalidatePath('/shop');
      revalidatePath('/search');
      return NextResponse.json({ ok: true });
    }
    return fail('Unknown action');
  } catch (e: any) {
    return fail(e.message, 500);
  }
}
