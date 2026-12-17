'use client';

import { useSession } from 'next-auth/react';
import AdminLayout from '../../components/AdminLayout';
import AdminNav from '../../components/AdminNav';
import Container from '../../components/Container';
import ComparisonTable from '../../../rate-comparison/ComparisonTable';

export default function AdminComparisonPage() {
  const { data: session } = useSession();
  if (session?.user?.role !== 'admin') return null;
  return (
    <Container>
      <div className="hidden md:block"><AdminNav session={session} /></div>
      <AdminLayout><ComparisonTable /></AdminLayout>
    </Container>
  );
}
