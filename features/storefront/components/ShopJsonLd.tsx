import type { PublicStorefrontSettings } from '@/features/shared/storefront-settings';
import { phoneHref } from '@/features/shared/storefront-settings';
import { parseHoursRange, SHOP_HOURS_DAYS } from '@/features/shared/shop-hours';
import { trustedOrigin } from '@/features/shared/trusted-origin';
import type { StorefrontService } from '../lib/data/services';

const hhmm = (minute: number) => `${String(Math.floor((minute % 1440) / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const dayName = (key: string) => key[0].toUpperCase() + key.slice(1);

/** Tells search engines and maps what the shop is: name, address, phone, posted hours, the service menu and where to book. */
export function ShopJsonLd({ settings, services }: { settings: PublicStorefrontSettings; services: StorefrontService[] }) {
  let origin = '';
  try { origin = trustedOrigin(); } catch { return null; }
  const telephone = phoneHref(settings.phone);
  const hours = SHOP_HOURS_DAYS.flatMap((key) => {
    const value = settings.hours?.[key];
    const window = typeof value === 'string' ? parseHoursRange(value) : null;
    return window && window !== 'closed' ? [{ '@type': 'OpeningHoursSpecification', dayOfWeek: `https://schema.org/${dayName(key)}`, opens: hhmm(window.startMinute), closes: hhmm(window.endMinute) }] : [];
  });
  const data = {
    '@context': 'https://schema.org',
    '@type': 'BarberShop',
    '@id': `${origin}/#shop`,
    name: settings.name,
    url: origin,
    image: `${origin}/images/barbershop/photo/shop-floor.webp`,
    ...(settings.tagline ? { description: settings.tagline } : {}),
    ...(settings.address ? { address: settings.address } : {}),
    ...(telephone ? { telephone } : {}),
    ...(settings.currencyCode ? { currenciesAccepted: settings.currencyCode } : {}),
    ...(hours.length ? { openingHoursSpecification: hours } : {}),
    potentialAction: { '@type': 'ReserveAction', target: { '@type': 'EntryPoint', urlTemplate: `${origin}/book`, actionPlatform: ['https://schema.org/DesktopWebPlatform', 'https://schema.org/MobileWebPlatform'] }, result: { '@type': 'Reservation', name: 'Appointment' } },
    ...(services.length ? {
      hasOfferCatalog: {
        '@type': 'OfferCatalog',
        name: 'Services',
        itemListElement: services.slice(0, 40).map((service) => ({
          '@type': 'Offer',
          url: `${origin}/services/${service.id}`,
          price: (service.price / 100).toFixed(2),
          priceCurrency: settings.currencyCode || 'USD',
          itemOffered: { '@type': 'Service', name: service.name, ...(service.description ? { description: service.description } : {}) },
        })),
      },
    } : {}),
  };
  // "<" is escaped so no stored text can close the script element.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}
