import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifyAdminToken, ADMIN_SESSION_COOKIE } from '@/lib/admin-auth';
import { requestDelhiveryPickup } from '@/lib/delhivery-api';

export async function POST(req: Request) {
  const cookie = cookies().get(ADMIN_SESSION_COOKIE)?.value ?? null;
  const verified = await verifyAdminToken(cookie);
  if (!verified.valid) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const date = String(body?.date || '');
  const time = String(body?.time || '');
  const packageCount = Number(body?.packageCount);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    return NextResponse.json({ success: false, error: 'Pickup ki date aur time sahi bhariye.' }, { status: 400 });
  }
  if (!Number.isInteger(packageCount) || packageCount < 1 || packageCount > 500) {
    return NextResponse.json({ success: false, error: 'Parcel ki ginti 1 se 500 ke beech rakhiye.' }, { status: 400 });
  }

  try {
    const result = await requestDelhiveryPickup({ date, time: `${time}:00`, packageCount });
    if (!result.success) {
      console.error('[delhivery/pickup]', result.remark);
      return NextResponse.json({ success: false, error: result.remark }, { status: 200 });
    }
    return NextResponse.json({ success: true, pickupId: result.pickupId });
  } catch (err) {
    const error = err instanceof Error ? err.message : 'Pickup request nahi ho paayi';
    console.error('[delhivery/pickup]', error);
    return NextResponse.json({ success: false, error }, { status: 200 });
  }
}
