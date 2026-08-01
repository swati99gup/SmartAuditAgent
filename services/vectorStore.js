const pdfParse = require('pdf-parse');
const path = require('path');
const fs = require('fs');

// In-memory Vector Database representation with cosine similarity search & chunk metadata
class LocalVectorStore {
  constructor() {
    this.documents = [];
    this.contractsMeta = [];
  }

  clear() {
    this.documents = [];
    this.contractsMeta = [];
  }

  // Simple token frequency embedding generator for local semantic retrieval
  generateEmbedding(text) {
    const tokens = text.toLowerCase().replace(/[^\w\s$]/g, '').split(/\s+/).filter(Boolean);
    const freq = {};
    tokens.forEach(t => freq[t] = (freq[t] || 0) + 1);
    return freq;
  }

  cosineSimilarity(vecA, vecB) {
    let dot = 0;
    let normA = 0;
    let normB = 0;

    for (const key in vecA) {
      const valA = vecA[key];
      normA += valA * valA;
      if (vecB[key]) {
        dot += valA * vecB[key];
      }
    }
    for (const key in vecB) {
      normB += vecB[key] * vecB[key];
    }

    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  async addDocumentChunks(filename, text, metadata = {}) {
    // Extract sections & chunks (by clauses / paragraphs)
    const paragraphs = text.split(/\n\s*\n/).filter(p => p.trim().length > 20);
    
    // Fallback if small PDF or clean table lines
    const chunks = paragraphs.length > 0 ? paragraphs : text.split('\n').filter(l => l.trim().length > 15);

    const contractId = `contract_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const newDocs = [];

    chunks.forEach((chunk, index) => {
      const cleanChunk = chunk.trim();
      const doc = {
        id: `${contractId}_chunk_${index}`,
        contractId,
        filename,
        text: cleanChunk,
        vector: this.generateEmbedding(cleanChunk),
        metadata: {
          ...metadata,
          chunkIndex: index,
          filename,
          ingestedAt: new Date().toISOString()
        }
      };
      this.documents.push(doc);
      newDocs.push(doc);
    });

    this.contractsMeta.push({
      contractId,
      filename,
      vendorName: metadata.vendorName || 'Unknown Vendor',
      totalChunks: chunks.length,
      uploadedAt: new Date().toISOString(),
      rawText: text
    });

    console.log(`Ingested contract '${filename}' into Vector DB (${chunks.length} chunks).`);
    return { contractId, chunkCount: chunks.length };
  }

  search(query, topK = 5, vendorFilter = null) {
    const queryVec = this.generateEmbedding(query);
    const queryLower = query.toLowerCase();

    // Key terms boosting (e.g. rate, unit, price, $, q3, vendor name)
    const keyTerms = queryLower.split(/\s+/).filter(w => w.length > 2);

    const scored = this.documents
      .filter(doc => {
        if (!vendorFilter) return true;
        const vLower = vendorFilter.toLowerCase();
        return doc.text.toLowerCase().includes(vLower) || 
               (doc.metadata.vendorName && doc.metadata.vendorName.toLowerCase().includes(vLower)) ||
               (doc.filename && doc.filename.toLowerCase().includes(vLower));
      })
      .map(doc => {
        let similarity = this.cosineSimilarity(queryVec, doc.vector);

        // Keyword & Rate Card presence boosting
        let bonus = 0;
        const textLower = doc.text.toLowerCase();
        
        keyTerms.forEach(term => {
          if (textLower.includes(term)) bonus += 0.15;
        });

        // Extra boost if chunk contains price formats ($ or rate per unit)
        if (/\$\d+(\.\d+)?/.test(textLower) || textLower.includes('per unit') || textLower.includes('rate') || textLower.includes('fee')) {
          bonus += 0.25;
        }

        return {
          document: doc,
          score: similarity + bonus
        };
      });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK).map(item => ({
      text: item.document.text,
      score: item.score,
      filename: item.document.filename,
      metadata: item.document.metadata
    }));
  }
}

const vectorStore = new LocalVectorStore();

async function ingestPdfBuffer(buffer, filename, metadata = {}) {
  try {
    const parsed = await pdfParse(buffer);
    const pdfText = parsed.text;
    if (!pdfText || pdfText.trim().length === 0) {
      throw new Error('PDF file appears to be empty or contains scanned images without text.');
    }
    return await vectorStore.addDocumentChunks(filename, pdfText, metadata);
  } catch (err) {
    console.error('PDF parsing error:', err.message);
    throw err;
  }
}

async function ingestRawText(filename, text, metadata = {}) {
  return await vectorStore.addDocumentChunks(filename, text, metadata);
}

function queryVectorStore(query, topK = 5, vendorFilter = null) {
  return vectorStore.search(query, topK, vendorFilter);
}

function getContractMetadataList() {
  return vectorStore.contractsMeta;
}

function clearVectorStore() {
  vectorStore.clear();
}

module.exports = {
  vectorStore,
  ingestPdfBuffer,
  ingestRawText,
  queryVectorStore,
  getContractMetadataList,
  clearVectorStore
};
