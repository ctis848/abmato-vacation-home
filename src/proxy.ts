import { NextRequest, NextResponse } from 'next/server';
import { isAdminAuthorized } from '@/lib/pms/adminAuth';

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith('/api/pms/ledger-summary')) {
    if (!(await isAdminAuthorized(request))) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    return NextResponse.next();
  }

  if (pathname.startsWith('/pms/finance')) {
    if (!(await isAdminAuthorized(request))) {
      const loginUrl = new URL('/admin', request.url);
      loginUrl.searchParams.set('next', pathname);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.next();
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/pms/finance/:path*', '/api/pms/ledger-summary/:path*'],
};