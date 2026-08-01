const { initDatabase, clearSpendLogs, insertSpendLogs, getVendorQuarterSummary } = require('./services/sqlDatabase');
const { ingestRawText, queryVectorStore, clearVectorStore } = require('./services/vectorStore');
const { initMongo, logAuditFinding, getComplianceLogs } = require('./services/mongoLogger');
const { runSmartAuditAgent } = require('./services/auditAgent');

async function runTests() {
  console.log('====================================================');
  console.log('RUNNING END-TO-END SMART AUDIT AGENT SUITE');
  console.log('====================================================');

  // 1. Test SQLite Spend DB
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
  console.log(`✅ SQL Aggregation Result: Billed Rate = $${summary[0].avg_billed_rate}, Total Units = ${summary[0].total_units}`);

  // 2. Test Vector DB Contract Store
  console.log('\n[2/5] Testing Vector Database Ingestion...');
  clearVectorStore();
  const contractText = `
    AGREEMENT BETWEEN GLOBAL ENTERPRISE AND ACME CLOUD CORP.
    Clause 4.2 Rate Schedule: Acme Cloud Corp agrees to provide Cloud Compute Node services at a fixed agreed unit rate of $50.00 per unit hour for 2026.
  `;
  await ingestRawText('Acme_Contract.pdf', contractText, { vendorName: 'Acme Cloud Corp' });
  const vectorResults = queryVectorStore('agreed rate per unit for Acme Cloud Corp', 3, 'Acme Cloud Corp');
  console.log(`✅ Vector DB Similarity Search returned ${vectorResults.length} matches!`);
  console.log(`   Matched Clause Snippet: "${vectorResults[0].text.trim()}"`);

  // 3. Test MongoDB Compliance Logger
  console.log('\n[3/5] Testing MongoDB Compliance Logger...');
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
  console.log(`✅ MongoDB Logger saved entry with ID: ${logEntry.auditId}`);
  const logs = await getComplianceLogs();
  console.log(`✅ Retrieved ${logs.length} compliance logs from MongoDB logger.`);

  // 4. Test Smart Audit Agent End-to-End Execution
  console.log('\n[4/5] Testing Smart Audit Agent End-to-End Flow...');
  const prompt = "Did Vendor Acme Cloud Corp overcharge us in Q3 based on our agreed contract terms?";
  const agentResult = await runSmartAuditAgent(prompt);
  
  console.log('----------------------------------------------------');
  console.log('AUDIT RESULT VERIFICATION:');
  console.log('Step A (Vector Agreed Rate):', agentResult.stepA.agreedRate);
  console.log('Step B (SQL Billed Rate):', agentResult.stepB.actualBilledRate);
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
}

runTests().catch(err => {
  console.error('Test Suite Failed:', err);
  process.exit(1);
});
