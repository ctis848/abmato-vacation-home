import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { dispatchOutboxBatch } from '@/lib/pms/processOutboxEvents';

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
    const body = (await request.json().catch(() => ({}))) as {
      limit?: number;
      maxAttempts?: number;
    };

    const summary = await dispatchOutboxBatch({
      limit: body.limit,
      maxAttempts: body.maxAttempts,
    });

    return NextResponse.json(
      { ok: true, dispatchedAt: new Date().toISOString(), ...summary },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[api/pms/outbox/dispatch] failed:', err);
    return NextResponse.json(
      { error: 'Failed to dispatch outbox events.' },
      { status: 500 }
    );
  }
}