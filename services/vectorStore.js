const pdfParse = require('pdf-parse');
const { Pinecone } = require('@pinecone-database/pinecone');
const { saveContractMeta, getContractMetas, clearContractMetas } = require('./sqlDatabase');

const DEFAULT_INDEX_NAME = process.env.PINECONE_INDEX || 'vendor-contracts';
const DEFAULT_NAMESPACE = process.env.PINECONE_NAMESPACE || 'contracts';
const DENSE_MODEL = process.env.PINECONE_DENSE_MODEL || 'multilingual-e5-large';
const SPARSE_MODEL = process.env.PINECONE_SPARSE_MODEL || 'pinecone-sparse-english-v0';
const RERANK_MODEL = process.env.PINECONE_RERANK_MODEL || 'bge-reranker-v2-m3';
const HYBRID_ALPHA = Math.min(1, Math.max(0, parseFloat(process.env.HYBRID_ALPHA || '0.7') || 0.7));
const HYBRID_CANDIDATES = Math.max(5, parseInt(process.env.HYBRID_CANDIDATES || '12', 10) || 12);

function sanitizeMetadata(meta = {}) {
  const clean = {};
  for (const [key, val] of Object.entries(meta)) {
    if (val === null || val === undefined) continue;
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      clean[key] = val;
    } else if (Array.isArray(val) && val.every(item => typeof item === 'string')) {
      clean[key] = val;
    } else {
      clean[key] = String(val);
    }
  }
  return clean;
}

class PineconeHybridVectorStore {
  constructor() {
    this.pc = null;
    this.index = null;
    this.indexName = DEFAULT_INDEX_NAME;
    this.namespace = DEFAULT_NAMESPACE;
    this.initialized = false;
  }

  async init() {
    const apiKey = process.env.PINECONE_API_KEY;
    this.indexName = process.env.PINECONE_INDEX || DEFAULT_INDEX_NAME;
    this.namespace = process.env.PINECONE_NAMESPACE || DEFAULT_NAMESPACE;

    if (!apiKey || apiKey === 'your_pinecone_api_key_here') {
      throw new Error('PINECONE_API_KEY is not configured. Set a real PINECONE_API_KEY and PINECONE_INDEX in .env.');
    }

    this.pc = new Pinecone({ apiKey });
    this.index = this.pc.index({ name: this.indexName, namespace: this.namespace });

    const description = await this.pc.indexes.describe(this.indexName);
    if (description.metric && description.metric !== 'dotproduct') {
      console.warn(
        `⚠️  Pinecone index '${this.indexName}' uses metric '${description.metric}'. ` +
        `Hybrid dense+sparse search requires metric 'dotproduct'.`
      );
    }
    console.log(`Pinecone Hybrid Vector Store connected (index: '${this.indexName}', namespace: '${this.namespace}').`);
    this.initialized = true;
    return true;
  }

  ensureReady() {
    if (!this.pc || !this.index) {
      const apiKey = process.env.PINECONE_API_KEY;
      if (!apiKey || apiKey === 'your_pinecone_api_key_here') {
        throw new Error('Pinecone is not configured. Please set PINECONE_API_KEY and PINECONE_INDEX in your .env file.');
      }
      this.indexName = process.env.PINECONE_INDEX || DEFAULT_INDEX_NAME;
      this.namespace = process.env.PINECONE_NAMESPACE || DEFAULT_NAMESPACE;
      this.pc = new Pinecone({ apiKey });
      this.index = this.pc.index({ name: this.indexName, namespace: this.namespace });
    }
  }

  chunkText(text) {
    // Split on double newlines or numbered clause headers while preserving meaningful clause blocks
    const rawBlocks = text
      .split(/\n\s*\n|(?=\n\s*\d+\.\d+\s+)/)
      .map(block => block.trim())
      .filter(block => block.length > 20);

    const blocks = rawBlocks.length > 0
      ? rawBlocks
      : text.split('\n').map(l => l.trim()).filter(l => l.length > 15);

    const maxChars = 1200;
    const chunks = [];

    for (const block of blocks) {
      if (block.length <= maxChars) {
        chunks.push(block);
      } else {
        // Sub-chunk long clauses with 150-char overlap so rate details near boundaries aren't lost
        let start = 0;
        while (start < block.length) {
          const end = Math.min(start + maxChars, block.length);
          chunks.push(block.slice(start, end).trim());
          if (end >= block.length) break;
          start = Math.max(0, end - 150);
        }
      }
    }

    return chunks;
  }

  async embedHybrid(texts, inputType = 'passage') {
    this.ensureReady();
    const batchSize = 96;
    const denseVectors = [];
    const sparseVectors = [];

    for (let i = 0; i < texts.length; i += batchSize) {
      const slice = texts.slice(i, i + batchSize);
      const [denseRes, sparseRes] = await Promise.all([
        this.pc.inference.embed({
          model: DENSE_MODEL,
          inputs: slice,
          parameters: { inputType, truncate: 'END' }
        }),
        this.pc.inference.embed({
          model: SPARSE_MODEL,
          inputs: slice,
          parameters: { inputType, truncate: 'END' }
        })
      ]);

      for (const item of denseRes.data) {
        denseVectors.push(item.values || []);
      }
      for (const item of sparseRes.data) {
        sparseVectors.push({
          indices: item.sparseIndices || [],
          values: item.sparseValues || []
        });
      }
    }

    return { denseVectors, sparseVectors };
  }

  scaleHybridQuery(denseVec, sparseVec, alpha = HYBRID_ALPHA) {
    const scaledDense = denseVec.map(v => v * alpha);
    const scaledSparse = {
      indices: sparseVec.indices,
      values: sparseVec.values.map(v => v * (1 - alpha))
    };
    return { scaledDense, scaledSparse };
  }

  async clear() {
    this.ensureReady();
    try {
      await this.index.deleteAll();
    } catch (err) {
      // Pinecone returns 404 when clearing an empty/non-existent namespace
      if (!String(err.message || '').includes('404') && err.status !== 404) {
        throw err;
      }
    }
    await clearContractMetas();
  }

  async addDocumentChunks(filename, text, metadata = {}) {
    this.ensureReady();
    const chunks = this.chunkText(text);
    if (chunks.length === 0) {
      throw new Error(`No extractable text chunks found in '${filename}'.`);
    }

    const contractId = metadata.contractId || `contract_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const vendorName = metadata.vendorName || 'Unknown Vendor';
    const ingestedAt = new Date().toISOString();

    // Enrich text passed to embedding models with vendor/file context, while storing clean text in metadata
    const contextualizedInputs = chunks.map(
      chunk => `[Vendor: ${vendorName} | File: ${filename}]\n${chunk}`
    );

    const { denseVectors, sparseVectors } = await this.embedHybrid(contextualizedInputs, 'passage');

    const records = chunks.map((cleanChunk, index) => {
      const recordMeta = sanitizeMetadata({
        ...metadata,
        contractId,
        filename,
        vendorName,
        vendorNameNormalized: vendorName.toLowerCase(),
        chunkIndex: index,
        ingestedAt,
        text: cleanChunk
      });

      const record = {
        id: `${contractId}_chunk_${index}`,
        values: denseVectors[index],
        metadata: recordMeta
      };

      if (sparseVectors[index] && sparseVectors[index].indices.length > 0) {
        record.sparseValues = sparseVectors[index];
      }

      return record;
    });

    const upsertBatchSize = 100;
    for (let i = 0; i < records.length; i += upsertBatchSize) {
      await this.index.upsert({ records: records.slice(i, i + upsertBatchSize) });
    }

    await saveContractMeta({
      contractId,
      filename,
      vendorName,
      totalChunks: chunks.length,
      uploadedAt: ingestedAt
    });

    console.log(`Ingested contract '${filename}' into Pinecone Hybrid DB (${chunks.length} chunks).`);
    return { contractId, chunkCount: chunks.length };
  }

  async search(query, topK = 5, vendorFilter = null) {
    this.ensureReady();
    const candidateK = Math.max(topK * 3, HYBRID_CANDIDATES);

    const { denseVectors, sparseVectors } = await this.embedHybrid([query], 'query');
    const { scaledDense, scaledSparse } = this.scaleHybridQuery(denseVectors[0], sparseVectors[0]);

    const queryOptions = {
      vector: scaledDense,
      topK: candidateK,
      includeMetadata: true
    };

    if (scaledSparse.indices.length > 0) {
      queryOptions.sparseVector = scaledSparse;
    }

    const queryResult = await this.index.query(queryOptions);
    let matches = queryResult.matches || [];

    // Flexible vendor filtering across metadata and chunk text (handles partial vendor names safely)
    if (vendorFilter) {
      const vLower = vendorFilter.toLowerCase().trim();
      const vendorMatched = matches.filter(m => {
        const meta = m.metadata || {};
        const text = String(meta.text || '').toLowerCase();
        const vName = String(meta.vendorName || '').toLowerCase();
        const fname = String(meta.filename || '').toLowerCase();
        return text.includes(vLower) || vName.includes(vLower) || fname.includes(vLower);
      });
      if (vendorMatched.length > 0) {
        matches = vendorMatched;
      }
    }

    if (matches.length === 0) {
      return [];
    }

    const docsForRerank = matches.map((m, idx) => ({
      id: m.id || String(idx),
      text: String((m.metadata && m.metadata.text) || '')
    }));

    const rerankResponse = await this.pc.inference.rerank({
      model: RERANK_MODEL,
      query,
      documents: docsForRerank,
      topN: Math.min(topK, docsForRerank.length),
      returnDocuments: true,
      parameters: { truncate: 'END' }
    });

    return (rerankResponse.data || []).map(item => {
      const original = matches[item.index] || {};
      const meta = original.metadata || {};
      return {
        text: String(meta.text || (item.document && item.document.text) || ''),
        score: typeof item.score === 'number' ? item.score : (original.score || 0),
        filename: String(meta.filename || 'unknown'),
        metadata: meta
      };
    });
  }
}

const vectorStore = new PineconeHybridVectorStore();

async function initVectorStore() {
  return await vectorStore.init();
}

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

async function queryVectorStore(query, topK = 5, vendorFilter = null) {
  return await vectorStore.search(query, topK, vendorFilter);
}

async function getContractMetadataList() {
  return await getContractMetas();
}

async function clearVectorStore() {
  await vectorStore.clear();
}

module.exports = {
  vectorStore,
  initVectorStore,
  ingestPdfBuffer,
  ingestRawText,
  queryVectorStore,
  getContractMetadataList,
  clearVectorStore
};
