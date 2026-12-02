// Loads declarative checks and evaluates extracted label fields.
console.log("rules.js loaded");

const LabelRules = (() => {
  const DEFAULT_CONFIDENCE_THRESHOLD = 45;
  let configPromise;

  function loadRules() {
    if (!configPromise) {
      configPromise = fetch("rules.json")
        .then((response) => {
          if (!response.ok) throw new Error(`Could not load rules.json (${response.status}).`);
          return response.json();
        })
        .then((config) => {
          if (!Array.isArray(config.rules)) throw new Error("rules.json must contain a rules array.");
          return config;
        })
        .catch((error) => {
          configPromise = null;
          throw error;
        });
    }
    return configPromise;
  }

  async function evaluateFields(fields, confidence, threshold) {
    const config = await loadRules();
    const confidenceThreshold = Number.isFinite(threshold) ? threshold : (config.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD);
    const findings = config.rules.map((rule) => {
      const extracted = fields[rule.field];
      const value = extracted && typeof extracted === "object" ? extracted.value : extracted;
      const fieldStatus = extracted && typeof extracted === "object" ? extracted.status : null;
      const fieldConfidence = extracted && typeof extracted === "object" ? extracted.confidence : confidence;
      if (fieldStatus === "BLANK_FIELD") {
        return { id: rule.id, field: rule.field, value: null, required: rule.required, status: rule.required ? "MISSING" : "PASS", reason: "The declaration label is present, but its printed field is blank.", reference: rule.reference };
      }
      if (fieldStatus === "NOT_DETECTED" && Number.isFinite(fieldConfidence) && fieldConfidence < confidenceThreshold) {
        return { id: rule.id, field: rule.field, value: null, required: rule.required, status: "NEEDS REVIEW", reason: "OCR confidence is low; the declaration may be present but was not detected.", reference: rule.reference };
      }
      const present = value !== null && value !== undefined && String(value).trim() !== "";
      if (!present) {
        return { id: rule.id, field: rule.field, value: null, required: rule.required, status: rule.required ? "MISSING" : "PASS", reason: rule.required ? rule.errorMessage : "Optional declaration was not detected.", reference: rule.reference };
      }
      let valid = false;
      try {
        valid = new RegExp(rule.pattern, rule.flags || "i").test(String(value));
      } catch (error) {
        return { id: rule.id, field: rule.field, value, required: rule.required, status: "FAIL", reason: `Invalid validation pattern in rules.json: ${error.message}`, reference: rule.reference };
      }
      return {
        id: rule.id, field: rule.field, value, required: rule.required,
        status: valid ? "PASS" : "FAIL",
        reason: valid ? "Declaration detected and matches the configured format." : rule.errorMessage,
        reference: rule.reference
      };
    });
    const lowConfidence = Number.isFinite(confidence) && confidence < confidenceThreshold;
    const hasUncertainRequired = findings.some((finding) => finding.required && finding.status === "NEEDS REVIEW");
    const hasRequiredFailure = findings.some((finding) => finding.required && ["MISSING", "FAIL"].includes(finding.status));
    const verdict = hasUncertainRequired || (lowConfidence && !hasRequiredFailure) ? "NEEDS REVIEW" : hasRequiredFailure ? "NON-COMPLIANT" : "COMPLIANT";
    return { verdict, findings, confidenceThreshold, lowConfidence };
  }

  return { loadRules, evaluateFields };
})();
