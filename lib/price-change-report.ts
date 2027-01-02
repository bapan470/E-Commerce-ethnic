import type { getSupabaseAdmin } from '@/lib/supabase-admin';

const DAY = 86400000;

async function pages(query: (from: number, to: number) => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}

/** For each applied price: the same number of days (max 30) before and after the change. */
export async function priceChangeReport(db: ReturnType<typeof getSupabaseAdmin>) {
  const { data: logs, error } = await db.from('price_change_log').select('*, products(name)').order('applied_at', { ascending: false }).limit(100);
  if (error) throw error;
  if (!logs?.length) return [];
  const since = new Date(Math.min(...logs.map((l) => Date.parse(l.applied_at))) - 30 * DAY).toISOString();
  const ids = Array.from(new Set(logs.map((l) => l.product_id)));
  const [orders, events] = await Promise.all([
    pages((a, b) => db.from('orders').select('items, status, created_at').gte('created_at', since).order('id').range(a, b)),
    pages((a, b) => db.from('activity_events').select('product_id, event_type, metadata, created_at').in('event_type', ['product_view', 'add_to_cart']).in('product_id', ids).gte('created_at', since).order('id').range(a, b)),
  ]);

  return logs.map((l) => {
    const start = Date.parse(l.applied_at);
    const end = l.undone_at ? Date.parse(l.undone_at) : Date.now();
    const span = Math.min(end - start, 30 * DAY);
    const color = String(l.label).split(' / ')[0];
    const sameColor = (c?: string | null) => !color || c === color || (!l.is_variant && !c);
    const stats = (from: number, to: number) => {
      const r = { views: 0, carts: 0, units: 0, sales: 0 };
      const inside = (d: string) => Date.parse(d) >= from && Date.parse(d) < to;
      for (const e of events) {
        if (e.product_id !== l.product_id || !inside(e.created_at) || !sameColor(e.metadata?.color)) continue;
        if (e.event_type === 'product_view') r.views++;
        else r.carts++;
      }
      for (const o of orders) {
        if (['cancelled', 'failed'].includes(o.status) || !inside(o.created_at)) continue;
        for (const it of Array.isArray(o.items) ? o.items : []) {
          if (it.product_id !== l.product_id || !sameColor(it.color) || (l.size && it.size && it.size !== l.size)) continue;
          r.units += Number(it.quantity) || 0;
          r.sales += (Number(it.price) || 0) * (Number(it.quantity) || 0);
        }
      }
      return r;
    };
    return {
      id: l.id, name: l.products?.name ?? '', label: l.label, oldPrice: l.old_price, newPrice: l.new_price,
      appliedAt: l.applied_at, undone: !!l.undone_at, days: Math.floor(span / DAY),
      before: stats(start - span, start), after: stats(start, start + span),
    };
  });
}

/** Pieces sold per suggested colour/size: all time and last 30 days. */
export async function addSoldCounts(db: ReturnType<typeof getSupabaseAdmin>, rows: any[]) {
  const orders = await pages((a, b) => db.from('orders').select('items, status, created_at').order('id').range(a, b));
  const recent = Date.now() - 30 * DAY;
  return rows.map((row) => {
    const color = String(row.label).split(' / ')[0];
    let sold = 0, sold30 = 0;
    for (const o of orders) {
      if (['cancelled', 'failed'].includes(o.status)) continue;
      for (const it of Array.isArray(o.items) ? o.items : []) {
        if (it.product_id !== row.product_id) continue;
        if (color && it.color !== color && !(!row.variant_id && !it.color)) continue;
        if (row.size && it.size && it.size !== row.size) continue;
        const qty = Number(it.quantity) || 0;
        sold += qty;
        if (Date.parse(o.created_at) >= recent) sold30 += qty;
      }
    }
    return { ...row, sold, sold30 };
  });
}
