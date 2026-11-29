import Link from 'next/link';
import { PageContainer } from '@/features/dashboard/components/PageContainer';
import { basePath } from '@/features/dashboard/lib/config';

const breadcrumbs = [
  { type: 'link' as const, label: 'Dashboard', href: basePath },
  { type: 'page' as const, label: 'Page not found' },
];

/** Shown inside the dashboard for an address that does not exist or that this role cannot open. */
export default function DashboardNotFound() {
  return (
    <PageContainer title="Page not found" breadcrumbs={breadcrumbs}>
      <div className="px-4 pb-8 md:px-6">
        <div className="max-w-md rounded-[6px] border bg-background p-6">
          <h1 className="text-lg font-semibold">Page not found</h1>
          <p className="mt-2 text-sm text-muted-foreground">This page does not exist, or your role in this shop cannot open it.</p>
          <Link href={basePath} className="mt-6 inline-flex h-10 items-center rounded-[6px] bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">Back to dashboard</Link>
        </div>
      </div>
    </PageContainer>
  );
}
