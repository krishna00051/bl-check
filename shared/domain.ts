// Shared by the browser app and the Worker.

export const DOC_TYPES = [
  'draft_bl',
  'addresses_for_bl',
  'booking_mail',
  'custom_invoice',
  'packing_list',
  'dock_challan',
  'cart_in',
  'leo_copy',
  'shipping_instruction',
  'other',
] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const DOC_LABEL: Record<DocType, string> = {
  draft_bl: 'Draft BL',
  addresses_for_bl: 'Addresses for BL',
  booking_mail: 'Booking mail',
  custom_invoice: 'Custom invoice',
  packing_list: 'Packing list',
  dock_challan: 'Dock challan / Ready report',
  cart_in: 'Cart-In',
  leo_copy: 'LEO copy',
  shipping_instruction: 'Shipping Instruction (SI)',
  other: 'Other',
};

/** Source documents shown on the setup checklist (Draft BL handled separately). */
export const SOURCE_DOCS: DocType[] = [
  'addresses_for_bl',
  'booking_mail',
  'custom_invoice',
  'packing_list',
  'dock_challan',
  'cart_in',
  'leo_copy',
  'shipping_instruction',
  'other',
];

export const ACCEPTED_MIME = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.ms-outlook', // .msg
  'message/rfc822', // .eml
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/msword', // .doc
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
  'application/octet-stream',
];
export const ACCEPTED_EXT = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.msg', '.eml', '.xlsx', '.xls', '.docx', '.doc'];

export type AppRole = 'admin' | 'logistics' | 'viewer';
export type ShipmentStatus = 'awaiting_docs' | 'ready_for_review' | 'queried' | 'approved';
export type SrcStatus = 'match' | 'mismatch' | 'no_source';
export type SiStatus = 'match' | 'differs' | 'na' | 'no_source';
export type MatchRule = 'tbd' | 'exact' | 'normalised' | 'number_tolerance' | 'date';

export const STATUS_LABEL: Record<ShipmentStatus, string> = {
  awaiting_docs: 'Awaiting documents',
  ready_for_review: 'Ready for review',
  queried: 'Queried to CHA',
  approved: 'Approved',
};

export const RULE_LABEL: Record<MatchRule, string> = {
  tbd: 'To be defined',
  exact: 'Exact',
  normalised: 'Normalised text',
  number_tolerance: 'Number ± tolerance',
  date: 'Date',
};

export const RETENTION_DAYS_AFTER_APPROVAL = 15;
