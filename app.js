// Handles image selection and starts the sequential OCR pass.
console.log("app.js loaded");

const imageInput = document.getElementById("image-input");
const dropzone = document.getElementById("dropzone");
const browseButton = document.getElementById("browse-button");
const previewGrid = document.getElementById("preview-grid");
const previewHeading = document.getElementById("preview-heading");
const fileCount = document.getElementById("file-count");
const runButton = document.getElementById("run-button");
const runCaption = document.getElementById("run-caption");
const clearButton = document.getElementById("clear-button");
const uploadError = document.getElementById("upload-error");
const progressTrack = document.querySelector(".progress-track");
const progressFill = progressTrack.querySelector("span");
const resultsBody = document.getElementById("results-body");
const resultFooter = document.querySelector(".table-footer span:first-child");

let selectedFiles = [];
let isRunning = false;
let latestResults = [];

// Keep OCR controls local to the upload controls without changing the page markup.
const accuracyControls = document.createElement("div");
accuracyControls.style.cssText = "display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:12px;font:11px Arial,sans-serif;color:#516078";
accuracyControls.innerHTML = '<label>Accuracy <select id="ocr-accuracy"><option value="accurate" selected>Accurate</option><option value="fast">Fast</option></select></label><label><input id="ocr-debug" type="checkbox"> Debug</label><label><input id="ocr-hindi" type="checkbox"> Hindi (eng+hin)</label>';
document.querySelector(".run-row").before(accuracyControls);

function isSupportedImage(file) {
  return ["image/jpeg", "image/png"].includes(file.type) || /\.(jpe?g|png)$/i.test(file.name);
}

function addFiles(fileList) {
  const incoming = Array.from(fileList);
  const valid = incoming.filter(isSupportedImage);
  const rejected = incoming.length - valid.length;
  selectedFiles = selectedFiles.concat(valid);
  uploadError.hidden = rejected === 0;
  uploadError.textContent = rejected ? `${rejected} unsupported file${rejected === 1 ? " was" : "s were"} skipped. Choose JPG or PNG images.` : "";
  renderPreviews();
}

function renderPreviews() {
  previewGrid.replaceChildren();
  selectedFiles.forEach((file, index) => {
    const card = document.createElement("div");
    card.className = "preview-card";
    const image = document.createElement("img");
    image.src = URL.createObjectURL(file);
    image.alt = `Preview of ${file.name}`;
    image.onload = () => URL.revokeObjectURL(image.src);
    const name = document.createElement("span");
    name.className = "preview-card-name";
    name.textContent = file.name;
    const remove = document.createElement("button");
    remove.className = "preview-remove";
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${file.name}`);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      selectedFiles.splice(index, 1);
      renderPreviews();
    });
    card.append(image, name, remove);
    previewGrid.append(card);
  });

  fileCount.textContent = `${selectedFiles.length} ${selectedFiles.length === 1 ? "image" : "images"}`;
  previewHeading.hidden = selectedFiles.length === 0;
  runButton.disabled = selectedFiles.length === 0 || isRunning;
  runCaption.textContent = selectedFiles.length ? `${selectedFiles.length} image${selectedFiles.length === 1 ? "" : "s"} ready to process` : "Add images to get started";
}

function makeCell(content, className) {
  const cell = document.createElement("td");
  if (className) cell.className = className;
  cell.append(content);
  return cell;
}

function verdictClassFor(verdict) {
  if (verdict === "COMPLIANT") return "badge-compliant";
  if (verdict === "NON-COMPLIANT") return "badge-noncompliant";
  return "badge-review";
}

async function renderResults(results) {
  latestResults = await Promise.all(results.map(async (item) => {
    const fields = extractFields(item.rawText, item.wordConfidences, item.confidence);
    const improvedFields = await extractFieldsImproved(item);
    const improvedValues = Object.fromEntries(Object.entries(improvedFields).map(([key, entry]) => [key, entry.value]));
    const confidenceValues = Object.values(improvedFields).map((entry) => entry.confidence).filter((value) => value > 0);
    const improvedConfidence = confidenceValues.length ? confidenceValues.reduce((sum, value) => sum + value, 0) / confidenceValues.length : 0;
    const [regexEvaluation, improvedEvaluation] = await Promise.all([
      LabelRules.evaluateFields(fields, item.confidence),
      LabelRules.evaluateFields(improvedValues, improvedConfidence)
    ]);
    return { ...item, fields, improvedFields, verdict: regexEvaluation.verdict, findings: regexEvaluation.findings, regexVerdict: regexEvaluation.verdict, improvedVerdict: improvedEvaluation.verdict };
  }));
  resultsBody.replaceChildren();
  latestResults.forEach(({ file, rawText, confidence, error, fields, findings, variant, mode, wordConfidences, debugImages }) => {
    const row = document.createElement("tr");
    row.className = "result-row";

    const imageCell = document.createElement("div");
    imageCell.className = "image-cell";
    const name = document.createElement("span");
    const strong = document.createElement("strong");
    strong.textContent = file.name;
    const small = document.createElement("small");
    small.textContent = `${Math.round(file.size / 1024)} KB`;
    name.append(strong, small);
    imageCell.append(name);
    row.append(makeCell(imageCell));

    const ocrCell = document.createElement("div");
    ocrCell.className = "ocr-cell";
    const fieldList = document.createElement("div");
    fieldList.className = "extracted-fields";
    Object.entries({
      "Commodity": fields.commodityName,
      "Net quantity": fields.netQuantity,
      "MRP": fields.mrp,
      "Manufacturer / packer / importer": fields.manufacturerPackerImporter,
      "Mfg / packing / import date": fields.manufacturePackingImportDate,
      "Consumer care": fields.consumerCare,
      "Country of origin": fields.countryOfOrigin
    }).forEach(([label, value]) => {
      const line = document.createElement("span");
      const fieldLabel = document.createElement("b");
      fieldLabel.textContent = `${label}: `;
      const fieldResult = value && typeof value === "object" ? value : { value, status: value ? "FOUND" : "NOT_DETECTED" };
      line.append(fieldLabel, document.createTextNode(fieldResult.value || (fieldResult.status === "BLANK_FIELD" ? "Blank on label" : "Not detected")));
      fieldList.append(line);
    });
    const confidenceLine = document.createElement("span");
    confidenceLine.className = "ocr-confidence";
    confidenceLine.textContent = error ? "Unreadable image · 0% confidence" : `Confidence · ${confidence}%`;
    ocrCell.append(fieldList, confidenceLine);
    row.append(makeCell(ocrCell));

    const verdict = document.createElement("span");
    verdict.className = `badge ${verdictClassFor(latestResults.find((entry) => entry.file === file)?.verdict || "NEEDS REVIEW")}`;
    verdict.innerHTML = `<i></i> ${latestResults.find((entry) => entry.file === file)?.verdict || "NEEDS REVIEW"}`;
    row.append(makeCell(verdict));

    const detailsCell = document.createElement("td");
    const details = document.createElement("details");
    details.className = "finding-details";
    const summary = document.createElement("summary");
    summary.setAttribute("aria-label", "Show raw OCR text");
    const content = document.createElement("div");
    content.className = "finding-popover";
    const heading = document.createElement("strong");
    heading.textContent = "Raw OCR text";
    const winningPass = document.createElement("p");
    winningPass.textContent = `Best pass: ${variant || "unknown"} · ${mode || "auto"} · ${confidence ?? 0}% mean confidence`;
    const extractorColumns = document.createElement("div");
    extractorColumns.className = "extractor-columns";
    [
      { name: "Regex baseline", values: Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, { value, confidence: confidence ?? 0, sourceLine: "OCR text" }])) },
      { name: "Improved extractor", values: latestResults.find((entry) => entry.file === file)?.improvedFields || {} }
    ].forEach((extractor) => {
      const column = document.createElement("section");
      column.className = "extractor-result";
      const title = document.createElement("h4");
      title.textContent = extractor.name;
      column.append(title);
      Object.entries(extractor.values).forEach(([field, extracted]) => {
        const value = typeof extracted === "object" && extracted !== null ? extracted.value : extracted;
        const detail = typeof extracted === "object" && extracted !== null ? ` · ${extracted.confidence}% · ${extracted.sourceLine || "No source line"}` : "";
        const line = document.createElement("p");
        line.textContent = `${field}: ${value || "Not detected"}${detail}`;
        column.append(line);
      });
      extractorColumns.append(column);
    });
    const fullText = document.createElement("pre");
    fullText.className = "ocr-full-text";
    fullText.textContent = rawText || (error ? `Unreadable image: ${error}` : "No text detected.");
    const words = document.createElement("p");
    words.textContent = `Word confidences: ${(wordConfidences || []).map((word) => `${word.text} (${word.confidence}%)`).join(", ") || "none"}`;
    content.append(heading, extractorColumns, winningPass, words);
    const findingsList = document.createElement("ul");
    findings.forEach((finding) => {
      const item = document.createElement("li");
      item.textContent = `${finding.field}: ${finding.status} — ${finding.reason}`;
      findingsList.append(item);
    });
    content.append(findingsList);
    if (document.getElementById("ocr-debug").checked) {
      const debugHeading = document.createElement("strong");
      debugHeading.textContent = "Debug: preprocessed variants and raw OCR text";
      const previews = document.createElement("div");
      previews.style.cssText = "display:flex;gap:8px;overflow:auto;margin-top:8px";
      (debugImages || []).forEach((preview) => {
        const figure = document.createElement("figure");
        const image = document.createElement("img");
        image.src = preview.dataUrl;
        image.alt = `${preview.name} preprocessed image`;
        image.style.cssText = "max-width:150px;max-height:120px;object-fit:contain";
        const caption = document.createElement("figcaption");
        caption.textContent = preview.name;
        figure.append(image, caption); previews.append(figure);
      });
      content.append(debugHeading, previews, fullText);
    }
    details.append(summary, content);
    detailsCell.append(details);
    row.append(detailsCell);
    resultsBody.append(row);
  });
  resultFooter.textContent = `Showing ${latestResults.length} of ${latestResults.length} results`;
}

browseButton.addEventListener("click", () => imageInput.click());
dropzone.addEventListener("click", (event) => {
  if (event.target !== browseButton) imageInput.click();
});
dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    imageInput.click();
  }
});
imageInput.addEventListener("change", () => {
  addFiles(imageInput.files);
  imageInput.value = "";
});
clearButton.addEventListener("click", () => {
  selectedFiles = [];
  uploadError.hidden = true;
  renderPreviews();
});
[
  ["dragenter", "dragover"],
  ["dragleave", "drop"]
].forEach(([enterEvent, leaveEvent]) => {
  dropzone.addEventListener(enterEvent, (event) => {
    event.preventDefault();
    dropzone.classList.add("is-over");
  });
  dropzone.addEventListener(leaveEvent, (event) => {
    event.preventDefault();
    dropzone.classList.remove("is-over");
  });
});
dropzone.addEventListener("drop", (event) => addFiles(event.dataTransfer.files));

runButton.addEventListener("click", async () => {
  if (!selectedFiles.length || isRunning) return;
  isRunning = true;
  renderPreviews();
  uploadError.hidden = true;
  progressFill.style.width = "0%";
  progressTrack.setAttribute("aria-valuenow", "0");
  runCaption.textContent = "Preparing OCR…";
  try {
    const results = await LabelOCR.recognizeImages(selectedFiles, (progress) => {
      progressFill.style.width = `${progress.percent}%`;
      progressTrack.setAttribute("aria-valuenow", String(progress.percent));
      runCaption.textContent = `Reading ${progress.file.name} · ${progress.completed} of ${progress.total}`;
    }, {
      accuracy: document.getElementById("ocr-accuracy").value,
      debug: document.getElementById("ocr-debug").checked,
      hindi: document.getElementById("ocr-hindi").checked
    });
    await renderResults(results);
    document.getElementById("demo-badge").hidden = true;
    runCaption.textContent = "OCR complete · Review extracted text below";
  } catch (error) {
    uploadError.textContent = error.message || "OCR could not start. Please try again.";
    uploadError.hidden = false;
    runCaption.textContent = "OCR could not start";
  } finally {
    isRunning = false;
    renderPreviews();
  }
});

renderPreviews();

document.getElementById("download-csv").addEventListener("click", () => LabelReport.exportCSV(latestResults));
document.getElementById("download-json").addEventListener("click", () => LabelReport.exportJSON(latestResults));
document.getElementById("print-report").addEventListener("click", () => LabelReport.openPrintReport(latestResults));

document.getElementById("load-demo").addEventListener("click", async () => {
  try {
    const response = await fetch("demo_results.json");
    if (!response.ok) throw new Error(`Demo data could not be loaded (${response.status}).`);
    const demo = await response.json();
    const demoResults = demo.map((item) => ({
      file: { name: item.name, size: 0 }, rawText: item.rawText, confidence: item.confidence
    }));
    await renderResults(demoResults);
    document.getElementById("demo-badge").hidden = false;
  } catch (error) {
    uploadError.textContent = error.message || "Demo data could not be loaded.";
    uploadError.hidden = false;
  }
});

const regulationSelect = document.getElementById("regulation-select");
const regulationDetails = document.getElementById("regulation-details");
const regulationsError = document.getElementById("regulations-error");

function showRegulation(regulation, rules) {
  regulationDetails.replaceChildren();
  const heading = document.createElement("h3");
  heading.textContent = regulation.name;
  const authority = document.createElement("p");
  authority.className = "authority";
  authority.textContent = `Issued by: ${regulation.authority}`;
  const summary = document.createElement("p");
  summary.className = "regulation-summary";
  summary.textContent = regulation.summary;
  const status = document.createElement("span");
  status.className = "regulation-status";
  status.textContent = regulation.checkedByTool ? "Checked by this tool (listed checks only)" : "Reference only, not checked by this tool";
  regulationDetails.append(heading, authority, summary, status);

  const related = rules.filter((rule) => rule.regulation === regulation.id);
  if (related.length) {
    const table = document.createElement("table");
    table.className = "regulation-list";
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    ["Rule ID", "Field", "Requirement", "Rule reference"].forEach((label) => {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = label;
      headerRow.append(th);
    });
    thead.append(headerRow);
    const tbody = document.createElement("tbody");
    related.forEach((rule) => {
      const row = document.createElement("tr");
      [rule.id, rule.field, rule.required ? "Required" : "Optional", rule.reference || "Verify against official text"].forEach((value) => {
        const td = document.createElement("td");
        td.textContent = value;
        row.append(td);
      });
      tbody.append(row);
    });
    table.append(thead, tbody);
    regulationDetails.append(table);
  } else {
    const none = document.createElement("p");
    none.className = "regulation-summary";
    none.textContent = "No rules from this regulation are currently checked by the rule engine.";
    regulationDetails.append(none);
  }

  (regulation.officialLinks || []).forEach((officialLink) => {
    const source = document.createElement("a");
    source.className = "regulation-source";
    source.href = officialLink.url;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    source.setAttribute("aria-label", `${officialLink.label} (opens in a new tab)`);
    source.append(document.createTextNode("Official source ↗"));
    const label = document.createElement("span");
    label.className = "regulation-source-label";
    label.textContent = officialLink.label;
    source.append(label);
    regulationDetails.append(source);
  });
}

regulationSelect.addEventListener("change", async () => {
  const chosenId = regulationSelect.value;
  if (!chosenId) {
    regulationDetails.replaceChildren(Object.assign(document.createElement("p"), { textContent: "Select an entry to view its details." }));
    return;
  }
  try {
    const config = await LabelRules.loadRules();
    const regulation = (config.regulations || []).find((item) => item.id === chosenId);
    if (regulation) showRegulation(regulation, config.rules);
  } catch (error) {
    regulationsError.hidden = false;
    regulationsError.textContent = `Could not load regulation details: ${error.message}`;
  }
});

LabelRules.loadRules().then((config) => {
  (config.regulations || []).forEach((regulation) => {
    const option = document.createElement("option");
    option.value = regulation.id;
    option.textContent = regulation.name;
    regulationSelect.append(option);
  });
}).catch((error) => {
  regulationsError.hidden = false;
  regulationsError.textContent = `Could not load Rules & Regulations. ${error.message} Serve the folder over HTTP and confirm rules.json is present.`;
});

const groundTruthInput = document.getElementById("ground-truth-input");
const groundTruthStatus = document.getElementById("ground-truth-status");
const metricsOutput = document.getElementById("extractor-metrics-output");

function renderExtractorMetrics(metrics) {
  metricsOutput.replaceChildren();
  const table = document.createElement("table");
  table.className = "comparison-table";
  const head = document.createElement("thead");
  const header = document.createElement("tr");
  ["Metric", "Regex baseline", "Improved extractor"].forEach((label) => {
    const cell = document.createElement("th"); cell.textContent = label; header.append(cell);
  });
  head.append(header);
  const body = document.createElement("tbody");
  const rows = [
    ["Overall field accuracy", metrics["Regex baseline"].fieldAccuracy, metrics["Improved extractor"].fieldAccuracy],
    ["Rule-decision accuracy", metrics["Regex baseline"].ruleDecisionAccuracy, metrics["Improved extractor"].ruleDecisionAccuracy],
    ...ImprovedExtractor.fields.map((field) => [`${field} accuracy`, metrics["Regex baseline"].perField[field], metrics["Improved extractor"].perField[field]])
  ];
  rows.forEach(([label, baseline, improved]) => {
    const row = document.createElement("tr");
    [label, baseline === null ? "—" : `${baseline}%`, improved === null ? "—" : `${improved}%`].forEach((value) => {
      const cell = document.createElement("td"); cell.textContent = value; row.append(cell);
    });
    body.append(row);
  });
  table.append(head, body);
  metricsOutput.append(table);
}

groundTruthInput.addEventListener("change", async () => {
  const file = groundTruthInput.files?.[0];
  if (!file) return;
  try {
    const rows = LabelReport.parseCSV(await file.text());
    if (!rows.length || !Object.hasOwn(rows[0], "image_name") || !Object.hasOwn(rows[0], "true_verdict")) {
      throw new Error("CSV must include image_name and true_verdict columns plus ground-truth field columns.");
    }
    if (!latestResults.length) throw new Error("Run OCR on images before evaluating ground truth.");
    const metrics = LabelReport.compare(rows, latestResults, {
      "Regex baseline": (item) => ({ ...item.fields, verdict: item.regexVerdict }),
      "Improved extractor": (item) => ({ ...item.improvedFields, verdict: item.improvedVerdict })
    });
    renderExtractorMetrics(metrics);
    groundTruthStatus.textContent = `${file.name}: metrics calculated for ${rows.length} CSV row(s).`;
  } catch (error) {
    metricsOutput.replaceChildren();
    groundTruthStatus.textContent = `Could not evaluate CSV: ${error.message}`;
  }
});
