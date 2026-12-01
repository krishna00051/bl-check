-- Seed: Soumick Sen's "BL APPROVAL AUTOMATION" checklist (22 Sep 2026).
-- Package qty / gross / net weight mapped to Packing list (container level) as proposed;
-- the checklist lists Custom invoice. Admin can change it on the Field map screen.
-- Match rules stay 'tbd' until defined with Logistics.
insert into public.field_map (field_key, sl_no, field_label, source_doc, level, check_vs_si) values
  ('consignee_details',  1, 'Consignee details',     'addresses_for_bl', 'shipment',  true),
  ('notify_details',     2, 'Notify details',        'addresses_for_bl', 'shipment',  true),
  ('notify2_details',    3, '2nd notify details',    'addresses_for_bl', 'shipment',  true),
  ('delivery_address',   4, 'Delivery address',      'addresses_for_bl', 'shipment',  true),
  ('booking_no',         5, 'Booking no.',           'booking_mail',     'shipment',  true),
  ('port_of_loading',    6, 'Port of loading',       'custom_invoice',   'shipment',  true),
  ('port_of_discharge',  7, 'Port of discharge',     'custom_invoice',   'shipment',  true),
  ('place_of_delivery',  8, 'Place of delivery',     'custom_invoice',   'shipment',  true),
  ('item_description',   9, 'Item description',      'custom_invoice',   'shipment',  true),
  ('package_quantity',  10, 'Package quantity',      'packing_list',     'container', true),
  ('gross_weight',      11, 'Gross weight',          'packing_list',     'container', true),
  ('net_weight',        12, 'Net weight',            'packing_list',     'container', true),
  ('hs_code',           13, 'HS code',               'custom_invoice',   'shipment',  true),
  ('invoice_no',        14, 'Custom invoice number', 'custom_invoice',   'shipment',  true),
  ('invoice_date',      15, 'Custom invoice date',   'custom_invoice',   'shipment',  true),
  ('consignee_code',    16, 'Consignee code',        'custom_invoice',   'shipment',  true),
  ('marks_numbers',     17, 'Marks & numbers',       'custom_invoice',   'shipment',  true),
  ('container_size',    18, 'Container size',        'dock_challan',     'container', true),
  ('container_no',      19, 'Container number',      'dock_challan',     'container', true),
  ('seal_no',           20, 'Seal number',           'dock_challan',     'container', true),
  ('vessel_voyage',     21, 'Vessel & voyage',       'dock_challan',     'shipment',  true),
  ('shipping_bill_no',  22, 'Shipping bill number',  'leo_copy',         'shipment',  false),
  ('shipping_bill_date',23, 'Shipping bill date',    'leo_copy',         'shipment',  false);
