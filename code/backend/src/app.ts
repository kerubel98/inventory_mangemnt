import { AuditStore, IdempotencyStore, type ActorContext } from './shared/audit.ts';
import { AuthService } from './shared/auth.ts';
import { Money } from './shared/money.ts';
import { CatalogService, Category, StorageLocation } from './catalog/catalog.ts';
import { InventoryService } from './inventory/inventory.ts';
import { LedgerService } from './ledger/ledger.ts';
import { ReceiptImageStore } from './payment/parsers.ts';
import { PaymentIntegrationService, PaymentVerifierRegistry } from './payment/integrations.ts';
import { OcrWorkerClient } from './payment/ocr_worker_client.ts';
import { createPgPool, PostgresRepository, PostgresUnitOfWork, type PgPoolLike } from './infra/postgres_repo.ts';
import { QrRouter } from './qr/qr_router.ts';
import { SandboxEInvoiceAdapter, TaxService, VoucherService } from './voucher/voucher.ts';
import { SaleService } from './sale/sale.ts';
import { OperationsService } from './operations/operations.ts';
import {
  DeliveryService,
  EdgeAiPeopleCounter,
  PluginEventBus,
  PromoVoucherService,
  SecurityFusionService,
} from './analytics/traffic_v2.ts';

export interface EimpsContext {
  audit: AuditStore;
  auth: AuthService;
  idempotency: IdempotencyStore;
  catalog: CatalogService;
  inventory: InventoryService;
  ledger: LedgerService;
  integrations: PaymentIntegrationService;
  verifierRegistry: PaymentVerifierRegistry;
  receiptImages: ReceiptImageStore;
  qrRouter: QrRouter;
  morGateway: SandboxEInvoiceAdapter;
  vouchers: VoucherService;
  tax: TaxService;
  sales: SaleService;
  operations: OperationsService;
  peopleCounter: EdgeAiPeopleCounter;
  eventBus: PluginEventBus;
  securityFusion: SecurityFusionService;
  deliveries: DeliveryService;
  promoVouchers: PromoVoucherService;
  ocrWorker?: OcrWorkerClient;
  pgPool?: PgPoolLike;
  pgUnitOfWork?: PostgresUnitOfWork;
  pgRepo?: PostgresRepository;
}

export function createEimpsContext(options?: {
  seedDemo?: boolean;
  externalLookup?: ConstructorParameters<typeof PaymentVerifierRegistry>[1];
  ocrWorkerUrl?: string;
  databaseUrl?: string;
  pgPool?: PgPoolLike;
}): EimpsContext {
  const audit = new AuditStore();
  const auth = new AuthService();
  const idempotency = new IdempotencyStore();
  const catalog = new CatalogService(audit);
  const inventory = new InventoryService(audit);
  const ledger = new LedgerService();
  const integrations = new PaymentIntegrationService(audit);
  const verifierRegistry = new PaymentVerifierRegistry(integrations, options?.externalLookup);
  const receiptImages = new ReceiptImageStore();
  const qrRouter = new QrRouter(catalog);
  const morGateway = new SandboxEInvoiceAdapter();
  const vouchers = new VoucherService(morGateway);
  const tax = new TaxService();
  const ocrUrl = options?.ocrWorkerUrl ?? process.env.OCR_WORKER_URL;
  const ocrWorker = ocrUrl ? new OcrWorkerClient(ocrUrl) : undefined;
  const dbUrl = options?.databaseUrl ?? process.env.DATABASE_URL;
  const pgPool = options?.pgPool ?? (dbUrl ? createPgPool(dbUrl) : undefined);
  const pgUnitOfWork = pgPool ? new PostgresUnitOfWork(pgPool) : undefined;
  const pgRepo = pgPool ? new PostgresRepository(pgPool) : undefined;
  const peopleCounter = new EdgeAiPeopleCounter();
  const eventBus = new PluginEventBus();
  const securityFusion = new SecurityFusionService();
  const deliveries = new DeliveryService(inventory);
  const promoVouchers = new PromoVoucherService(ledger);
  const sales = new SaleService({
    catalog,
    inventory,
    ledger,
    integrations,
    verifierRegistry,
    receiptImages,
    vouchers,
    idempotency,
    ocrWorker,
    pgUnitOfWork,
    eventBus,
  });
  const operations = new OperationsService(audit);

  if (options?.seedDemo) {
    auth.registerCredential('merchant-1', 'MERCHANT', process.env.EIMPS_DEMO_MERCHANT_PIN ?? 'merchant-1234');
    auth.registerCredential('manager-1', 'MANAGER', process.env.EIMPS_DEMO_MANAGER_PIN ?? 'manager-1234');
    auth.registerCredential('cashier-selam', 'CASHIER', process.env.EIMPS_DEMO_CASHIER_PIN ?? 'cashier-1234');
    auth.registerCredential('cashier-dawit', 'CASHIER', process.env.EIMPS_DEMO_CASHIER_PIN ?? 'cashier-1234');
    const owner: ActorContext = { userId: 'merchant-1', role: 'MERCHANT' };
    const m = catalog.createMerchant({
      id: 'm-addis-01',
      name: 'Addis Merkato Mart',
      tin: '0049182731',
      merchantCode: 'ADDIS01',
      serviceFeeBps: 200, // 2%
    });
    const shop = catalog.createShop({ id: 'shop-bole-01', merchantId: m.id, name: 'Bole Main Store' });
    const cat = new Category({ id: 'cat-grocery', merchantId: m.id, name: 'Ethiopian Staples', defaultVatRate: 0.15 });
    catalog.categories.set(cat.id, cat);

    const loc1 = new StorageLocation({ id: 'loc-b02', shopId: shop.id, code: 'B-02-1', type: 'Bin' });
    const loc2 = new StorageLocation({ id: 'loc-a01', shopId: shop.id, code: 'A-01-3', type: 'Bin' });
    catalog.locations.set(loc1.id, loc1);
    catalog.locations.set(loc2.id, loc2);

    const coffee = catalog.createItem({
      id: 'item-coffee-500',
      merchantId: m.id,
      sku: 'COF-YIRG-500',
      name: 'Yirgacheffe Coffee 500g',
      price: Money.fromEtb(480),
      cost: Money.fromEtb(310),
      categoryId: cat.id,
      defaultLocationCode: 'B-02-1',
      actor: owner,
    });
    const teff = catalog.createItem({
      id: 'item-teff-5kg',
      merchantId: m.id,
      sku: 'TEF-MAG-5KG',
      name: 'Magna Teff Flour 5kg',
      price: Money.fromEtb(770),
      cost: Money.fromEtb(600),
      categoryId: cat.id,
      defaultLocationCode: 'A-01-3',
      actor: owner,
    });

    inventory.receiveBatch({
      id: 'batch-yg-12',
      shopId: shop.id,
      itemId: coffee.id,
      locationId: loc1.id,
      batchNo: 'YG-12',
      expiryDate: '2026-12-16',
      quantity: 25,
      unitCost: coffee.cost,
      actor: owner,
    });
    inventory.receiveBatch({
      id: 'batch-tf-09',
      shopId: shop.id,
      itemId: teff.id,
      locationId: loc2.id,
      batchNo: 'TF-09',
      expiryDate: '2027-06-01',
      quantity: 40,
      unitCost: teff.cost,
      actor: owner,
    });

    // Seed two cashiers (1 ACTIVE, 1 PENDING_ACTIVATION)
    catalog.registerCashier({
      merchantCodeOrId: m.merchantCode,
      shopId: shop.id,
      cashierUserId: 'cashier-selam',
      fullName: 'Selamawit Tadesse',
      phone: '0911223344',
      deviceId: 'POS-ANDROID-01',
    });
    catalog.activateCashier(m.id, 'cashier-selam', owner);
    catalog.registerCashier({
      merchantCodeOrId: m.merchantCode,
      shopId: shop.id,
      cashierUserId: 'cashier-dawit',
      fullName: 'Dawit Kebede',
      phone: '0922334455',
      deviceId: 'POS-ANDROID-02',
    });

    // Seed Payment Verification Integration Configs
    integrations.upsertConfig({
      merchantId: m.id,
      shopId: shop.id,
      provider: 'telebirr',
      channelType: 'OFFICIAL_RECEIPT_LOOKUP',
      priorityOrder: 1,
      receivingAccountNo: '251911000001',
      receivingAccountName: 'Addis Merkato Mart Till',
      allowListedHosts: ['transactioninfo.ethiotelecom.et'],
      secrets: { appId: 'tb-app-01', appSecret: 'tb-secret-demo' },
      actor: owner,
    });
    integrations.upsertConfig({
      merchantId: m.id,
      shopId: shop.id,
      provider: 'cbe',
      channelType: 'SMS_CONFIRMATION_RELAY',
      priorityOrder: 1,
      receivingAccountNo: '1000123456789',
      receivingAccountName: 'Addis Merkato Mart CBE',
      allowListedHosts: ['apps.cbe.com.et'],
      smsSenderWhitelist: ['CBE', '127'],
      actor: owner,
    });
  }

  return {
    audit,
    auth,
    idempotency,
    catalog,
    inventory,
    ledger,
    integrations,
    verifierRegistry,
    receiptImages,
    qrRouter,
    morGateway,
    vouchers,
    tax,
    sales,
    operations,
    peopleCounter,
    eventBus,
    securityFusion,
    deliveries,
    promoVouchers,
    ocrWorker,
    pgPool,
    pgUnitOfWork,
    pgRepo,
  };
}
