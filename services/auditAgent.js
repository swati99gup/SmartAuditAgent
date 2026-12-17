const { queryVectorStore } = require('./vectorStore');
const { getVendorQuarterSummary } = require('./sqlDatabase');
const { logAuditFinding } = require('./mongoLogger');
const { GoogleGenerativeAI } = require('@google/generative-ai');

function extractQueryEntities(userQuestion) {
  const vendorMatch =
    userQuestion.match(/vendor\s+([A-Za-z0-9\s]+?)(?=\s+in|\s+overcharge|\s+for|\s+contract|\?|$)/i) ||
    userQuestion.match(/([A-Za-z0-9\s]+?)(?=\s+overcharge|\s+billed|\s+in\s+Q|\?|$)/i);

  let vendorName = vendorMatch ? vendorMatch[1].replace(/\b(did|has|the)\b/gi, '').trim() : 'Acme Cloud Corp';
  if (!vendorName || vendorName.length < 2) {
    vendorName = 'Acme Cloud Corp';
  }

  const quarterMatch = userQuestion.match(/Q[1-4]/i);
  const quarter = quarterMatch ? quarterMatch[0].toUpperCase() : 'Q3';

  return { vendorName, quarter };
}

/**
 * Smart Audit Agent orchestrating:
 * - Step B (SQLite DB): Structured spend aggregation (executed first to enrich Hybrid RAG with billed item context)
 * - Step A (Pinecone Hybrid RAG): Dense + Sparse + Reranked contract clause retrieval
 * - Step C (LLM Cross-Check): Grounded comparison using retrieved contract clauses & SQLite spend records
 */
async function runSmartAuditAgent(userQuestion) {
  console.log(`[Smart Audit Agent] Initiating audit for prompt: "${userQuestion}"`);

  const { vendorName, quarter } = extractQueryEntities(userQuestion);

  // -------------------------------------------------------------
  // STEP B: SQLite Database Query (Billed Spend Logs)
  // -------------------------------------------------------------
  console.log(`[Step B] Executing parameterized SQLite query over spend_logs for '${vendorName}' in ${quarter}...`);

  const sqlQueryExecuted = `
    SELECT vendor_name, quarter, item_description,
           COUNT(*) as invoice_count,
           SUM(billed_units) as total_units,
           AVG(billed_rate) as actual_billed_rate,
           SUM(total_amount) as total_spent
    FROM spend_logs
    WHERE LOWER(vendor_name) LIKE '%${vendorName.toLowerCase().trim()}%'
      AND UPPER(quarter) = '${quarter}'
    GROUP BY vendor_name, quarter, item_description;
  `.trim();

  const sqlRows = await getVendorQuarterSummary(vendorName, quarter);
  if (!sqlRows || sqlRows.length === 0) {
    throw new Error(`No spend log records found in SQLite for vendor '${vendorName}' in ${quarter}.`);
  }

  const summaryRow = sqlRows[0];
  const totalBilledUnits = summaryRow.total_units || summaryRow.billed_units || 0;
  const avgBilledRate = parseFloat(summaryRow.avg_billed_rate || summaryRow.actual_billed_rate || summaryRow.billed_rate || 0);
  const totalSpent = parseFloat(summaryRow.total_spent || summaryRow.total_amount || (totalBilledUnits * avgBilledRate));
  const itemDescription = summaryRow.item_description || 'Service Fee';

  const stepBResult = {
    stepName: 'Step B: SQL DB Spend Log Query',
    description: `Executed parameterized SQL aggregation over SQLite spend_logs for ${vendorName} in ${quarter}.`,
    sqlQuery: sqlQueryExecuted,
    itemDescription,
    totalBilledUnits,
    actualBilledRate: `$${avgBilledRate.toFixed(2)} per unit`,
    numericBilledRate: avgBilledRate,
    totalBilledAmount: `$${totalSpent.toFixed(2)}`,
    sqlRecords: sqlRows
  };

  // -------------------------------------------------------------
  // STEP A: Pinecone Hybrid RAG Search (Dense + Sparse + Rerank)
  // -------------------------------------------------------------
  console.log(`[Step A] Querying Pinecone Hybrid RAG for '${vendorName}' (${itemDescription})...`);
  const vectorQuery = `Agreed unit rate, pricing schedule, and rate card for ${vendorName} ${itemDescription}. Question: ${userQuestion}`;
  const vectorResults = await queryVectorStore(vectorQuery, 4, vendorName);

  if (!vectorResults || vectorResults.length === 0) {
    throw new Error(`No matching contract clauses found in Pinecone for vendor '${vendorName}'.`);
  }

  const topChunk = vectorResults[0].text;
  const contractClauseMatch = topChunk;
  const rateMatch = topChunk.match(/\$(\d+(\.\d+)?)/);
  if (!rateMatch) {
    throw new Error(`Retrieved Pinecone contract clause for '${vendorName}' did not contain a parseable unit rate.`);
  }
  const numericAgreedRate = parseFloat(rateMatch[1]);
  const agreedRateText = `$${numericAgreedRate} per unit`;

  const stepAResult = {
    stepName: 'Step A: Pinecone Hybrid RAG Retrieval',
    description: `Executed Hybrid Search (dense + sparse + reranker) in Pinecone for '${vendorName}' (${itemDescription}).`,
    matchedClause: contractClauseMatch,
    agreedRate: agreedRateText,
    numericAgreedRate,
    vectorMatches: vectorResults.map(r => ({
      text: r.text.length > 200 ? r.text.substring(0, 200) + '...' : r.text,
      score: (Math.min(1, Math.max(0, r.score)) * 100).toFixed(1) + '%',
      filename: r.filename
    }))
  };

  // -------------------------------------------------------------
  // STEP C: LLM Cross-Check & Overcharge Math Synthesis
  // -------------------------------------------------------------
  console.log(`[Step C] LLM Cross-Check: Comparing Hybrid RAG rate ($${numericAgreedRate}) vs SQLite rate ($${avgBilledRate})...`);

  const overchargePerUnit = avgBilledRate - numericAgreedRate;
  const totalFinancialImpact = overchargePerUnit > 0 ? (overchargePerUnit * totalBilledUnits) : 0;
  const percentageMarkup = numericAgreedRate > 0 ? ((overchargePerUnit / numericAgreedRate) * 100) : 0;
  const isViolation = overchargePerUnit > 0;

  const retrievedClausesContext = vectorResults.length > 0
    ? vectorResults
        .map((r, idx) => `[Clause ${idx + 1} | Source: ${r.filename} | Score: ${(r.score * 100).toFixed(1)}%]\n${r.text}`)
        .join('\n\n')
    : contractClauseMatch;

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    throw new Error('GEMINI_API_KEY is not configured. Set a real GEMINI_API_KEY in .env.');
  }

  const genAI = new GoogleGenerativeAI(apiKey);
  const primaryModel = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  const candidateModels = [...new Set([primaryModel, 'gemini-3.6-flash', 'gemini-3.5-flash-lite'])];

  const prompt = `
You are a Senior Vendor Compliance & Financial Risk Auditor.
Use ONLY the retrieved contract clauses (Pinecone Hybrid RAG) and actual billed spend records (SQLite) below to answer the audit question.

### Retrieved Contract Clauses (Pinecone Hybrid RAG):
${retrievedClausesContext}

### Aggregated Spend Records (SQLite DB):
- Vendor Name: ${vendorName}
- Fiscal Period: ${quarter}
- Item Billed: ${itemDescription}
- Billed Volume: ${totalBilledUnits} units
- Actual Billed Rate: $${avgBilledRate.toFixed(2)} per unit
- Total Billed Amount: $${totalSpent.toFixed(2)}

### Computed Discrepancy:
- Parsed Contract Agreed Rate: $${numericAgreedRate.toFixed(2)} per unit
- Overcharge Per Unit: $${overchargePerUnit.toFixed(2)}
- Total Financial Overcharge: $${totalFinancialImpact.toFixed(2)} (${percentageMarkup.toFixed(1)}% markup)

Question Asked: "${userQuestion}"

Provide a concise, professional audit summary explaining:
1. Whether Vendor ${vendorName} violated the contract in ${quarter}, citing the specific contract clause(s) retrieved above.
2. The exact financial overcharge dollar amount and rate variance.
3. Recommended action for Procurement & Finance (e.g. issuing a clawback credit memo).
  `;

  let llmAnalysisText = '';
  let lastGeminiErr = null;
  for (const modelName of candidateModels) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const response = await model.generateContent(prompt);
      llmAnalysisText = response.response.text();
      if (llmAnalysisText) break;
    } catch (err) {
      lastGeminiErr = err;
      const msg = String(err.message || '');
      const isTransient = msg.includes('503') || msg.includes('429') || msg.toLowerCase().includes('high demand');
      if (!isTransient) throw err;
      console.warn(`Gemini model '${modelName}' temporarily unavailable (${msg.slice(0, 80)}), trying next active model...`);
    }
  }

  if (!llmAnalysisText) {
    throw lastGeminiErr || new Error('Gemini API did not return a response.');
  }

  const stepCResult = {
    stepName: 'Step C: LLM Cross-Check & Discrepancy Synthesis',
    description: 'Synthesized Pinecone Hybrid RAG contract clauses against SQLite spend aggregations.',
    vendorName,
    quarter,
    agreedRate: `$${numericAgreedRate.toFixed(2)}`,
    billedRate: `$${avgBilledRate.toFixed(2)}`,
    overchargePerUnit: `$${overchargePerUnit.toFixed(2)}`,
    percentageMarkup: `${percentageMarkup.toFixed(1)}%`,
    totalUnits: totalBilledUnits,
    financialImpact: totalFinancialImpact,
    isViolation,
    riskScore: isViolation ? (totalFinancialImpact > 5000 ? 'HIGH' : 'MEDIUM') : 'LOW',
    llmSummary: llmAnalysisText
  };

  // -------------------------------------------------------------
  // MongoDB Logging: Record summary report into compliance log
  // -------------------------------------------------------------
  const mongoLogEntry = await logAuditFinding({
    vendorName,
    quarter,
    question: userQuestion,
    agreedRate: `$${numericAgreedRate.toFixed(2)}`,
    billedRate: `$${avgBilledRate.toFixed(2)}`,
    overchargeAmount: totalFinancialImpact,
    totalUnits: totalBilledUnits,
    financialImpact: totalFinancialImpact,
    status: isViolation ? 'VIOLATION_DETECTED' : 'COMPLIANT',
    riskScore: isViolation ? (totalFinancialImpact > 5000 ? 'HIGH' : 'MEDIUM') : 'LOW',
    summaryText: `Vendor ${vendorName} billed $${avgBilledRate.toFixed(2)}/unit vs $${numericAgreedRate.toFixed(2)} contract rate in ${quarter}. Overcharge: $${totalFinancialImpact.toFixed(2)}.`,
    vectorMatches: [contractClauseMatch],
    sqlQueryExecuted
  });

  return {
    question: userQuestion,
    auditId: mongoLogEntry.auditId,
    timestamp: mongoLogEntry.timestamp,
    stepA: stepAResult,
    stepB: stepBResult,
    stepC: stepCResult,
    complianceLog: mongoLogEntry
  };
}

module.exports = {
  runSmartAuditAgent
};
