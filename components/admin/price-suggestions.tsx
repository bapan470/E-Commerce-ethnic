'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { formatINR } from '@/lib/format';

export interface Suggestion {
  offer_id: string; product_id: string; variant_id: string | null; label: string;
  sold: number; sold30: number;
  current_price: number; suggested_price: number; applied_at: string | null;
  click_uplift: string | null; conversion_uplift: string | null; effectiveness: string | null;
}
const date = (d: string | number) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
type Calc = (price: number, cost: number | null) => { safeSettlement: number; safeProfit: number | null };

async function call(body?: object, query = '') {
  const res = await fetch('/api/admin/price-suggestions' + query, body ? { method: 'POST', body: JSON.stringify(body) } : { cache: 'no-store' });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// Merchant Center report download: CSV or TSV, UTF-8 or UTF-16, may have title lines above the header.
async function parseReport(file: File) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const enc = buf[0] === 0xff && buf[1] === 0xfe ? 'utf-16le' : 'utf-8';
  const text = new TextDecoder(enc).decode(buf);
  const delim = text.includes('\t') ? '\t' : ',';
  const table: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); table.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); table.push(row); }

  const head = table.findIndex((r) => r.some((h) => /suggested.*price/i.test(h)));
  if (head < 0) throw new Error('File me "Suggested price" column nahi mila');
  const col = (re: RegExp) => table[head].findIndex((h) => re.test(h.trim()));
  const at = { offerId: col(/^(offer|product|item)[ _]?id$/i), title: col(/title/i), price: col(/suggested.*price/i), clicks: col(/click/i), conversions: col(/conversion/i), effectiveness: col(/effectiveness/i) };
  return table.slice(head + 1).filter((r) => r[at.price]).map((r) => ({
    offerId: r[at.offerId]?.trim(), title: r[at.title]?.trim(), suggestedPrice: r[at.price].replace(/[^0-9.]/g, ''),
    clicks: r[at.clicks], conversions: r[at.conversions], effectiveness: r[at.effectiveness],
  }));
}

export function usePriceSuggestions(onChanged: () => unknown) {
  const [enabled, setEnabled] = useState(false);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'all' | 'suggested' | 'sold'>('all');
  const shown = useMemo(() => (view === 'sold' ? items.filter((i) => i.sold > 0) : items), [items, view]);
  const [lastUpload, setLastUpload] = useState<string | null>(null);
  const [remindDays, setRemindDays] = useState(7);

  const load = useCallback(async () => {
    try {
      const d = await call();
      setEnabled(d.enabled);
      setItems(d.items);
      setLastUpload(d.lastUpload ?? null);
      setRemindDays(d.remindDays ?? 7);
    } catch (e: any) { toast.error(`Price suggestions: ${e.message}`); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); await load(); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const change = (action: 'apply' | 'undo', s: Suggestion, price?: number) =>
    run(async () => {
      await call({ action, offerId: s.offer_id, price });
      await onChanged();
      toast.success(action === 'apply' ? 'Naya price live ho gaya' : 'Purana price wapas aa gaya');
    });

  return {
    enabled, items: shown, all: items, busy, view, setView, lastUpload, remindDays,
    saveDays: (days: number) => run(async () => { await call({ action: 'remind', days }); toast.success('Reminder save ho gaya'); }),
    only: enabled && view !== 'all',
    toggle: (on: boolean) => run(async () => { await call({ action: 'toggle', enabled: on }); }),
    upload: (file: File) => run(async () => {
      const d = await call({ action: 'import', rows: await parseReport(file) });
      toast.success(`${d.matched} suggestions aa gaye${d.unmatched.length ? `, ${d.unmatched.length} match nahi hue` : ''}`);
    }),
    apply: (s: Suggestion, price?: number) => change('apply', s, price),
    undo: (s: Suggestion) => change('undo', s),
  };
}
type Api = ReturnType<typeof usePriceSuggestions>;

function UploadReminder({ api }: { api: Api }) {
  const due = api.lastUpload ? Date.parse(api.lastUpload) + api.remindDays * 86400000 : null;
  const left = due ? Math.ceil((due - Date.now()) / 86400000) : 0;
  return (
    <div className="flex w-full flex-wrap items-center gap-2 text-xs">
      {api.lastUpload && due ? (
        <>
          <span>Last upload: <b>{date(api.lastUpload)}</b></span>
          <span>Agla upload: <b>{date(due)}</b></span>
          <span className={left <= 0 ? 'font-semibold text-destructive' : 'text-muted-foreground'}>{left <= 0 ? 'Nayi CSV upload karne ka time ho gaya' : `${left} din baaki`}</span>
        </>
      ) : <span>Abhi tak upload nahi hua</span>}
      <label className="ml-auto flex items-center gap-1">
        Har
        <input key={api.remindDays} type="number" min={1} max={90} defaultValue={api.remindDays} onBlur={(e) => { const d = Number(e.target.value); if (d !== api.remindDays) api.saveDays(d); }} className="w-14 rounded border border-border bg-background px-1" />
        din me
      </label>
    </div>
  );
}

function ReportButton() {
  const [rows, setRows] = useState<any[] | null>(null);
  const load = async () => { try { setRows((await call(undefined, '?report=1')).report); } catch (e: any) { toast.error(e.message); } };
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={load}>Fayda report</Button>
      {rows && (
        <Dialog open onOpenChange={(o) => !o && setRows(null)}>
          <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Price badalne ke baad kya hua</DialogTitle>
              <DialogDescription>Change se pehle aur baad ke barabar din (max 30). Season aur ads ka asar bhi isme shamil hai.</DialogDescription>
            </DialogHeader>
            {!rows.length && <p className="text-sm">Abhi koi price apply nahi hua.</p>}
            {rows.map((r) => (
              <div key={r.id} className="rounded border border-border p-2 text-xs">
                <p className="font-semibold">{r.name} {r.label && `(${r.label})`}</p>
                <p>{r.oldPrice ? `${formatINR(r.oldPrice)} → ` : ''}{formatINR(r.newPrice)} · {date(r.appliedAt)}{r.undone && ' · undo ho chuka'}</p>
                {r.days < 1 ? <p className="text-muted-foreground">Kam se kam 1 din baad data dikhega.</p> : (
                  <table className="mt-1 w-full">
                    <thead><tr className="text-left text-muted-foreground"><th>{r.days} din</th><th>Views</th><th>Cart</th><th>Bike pieces</th><th>Sales</th></tr></thead>
                    <tbody>
                      {[['Pehle', r.before], ['Baad', r.after]].map(([t, x]: any) => (
                        <tr key={t}><td>{t}</td><td>{x.views}</td><td>{x.carts}</td><td>{x.units}</td><td>{formatINR(x.sales)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ))}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

export function PriceSuggestionBar({ api }: { api: Api }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-border/60 bg-card p-3 text-sm">
      <Switch checked={api.enabled} disabled={api.busy} onCheckedChange={api.toggle} aria-label="Google price suggestions" />
      <span className="font-medium">Google price suggestions</span>
      {api.enabled && (
        <>
          <span className="text-xs text-muted-foreground">{api.items.filter((i) => !i.applied_at).length} pending</span>
          <Button type="button" size="sm" variant={api.view === 'suggested' ? 'default' : 'outline'} onClick={() => api.setView(api.view === 'suggested' ? 'all' : 'suggested')}>
            Sirf suggestion wale products ({new Set(api.all.map((i) => i.product_id)).size})
          </Button>
          <Button type="button" size="sm" variant={api.view === 'sold' ? 'default' : 'outline'} onClick={() => api.setView(api.view === 'sold' ? 'all' : 'sold')}>
            Sirf bike hue ({new Set(api.all.filter((i) => i.sold > 0).map((i) => i.product_id)).size})
          </Button>
          <ReportButton />
          <label className="ml-auto text-xs">
            Report CSV upload karein{' '}
            <input type="file" accept=".csv,.tsv,.txt" disabled={api.busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) api.upload(f); e.target.value = ''; }} />
          </label>
          <UploadReminder api={api} />
        </>
      )}
    </div>
  );
}

export function RowSuggestions({ api, productId, name, calc }: { api: Api; productId: string; name: string; calc: Calc }) {
  const [open, setOpen] = useState<Suggestion | null>(null);
  if (!api.enabled) return null;
  const list = api.items.filter((i) => i.product_id === productId);
  return (
    <div className="mt-1 space-y-1">
      {list.map((s) => (
        <div key={s.offer_id} className="flex flex-wrap items-center gap-1 text-[11px]">
          <span className="text-muted-foreground">{s.label && `${s.label}: `}Google</span>
          <span className="font-semibold">{formatINR(s.suggested_price)}</span>
          <span className={s.sold > 0 ? 'font-semibold text-green-700' : 'text-muted-foreground'}>· Bika: {s.sold}{s.sold > 0 && ` (30 din: ${s.sold30})`}</span>
          {s.applied_at ? (
            <button type="button" disabled={api.busy} onClick={() => api.undo(s)} className="underline">Applied {date(s.applied_at)}, undo karein</button>
          ) : (
            <>
              <button type="button" disabled={api.busy} onClick={() => api.apply(s)} className="rounded border border-primary px-1.5 text-primary">Apply {formatINR(Math.floor(s.suggested_price))}</button>
              <button type="button" onClick={() => setOpen(s)} className="underline">Profit dekhein</button>
            </>
          )}
        </div>
      ))}
      {open && <ProfitDialog key={open.offer_id} s={open} name={name} api={api} calc={calc} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ProfitDialog({ s, name, api, calc, onClose }: { s: Suggestion; name: string; api: Api; calc: Calc; onClose: () => void }) {
  // Same localStorage key the Edit Product calculator uses.
  const key = `admin_cost_price:${s.product_id}`;
  const [cost, setCost] = useState(() => { try { return localStorage.getItem(key) || ''; } catch { return ''; } });
  const [price, setPrice] = useState(String(Math.floor(s.suggested_price)));
  const c = Number(cost) > 0 ? Number(cost) : null;
  const now = calc(s.current_price, c);
  const next = calc(Math.floor(Number(price) || 0), c);
  const money = (n: number | null) => (n === null ? 'Cost daalein' : formatINR(n));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Profit calculator</DialogTitle>
          <DialogDescription>{name}{s.label && ` (${s.label})`}</DialogDescription>
        </DialogHeader>
        <label className="text-xs">Cost price (₹)
          <Input type="number" min={0} value={cost} onChange={(e) => { setCost(e.target.value); try { localStorage.setItem(key, e.target.value); } catch {} }} />
        </label>
        <label className="text-xs">Naya selling price (₹)
          <Input type="number" min={1} value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-muted-foreground"><th></th><th>Abhi</th><th>Naya</th></tr></thead>
          <tbody>
            <tr><td>Price</td><td>{formatINR(s.current_price)}</td><td>{formatINR(Math.floor(Number(price) || 0))}</td></tr>
            <tr><td>Safe settlement</td><td>{formatINR(now.safeSettlement)}</td><td>{formatINR(next.safeSettlement)}</td></tr>
            <tr className="font-semibold"><td>Safe profit</td><td>{money(now.safeProfit)}</td><td className={(next.safeProfit ?? 0) < 0 ? 'text-destructive' : 'text-green-700'}>{money(next.safeProfit)}</td></tr>
          </tbody>
        </table>
        <p className="text-xs text-muted-foreground">
          Google ka estimate: clicks {s.click_uplift || '—'}, conversions {s.conversion_uplift || '—'}, effectiveness {s.effectiveness || '—'}.
          {!s.variant_id && s.label && ' Ye main product price hai, jin colours ka alag price nahi hai unka bhi badlega.'}
          {!s.variant_id && !s.label && ' Ye main product price badlega.'}
        </p>
        <Button disabled={api.busy || !(Number(price) > 0)} onClick={async () => { await api.apply(s, Number(price)); onClose(); }}>
          Ye price apply karein
        </Button>
      </DialogContent>
    </Dialog>
  );
}
