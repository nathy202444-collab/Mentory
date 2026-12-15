import type { FieldValue, Timestamp } from 'firebase/firestore';

export type FirestoreTimestamp = Timestamp | FieldValue | Date | string | number | null | undefined;

export type UserRole = 'owner' | 'manager' | 'inventory_staff' | 'sales_staff' | 'user';

export type NavModuleId =
  | 'dashboard'
  | 'products'
  | 'categories'
  | 'inventory'
  | 'purchases'
  | 'suppliers'
  | 'sales'
  | 'customers'
  | 'reports'
  | 'documents'
  | 'settings';

export type AdminNavModuleId =
  | 'overview'
  | 'users'
  | 'organizations'
  | 'products'
  | 'inventory'
  | 'purchases'
  | 'sales'
  | 'reports'
  | 'audit-logs'
  | 'backup'
  | 'settings';

export type MediaEntityType = 'products' | 'categories' | 'suppliers' | 'business' | 'users';

export type MovementType =
  | 'opening_balance'
  | 'purchase_received'
  | 'sale'
  | 'customer_return'
  | 'supplier_return'
  | 'stock_increase'
  | 'stock_decrease'
  | 'warehouse_transfer';

export const VALID_CATEGORY_CODE_REGEX = /^[A-Z0-9_-]{2,16}$/;

export interface DocumentPrefixes {
  quotation: string;
  salesOrder: string;
  invoice: string;
  receipt: string;
  purchaseOrder: string;
  goodsReceived: string;
  creditNote: string;
}

export interface Organization {
  id: string;
  name: string;
  legalName?: string;
  taxId?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  country?: string;
  logoStoragePath?: string;
  logoAssetId?: string;
  ownerUid: string;
  status?: 'active' | 'suspended';
  suspendedReason?: string;
  suspendedBy?: string;
  suspendedAt?: FirestoreTimestamp;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface UserProfile {
  uid: string;
  organizationId: string;
  organizationIds?: string[];
  email: string;
  displayName: string;
  fullName?: string;
  phone?: string;
  role: UserRole;
  status: 'active' | 'suspended';
  accountStatus?: 'active' | 'suspended' | 'pending_deletion';
  authProviders?: string[];
  emailVerified?: boolean;
  oauthPhotoURL?: string;
  avatarStoragePath?: string;
  avatarAssetId?: string;
  inviteId?: string;
  suspensionReason?: string;
  suspendedBy?: string;
  suspendedAt?: FirestoreTimestamp;
  deletionRequestedAt?: FirestoreTimestamp;
  deletionReason?: string;
  lastLoginAt?: FirestoreTimestamp;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface Invitation {
  id: string;
  organizationId: string;
  email: string;
  displayName?: string;
  role: Exclude<UserRole, 'owner' | 'user'>;
  status: 'pending' | 'accepted' | 'revoked';
  invitedBy: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface PlatformAdmin {
  uid: string;
  email: string;
  displayName?: string;
  status: 'active' | 'revoked';
  grantedBy: string;
  notes?: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface PlatformSettings {
  id: 'global';
  platformName: string;
  allowRegistration: boolean;
  requireEmailVerification: boolean;
  allowGoogleAuth: boolean;
  allowAppleAuth: boolean;
  allowSelfServeOrgCreation: boolean;
  maintenanceMode: boolean;
  maintenanceMessage?: string;
  defaultCurrency?: string;
  defaultTimezone?: string;
  sessionTimeoutMinutes?: number;
  requireStrongPasswords?: boolean;
  allowedRoles?: string[];
  updatedBy: string;
  updatedAt?: FirestoreTimestamp;
}

export interface PlatformAuditLog {
  id: string;
  action: string;
  eventType: string;
  targetType: string;
  targetId: string;
  organizationId?: string;
  summary: string;
  actorUid: string;
  actorRole: string;
  actorEmail?: string;
  actorName?: string;
  previousState?: string;
  newState?: string;
  reason?: string;
  createdAt?: FirestoreTimestamp;
}

export interface OrganizationSettings {
  organizationId: string;
  currency: string;
  timezone: string;
  dateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
  taxEnabled: boolean;
  taxLabel: string;
  defaultTaxRate: number;
  skuPrefix: string;
  skuSeparator: '-' | '/' | '';
  skuPadding: number;
  allowNegativeStock: boolean;
  barcodeFormat: 'CODE128' | 'CODE39' | 'EAN13_INTERNAL';
  defaultWarehouseId?: string;
  paymentMethods: string[];
  documentPrefixes: DocumentPrefixes;
  notifyLowStock: boolean;
  notifyPurchaseReceipts: boolean;
  notifyUnpaidInvoices: boolean;
  updatedBy?: string;
  updatedAt?: FirestoreTimestamp;
}

export interface Category {
  id: string;
  organizationId: string;
  name: string;
  code: string;
  description?: string;
  parentId?: string;
  subcategories: string[];
  imageStoragePath?: string;
  imageAssetId?: string;
  productCount: number;
  isActive: boolean;
  createdBy: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface ProductSpecification {
  label: string;
  value: string;
}

export interface VehicleCompatibility {
  make: string;
  model: string;
  yearFrom: string;
  yearTo: string;
  engine: string;
  notes?: string;
}

export interface CostHistoryEntry {
  cost: number;
  supplierName?: string;
  recordedAt: string;
  reference?: string;
}

export interface CustomerPriceTier {
  customerId?: string;
  tierName: string;
  price: number;
}

export interface Product {
  id: string;
  organizationId: string;
  name: string;
  brand?: string;
  categoryId: string;
  categoryName?: string;
  subcategory?: string;
  mpn?: string;
  sku: string;
  productCode: string;
  barcode?: string;
  description?: string;
  specifications?: ProductSpecification[];
  unit: string;
  compatibilities?: VehicleCompatibility[];
  purchaseCost: number;
  sellingPrice: number;
  wholesalePrice?: number;
  customerPricing?: CustomerPriceTier[];
  costHistory?: CostHistoryEntry[];
  stockQty: number;
  reservedQty: number;
  reorderLevel: number;
  preferredSupplierId?: string;
  preferredSupplierName?: string;
  defaultWarehouseId?: string;
  warehouseStocks?: Record<string, number>;
  binLocation?: string;
  imageStoragePath?: string;
  imageAssetId?: string;
  lastMovementId?: string;
  status: 'active' | 'archived';
  createdBy: string;
  updatedBy?: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface Supplier {
  id: string;
  organizationId: string;
  name: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  country?: string;
  taxId?: string;
  paymentTerms?: string;
  deliveryLeadDays?: number;
  qualityObservations?: string;
  reliabilityRating?: number;
  notes?: string;
  logoStoragePath?: string;
  logoAssetId?: string;
  totalPurchaseValue?: number;
  outstandingBalance?: number;
  status: 'active' | 'inactive';
  createdBy: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface SupplierProduct {
  id: string;
  organizationId: string;
  supplierId: string;
  productId: string;
  supplierSku?: string;
  lastCost: number;
  leadTimeDays?: number;
  isPreferred?: boolean;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface Customer {
  id: string;
  organizationId: string;
  name: string;
  customerType: 'registered' | 'walk_in' | 'workshop' | 'fleet';
  phone?: string;
  email?: string;
  address?: string;
  taxId?: string;
  totalPurchases: number;
  outstandingBalance: number;
  notes?: string;
  createdBy: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface Warehouse {
  id: string;
  organizationId: string;
  name: string;
  code: string;
  description?: string;
  address?: string;
  isDefault: boolean;
  isActive: boolean;
  createdBy: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface InventoryMovement {
  id: string;
  organizationId: string;
  productId: string;
  productName?: string;
  sku?: string;
  warehouseId: string;
  targetWarehouseId?: string;
  movementType: MovementType;
  quantityDelta: number;
  balanceAfter: number;
  unitCost?: number;
  referenceType?: string;
  referenceId?: string;
  referenceNumber?: string;
  reason?: string;
  actorUid: string;
  actorName?: string;
  createdAt?: FirestoreTimestamp;
}

export interface PurchaseOrderItem {
  productId: string;
  productName?: string;
  sku?: string;
  quantity: number;
  receivedQuantity?: number;
  unitCost: number;
  discount?: number;
  taxAmount?: number;
  lineTotal: number;
}

export interface PurchaseOrder {
  id: string;
  organizationId: string;
  orderNumber: string;
  supplierId: string;
  supplierName?: string;
  status: 'draft' | 'sent' | 'partially_received' | 'received' | 'cancelled';
  orderDate?: string;
  expectedDeliveryDate?: string;
  items: PurchaseOrderItem[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  totalAmount: number;
  paymentTerms?: string;
  notes?: string;
  createdBy: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface PurchaseReceiptItem {
  productId: string;
  productName?: string;
  sku?: string;
  orderedQuantity: number;
  receivedQuantity: number;
  unitCost: number;
  lineTotal: number;
}

export interface PurchaseReceipt {
  id: string;
  organizationId: string;
  receiptNumber: string;
  purchaseOrderId: string;
  supplierId: string;
  warehouseId: string;
  items: PurchaseReceiptItem[];
  receivedBy: string;
  receivedAt?: FirestoreTimestamp;
  notes?: string;
  createdAt?: FirestoreTimestamp;
}

export interface SupplierBill {
  id: string;
  organizationId: string;
  billNumber: string;
  supplierId: string;
  purchaseOrderId?: string;
  totalAmount: number;
  paidAmount: number;
  status: 'unpaid' | 'partially_paid' | 'paid';
  dueDate?: string;
  createdBy: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface SupplierPayment {
  id: string;
  organizationId: string;
  paymentNumber: string;
  supplierId: string;
  billId?: string;
  amount: number;
  method: string;
  reference?: string;
  paidBy: string;
  createdAt?: FirestoreTimestamp;
}

export interface StockCountItem {
  productId: string;
  productName: string;
  sku: string;
  systemQty: number;
  countedQty: number;
  variance: number;
  notes?: string;
}

export interface StockCount {
  id: string;
  organizationId: string;
  warehouseId: string;
  referenceNumber?: string;
  status: 'draft' | 'completed';
  items: StockCountItem[];
  notes?: string;
  createdBy: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface InvoiceItem {
  productId: string;
  productName?: string;
  sku?: string;
  quantity: number;
  returnedQuantity?: number;
  unitPrice: number;
  unitCost?: number;
  discount?: number;
  taxAmount?: number;
  lineTotal: number;
}

export interface Quotation {
  id: string;
  organizationId: string;
  quoteNumber: string;
  customerId?: string;
  customerName: string;
  status: 'draft' | 'sent' | 'converted' | 'expired';
  items: InvoiceItem[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  totalAmount: number;
  notes?: string;
  createdBy: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface SalesOrder {
  id: string;
  organizationId: string;
  orderNumber: string;
  quotationId?: string;
  customerId?: string;
  customerName: string;
  status: 'draft' | 'confirmed' | 'invoiced' | 'cancelled';
  items: InvoiceItem[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  totalAmount: number;
  createdBy: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface Invoice {
  id: string;
  organizationId: string;
  invoiceNumber: string;
  salesOrderId?: string;
  customerId?: string;
  customerName: string;
  items: InvoiceItem[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  totalAmount: number;
  totalCostBasis?: number;
  paidAmount: number;
  paymentMethod?: string;
  paymentStatus: 'unpaid' | 'partially_paid' | 'paid' | 'refunded';
  salespersonUid: string;
  salespersonName?: string;
  stockDeducted: boolean;
  notes?: string;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface CustomerPayment {
  id: string;
  organizationId: string;
  receiptNumber: string;
  invoiceId: string;
  customerId?: string;
  amount: number;
  method: string;
  reference?: string;
  recordedBy: string;
  createdAt?: FirestoreTimestamp;
}

export interface SalesReturnItem {
  productId: string;
  productName?: string;
  sku?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  restock?: boolean;
  reason?: string;
}

export interface SalesReturn {
  id: string;
  organizationId: string;
  returnNumber: string;
  invoiceId: string;
  customerId?: string;
  items: SalesReturnItem[];
  totalRefund: number;
  processedBy: string;
  createdAt?: FirestoreTimestamp;
}

export interface AppNotification {
  id: string;
  organizationId: string;
  type: 'low_stock' | 'out_of_stock' | 'purchase_received' | 'system';
  title: string;
  message: string;
  entityId?: string;
  isRead: boolean;
  createdAt?: FirestoreTimestamp;
}

export interface AuditLog {
  id: string;
  organizationId: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  actorUid: string;
  actorName?: string;
  createdAt?: FirestoreTimestamp;
}

export interface MediaAsset {
  id: string;
  organizationId: string;
  entityType: MediaEntityType;
  entityId: string;
  bucketName: 'mentory-assets';
  storagePath: string;
  originalFilename: string;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  fileSize: number;
  uploadedBy: string;
  uploadedAt?: FirestoreTimestamp;
}
