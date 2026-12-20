import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { recordRefundFolioEntry } from '@/lib/pms/recordRefundFolioEntry';

function isAuthorized(request: NextRequest): boolean {
  const expected =
    process.env.OUTBOX_WORKER_SECRET?.trim() || process.env.CRON_SECRET?.trim();
  if (!expected) return false;

  const headerSecret = request.headers.get('x-worker-secret')?.trim();
  const authHeader = request.headers.get('authorization')?.trim();
  const bearer = authHeader?.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const candidate = headerSecret || bearer;
  if (!candidate) return false;

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      bookingReference?: string;
      amountNGN?: number;
      currency?: string;
      reason?: string;
      refundReference?: string;
      actor?: string;
    };

    const result = await recordRefundFolioEntry({
      bookingReference: body.bookingReference ?? '',
      amountNGN: Number(body.amountNGN ?? 0),
      currency: body.currency,
      reason: body.reason ?? 'Guest cancellation refund',
      refundReference: body.refundReference ?? '',
      actor: body.actor,
    });

    if (!result.recorded) {
      const status = result.error?.includes('not found') ? 404 : 409;
      return NextResponse.json(result, { status });
    }

    return NextResponse.json(result, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    console.error('[api/pms/folios/refund] failed:', err);
    return NextResponse.json(
      { error: 'Invalid refund payload.' },
      { status: 400 }
    );
  }
}