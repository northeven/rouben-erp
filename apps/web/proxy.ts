import { NextResponse, type NextRequest } from 'next/server';

/**
 * 試用環境的簡易密碼保護：設定 TRIAL_PASSWORD 環境變數就會要求登入（帳號任意）。
 * 正式版會換成真正的登入與權限。
 */
export function proxy(req: NextRequest) {
  const pass = process.env.TRIAL_PASSWORD;
  if (!pass) return NextResponse.next();
  const auth = req.headers.get('authorization') ?? '';
  if (auth.startsWith('Basic ')) {
    const [, pw] = atob(auth.slice(6)).split(':');
    if (pw === pass) return NextResponse.next();
  }
  return new NextResponse('需要試用密碼', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="rouben", charset="UTF-8"' } });
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
