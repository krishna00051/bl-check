// Read one document with Claude and return the BL fields it carries, per shipment and per container.
import type { Block } from './files';
import { DOC_LABEL, type DocType } from '../shared/domain';

export type FieldDef = { field_key: string; field_label: string; source_doc: DocType; level: string; active: boolean };
export type Extraction = {
  shipment: Record<string, string | null>;
  containers: { container_no: string; values: Record<string, string | null> }[];
  notes?: string;
  model: string;
  parts: string[];
  usage?: { input_tokens: number; output_tokens: number };
  extracted_at: string;
};

const GUIDE: Record<string, string> = {
  consignee_details: 'Consignee block exactly as printed: company name and full address lines, without the "Consignee" label.',
  notify_details: 'First notify party block as printed: name and address lines.',
  notify2_details: 'Second notify party ("also notify" / "2nd notify") block, if any.',
  delivery_address: 'Separate delivery address / final delivery block, if printed (not just a city).',
  booking_no: 'Carrier booking number.',
  port_of_loading: 'Port of loading as printed.',
  port_of_discharge: 'Port of discharge as printed.',
  place_of_delivery: 'Place of delivery / final destination as printed.',
  item_description: 'Description of goods (main description text; exclude HS code, marks and weights).',
  package_quantity: 'Number and kind of packages, e.g. "14 PALLETS".',
  gross_weight: 'Gross weight with unit, e.g. "18540.000 KGS".',
  net_weight: 'Net weight with unit.',
  hs_code: 'HS / tariff code.',
  invoice_no: 'Commercial / custom invoice number.',
  invoice_date: 'Invoice date as YYYY-MM-DD.',
  consignee_code: 'Consignee / customer / buyer code, if printed.',
  marks_numbers: 'Shipping marks and numbers as printed.',
  container_size: 'Container size/type, e.g. "40\' HC", "20\' GP".',
  container_no: 'Container number: 4 letters + 7 digits.',
  seal_no: 'Seal number (line/customs seal as printed).',
  vessel_voyage: 'Vessel name and voyage, as "VESSEL / VOYAGE".',
  shipping_bill_no: 'Indian customs shipping bill number.',
  shipping_bill_date: 'Shipping bill date as YYYY-MM-DD.',
};

/** Which fields to ask for, by document type. */
export function keysFor(docType: DocType, fields: FieldDef[]): FieldDef[] {
  const active = fields.filter((f) => f.active);
  if (docType === 'draft_bl' || docType === 'shipping_instruction' || docType === 'other') return active;
  const mapped = active.filter((f) => f.source_doc === docType);
  if (mapped.length) {
    // Container-level sources must also give the container number so values can be matched to containers.
    if (mapped.some((f) => f.level === 'container') && !mapped.some((f) => f.field_key === 'container_no')) {
      const cn = active.find((f) => f.field_key === 'container_no');
      if (cn) mapped.push(cn);
    }
    return mapped;
  }
  return active.filter((f) => ['container_no', 'container_size', 'seal_no', 'vessel_voyage'].includes(f.field_key));
}

export async function extractWithClaude(opts: {
  apiKey: string;
  model: string;
  docType: DocType;
  fileName: string;
  blocks: Block[];
  parts: string[];
  fields: FieldDef[];
  context: { invoice_no: string; consignee_name?: string | null; containers?: string[]; hints?: string[] };
}): Promise<Extraction> {
  const wanted = keysFor(opts.docType, opts.fields);
  const contKeys = wanted.filter((f) => f.level === 'container' || f.field_key === 'container_no');
  const prop = (f: FieldDef) => ({ type: ['string', 'null'], description: `${f.field_label}. ${GUIDE[f.field_key] ?? ''}` });

  const tool = {
    name: 'record_fields',
    description: 'Record the fields found in the document.',
    input_schema: {
      type: 'object',
      properties: {
        shipment: {
          type: 'object',
          description: 'Values that apply to the whole document. For container-level fields, put totals here only if no per-container breakdown exists.',
          properties: Object.fromEntries(wanted.map((f) => [f.field_key, prop(f)])),
        },
        containers: {
          type: 'array',
          description: 'One entry per container listed in the document (empty if none are listed).',
          items: {
            type: 'object',
            properties: {
              container_no: { type: 'string' },
              values: { type: 'object', properties: Object.fromEntries(contKeys.map((f) => [f.field_key, prop(f)])) },
            },
            required: ['container_no', 'values'],
          },
        },
        notes: { type: 'string', description: 'Anything unclear, illegible or ambiguous. Empty if none.' },
      },
      required: ['shipment', 'containers'],
    },
  };

  const ctx = [
    `Document type: ${DOC_LABEL[opts.docType]} (file: ${opts.fileName}).`,
    `Shipment: custom invoice ${opts.context.invoice_no}${opts.context.consignee_name ? `, consignee ${opts.context.consignee_name}` : ''}.`,
    opts.context.containers?.length ? `Containers on the Draft BL: ${opts.context.containers.join(', ')}.` : '',
    ...(opts.context.hints ?? []),
    opts.docType === 'addresses_for_bl'
      ? 'This sheet may list several customers. Use the hints above only to find the right customer row/block, then copy that customer\'s addresses from the sheet. If you cannot tell which customer applies, still call record_fields with nulls and explain in notes.'
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const body = {
    model: opts.model,
    max_tokens: 16000,
    system:
      'You read export shipping documents for Crescent Foundry, an Indian grey-iron casting exporter, and record field values for a Bill of Lading check. ' +
      'Copy values exactly as printed (keep line breaks in address blocks as "\\n"). Never infer, correct or invent a value: use null when a field is not on the document. ' +
      'Dates must be YYYY-MM-DD. Keep units with weights and the package kind with quantities.',
    tools: [tool],
    tool_choice: { type: 'auto' },
    messages: [{ role: 'user', content: [...opts.blocks, { type: 'text', text: `${ctx}\n\nCall the record_fields tool exactly once with the requested fields. Do not answer in prose.` }] }],
  };

  const callClaude = async (payload: unknown) => {
    let res: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': opts.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.status !== 429 && res.status !== 529 && res.status < 500) break;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
    if (!res!.ok) {
      const msg = await res!.text().catch(() => '');
      throw new Error(`Claude API ${res!.status}: ${msg.slice(0, 300)}`);
    }
    return (await res!.json()) as { content: { type: string; input?: unknown; text?: string }[]; stop_reason?: string; usage?: { input_tokens: number; output_tokens: number } };
  };
  type Parsed = Omit<Extraction, 'model' | 'parts' | 'extracted_at'>;
  const parse = (out: Awaited<ReturnType<typeof callClaude>>): { input?: Parsed; text: string } => {
    const text = out.content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n').trim();
    const tool = out.content.find((c) => c.type === 'tool_use')?.input as Parsed | undefined;
    if (tool) return { input: tool, text };
    const m = text.match(/\{[\s\S]*\}/);
    try {
      return { input: m ? (JSON.parse(m[0]) as Parsed) : undefined, text };
    } catch {
      return { text };
    }
  };

  let out = await callClaude(body);
  let usage = out.usage;
  let { input, text } = parse(out);
  if (!input) {
    // The model answered in prose (e.g. unsure which customer applies). Ask once more for the tool call.
    out = await callClaude({
      ...body,
      messages: [
        ...body.messages,
        { role: 'assistant', content: text || '(no answer)' },
        { role: 'user', content: 'Now call record_fields. Use null for any field you cannot determine and put your explanation in notes.' },
      ],
    });
    usage = { input_tokens: (usage?.input_tokens ?? 0) + (out.usage?.input_tokens ?? 0), output_tokens: (usage?.output_tokens ?? 0) + (out.usage?.output_tokens ?? 0) };
    const second = parse(out);
    input = second.input;
    if (!input) {
      const said = (second.text || text).slice(0, 300);
      const why = out.stop_reason === 'max_tokens' ? 'the document is too long to process in one go' : `stop reason: ${out.stop_reason ?? 'unknown'}`;
      throw new Error(`Claude did not return the fields (${why})${said ? `. It said: ${said}` : ''}`);
    }
  }
  return {
    shipment: input.shipment ?? {},
    containers: Array.isArray(input.containers) ? input.containers : [],
    notes: input.notes,
    model: opts.model,
    parts: opts.parts,
    usage,
    extracted_at: new Date().toISOString(),
  };
}
