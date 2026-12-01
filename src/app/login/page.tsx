import type { Metadata } from 'next';
import LoginForm from './LoginForm';
import { safeNextPath } from '@/lib/auth';

export const metadata: Metadata = { title: '로그인 · 최저가 모니터' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return <LoginForm next={safeNextPath(Array.isArray(next) ? next[0] : next)} />;
}
