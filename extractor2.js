// Token/line based field extraction using configurable fuzzy keyword anchors.
console.log("extractor2.js loaded");

const ImprovedExtractor = (() => {
  let keywordsPromise;
  const fields = ["commodityName", "netQuantity", "mrp", "manufacturerPackerImporter", "manufacturePackingImportDate", "consumerCare", "countryOfOrigin"];
  const normalizeText = (text) => String(text || "").toLowerCase().replace(/[0o]/g, "o").replace(/[1l|]/g, "i").replace(/[^a-z0-9]+/g, " ").trim();

  function editDistance(a, b) {
    const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i += 1) {
      let diagonal = previous[0]; previous[0] = i;
      for (let j = 1; j <= b.length; j += 1) {
        const above = previous[j];
        previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
        diagonal = above;
      }
    }
    return previous[b.length];
  }

  function findAnchor(lines, keywords) {
    let best = null;
    lines.forEach((line, lineIndex) => {
      const tokens = normalizeText(line).split(/\s+/).filter(Boolean);
      keywords.forEach((keyword) => {
        const target = normalizeText(keyword).split(/\s+/).filter(Boolean);
        const maxErrors = target.length > 1 ? 1 : (target[0]?.length >= 6 ? 2 : 1);
        for (let start = 0; start <= tokens.length - target.length; start += 1) {
          const candidate = tokens.slice(start, start + target.length).join(" ");
          const distance = editDistance(candidate, target.join(" "));
          if (distance <= maxErrors && (!best || distance < best.distance)) {
            best = { lineIndex, start, tokenCount: target.length, distance, confidence: Math.round(100 * (1 - distance / Math.max(candidate.length, target.join(" ").length, 1))) };
          }
        }
      });
    });
    return best;
  }

  function tailAfterAnchor(line, anchor) {
    const tokens = String(line || "").trim().split(/\s+/);
    return tokens.slice(anchor.start + anchor.tokenCount).join(" ").replace(/^\s*[:=–—-]\s*/, "").trim();
  }

  function normalizeField(field, value) {
    const text = String(value || "").trim().replace(/^[\s:;,.=-]+|[\s|]+$/g, "");
    if (!text) return null;
    if (field === "netQuantity") {
      const match = text.match(/(\d+(?:[.,]\d+)?)\s*(kg|mg|ml|cl|g|l|n|pieces?)/i);
      if (!match) return null;
      const unit = match[2].toLowerCase();
      return `${match[1].replace(",", ".")} ${unit === "l" ? "L" : unit === "n" ? "N" : unit === "piece" || unit === "pieces" ? "pieces" : unit}`;
    }
    if (field === "mrp") {
      const match = text.match(/(?:₹|rs\.?\s*)?\s*(\d[\d,]*(?:\.\d{1,2})?)/i);
      return match ? match[1].replace(/,/g, "") : null;
    }
    if (field === "manufacturePackingImportDate") {
      const monthNames = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
      const named = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b[\s,./-]*(\d{2,4})/i);
      const numeric = text.match(/\b(0?[1-9]|1[0-2])[./-](\d{4})\b/);
      if (named) return `${monthNames[named[1].slice(0, 3).toLowerCase()]}/${named[2].length === 2 ? `20${named[2]}` : named[2]}`;
      if (numeric) return `${numeric[1].padStart(2, "0")}/${numeric[2]}`;
      return null;
    }
    if (field === "manufacturerPackerImporter") {
      const pin = text.match(/\b\d{6}\b/);
      return text.replace(/\b(?:manufactured|manufacturer|packed|packer|imported|importer)\s*(?:by)?\s*[:.-]?/i, "").trim() || null;
    }
    if (field === "consumerCare") {
      const email = text.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i);
      const phone = text.match(/(?:\+?91[\s-]?)?\d[\d\s()-]{7,}\d/);
      return email?.[0] || phone?.[0]?.trim() || text;
    }
    if (field === "countryOfOrigin") return text.replace(/^(?:country\s+of\s+origin|made\s+in|product\s+of|origin)\s*[:.-]?\s*/i, "").trim() || null;
    if (field === "commodityName") return text.replace(/^(?:commodity|common|product)(?:\s+name)?\s*[:.-]?\s*/i, "").trim() || null;
    return text;
  }

  async function loadKeywords() {
    if (!keywordsPromise) keywordsPromise = fetch("keywords.json").then((response) => {
      if (!response.ok) throw new Error(`Could not load keywords.json (${response.status}).`);
      return response.json();
    }).catch((error) => { keywordsPromise = null; throw error; });
    return keywordsPromise;
  }

  async function extractFieldsImproved(ocrResult) {
    const text = typeof ocrResult === "string" ? ocrResult : ocrResult?.rawText || "";
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const keywords = await loadKeywords();
    const result = Object.fromEntries(fields.map((field) => [field, { value: null, confidence: 0, sourceLine: null }]));
    fields.forEach((field) => {
      const anchor = findAnchor(lines, keywords[field] || []);
      if (!anchor) return;
      let sourceLine = lines[anchor.lineIndex];
      let candidate = tailAfterAnchor(sourceLine, anchor);
      if (!candidate) {
        for (let offset = 1; offset <= 2 && anchor.lineIndex + offset < lines.length; offset += 1) {
          candidate = lines[anchor.lineIndex + offset];
          if (candidate) { sourceLine = candidate; break; }
        }
      }
      const value = normalizeField(field, candidate);
      result[field] = { value, confidence: value ? anchor.confidence : 0, sourceLine: value ? sourceLine : lines[anchor.lineIndex] };
    });
    return result;
  }

  return { extractFieldsImproved, loadKeywords, fields };
})();
window.extractFieldsImproved = ImprovedExtractor.extractFieldsImproved;
