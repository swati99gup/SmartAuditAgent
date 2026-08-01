const fs = require('fs');
const path = require('path');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const samplesDir = path.join(__dirname, '..', 'public', 'samples');
if (!fs.existsSync(samplesDir)) {
  fs.mkdirSync(samplesDir, { recursive: true });
}

async function createPdfContract(filename, title, vendorName, agreedRateText, clauseText) {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([600, 750]);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Header Banner
  page.drawRectangle({
    x: 0,
    y: 680,
    width: 600,
    height: 70,
    color: rgb(0.04, 0.1, 0.2)
  });

  page.drawText('MASTER SERVICES AGREEMENT & RATE SCHEDULE', {
    x: 40,
    y: 715,
    size: 16,
    font: fontBold,
    color: rgb(0, 0.95, 1)
  });

  page.drawText(`DOCUMENT REF: MSA-2026-${vendorName.toUpperCase().replace(/\s+/g, '-')}`, {
    x: 40,
    y: 695,
    size: 10,
    font,
    color: rgb(0.8, 0.8, 0.8)
  });

  // Body Content
  let y = 630;

  page.drawText(`1. PARTIES & SCOPE`, { x: 40, y, size: 14, font: fontBold, color: rgb(0.1, 0.1, 0.1) });
  y -= 25;
  page.drawText(`This binding agreement is entered between Global Enterprise Inc. and ${vendorName}.`, { x: 40, y, size: 11, font, color: rgb(0.2, 0.2, 0.2) });

  y -= 40;
  page.drawText(`2. PRICING & RATE CARD SCHEDULE (CLAUSE 4.2)`, { x: 40, y, size: 14, font: fontBold, color: rgb(0.1, 0.1, 0.1) });
  y -= 25;
  page.drawText(clauseText, { x: 40, y, size: 11, font, color: rgb(0.2, 0.2, 0.2) });

  y -= 40;
  page.drawRectangle({
    x: 40,
    y: y - 20,
    width: 520,
    height: 45,
    color: rgb(0.95, 0.98, 1),
    borderColor: rgb(0, 0.6, 0.9),
    borderWidth: 1
  });

  page.drawText(`OFFICIAL BINDING UNIT RATE: ${agreedRateText}`, {
    x: 55,
    y: y,
    size: 13,
    font: fontBold,
    color: rgb(0, 0.4, 0.8)
  });

  y -= 60;
  page.drawText(`3. AUDIT RIGHTS & COMPLIANCE (CLAUSE 6.1)`, { x: 40, y, size: 14, font: fontBold, color: rgb(0.1, 0.1, 0.1) });
  y -= 25;
  page.drawText(`Client reserves full rights to audit spend logs against agreed rate schedules. Any overcharge`, { x: 40, y, size: 11, font, color: rgb(0.2, 0.2, 0.2) });
  y -= 15;
  page.drawText(`shall be refunded with 100% credit adjustment memo within 15 business days.`, { x: 40, y, size: 11, font, color: rgb(0.2, 0.2, 0.2) });

  // Signatures
  y -= 80;
  page.drawLine({ start: { x: 40, y }, end: { x: 250, y }, thickness: 1, color: rgb(0.5, 0.5, 0.5) });
  page.drawLine({ start: { x: 320, y }, end: { x: 530, y }, thickness: 1, color: rgb(0.5, 0.5, 0.5) });
  y -= 15;
  page.drawText(`Global Enterprise Inc. (Client)`, { x: 40, y, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
  page.drawText(`${vendorName} (Vendor)`, { x: 320, y, size: 10, font, color: rgb(0.4, 0.4, 0.4) });

  const pdfBytes = await pdfDoc.save();
  const filePath = path.join(samplesDir, filename);
  fs.writeFileSync(filePath, pdfBytes);
  console.log(`Created PDF file: ${filePath}`);
}

function createCsvFile(filename, csvContent) {
  const filePath = path.join(samplesDir, filename);
  fs.writeFileSync(filePath, csvContent.trim(), 'utf8');
  console.log(`Created CSV file: ${filePath}`);
}

async function main() {
  // 1. Acme Cloud Corp PDF
  await createPdfContract(
    'Acme_Cloud_Corp_MSA_Q3.pdf',
    'Acme Cloud Corp Master Agreement',
    'Acme Cloud Corp',
    '$50.00 / unit hour',
    'Clause 4.2 Rate Schedule: Vendor agrees to supply enterprise Cloud Compute Node services at $50.00 per unit hour.'
  );

  // 2. Apex Logistics PDF
  await createPdfContract(
    'Apex_Logistics_Freight_Contract.pdf',
    'Apex Logistics Freight Contract',
    'Apex Logistics',
    '$120.00 / shipment unit',
    'Clause 3.1 Freight Schedule: Standard express container freight shipping shall be billed at $120.00 per shipment unit.'
  );

  // 3. CyberSec Corp PDF
  await createPdfContract(
    'CyberSec_Corp_Security_MSA.pdf',
    'CyberSec Corp Security MSA',
    'CyberSec Corp',
    '$100.00 / analyst hour',
    'Clause 2.1 SOC Terms: Security Operations Center (SOC) monitoring is fixed at $100.00 per analyst hour.'
  );

  // 4. Q3 Spend Logs CSV
  const csvSpend1 = `vendor_name,invoice_id,quarter,billing_date,item_description,billed_units,billed_rate,total_amount
Acme Cloud Corp,INV-8821,Q3,2026-07-05,Cloud Compute Node Hours,150,65.00,9750.00
Acme Cloud Corp,INV-8845,Q3,2026-08-12,Cloud Compute Node Hours,200,65.00,13000.00
Acme Cloud Corp,INV-8890,Q3,2026-09-20,Cloud Compute Node Hours,150,65.00,9750.00
Apex Logistics,INV-4011,Q3,2026-07-15,Freight Express Container Shipping,80,145.00,11600.00
Apex Logistics,INV-4099,Q3,2026-08-28,Freight Express Container Shipping,120,145.00,17400.00
Global Tech Solutions,INV-9901,Q3,2026-08-01,Database Managed Service,50,200.00,10000.00
`;
  createCsvFile('Q3_Vendor_Spend_Logs_2026.csv', csvSpend1);

  // 5. CyberSec Corp CSV
  const csvSpend2 = `vendor_name,invoice_id,quarter,billing_date,item_description,billed_units,billed_rate,total_amount
CyberSec Corp,INV-701,Q3,2026-07-10,SOC Analyst Monitoring,100,125.00,12500.00
CyberSec Corp,INV-744,Q3,2026-08-18,SOC Analyst Monitoring,150,125.00,18750.00
`;
  createCsvFile('CyberSec_Corp_Spend_Logs_Q3.csv', csvSpend2);

  console.log('All PDF contracts and CSV spend logs generated successfully!');
}

main().catch(err => console.error(err));
