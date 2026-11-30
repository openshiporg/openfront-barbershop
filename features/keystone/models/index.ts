import { WaiverForm } from './WaiverForm';
import { GroomingNote } from './GroomingNote';
import { WaitlistEntry } from './WaitlistEntry';
import { NoShowPolicy } from './NoShowPolicy';
import { Tip } from './Tip';
import { Commission } from './Commission';
import { Supplier } from './Supplier';
import { InventoryLot } from './InventoryLot';
import { Product } from './Product';
import { BarberChair } from './BarberChair';
import { User } from './User';
import { ShopSettings } from './ShopSettings';
import { Role } from './Role';
import { ServiceCategory } from './ServiceCategory';
import { Service } from './Service';
import { Barber } from './Barber';
import { BarberSchedule } from './BarberSchedule';
import { Customer } from './Customer';
import { CustomerNote } from './CustomerNote';
import { Appointment } from './Appointment';
import { GuestBookingCommand } from './GuestBookingCommand';
import { AppointmentLineItem } from './AppointmentLineItem';
import { WalkInQueueEntry } from './WalkInQueueEntry';
import { MembershipPlan } from './MembershipPlan';
import { ServicePackage } from './ServicePackage';
import { ServicePackageItem } from './ServicePackageItem';
import { CustomerPackage } from './CustomerPackage';
import { CheckoutTransaction } from './CheckoutTransaction';
import { PaymentProvider } from './PaymentProvider';
import { PaymentSession } from './PaymentSession';
import { PaymentWebhookEvent } from './PaymentWebhookEvent';
import { InventoryMovement } from './InventoryMovement';
import { PackageUsage } from './PackageUsage';
import { Shop } from './Shop';
import { ShopMembership } from './ShopMembership';
import { CommandReceipt } from './CommandReceipt';
import { NoShowEvent } from './NoShowEvent';
import { CommissionPayout } from './CommissionPayout';
import { ProductSaleLine } from './ProductSaleLine';
import { PaymentReconciliation } from './PaymentReconciliation';
import { ScheduleException } from './ScheduleException';
import { StaffShift } from './StaffShift';
import { MembershipEvent } from './MembershipEvent';
import { PractitionerCredential } from './PractitionerCredential';
import { BookingPolicy } from './BookingPolicy';
import { AppointmentChangeEvent } from './AppointmentChangeEvent';
import { CashRefund } from './CashRefund';
import { GiftCard } from './GiftCard';

import { enforceRelationshipBoundaries } from '../utils/relationshipBoundaries';

const allModels = enforceRelationshipBoundaries({
  User,
  Role,
  Shop,
  ShopMembership,
  CommandReceipt,
  NoShowEvent,
  CommissionPayout,
  ProductSaleLine,
  PaymentReconciliation,
  ShopSettings,
  ServiceCategory,
  Service,
  Barber,
  BarberSchedule,
  ScheduleException,
  StaffShift,
  PractitionerCredential,
  BookingPolicy,
  AppointmentChangeEvent,
  Customer,
  CustomerNote,
  Appointment,
  GuestBookingCommand,
  AppointmentLineItem,
  WalkInQueueEntry,
  MembershipPlan,
  ServicePackage,
  ServicePackageItem,
  CustomerPackage,
  MembershipEvent,
  CheckoutTransaction,
  CashRefund,
  GiftCard,
  PaymentProvider,
  PaymentSession,
  PaymentWebhookEvent,
  InventoryMovement,
  PackageUsage,
  WaiverForm,
  GroomingNote,
  WaitlistEntry,
  NoShowPolicy,
  Tip,
  Commission,
  Supplier,
  InventoryLot,
  Product,
  BarberChair,
});

// Narrow the sidebar and create links per role from each list's own operation access.
type Gate = (args: { session?: unknown }) => unknown;
const narrowed = (config: any) => {
  const operation = config.access?.operation ?? {};
  const ui = config.ui ?? {};
  // Many gates are async (they read the caller's shop membership), so the answer is awaited: a Promise is always truthy.
  const allowed = async (gate: Gate | undefined, args: { session?: unknown }) => {
    if (typeof gate !== 'function') return true;
    try { return Boolean(await gate(args)); } catch { return false; }
  };
  return {
    ...config,
    ui: {
      ...ui,
      isHidden: ui.isHidden ?? (async (args: { session?: unknown }) => !(await allowed(operation.query, args))),
      hideCreate: ui.hideCreate ?? (async (args: { session?: unknown }) => !(await allowed(operation.create, args))),
      hideDelete: ui.hideDelete ?? (async (args: { session?: unknown }) => !(await allowed(operation.delete, args))),
    },
  };
};
export const models = Object.fromEntries(Object.entries(allModels).map(([key, config]) => [key, narrowed(config)])) as typeof allModels;

export default models;
