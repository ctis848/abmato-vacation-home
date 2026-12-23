export type PropertyCategory =
  | 'Hotel Suite'
  | 'Vacation Villa'
  | 'Penthouse Apartment'
  | 'Beachfront Residence'
  | 'Event Hall';

export type LocationName = 'Abuja' | 'Lagos' | 'Ogbomoso';

export type CurrencyCode = 'NGN' | 'USD' | 'EUR' | 'GBP';

export type PaymentGateway = 'Flutterwave';

export type BookingStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'CHECKED_IN'
  | 'CANCELLED'
  | 'COMPLETED';

export type ServiceDepartment = 'Room Service' | 'Bar' | 'Kitchen';

export type MenuPaymentMode = 'BILL_TO_ROOM' | 'PAID_UPFRONT';

export interface MenuChartItem {
  id: string;
  department: ServiceDepartment;
  name: string;
  priceNGN: number;
  description: string;
  isAvailable: boolean;
  location?: LocationName | 'ALL';
  updatedAt: string;
}

export interface GuestBillCharge {
  requestId: string;
  department: ServiceDepartment;
  itemsSummary: string;
  amountNGN: number;
  paymentMode: MenuPaymentMode;
  paymentReference?: string;
  createdAt: string;
}

export type StaffRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'CEO'
  | 'MANAGER'
  | 'ACCOUNTANT'
  | 'AUDIT'
  | 'RECEPTIONIST'
  | 'KITCHEN_BAR_STAFF'
  | 'HOUSEKEEPING';

export type EventHallOriginCity =
  | 'Abuja'
  | 'Lagos'
  | 'Port Harcourt'
  | 'Minna'
  | 'Gombe'
  | 'Other';

export interface StaffUser {
  id: string;
  fullName: string;
  email: string;
  role: StaffRole;
  location: LocationName | 'ALL';
  isActive: boolean;
  createdAt: string;
}

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  department: 'Kitchen' | 'Bar' | 'Housekeeping' | 'Maintenance';
  location: LocationName;
  quantity: number;
  reorderLevel: number;
  unitLabel: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorEmail: string;
  actorRole: StaffRole | 'SYSTEM';
  action: string;
  entityType: 'STAFF' | 'INVENTORY' | 'BOOKING' | 'PROPERTY' | 'AUTH';
  entityId: string;
  details: string;
  createdAt: string;
}

export interface BlockedDateRange {
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
}

export interface PropertyLocationSpec {
  id: LocationName;
  name: LocationName;
  displayName: string;
  cityLabel: string;
  country: string;
  summary: string;
  website: string;
  contactPhones?: string;
  contactEmail?: string;
}

export interface PropertyUnit {
  id: string;
  propertyId: string;
  location: LocationName;
  apartmentName?: string;
  name: string;
  unitCode: string;
  category: PropertyCategory;
  city: string;
  country: string;
  maxGuests: number;
  bedrooms: number;
  bathrooms: number;
  sizeSqm: number;
  bedType: string;
  nightlyRateNGN: number;
  cleaningFeeNGN: number;
  serviceFeeRate: number;
  rating: number;
  reviewCount: number;
  isInstantBook: boolean;
  heroImage: string;
  gallery: string[];
  highlights: string[];
  amenities: string[];
  description: string;
  blockedDateRanges: BlockedDateRange[];
}

export interface GuestInfo {
  fullName: string;
  email: string;
  phone: string;
  country: string;
  specialRequests?: string;
}

export interface BookingQuote {
  unitId: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  guests: number;
  nightlySubtotalNGN: number;
  cleaningFeeNGN: number;
  serviceFeeNGN: number;
  taxNGN: number;
  totalAmountNGN: number;
}

export interface BookingRecord {
  bookingReference: string;
  unit: PropertyUnit;
  guest: GuestInfo;
  quote: BookingQuote;
  gateway: PaymentGateway;
  paymentReference: string;
  status: BookingStatus;
  serviceCharges?: GuestBillCharge[];
  serviceTotalNGN?: number;
  createdAt: string;
}

export interface HospitalityServiceRequest {
  requestId: string;
  location: LocationName;
  roomOrApartment: string;
  bookingReference?: string;
  guestName: string;
  department: ServiceDepartment;
  itemsSummary: string;
  estimatedTotalNGN: number;
  paymentMode?: MenuPaymentMode;
  billedToGuestBill?: boolean;
  paymentReference?: string;
  notifiedDepartments?: Array<'Kitchen' | 'Frontdesk'>;
  notes?: string;
  status: 'RECEIVED' | 'PREPARING' | 'DELIVERED';
  createdAt: string;
}