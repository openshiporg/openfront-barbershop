import { notFound } from 'next/navigation';

// Unmatched dashboard URLs render the dashboard's own not-found page, not the customer storefront's.
export default function MissingDashboardPage() {
  notFound();
}
