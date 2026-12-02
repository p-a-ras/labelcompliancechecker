// Prepares label images and recognizes them one at a time with Tesseract.js.
console.log("ocr.js loaded");

// OCR-friendly patterns allow whitespace and common letter/digit substitutions.
function extractFields(text, wordConfidences = [], imageConfidence = 0) {
  const source = String(text || "").replace(/[\u00a0\t]+/g, " ");
  const lines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const findLine = (pattern) => lines.find((line) => pattern.test(line)) || null;
  const confidenceFor = (line) => {
    const words = wordConfidences.filter((word) => line && line.toLowerCase().includes(String(word.text || "").toLowerCase()));
    return words.length ? Math.round(words.reduce((sum, word) => sum + word.confidence, 0) / words.length) : Math.round(imageConfidence || 0);
  };
  const field = (value, status, line) => ({ value: value || null, status, confidence: confidenceFor(line) });
  const found = (value, line) => field(value, value ? "FOUND" : "NOT_DETECTED", line);
  const blank = (line) => field(null, "BLANK_FIELD", line);
  const extract = (pattern, line) => {
    if (!line) return null;
    const match = line.match(pattern);
    return match ? match[1].trim().replace(/[|]+$/g, "").trim() || null : null;
  };
  const unit = "(?:kg|g|mg|ml|l|cl|n|pieces?)";

  const quantityLine = findLine(new RegExp(`\\b(?:net\\s*(?:qty|quantity)|quantity)\\b|\\b\\d[\\d.,]*\\s*${unit}\\b`, "i"));
  const quantity = extract(new RegExp(`(?:net\\s*(?:qty|quantity)\\s*[:.-]?\\s*)?(\\d+(?:[.,]\\d+)?\\s*${unit})\\b`, "i"), quantityLine);
  const mrpLine = findLine(/\b(?:m\s*\.?\s*r\s*\.?\s*p\.?|maximum\s*retail\s*price)\b/i);
  const mrp = extract(/(?:m\s*\.?\s*r\s*\.?\s*p\.?|maximum\s*retail\s*price)\s*[:.-]?\s*(?:(?:rs\.?|inr|\u20B9)\s*)?(\d{1,6}(?:\.\d{1,2})?)(?!\d)/i, mrpLine);

  // Edit these lists to tune conservative commodity-name detection.
  const commodityStopPhrases = [
    "good to know", "good to talk", "our commitment", "quality", "nutrition information",
    "ingredients", "storage", "consumer care", "customer care", "net weight", "net quantity",
    "may contain", "best before", "directions", "preparation", "serving suggestion",
    "manufactured by", "marketed by", "packed by", "imported by", "for sale in",
    "fssai", "licence", "license", "mrp", "maximum retail price", "keep in a cool",
    "store in", "talk to us", "contact", "customer support", "about us", "our promise"
  ];
  const commodityProductNouns = [
    "noodles", "noodle", "biscuits", "biscuit", "cookies", "tea", "oil", "milk", "salt",
    "soap", "shampoo", "rice", "flour", "atta", "sugar", "juice", "water", "coffee",
    "masala", "spices", "snack", "chips", "detergent", "toothpaste", "honey", "ghee",
    "butter", "cheese", "cereal", "oats", "sauce", "ketchup", "chocolate"
  ];
  const isReliableCommodity = (candidate) => {
    const normalized = String(candidate || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
    return normalized.length >= 3 && !commodityStopPhrases.some((phrase) => normalized.includes(phrase)) &&
      !/^(?:good\s+to\s+know|good\s+to\s+talk|our\s+commitment|quality|nutrition|ingredients|storage)\b/i.test(normalized);
  };
  const extractAnchorValue = (line, pattern) => {
    const value = extract(pattern, line);
    return isReliableCommodity(value) ? value : null;
  };
  const commodityAnchors = [
    /name\s+of\s+commodity\s*[:.-]?\s*(.+)/i,
    /product\s+name\s*[:.-]?\s*(.+)/i,
    /common\s+name\s*[:.-]?\s*(.+)/i,
    /description\s*:\s*(.+)/i
  ];
  let commodity = null;
  let commodityLine = null;
  for (const anchor of commodityAnchors) {
    for (const line of lines) {
      const candidate = extractAnchorValue(line, anchor);
      if (candidate) { commodity = candidate; commodityLine = line; break; }
    }
    if (commodity) break;
  }
  if (!commodity) {
    commodityLine = lines.find((line) => isReliableCommodity(line) && commodityProductNouns.some((noun) => new RegExp(`\\b${noun}\\b`, "i").test(line))) || null;
    if (commodityLine) commodity = commodityLine.replace(/^(?:brand\s*[:.-]?\s*)/i, "").trim();
  }
  // Logo adjacency is ambiguous in plain OCR text; only accept an adjacent line containing a known product noun.
  if (!commodity) {
    const brandLines = lines.map((line, index) => ({ line, index })).filter(({ line }) => /\b(?:maggi|nestle|nestlé|amul|tata|britannia|parle|fortune|surf|dove)\b/i.test(line));
    for (const brand of brandLines) {
      const adjacent = lines[brand.index + 1];
      if (adjacent && isReliableCommodity(adjacent) && commodityProductNouns.some((noun) => new RegExp(`\\b${noun}\\b`, "i").test(adjacent))) {
        commodity = adjacent;
        commodityLine = adjacent;
        break;
      }
    }
  }

  const manufacturerLine = findLine(/\b(?:mfg\.?\s*by|mfd\.?\s*by|manufactured\s*by|marketed\s*by|packed\s*by|imported\s*by)\b/i);
  let manufacturer = null;
  if (manufacturerLine) {
    const lineIndex = lines.indexOf(manufacturerLine);
    const parts = [manufacturerLine.replace(/^.*?\b(?:mfg\.?\s*by|mfd\.?\s*by|manufactured\s*by|marketed\s*by|packed\s*by|imported\s*by)\b\s*[:.-]?\s*/i, "").trim()].filter(Boolean);
    for (const line of lines.slice(lineIndex + 1)) {
      const licenceIndex = line.search(/\blic\.?\s*(?:no|number)|licen[cs]e\b/i);
      const addressPart = licenceIndex >= 0 ? line.slice(0, licenceIndex).trim() : line;
      if (addressPart) parts.push(addressPart);
      if (licenceIndex >= 0 || /\b\d{6}\b/.test(line)) break;
    }
    manufacturer = parts.join(" ").trim() || null;
  }
  const pinMatches = (manufacturer || "").match(/\b\d{6}\b/g) || [];

  const blankDateLine = findLine(/\b(?:mfd\.?\s*\/\s*mfg\.?\s*by|mfg\.?\s*by|mfd\.?\s*by)\s*[:.-]?\s*_+\s*$/i);
  const dateLine = findLine(/\b(?:mfd|mfg|packed|pkd|import(?:ed)?|month\s+of\s+manufacture)\b/i);
  const dateValue = extract(/((?:0[1-9]|[12]\d|3[01])\/(?:0[1-9]|1[0-2])\/\d{4}|(?:0[1-9]|1[0-2])[/-]\d{4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{2,4})/i, dateLine);
  const bestBeforeLine = findLine(/\bbest\s+before\b/i);
  const bestBefore = extract(/(best\s+before\s+.+)/i, bestBeforeLine);

  const careLine = findLine(/\b(?:consumer\s*care|customer\s*care|contact)\b/i);
  const allCare = lines.filter((line) => /\b(?:consumer\s*care|customer\s*care|contact|talk\s+to\s+us)\b|@/i.test(line));
  const careDetails = allCare.join(" ");
  const phoneMatch = careDetails.match(/\b(?:1800|1860)[\s-]?[0-9\s-]{6,12}\b|\b\d{10}\b/);
  const emailMatch = careDetails.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i);
  const addressMatch = careLine?.match(/(?:consumer\s*care|customer\s*care|contact)\s*[:.-]?\s*(.{12,})/i);
  const careValue = [phoneMatch?.[0]?.trim(), emailMatch?.[0], addressMatch?.[1]?.trim()].filter(Boolean).join("; ") || null;

  const originLine = findLine(/\b(?:country\s*of\s*origin|made\s+in|product\s+of)\b/i);
  const country = extract(/(?:country\s*of\s*origin|made\s+in|product\s+of)\s*[:.-]?\s*(.+)/i, originLine);
  const lotLine = findLine(/\blot\s*(?:no\.?|number)\b/i);
  const fssaiLine = findLine(/\bfssai\b/i);
  const allergenLine = findLine(/\bmay\s+contain\b/i);
  const vegLine = findLine(/\b100%\s*vegetarian\b|\bvegetarian\b/i);
  const food = /\bingredients\b|\bfssai\b|\bnutrition information\b/i.test(source);
  const values = {
    commodityName: commodity ? found(commodity, commodityLine) : found(null, null),
    netQuantity: quantity ? found(quantity, quantityLine) : found(null, quantityLine),
    mrp: mrp ? found(mrp, mrpLine) : mrpLine ? blank(mrpLine) : found(null, null),
    manufacturerPackerImporter: manufacturer ? found(manufacturer, manufacturerLine) : found(null, null),
    manufacturePackingImportDate: dateValue ? found(dateValue, dateLine) : blankDateLine ? blank(blankDateLine) : found(null, dateLine),
    bestBefore: bestBefore ? found(bestBefore, bestBeforeLine) : found(null, bestBeforeLine),
    batchNumber: lotLine ? (extract(/lot\s*(?:no\.?|number)\s*[:.-]?\s*(\S.*)/i, lotLine) && !/^_+\s*$/.test(extract(/lot\s*(?:no\.?|number)\s*[:.-]?\s*(\S.*)/i, lotLine)) ? found(extract(/lot\s*(?:no\.?|number)\s*[:.-]?\s*(\S.*)/i, lotLine), lotLine) : blank(lotLine)) : found(null, null),
    consumerCare: careValue ? found(careValue, careLine || allCare[0]) : found(null, careLine || null),
    countryOfOrigin: country ? found(country, originLine) : found(null, null),
    fssaiLicense: fssaiLine ? (extract(/fssai\s*lic\.?\s*no\.?\s*[:.-]?\s*(\d{14})/i, fssaiLine) ? found(extract(/fssai\s*lic\.?\s*no\.?\s*[:.-]?\s*(\d{14})/i, fssaiLine), fssaiLine) : blank(fssaiLine)) : found(null, null),
    vegMark: vegLine ? found("veg", vegLine) : found(null, null),
    allergenDeclaration: allergenLine ? found(allergenLine.replace(/^.*?may\s+contain\s*/i, ""), allergenLine) : found(null, null),
    applicability: found(food ? "YES" : null, findLine(/\bingredients\b|\bfssai\b/i))
  };
  return values;
}

const sampleOCRTexts = [
  "Commodity: Green Tea\nNet Qty: 100 g\nMRP Rs. 180/-\nManufactured by: Leaf Foods, Pune 411001\nMfg: Jan 2025\nConsumer Care: 9876543210 care@example.in\nCountry of Origin: India",
  "COMMON NAME: Tomato Ketchup\nNet Quantity 500 ml\nM.R.P. ₹ 99\nPacked by Sunrise Kitchens\nPIN: 560001\nPacked: 02/2025\nHelpline 1800 123 4567\nMade in India",
  "Product Name - Almond Oil\nNet Qty 1 L\nMRP 245 /-\nImported by: Nature Trade, Mumbai PIN 400001\nImported: Mar 2024\nCustomer Care contact@nature.in\nProduct of Spain",
  "Commodity Name: Salt\nNet Quantity: 1 kg\nM R P Rs 30\nMfd by Pure Foods, Jaipur 302001\nManufacturing: 11-2024\nConsumer Care 9123456789\nMade in India",
  "DAILY OATS\nNet Qty: 250 g\nMRP: ₹120/-\nPacker: Grain House, Delhi PIN 110001\nPacking: Dec 2023\nToll Free: 1800-555-1212\nCountry of Origin: India"
];

const maggiBackLabelSample = `GOOD TO TALK
NESTLE CONSUMER CARE
P.O. BAG NO 2, NEW DELHI 110001
WECARE@IN.NESTLE.COM
TALK TO US AT 1800 103 1947
See side panel for:
M.R.P. Rs. ____ (INCL. OF ALL TAXES):
Lot No.: ____
MFD./MFG. By: ____
(Refer letter after MFD. & see below)
In case of A,B,D,G&H MFG. By: Nestle India Limited,
A) Ludhiana - Ferozepur Road, Moga - 142 001 (Punjab). Lic. No. 10012063000064
B) Village Maidingram (North), Bicholim Taluka - 403 504, (Goa). Lic. No. 10012025000032
D) Plot No. 14, Sector 1, Integrated Industrial Estate, Pantnagar - 263 145 (Uttarakhand). Lic. No. 10012012000182
G) KIADB Industrial Area, Nanjangud, Mysore - 571 302, (Karnataka). Lic. No. 10012043000066
H) VPO Nanyal Kalan, Industrial Area Tahliwal, Tehsil Haroli, Una - 174501 (Himachal Pradesh). Lic. No. 10012062000021
Marketed By: NESTLE INDIA LIMITED, 100/101, World Trade Centre, Barakhamba Lane, New Delhi - 110 001
NET WEIGHT: 70g
INGREDIENTS: Noodles: Refined Wheat flour (Maida), Palm oil, Salt, Wheat gluten, Mineral (Calcium carbonate).
MAY CONTAIN MILK SOLIDS, MUSTARD AND SOYA.
BEST BEFORE NINE MONTHS FROM MANUFACTURE.
FSSAI Lic. No. 10012011000168
FOR SALE IN INDIA, NEPAL AND BHUTAN ONLY.
100% VEGETARIAN`;

function testMaggiBackLabel() {
  const fields = extractFields(maggiBackLabelSample, [], 90);
  return {
    fields,
    junkValuesProduced: ["5 58", "____", "1800 103 1947"].filter((value) =>
      [fields.mrp.value, fields.manufacturePackingImportDate.value, fields.batchNumber.value].includes(value)
    )
  };
}

function testExtractFields() {
  return sampleOCRTexts.map((sample, index) => ({ sample: index + 1, fields: extractFields(sample) }));
}
const commodityNameTestCases = [
  { input: "GOOD TO KNOW\nMAGGI 2-MINUTE NOODLES", expected: "MAGGI 2-MINUTE NOODLES" },
  { input: "GOOD TO TALK\nNESTLE CONSUMER CARE\nP.O. BAG NO 2, NEW DELHI", expected: null },
  { input: "Our commitment to quality\nNutrition Information per 100g", expected: null },
  { input: "Description: Tomato Ketchup\nIngredients: Tomato, sugar, salt", expected: "Tomato Ketchup" }
];
function testCommodityNameExtraction() {
  return commodityNameTestCases.map(({ input, expected }) => ({
    input,
    expected,
    actual: extractFields(input).commodityName.value,
    passed: extractFields(input).commodityName.value === expected
  }));
}
window.extractFields = extractFields;
window.sampleOCRTexts = sampleOCRTexts;
window.testExtractFields = testExtractFields;
window.commodityNameTestCases = commodityNameTestCases;
window.testCommodityNameExtraction = testCommodityNameExtraction;
window.maggiBackLabelSample = maggiBackLabelSample;
window.testMaggiBackLabel = testMaggiBackLabel;

const LabelOCR = (() => {
  const TARGET_DIMENSION = 2800;
  const MAXIMUM_DIMENSION = 3200;

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      const url = URL.createObjectURL(file);
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("The image could not be opened."));
      };
      image.src = url;
    });
  }

  async function loadCanvas(file) {
    const image = await loadImage(file);
    const longestSide = Math.max(image.naturalWidth, image.naturalHeight);
    const scale = Math.min(TARGET_DIMENSION / longestSide, MAXIMUM_DIMENSION / longestSide);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Canvas processing is unavailable.");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function makeVariant(source, kind) {
    const canvas = document.createElement("canvas");
    canvas.width = source.width; canvas.height = source.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(source, 0, 0);
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;
    const gray = new Uint8Array(data.length / 4);
    let min = 255, max = 0, sum = 0;
    for (let p = 0, i = 0; i < data.length; i += 4, p += 1) {
      const value = Math.round(.299 * data[i] + .587 * data[i + 1] + .114 * data[i + 2]);
      gray[p] = value; min = Math.min(min, value); max = Math.max(max, value); sum += value;
    }
    const histogram = new Uint32Array(256);
    gray.forEach((value) => { histogram[value] += 1; });
    let backgroundWeight = 0, backgroundSum = 0, totalSum = 0, threshold = 127, bestVariance = -1;
    histogram.forEach((count, value) => { totalSum += value * count; });
    for (let value = 0; value < 256; value += 1) {
      backgroundWeight += histogram[value];
      if (!backgroundWeight) continue;
      const foregroundWeight = gray.length - backgroundWeight;
      if (!foregroundWeight) break;
      backgroundSum += value * histogram[value];
      const meanBackground = backgroundSum / backgroundWeight;
      const meanForeground = (totalSum - backgroundSum) / foregroundWeight;
      const variance = backgroundWeight * foregroundWeight * (meanBackground - meanForeground) ** 2;
      if (variance > bestVariance) { bestVariance = variance; threshold = value; }
    }
    for (let p = 0, i = 0; i < data.length; i += 4, p += 1) {
      let value = gray[p];
      if (kind === "contrast") value = max === min ? value : (value - min) * 255 / (max - min);
      if (kind === "otsu" || kind === "inverted") value = gray[p] > threshold ? 255 : 0;
      if (kind === "inverted") value = 255 - value;
      if (kind === "sharpen") {
        const x = p % canvas.width, y = Math.floor(p / canvas.width);
        const left = gray[y * canvas.width + Math.max(0, x - 1)];
        const right = gray[y * canvas.width + Math.min(canvas.width - 1, x + 1)];
        const up = gray[Math.max(0, y - 1) * canvas.width + x];
        const down = gray[Math.min(canvas.height - 1, y + 1) * canvas.width + x];
        value = Math.max(0, Math.min(255, 5 * gray[p] - left - right - up - down));
      }
      data[i] = data[i + 1] = data[i + 2] = value;
    }
    context.putImageData(imageData, 0, 0);
    return canvas;
  }

  function confidenceOf(data) {
    const words = (data.words || []).map((word) => ({ text: word.text, confidence: Number(word.confidence) || 0 }));
    const mean = words.length ? words.reduce((sum, word) => sum + word.confidence, 0) / words.length : Number(data.confidence) || 0;
    return { confidence: Math.round(mean * 10) / 10, wordConfidences: words };
  }

  async function recognizeOne(worker, canvas, mode, variant) {
    await worker.setParameters({ tessedit_pageseg_mode: mode });
    const recognition = await worker.recognize(canvas);
    const modeName = ({ "3": "auto", "11": "sparse text", "6": "single block" })[mode] || mode;
    return { rawText: (recognition.data.text || "").trim(), ...confidenceOf(recognition.data), variant, mode: modeName };
  }

  async function recognizeImages(files, onProgress = () => {}, options = {}) {
    const results = [];
    const total = files.length;
    if (!total) return results;

    if (!window.Tesseract) throw new Error("Tesseract.js did not load. Check your internet connection and reload.");

    let worker;
    try {
      worker = await Tesseract.createWorker(options.hindi ? "eng+hin" : "eng", 1);
      for (let index = 0; index < total; index += 1) {
        const file = files[index];
        let result = { rawText: "", confidence: 0, wordConfidences: [], variant: "none", mode: "auto" };
        try {
          const source = await loadCanvas(file);
          const variants = [
            { name: "grayscale + contrast", canvas: makeVariant(source, "contrast") },
            { name: "grayscale + Otsu", canvas: makeVariant(source, "otsu") },
            { name: "inverted threshold", canvas: makeVariant(source, "inverted") },
            { name: "mild sharpen", canvas: makeVariant(source, "sharpen") }
          ];
          const accurate = options.accuracy !== "fast";
          let best = await recognizeOne(worker, variants[0].canvas, "3", variants[0].name);
          if (accurate && best.confidence < 60) {
            const modes = [{ mode: "11", label: "sparse text" }, { mode: "6", label: "single block" }];
            for (const variant of variants.slice(1)) {
              for (const pageMode of modes) {
                const attempt = await recognizeOne(worker, variant.canvas, pageMode.mode, variant.name);
                if (attempt.confidence > best.confidence) best = { ...attempt, mode: pageMode.label };
              }
            }
          }
          if (accurate && best.confidence < 60) {
            const tileResults = [];
            const overlap = .1;
            for (let y = 0; y < 2; y += 1) for (let x = 0; x < 2; x += 1) {
              const tile = document.createElement("canvas");
              tile.width = Math.ceil(source.width * (.5 + overlap));
              tile.height = Math.ceil(source.height * (.5 + overlap));
              const sx = Math.floor(x * source.width * .5), sy = Math.floor(y * source.height * .5);
              const sw = Math.min(tile.width, source.width - sx), sh = Math.min(tile.height, source.height - sy);
              tile.width = sw; tile.height = sh;
              tile.getContext("2d").drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
              tileResults.push(await recognizeOne(worker, tile, "11", "tile"));
            }
            const tileConfidence = tileResults.reduce((sum, item) => sum + item.confidence, 0) / tileResults.length;
            if (tileConfidence > best.confidence) best = {
              ...best, rawText: tileResults.map((item) => item.rawText).filter(Boolean).join("\n"),
              confidence: Math.round(tileConfidence * 10) / 10,
              wordConfidences: tileResults.flatMap((item) => item.wordConfidences), variant: "2x2 overlapping tiles", mode: "sparse text"
            };
          }
          result = { ...best, debugImages: options.debug ? variants.map(({ name, canvas }) => ({ name, dataUrl: canvas.toDataURL("image/jpeg", .75) })) : [] };
        } catch (error) {
          result.error = error.message || "This image could not be read.";
        }
        results.push({ file, ...result });
        onProgress({ completed: index + 1, total, percent: Math.round(((index + 1) / total) * 100), file });
        // Yield between labels so the page can paint progress and accept UI updates.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    } finally {
      if (worker) await worker.terminate();
    }
    return results;
  }

  return { recognizeImages };
})();
