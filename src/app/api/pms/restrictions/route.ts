import { NextRequest, NextResponse } from 'next/server';
import { calculateNights } from '@/lib/pricing';
import { evaluateStayRestrictions } from '@/lib/pms/evaluateRatePlanRules';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const unitId = searchParams.get('unitId')?.trim() || '';
  const propertyId = searchParams.get('propertyId')?.trim() || null;
  const checkIn = searchParams.get('checkIn')?.trim() || '';
  const checkOut = searchParams.get('checkOut')?.trim() || '';
  const ratePlanCode = searchParams.get('ratePlanCode')?.trim() || null;

  if (!unitId || !checkIn || !checkOut) {
    return NextResponse.json(
      { error: 'unitId, checkIn, and checkOut are required.' },
      { status: 400 }
    );
  }

  const nights = calculateNights(checkIn, checkOut);
  if (nights <= 0) {
    return NextResponse.json(
      { error: 'checkOut must be at least 1 night after checkIn.' },
      { status: 400 }
    );
  }

  const result = await evaluateStayRestrictions({
    unitId,
    propertyId,
    checkIn,
    checkOut,
    nights,
    ratePlanCode,
  });

  return NextResponse.json(result, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}