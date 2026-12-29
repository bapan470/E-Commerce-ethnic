import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifyAdminToken, ADMIN_SESSION_COOKIE } from '@/lib/admin-auth';
import { getDelhiveryLabels } from '@/lib/delhivery-api';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const cookie = cookies().get(ADMIN_SESSION_COOKIE)?.value ?? null;
  const verified = await verifyAdminToken(cookie);
  if (!verified.valid) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const params = new URL(req.url).searchParams;
  const waybills = (params.get('wbns') || '').split(',').map((w) => w.trim()).filter(Boolean);
  if (waybills.length === 0 || waybills.length > 25 || waybills.some((w) => !/^[A-Za-z0-9]{6,30}$/.test(w))) {
    return NextResponse.json({ success: false, error: '1 se 25 sahi waybill number bhejiye.' }, { status: 400 });
  }

  try {
    const labels = await getDelhiveryLabels(waybills, params.get('size') === '4R' ? '4R' : 'A4');
    return NextResponse.json({ success: true, labels });
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Label nahi mila';
    console.error('[delhivery/label]', error);
    return NextResponse.json({ success: false, error }, { status: 200 });
  }
}
