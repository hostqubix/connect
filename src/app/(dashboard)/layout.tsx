import { redirect } from 'next/navigation';
import { DashboardShell } from '@/components/layouts/dashboard-shell';
import { getServerSession } from '@/server/auth/http';
import { getSetupStatus } from '@/server/auth/setup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const setup = getSetupStatus();
  if (!setup.completed) {
    redirect('/setup');
  }

  const session = await getServerSession();
  if (!session) {
    redirect('/login');
  }

  return (
    <DashboardShell
      user={{
        id: session.user.id,
        fullName: session.user.fullName,
        email: session.user.email,
        avatarInitials: session.user.avatarInitials,
        roles: session.user.roles,
      }}
    >
      {children}
    </DashboardShell>
  );
}
