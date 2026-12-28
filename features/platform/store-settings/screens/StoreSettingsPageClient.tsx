'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import * as SelectPrimitive from '@radix-ui/react-select';
import { cn } from '@/lib/utils';
import { Code } from 'lucide-react';
import { sanitizeStoreLogoSvg } from '@/features/shared/sanitize-store-logo';
import {
  STOREFRONT_BRAND_COLOR_OPTIONS,
  type StorefrontBrandColor,
} from '@/features/shared/storefront-settings';
import { ActiveShopSelector } from '@/features/platform/barbershop/screens/ActiveShopSelector';
import type { ShopChoice } from '@/features/platform/barbershop/actions/shop';
import { LOGO_ICONS, HUE_PRESETS } from '../lib/icon-registry';
import { StoreSettingsSaveBar } from '../components/StoreSettingsSaveBar';
import { DEFAULT_STORE_LOGO_ICON } from '../lib/store-logo';
import { StoreLogo } from '@/features/storefront/components/StoreLogo';
import { hoursTextToTimes, parseHoursRange, SHOP_HOURS_DAYS, timesToHoursText } from '@/features/shared/shop-hours';
import { Notice, PageHeader, Pill, PillLink, StatusDot } from '@/features/platform/lib/ui';
import {
  updateActiveShopStorefrontSettingsAction,
  type ActiveShopStorefrontSettings,
} from '../actions/settings';
import { formatPhone } from '@/features/platform/lib/phone';

type ShopChoices = { success: boolean; error: string | null; activeShop: ShopChoice | null; shops: ShopChoice[]; total: number };

interface StoreSettingsPageClientProps {
  initialData: ActiveShopStorefrontSettings | null;
  initialError: string | null;
  shopChoices: ShopChoices;
}

type FormState = {
  name: string;
  tagline: string;
  address: string;
  phone: string;
  timezone: string;
  currencyCode: string;
  brandColor: StorefrontBrandColor;
  logoIcon: string;
  logoColor: string;
  isPublic: boolean;
  hours: Record<string, string>;
  requireBookingApproval: boolean;
  taxRateBps: number;
  taxServices: boolean;
};

const DAY_LABELS: Record<string, string> = { monday: 'Mon', tuesday: 'Tue', wednesday: 'Wed', thursday: 'Thu', friday: 'Fri', saturday: 'Sat', sunday: 'Sun' };

function toHours(hours: Record<string, unknown> | null | undefined) {
  return Object.fromEntries(SHOP_HOURS_DAYS.map((day) => {
    const value = hours?.[day];
    return [day, typeof value === 'string' && hoursTextToTimes(value) ? value.trim() : 'Closed'];
  }));
}

function toForm(settings: ActiveShopStorefrontSettings): FormState {
  return {
    name: settings.name,
    tagline: settings.tagline || '',
    address: settings.address || '',
    phone: settings.phone || '',
    timezone: settings.timezone,
    currencyCode: settings.currencyCode,
    brandColor: settings.brandColor,
    logoIcon: settings.logoIcon || DEFAULT_STORE_LOGO_ICON,
    logoColor: settings.logoColor || '0',
    isPublic: settings.isPublic,
    hours: toHours(settings.hours),
    requireBookingApproval: Boolean(settings.requireBookingApproval),
    taxRateBps: settings.taxRateBps ?? 0,
    taxServices: Boolean(settings.taxServices),
  };
}

// The settings projection includes updatedAt, unlike the public storefront type.
function revision(settings: ActiveShopStorefrontSettings & { updatedAt?: unknown }) {
  const value = settings.updatedAt;
  if (typeof value !== 'string') return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : NaN;
}

const same = (left: FormState, right: FormState) => JSON.stringify(left) === JSON.stringify(right);

type DayDraft = { open: boolean; start: string; end: string };
function draftsFrom(hours?: Record<string, string>): Record<string, DayDraft> {
  return Object.fromEntries(SHOP_HOURS_DAYS.map((day) => {
    const times = hoursTextToTimes(hours?.[day]);
    return [day, times ? { open: true, start: times.open, end: times.close } : { open: false, start: '09:00', end: '19:00' }];
  }));
}
const draftText = (draft: DayDraft) => (draft.open ? timesToHoursText(draft.start, draft.end) : 'Closed');
const draftInvalid = (draft: DayDraft) => draft.open && !parseHoursRange(draftText(draft));

function timeZoneOptions(current: string) {
  let zones: string[] = [];
  try { zones = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') || []; } catch { zones = []; }
  return zones.includes(current) ? zones : [current, ...zones];
}

export function StoreSettingsPageClient({ initialData, initialError, shopChoices }: StoreSettingsPageClientProps) {
  const [saved, setSaved] = useState<ActiveShopStorefrontSettings | null>(initialData);
  const [form, setForm] = useState<FormState | null>(initialData ? toForm(initialData) : null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [drafts, setDrafts] = useState(() => draftsFrom(initialData ? toForm(initialData).hours : undefined));
  const [taxText, setTaxText] = useState(() => String((initialData?.taxRateBps ?? 0) / 100));
  // The full IANA list is filled in after mount so server and browser markup agree.
  const [zones, setZones] = useState<string[]>([]);
  useEffect(() => { Promise.resolve().then(() => setZones(timeZoneOptions(initialData?.timezone || 'America/New_York'))); }, [initialData?.timezone]);
  const formRef = useRef(form);
  formRef.current = form;

  const dirty = Boolean(form && saved && !same(form, toForm(saved)));
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  // The page keys this editor by shop. Remember only the highest verified
  // time, even if the corresponding values were unsafe to apply. A weak
  // identity check prevents reconsidering the same props after a local edit.
  const [lastRead, setLastRead] = useState(() => initialData && new WeakRef(initialData));
  const [observed, setObserved] = useState(-Infinity);
  if (initialData && initialData !== lastRead?.deref()) {
    setLastRead(new WeakRef(initialData));
    const incoming = revision(initialData);
    if (saved && form && !initialError && initialData.id === saved.id
      && shopChoices.success && shopChoices.activeShop?.id === saved.id
      && incoming > observed && incoming > revision(saved)) {
      setObserved(incoming);
      if (!error && !isLoading && !dirty
        && taxText === String((saved.taxRateBps ?? 0) / 100)
        && JSON.stringify(drafts) === JSON.stringify(draftsFrom(form.hours))) {
        const next = toForm(initialData);
        setSaved(initialData);
        setForm(next);
        setDrafts(draftsFrom(next.hours));
        setTaxText(String((next.taxRateBps ?? 0) / 100));
        setStatus('');
      }
    }
  }

  const shopSelector = (
    <div className="mb-6">
      {shopChoices.success
        ? <ActiveShopSelector activeShop={shopChoices.activeShop} shops={shopChoices.shops} total={shopChoices.total} hasUnsavedChanges={() => dirtyRef.current} />
        : <p role="alert" className="text-sm text-destructive">{shopChoices.error}</p>}
    </div>
  );

  if (initialError || !initialData || !form || !saved) {
    return (
      <div className="max-w-2xl space-y-6 px-4 py-6 md:px-6">
        <PageHeader title="Store settings" tone="alert" />
        {shopSelector}
        <Notice tone="alert">
          {initialError || 'Select an active shop to edit its settings.'}
          {initialError && <> <a className="underline" href="">Retry</a></>}
        </Notice>
      </div>
    );
  }

  const safeLogo = sanitizeStoreLogoSvg(form.logoIcon);
  const update = (patch: Partial<FormState>) => {
    setStatus('');
    setForm((current) => (current ? { ...current, ...patch } : current));
  };

  // Same names as the E-commerce logo block, over this page's form state.
  const logoIcon = form.logoIcon
  const logoColor = form.logoColor
  const setLogoIcon = (value: string) => update({ logoIcon: value })
  const setLogoColor = (value: string) => update({ logoColor: value })
  // Find matching preset icon, but don't default to first icon if not found
  const selectedIcon = LOGO_ICONS.find((icon) => icon.lightSvg === logoIcon)

  const taxNumber = Number(taxText);
  const taxInvalid = taxText.trim() === '' || !Number.isFinite(taxNumber) || taxNumber < 0 || taxNumber > 25;
  const hoursInvalid = SHOP_HOURS_DAYS.some((day) => draftInvalid(drafts[day]));
  const setDraft = (day: string, patch: Partial<DayDraft>) => {
    const next = { ...drafts[day], ...patch };
    setDrafts({ ...drafts, [day]: next });
    update({ hours: { ...form.hours, [day]: draftText(next) } });
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dirty) { setError(null); setStatus('No changes to save.'); return; }
    if (hoursInvalid) { setError('Fix the highlighted hours before saving.'); return; }
    if (taxInvalid) { setError('Enter a sales tax from 0 to 25%.'); return; }
    if (!safeLogo) {
      setError('The logo SVG is invalid. Fix it or choose a library icon before saving.');
      return;
    }
    const submitted = form;
    setIsLoading(true);
    setError(null);
    setStatus('');
    try {
      const result = await updateActiveShopStorefrontSettingsAction(initialData.id, saved, submitted);
      if (!result.success || !result.data) {
        setError(result.error || 'Failed to update store settings.');
        return;
      }
      setSaved(result.data);
      // Apply the saved values only if nothing was edited while saving; newer
      // typing is kept (and stays marked unsaved).
      if (formRef.current && same(formRef.current, submitted)) { setForm(toForm(result.data)); setDrafts(draftsFrom(toForm(result.data).hours)); }
      setStatus('Store settings saved.');
    } catch {
      setError('The connection was interrupted. Your changes may not have been saved. Reload to check before saving again.');
    } finally {
      setIsLoading(false);
    }
  };

  const swatch = STOREFRONT_BRAND_COLOR_OPTIONS.find((option) => option.value === form.brandColor)?.swatch;

  return (
    <div className="flex min-w-0 flex-col gap-6 px-4 pb-24 pt-6 md:px-6">
      <PageHeader
        title="Store settings"
        tone={saved.isPublic ? 'live' : 'off'}
        meta={saved.isPublic ? 'Storefront published' : 'Storefront unpublished'}
        actions={<div className="flex flex-wrap items-center gap-1.5"><PillLink href="/">View storefront</PillLink><StoreSettingsSaveBar isSaving={isLoading} button={<Pill type="submit" form="store-settings-form" variant="primary" disabled={isLoading}>{isLoading ? 'Saving…' : dirty ? 'Save changes' : 'Save'}</Pill>} /></div>}
      />
      {shopSelector}

      <form id="store-settings-form" onSubmit={handleSave} className="grid min-w-0 gap-8 xl:grid-cols-[minmax(0,1fr)_22rem]" noValidate={false}>
        <div className="min-w-0 space-y-8">
          <section aria-labelledby="settings-identity" className="space-y-4">
            <h2 id="settings-identity" className="border-b pb-2 text-sm font-semibold">Identity</h2>
            <div>
              <Label htmlFor="store-name">Shop name</Label>
              <Input id="store-name" value={form.name} maxLength={120} required onChange={(e) => update({ name: e.target.value })} className="mt-2 h-9 rounded-[6px]" />
            </div>
            {/* Logo Icon Selector */}
            <div>
              <Label>Logo Icon</Label>
              <div className="mt-2 flex items-center gap-2">
                <Select
                  value={selectedIcon?.id || ''}
                  onValueChange={(id) => {
                    const icon = LOGO_ICONS.find((i) => i.id === id);
                    if (icon) setLogoIcon(icon.lightSvg);
                  }}
                >
                  <SelectPrimitive.Trigger
                    className={cn(
                      'flex h-12 w-12 shrink-0 rounded-lg border border-input bg-background focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 p-0 overflow-hidden items-center justify-center'
                    )}
                  >
                    <div
                      dangerouslySetInnerHTML={{ __html: logoIcon }}
                      style={{ filter: `hue-rotate(${logoColor}deg)` }}
                      className="[&>svg]:w-6 [&>svg]:h-6"
                    />
                  </SelectPrimitive.Trigger>
                  <SelectContent className="border-border dark:border-blue-700">
                    {LOGO_ICONS.map((icon) => (
                      <SelectItem key={icon.id} value={icon.id}>
                        <span className="flex items-center gap-3">
                          <div
                            dangerouslySetInnerHTML={{ __html: icon.lightSvg }}
                            style={{ filter: `hue-rotate(${logoColor}deg)` }}
                            className="[&>svg]:w-6 [&>svg]:h-6"
                          />
                          <span>
                            <span className="block font-medium text-gray-900 dark:text-gray-100">
                              {icon.name}
                            </span>
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {/* SVG Code Editor Popover */}
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-12 w-12 shrink-0"
                      type="button"
                    >
                      <Code className="h-4 w-4" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[min(500px,calc(100vw-2rem))]" align="start">
                    <div className="space-y-4">
                      <div>
                        <h4 className="font-medium mb-2">Edit SVG Code</h4>
                        <p className="text-sm text-muted-foreground mb-4">
                          Edit the SVG code directly. Changes will be reflected in the icon preview.
                        </p>
                      </div>
                      <Textarea
                        value={logoIcon}
                        onChange={(e) => setLogoIcon(e.target.value)}
                        className="font-mono text-xs min-h-[300px]"
                        placeholder="<svg>...</svg>"
                      />
                      <div className="flex items-center gap-2">
                        <div className="text-sm text-muted-foreground">Preview:</div>
                        <div
                          dangerouslySetInnerHTML={{ __html: logoIcon }}
                          style={{ filter: `hue-rotate(${logoColor}deg)` }}
                          className="[&>svg]:w-8 [&>svg]:h-8 flex items-center justify-center p-2 border rounded"
                        />
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            {/* Logo Color Selector */}
            <div>
              <Label>Logo Color</Label>
              <div className="mt-2">
                <Select
                  value={logoColor}
                  onValueChange={(value) => setLogoColor(value)}
                >
                  <SelectPrimitive.Trigger
                    className={cn(
                      'flex h-12 w-12 shrink-0 rounded-lg border border-input bg-background focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 p-0 overflow-hidden items-center justify-center'
                    )}
                  >
                    <SelectValue>
                      <div
                        className="w-6 h-6 rounded-full"
                        style={{
                          background: `hsl(${(240 + parseInt(logoColor)) % 360}, 70%, 50%)`
                        }}
                      />
                    </SelectValue>
                  </SelectPrimitive.Trigger>
                  <SelectContent className="border-border dark:border-blue-700">
                    <div className="grid grid-cols-4 gap-2 p-2">
                      {HUE_PRESETS.map((preset) => (
                        <SelectItem
                          key={preset.value}
                          value={preset.value.toString()}
                          className="cursor-pointer p-0 h-12 w-12 flex items-center justify-center [&>span:first-child]:hidden"
                        >
                          <div
                            className="w-6 h-6 rounded-full"
                            style={{
                              background: `hsl(${(240 + preset.value) % 360}, 70%, 50%)`
                            }}
                          />
                        </SelectItem>
                      ))}
                    </div>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="tagline">Tagline</Label>
              <Textarea id="tagline" value={form.tagline} maxLength={240} onChange={(e) => update({ tagline: e.target.value })} className="mt-2 h-9 rounded-[6px]" />
            </div>
            <div>
              <Label id="brand-color-label">Storefront colour</Label>
              <div role="radiogroup" aria-labelledby="brand-color-label" className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {STOREFRONT_BRAND_COLOR_OPTIONS.map((option, index) => {
                  const on = form.brandColor === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      tabIndex={on ? 0 : -1}
                      disabled={isLoading}
                      onClick={() => update({ brandColor: option.value as StorefrontBrandColor })}
                      onKeyDown={(event) => {
                        if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) return;
                        event.preventDefault();
                        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
                        const next = STOREFRONT_BRAND_COLOR_OPTIONS[(index + step + STOREFRONT_BRAND_COLOR_OPTIONS.length) % STOREFRONT_BRAND_COLOR_OPTIONS.length];
                        update({ brandColor: next.value as StorefrontBrandColor });
                        (event.currentTarget.parentElement?.children[STOREFRONT_BRAND_COLOR_OPTIONS.indexOf(next)] as HTMLElement | undefined)?.focus();
                      }}
                      className={`flex h-10 min-w-0 items-center gap-2.5 rounded-[6px] border px-3 text-left text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${on ? 'border-foreground bg-muted/50 font-medium' : 'hover:border-foreground/30 hover:bg-muted/40'}`}
                    >
                      <span className="size-4 shrink-0 rounded-[4px] ring-1 ring-black/10" style={{ backgroundColor: option.swatch }} aria-hidden="true" />
                      <span className="truncate">{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          <section aria-labelledby="settings-shop" className="space-y-4">
            <h2 id="settings-shop" className="border-b pb-2 text-sm font-semibold">Shop</h2>
            <div>
              <Label htmlFor="address">Address</Label>
              <Input id="address" value={form.address} maxLength={300} onChange={(e) => update({ address: e.target.value })} className="mt-2 h-9 rounded-[6px]" />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="phone">Phone</Label>
                <Input id="phone" value={form.phone} maxLength={40} onChange={(e) => update({ phone: e.target.value })} className="mt-2 h-9 rounded-[6px] tabular-nums" />
              </div>
              <div>
                <Label htmlFor="timezone">Timezone</Label>
                <Select value={form.timezone} onValueChange={(value) => update({ timezone: value })}>
                  <SelectTrigger id="timezone" className="mt-2 h-9 w-full min-w-0 rounded-[6px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(zones.length ? zones : [form.timezone]).map((zone) => <SelectItem key={zone} value={zone}>{zone}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="currency">Currency</Label>
                <Input id="currency" value={form.currencyCode} readOnly aria-describedby="currency-help" className="mt-2 h-9 rounded-[6px] uppercase" />
                <p id="currency-help" className="mt-1 text-xs text-muted-foreground">USD only</p>
              </div>
            </div>
          </section>

          <section aria-labelledby="settings-hours" className="space-y-1">
            <h2 id="settings-hours" className="border-b pb-2 text-sm font-semibold">Hours</h2>
            {SHOP_HOURS_DAYS.map((day) => {
              const draft = drafts[day];
              const invalid = draftInvalid(draft);
              return (
                <div key={day} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b py-2.5 last:border-b-0">
                  <Label htmlFor={`hours-${day}`} className="w-12 shrink-0"><StatusDot tone={invalid ? 'alert' : draft.open ? 'live' : 'off'} />{DAY_LABELS[day]}</Label>
                  <Switch id={`hours-${day}`} aria-label={`Open ${DAY_LABELS[day]}`} checked={draft.open} disabled={isLoading} onCheckedChange={(open) => setDraft(day, { open })} />
                  {draft.open ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <Input type="time" aria-label={`${DAY_LABELS[day]} opens`} aria-invalid={invalid} value={draft.start} step={900} disabled={isLoading} onChange={(e) => e.target.value && setDraft(day, { start: e.target.value })} className="h-9 w-32 rounded-[6px] tabular-nums" />
                      <span className="text-muted-foreground">–</span>
                      <Input type="time" aria-label={`${DAY_LABELS[day]} closes`} aria-invalid={invalid} value={draft.end} step={900} disabled={isLoading} onChange={(e) => e.target.value && setDraft(day, { end: e.target.value })} className="h-9 w-32 rounded-[6px] tabular-nums" />
                    </span>
                  ) : <span className="text-sm text-muted-foreground">Closed</span>}
                  {invalid ? <span role="alert" className="w-full text-xs text-destructive">Closing time must be after opening</span> : null}
                </div>
              );
            })}
          </section>

          <section aria-labelledby="settings-booking" className="space-y-1">
            <h2 id="settings-booking" className="border-b pb-2 text-sm font-semibold">Bookings and tax</h2>
            <div className="flex items-center justify-between gap-4 py-3">
              <Label htmlFor="booking-approval" className="grid gap-0.5">
                <span>Require approval for online bookings</span>
                <span className="text-xs font-normal text-muted-foreground">Off: a free time is confirmed as soon as the client books.</span>
              </Label>
              <Switch id="booking-approval" checked={form.requireBookingApproval} disabled={isLoading} onCheckedChange={(requireBookingApproval) => update({ requireBookingApproval })} />
            </div>
            <div className="flex items-center justify-between gap-4 py-3">
              <Label htmlFor="tax-rate" className="grid gap-0.5">
                <span>Sales tax (%)</span>
                <span className="text-xs font-normal text-muted-foreground">POS adds it to retail sales, and to services when the switch below is on.</span>
              </Label>
              <Input id="tax-rate" type="number" inputMode="decimal" min={0} max={25} step="0.001" value={taxText} disabled={isLoading}
                onChange={(event) => { setTaxText(event.target.value); const rate = Number(event.target.value); if (event.target.value.trim() !== '' && Number.isFinite(rate) && rate >= 0 && rate <= 25) update({ taxRateBps: Math.round(rate * 100) }); }}
                aria-invalid={taxInvalid} className="h-9 w-28 rounded-[6px] text-right tabular-nums" />
            </div>
            {taxInvalid ? <p role="alert" className="text-xs text-destructive">Enter a rate from 0 to 25.</p> : null}
            <div className="flex items-center justify-between gap-4 py-3">
              <Label htmlFor="tax-services" className="grid gap-0.5">
                <span>Tax services too</span>
                <span className="text-xs font-normal text-muted-foreground">Leave off where haircuts are not taxed (New York, for example).</span>
              </Label>
              <Switch id="tax-services" checked={form.taxServices} disabled={isLoading} onCheckedChange={(taxServices) => update({ taxServices })} />
            </div>
          </section>

          <section aria-labelledby="settings-publish" className="space-y-1">
            <h2 id="settings-publish" className="border-b pb-2 text-sm font-semibold">Publication</h2>
            <div className="flex items-center justify-between gap-4 py-3">
              <Label htmlFor="published"><StatusDot tone={form.isPublic ? 'live' : 'off'} />Published storefront</Label>
              <Switch id="published" checked={form.isPublic} disabled={isLoading} onCheckedChange={(isPublic) => update({ isPublic })} />
            </div>
          </section>
        </div>

        <aside className="min-w-0 space-y-4 xl:sticky xl:top-6 xl:self-start" aria-label="Preview and save">
          <div className="overflow-hidden rounded-[6px] ring-1 ring-border">
            <div className="flex items-center justify-between gap-2 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300"><span className="truncate"><StatusDot tone={form.isPublic ? 'live' : 'off'} />{form.address || 'Address'}</span><span className="font-mono">{formatPhone(form.phone)}</span></div>
            <div className="flex items-center gap-2.5 bg-[#f6f3ee] px-4 py-4 text-[#111a33]">
              {safeLogo ? <StoreLogo svg={safeLogo} color={form.logoColor} className="size-7" /> : <span className="size-7 rounded-[4px] bg-red-200" aria-hidden="true" />}
              <span className="min-w-0 truncate text-xl font-extrabold uppercase tracking-tight">{form.name || 'Shop name'}</span>
              <span className="ml-auto shrink-0 rounded-[4px] bg-[#111a33] px-3 py-1 text-xs font-semibold text-white">Book</span>
            </div>
            <div className="h-1.5" style={{ background: `repeating-linear-gradient(-45deg, #c62f2a 0 6px, #f6f3ee 6px 12px, ${swatch || '#155eef'} 12px 18px, #f6f3ee 18px 24px)` }} aria-hidden="true" />
            {form.tagline ? <p className="bg-[#f6f3ee] px-4 pb-4 pt-3 text-xs text-[#4b5268]">{form.tagline}</p> : null}
          </div>

          <div aria-live="polite" role="status" className="text-xs text-muted-foreground">
            <StatusDot tone={dirty ? 'wait' : 'live'} />{isLoading ? 'Saving…' : dirty ? 'Unsaved changes' : status || 'All changes saved'}
          </div>
          {error && <Notice tone="alert">{error}</Notice>}
          <Pill type="submit" variant="primary" className="hidden w-full md:inline-flex" disabled={isLoading}>
            {isLoading ? 'Saving…' : 'Save settings'}
          </Pill>
        </aside>
      </form>
    </div>
  );
}
