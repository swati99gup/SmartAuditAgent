const { ingestRawText, clearVectorStore, getContractMetadataList } = require('./vectorStore');
const { clearSpendLogs, insertSpendLogs, getSpendLogCount } = require('./sqlDatabase');
const { clearComplianceLogs } = require('./mongoLogger');

const SAMPLE_CONTRACT_ACME = `
================================================================================
MASTER SERVICES AGREEMENT & RATE SCHEDULE (MSA-2026-ACME)
BETWEEN GLOBAL ENTERPRISE INC. AND ACME CLOUD CORP
================================================================================

1. PARTIES & SCOPE
This Master Services Agreement ("Agreement") is effective as of January 1, 2026, 
by and between Global Enterprise Inc. ("Client") and Acme Cloud Corp ("Vendor").

2. SERVICES PROVIDED
Vendor agrees to provide high-performance cloud infrastructure, managed server 
nodes, container orchestration, and multi-region database storage services.

3. TERM & TERMINATION
This Agreement remains active through December 31, 2026. Either party may terminate 
with 30 days prior written notice.

4. RATE CARD & PRICING TERMS (SCHEDULE A)
4.1 Enterprise Cloud Compute Node Services:
    Vendor agrees to supply cloud compute nodes at a fixed, binding rate of:
    --> AGREED UNIT RATE: $50.00 per unit / hour.
    No surcharge or inflation markup shall apply for fiscal year 2026 without 
    prior written amendment signed by Client Procurement Officer.

4.2 Multi-Region Object Storage:
    --> AGREED UNIT RATE: $0.10 per GB / month.

4.3 Dedicated Support Engineers:
    --> AGREED UNIT RATE: $150.00 per engineer / hour.

5. INVOICING & PAYMENT TERMS
Invoices shall be rendered monthly in arrears. Client shall remit payment within 
45 days of receipt of a valid itemized invoice.

6. COMPLIANCE & FINANCIAL AUDIT RIGHTS
Client retains full rights under Clause 6.1 to audit all billing records, spend logs, 
unit rates, and invoice line items. In the event of an overcharge, Vendor shall refund 
100% of the overbilled difference plus a 5% administrative credit within 15 business days.

================================================================================
`;

const SAMPLE_CONTRACT_APEX = `
================================================================================
LOGISTICS & FREIGHT SERVICE CONTRACT (LSA-2026-APEX)
BETWEEN GLOBAL ENTERPRISE INC. AND APEX LOGISTICS SERVICES
================================================================================

1. PRICING SCHEDULE (EXHIBIT B)
Apex Logistics Services ("Vendor") agrees to provide container freight transport 
at the following agreed rates for Q2 and Q3 2026:

1.1 Standard Freight Express Container Shipping:
    --> AGREED UNIT RATE: $120.00 per shipment unit.

1.2 Expedited Air Cargo:
    --> AGREED UNIT RATE: $350.00 per pallet.

2. OVERCHARGE & CREDIT CLAUSE
Invoices billed exceeding agreed rate schedule shall be subject to immediate audit adjustment.
================================================================================
`;

const SAMPLE_SPEND_LOGS = [
  // Acme Cloud Corp Q3 spend logs - Overbilled at $65/unit vs $50 agreed contract rate!
  { vendor_name: "Acme Cloud Corp", invoice_id: "INV-8821", quarter: "Q3", billing_date: "2026-07-05", item_description: "Cloud Compute Node Hours", billed_units: 150, billed_rate: 65.00, total_amount: 9750.00 },
  { vendor_name: "Acme Cloud Corp", invoice_id: "INV-8845", quarter: "Q3", billing_date: "2026-08-12", item_description: "Cloud Compute Node Hours", billed_units: 200, billed_rate: 65.00, total_amount: 13000.00 },
  { vendor_name: "Acme Cloud Corp", invoice_id: "INV-8890", quarter: "Q3", billing_date: "2026-09-20", item_description: "Cloud Compute Node Hours", billed_units: 150, billed_rate: 65.00, total_amount: 9750.00 },

  // Apex Logistics Q3 spend logs - Overbilled at $145/unit vs $120 agreed contract rate!
  { vendor_name: "Apex Logistics", invoice_id: "INV-4011", quarter: "Q3", billing_date: "2026-07-15", item_description: "Freight Express Container Shipping", billed_units: 80, billed_rate: 145.00, total_amount: 11600.00 },
  { vendor_name: "Apex Logistics", invoice_id: "INV-4099", quarter: "Q3", billing_date: "2026-08-28", item_description: "Freight Express Container Shipping", billed_units: 120, billed_rate: 145.00, total_amount: 17400.00 },

  // Compliant vendor - Billed exact contract rate
  { vendor_name: "Global Tech Solutions", invoice_id: "INV-9901", quarter: "Q3", billing_date: "2026-08-01", item_description: "Database Managed Service", billed_units: 50, billed_rate: 200.00, total_amount: 10000.00 }
];

async function seedAllSampleData({ onlyIfEmpty = false } = {}) {
  let contractsCount = 0;
  let insertedCount = 0;

  const existingContracts = await getContractMetadataList();
  const shouldSeedContracts = !onlyIfEmpty || existingContracts.length === 0;

  if (shouldSeedContracts) {
    console.log('Seeding sample contracts into Pinecone Hybrid Vector DB...');
    await clearVectorStore();

    await ingestRawText('Acme_Cloud_Corp_MSA_Q3.pdf', SAMPLE_CONTRACT_ACME, {
      vendorName: 'Acme Cloud Corp',
      quarter: 'Q3',
      contractId: 'MSA-2026-ACME'
    });

    await ingestRawText('Apex_Logistics_Contract.pdf', SAMPLE_CONTRACT_APEX, {
      vendorName: 'Apex Logistics',
      quarter: 'Q3',
      contractId: 'LSA-2026-APEX'
    });
    contractsCount = 2;
  } else {
    contractsCount = existingContracts.length;
    console.log(`Pinecone contracts already seeded (${contractsCount} contracts). Skipping overwrite.`);
  }

  const existingSpendCount = await getSpendLogCount();
  const shouldSeedSpend = !onlyIfEmpty || existingSpendCount === 0;

  if (shouldSeedSpend) {
    console.log('Seeding spend logs into SQLite database...');
    await clearSpendLogs();
    insertedCount = await insertSpendLogs(SAMPLE_SPEND_LOGS);
  } else {
    insertedCount = existingSpendCount;
    console.log(`SQLite spend_logs already seeded (${existingSpendCount} records). Skipping overwrite.`);
  }

  console.log(`Database ready: ${insertedCount} spend log entries in SQLite DB and ${contractsCount} contracts in Pinecone.`);
  return {
    contractsCount,
    spendLogsCount: insertedCount
  };
}

module.exports = {
  seedAllSampleData,
  SAMPLE_CONTRACT_ACME,
  SAMPLE_SPEND_LOGS
};
