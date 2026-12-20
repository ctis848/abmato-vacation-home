import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  ChannelName,
  runChannelAvailabilitySync,
} from '@/lib/pms/channelSync';

const ALLOWED_CHANNELS: ReadonlySet<ChannelName> = new Set([
  'AIRBNB',
  'BOOKING_COM',
  'DIRECT_LOCAL',
]);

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
      channel?: ChannelName;
      unitId?: string;
      startDate?: string;
      endDate?: string;
    };

    const channel = body.channel ?? 'DIRECT_LOCAL';
    if (!ALLOWED_CHANNELS.has(channel)) {
      return NextResponse.json(
        { error: 'Unsupported channel.' },
        { status: 400 }
      );
    }

    const startDate = body.startDate?.trim() || '';
    const endDate = body.endDate?.trim() || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return NextResponse.json(
        { error: 'startDate and endDate must be YYYY-MM-DD.' },
        { status: 400 }
      );
    }

    const result = await runChannelAvailabilitySync({
      channel,
      unitId: body.unitId?.trim() || undefined,
      startDate,
      endDate,
    });

    return NextResponse.json(
      { ok: true, syncedAt: new Date().toISOString(), ...result },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[api/pms/channels/sync] failed:', err);
    return NextResponse.json(
      { error: 'Channel availability sync failed.' },
      { status: 500 }
    );
  }
}