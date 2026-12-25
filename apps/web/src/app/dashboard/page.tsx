import type { Metadata } from 'next';
import { DashboardClient } from '@/components/dashboard/DashboardClient';

export const metadata: Metadata = {
  title: 'Tableau de bord',
  description: 'Gérez vos projets Prism Forge et lancez de nouvelles générations 3D ou frontend.',
};

export default function DashboardPage() {
  return <DashboardClient />;
}
