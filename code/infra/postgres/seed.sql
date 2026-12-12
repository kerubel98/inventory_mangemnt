-- EIMPS Authoritative Initial Seed (matches deterministic toPgUuid() IDs in backend)
BEGIN;

INSERT INTO merchants (id, name, tin, merchant_code, service_fee_bps)
VALUES ('094a090e-e351-42d3-8ff8-f008d72d8ddf', 'Addis Merkato Mart', '0049182731', 'ADDIS01', 200)
ON CONFLICT (tin) DO NOTHING;

INSERT INTO shops (id, merchant_id, name)
VALUES ('35b0fed6-af76-4172-89a5-8192d4291472', '094a090e-e351-42d3-8ff8-f008d72d8ddf', 'Bole Main Store')
ON CONFLICT (id) DO NOTHING;

INSERT INTO categories (id, merchant_id, name, default_vat_rate)
VALUES ('9b872b7f-5345-4e97-8bf4-5f68dd6cd1aa', '094a090e-e351-42d3-8ff8-f008d72d8ddf', 'Ethiopian Staples', 0.1500)
ON CONFLICT (id) DO NOTHING;

INSERT INTO locations (id, shop_id, code, location_type)
VALUES
  ('79e68e32-676e-4066-89a0-f54308e86eab', '35b0fed6-af76-4172-89a5-8192d4291472', 'B-02-1', 'Bin'),
  ('0aa6966c-7034-45fd-830c-53b98df67f6e', '35b0fed6-af76-4172-89a5-8192d4291472', 'A-01-3', 'Bin')
ON CONFLICT (shop_id, code) DO NOTHING;

INSERT INTO items (id, merchant_id, sku, name, price_santim, cost_santim, vat_rate, category_id, default_location_id, qr_version, qr_signature, is_active)
VALUES
  ('0f789f8f-e26e-4f0e-862d-77cac70ca9e5', '094a090e-e351-42d3-8ff8-f008d72d8ddf', 'COF-YIRG-500', 'Yirgacheffe Coffee 500g', 48000, 31000, 0.1500, '9b872b7f-5345-4e97-8bf4-5f68dd6cd1aa', '79e68e32-676e-4066-89a0-f54308e86eab', 1, 'seed', true),
  ('60d9a25d-bb72-40d3-89cd-4d46fe9203d6', '094a090e-e351-42d3-8ff8-f008d72d8ddf', 'TEF-MAG-5KG', 'Magna Teff Flour 5kg', 77000, 60000, 0.1500, '9b872b7f-5345-4e97-8bf4-5f68dd6cd1aa', '0aa6966c-7034-45fd-830c-53b98df67f6e', 1, 'seed', true)
ON CONFLICT (merchant_id, sku) DO NOTHING;

INSERT INTO stock_levels (item_id, location_id, quantity, reorder_level)
VALUES
  ('0f789f8f-e26e-4f0e-862d-77cac70ca9e5', '79e68e32-676e-4066-89a0-f54308e86eab', 25, 5),
  ('60d9a25d-bb72-40d3-89cd-4d46fe9203d6', '0aa6966c-7034-45fd-830c-53b98df67f6e', 40, 5)
ON CONFLICT (item_id, location_id) DO NOTHING;

INSERT INTO stock_batches (id, item_id, location_id, batch_no, expiry_date, quantity_on_hand, unit_cost_santim)
VALUES
  ('8742b603-1e1e-44d8-85f2-7a2f29eae2e4', '0f789f8f-e26e-4f0e-862d-77cac70ca9e5', '79e68e32-676e-4066-89a0-f54308e86eab', 'YG-12', '2026-12-16', 25, 31000),
  ('c77003a4-4aa0-4d6b-84da-d71879a1d360', '60d9a25d-bb72-40d3-89cd-4d46fe9203d6', '0aa6966c-7034-45fd-830c-53b98df67f6e', 'TF-09', '2027-06-01', 40, 60000)
ON CONFLICT (id) DO NOTHING;

INSERT INTO cashier_memberships (id, merchant_id, shop_id, cashier_user_id, full_name, phone, device_id, status)
VALUES
  ('f38a0136-56c9-44bc-83ec-72343dd4f961', '094a090e-e351-42d3-8ff8-f008d72d8ddf', '35b0fed6-af76-4172-89a5-8192d4291472', 'cashier-selam', 'Selamawit Tadesse', '+251911223344', 'POS-ANDROID-01', 'ACTIVE'),
  ('6eb4d0ca-1882-4c65-8ef0-77e1c77a67a0', '094a090e-e351-42d3-8ff8-f008d72d8ddf', '35b0fed6-af76-4172-89a5-8192d4291472', 'cashier-dawit', 'Dawit Kebede', '+251922334455', 'POS-ANDROID-02', 'PENDING_ACTIVATION')
ON CONFLICT (merchant_id, cashier_user_id) DO NOTHING;

INSERT INTO payment_integration_configs (merchant_id, shop_id, provider, channel_type, priority_order, receiving_account_no, receiving_account_name, allow_listed_hosts)
VALUES
  ('094a090e-e351-42d3-8ff8-f008d72d8ddf', '35b0fed6-af76-4172-89a5-8192d4291472', 'telebirr', 'OFFICIAL_RECEIPT_LOOKUP', 1, '251911000001', 'Addis Merkato Mart Till', '["transactioninfo.ethiotelecom.et"]'::jsonb),
  ('094a090e-e351-42d3-8ff8-f008d72d8ddf', '35b0fed6-af76-4172-89a5-8192d4291472', 'cbe', 'SMS_CONFIRMATION_RELAY', 1, '1000123456789', 'Addis Merkato Mart CBE', '["apps.cbe.com.et"]'::jsonb)
ON CONFLICT (shop_id, provider, channel_type) DO NOTHING;

COMMIT;
