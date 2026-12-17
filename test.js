require('dotenv').config();
const {
  initDatabase,
  clearSpendLogs,
  insertSpendLogs,
  getVendorQuarterSummary
} = require('./services/sqlDatabase');
const {
  initVectorStore,
  ingestRawText,
  queryVectorStore,
  clearVectorStore,
  getContractMetadataList
} = require('./services/vectorStore');
const { initMongo, logAuditFinding, getComplianceLogs } = require('./services/mongoLogger');
const { runSmartAuditAgent } = require('./services/auditAgent');

async function runTests() {
  console.log('====================================================');
  console.log('RUNNING END-TO-END SMART AUDIT AGENT SUITE (STRICT API MODE)');
  console.log('====================================================');

  // 1. Test Real SQLite Spend DB
  console.log('\n[1/5] Testing SQLite Database...');
  await initDatabase();
  await clearSpendLogs();
  const sampleLogs = [
    { vendor_name: 'Acme Cloud Corp', invoice_id: 'INV-1', quarter: 'Q3', billing_date: '2026-07-01', item_description: 'Cloud Compute Node Hours', billed_units: 100, billed_rate: 65.00, total_amount: 6500.00 },
    { vendor_name: 'Acme Cloud Corp', invoice_id: 'INV-2', quarter: 'Q3', billing_date: '2026-08-01', item_description: 'Cloud Compute Node Hours', billed_units: 200, billed_rate: 65.00, total_amount: 13000.00 }
  ];
  const inserted = await insertSpendLogs(sampleLogs);
  console.log(`✅ SQLite spend DB working! Inserted ${inserted} records.`);

  const summary = await getVendorQuarterSummary('Acme Cloud Corp', 'Q3');
  if (!summary.length || summary[0].avg_billed_rate !== 65 || summary[0].total_units !== 300) {
    throw new Error(`Unexpected SQLite aggregation result: ${JSON.stringify(summary)}`);
  }
  console.log(`✅ SQLite Aggregation Result: Billed Rate = $${summary[0].avg_billed_rate}, Total Units = ${summary[0].total_units}`);

  // 2. Test Real Pinecone Hybrid Vector Store
  console.log('\n[2/5] Testing Pinecone Hybrid Vector Store...');
  await initVectorStore();
  await clearVectorStore();
  const contractText = `
    AGREEMENT BETWEEN GLOBAL ENTERPRISE AND ACME CLOUD CORP (MSA-2026-ACME).

    4.1 Cloud Compute Node Services:
    Acme Cloud Corp agrees to provide Cloud Compute Node Hours at a fixed agreed unit rate of $50.00 per unit hour for 2026.

    4.2 Multi-Region Object Storage:
    Agreed unit rate for Object Storage is $0.10 per GB / month.
  `;
  await ingestRawText('Acme_Contract.pdf', contractText, { vendorName: 'Acme Cloud Corp', contractId: 'MSA-2026-ACME' });

  const contractsMeta = await getContractMetadataList();
  console.log(`✅ Persisted ${contractsMeta.length} contract metadata record(s) in SQLite.`);

  const vectorResults = await queryVectorStore('agreed rate per unit for Acme Cloud Corp Cloud Compute Node Hours', 3, 'Acme Cloud Corp');
  console.log(`✅ Pinecone Hybrid Search returned ${vectorResults.length} matches!`);
  console.log(`   Matched Clause Snippet: "${vectorResults[0].text.trim()}"`);

  const lexicalResults = await queryVectorStore('MSA-2026-ACME Clause 4.2 Object Storage $0.10', 3, 'Acme Cloud Corp');
  console.log(`✅ Hybrid Exact/Lexical Match Snippet: "${lexicalResults[0].text.trim()}"`);

  // 3. Test Real MongoDB Atlas Compliance Logger
  console.log('\n[3/5] Testing MongoDB Atlas Compliance Logger...');
  await initMongo();
  const logEntry = await logAuditFinding({
    vendorName: 'Acme Cloud Corp',
    quarter: 'Q3',
    question: 'Did Vendor Acme Cloud Corp overcharge us in Q3 based on our agreed contract terms?',
    agreedRate: '$50.00',
    billedRate: '$65.00',
    overchargeAmount: 4500,
    totalUnits: 300,
    financialImpact: 4500,
    status: 'VIOLATION_DETECTED',
    riskScore: 'HIGH',
    summaryText: 'Test audit finding.'
  });
  console.log(`✅ MongoDB Atlas Logger saved entry with ID: ${logEntry.auditId}`);
  const logs = await getComplianceLogs();
  console.log(`✅ Retrieved ${logs.length} compliance logs from MongoDB Atlas.`);

  // 4. Test Smart Audit Agent End-to-End Execution (Real Pinecone + Real Gemini + Real MongoDB)
  console.log('\n[4/5] Testing Smart Audit Agent End-to-End Flow...');
  const prompt = 'Did Vendor Acme Cloud Corp overcharge us in Q3 based on our agreed contract terms?';
  const agentResult = await runSmartAuditAgent(prompt);

  console.log('----------------------------------------------------');
  console.log('AUDIT RESULT VERIFICATION:');
  console.log('Step A (Hybrid RAG Agreed Rate):', agentResult.stepA.agreedRate);
  console.log('Step B (SQLite Billed Rate):', agentResult.stepB.actualBilledRate);
  console.log('Step C (Overcharge Amount):', agentResult.stepC.overchargePerUnit);
  console.log('Step C (Financial Impact):', `$${agentResult.stepC.financialImpact}`);
  console.log('Step C (Is Violation):', agentResult.stepC.isViolation);
  console.log('----------------------------------------------------');

  if (agentResult.stepA.agreedRate.includes('50') && agentResult.stepB.actualBilledRate.includes('65') && agentResult.stepC.isViolation) {
    console.log('✅ ALL AUDIT AGENT VERIFICATIONS PASSED SUCCESSFULLY!');
  } else {
    console.error('❌ Audit Agent verification mismatch:', agentResult);
    process.exit(1);
  }

  console.log('\n[5/5] Test Suite Completed Successfully!');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test Suite Failed:', err.message || err);
  process.exit(1);
});
