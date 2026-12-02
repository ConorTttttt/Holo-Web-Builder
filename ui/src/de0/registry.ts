import { contrast, foreground } from "./design";

const revision = "1edeab8d34078fe4d785c80889de447ed1c9fa86";

interface Rule {
  id: string;
  category: string;
  source: string;
  revision: string;
  applicability: string;
  exceptions: string;
  enforcement: "measurement" | "recommendation";
  explanation: string;
  evidence: string;
  correction: string;
  acceptance: string;
}

export const designRules = [
  {
    id: "PAL-03", category: "Colour",
    source: "https://app.notion.com/p/429b6c6d5c04817599fce8c0d971923a", revision,
    applicability: "Known opaque foreground and background colours.",
    exceptions: "Transparency and imagery require a rendered review.",
    enforcement: "measurement", explanation: "Compare the actual text and surface using the unrounded luminance ratio.",
    evidence: "The source audit evaluated 1,358 intended pairs.",
    correction: "Choose the higher-contrast black or white foreground.",
    acceptance: "Black on white measures 21:1 and #777 on white stays below 4.5:1.",
  },
  {
    id: "PAL-04", category: "Colour",
    source: "https://www.w3.org/TR/WCAG22/#contrast-minimum", revision: "WCAG 2.2",
    applicability: "Normal text or text independently confirmed to qualify as large.",
    exceptions: "Incidental text and logotypes are exempt. Uncertain composition requires review.",
    enforcement: "measurement", explanation: "Use 4.5:1 for normal text and 3:1 for qualifying large text.",
    evidence: "WCAG 2.2 criterion 1.4.3.", correction: "Adjust the text colour and check the rendered state.",
    acceptance: "The same ratio between 3 and 4.5 passes only when the text qualifies as large.",
  },
  {
    id: "TYPO-09", category: "Typography",
    source: "https://app.notion.com/p/429b6c6d5c04817d8c91c59646afc8f0", revision,
    applicability: "Long-form paragraphs.", exceptions: "Labels, short captions and script-specific preferences.",
    enforcement: "recommendation", explanation: "A narrower reading width can help readers track long lines.",
    evidence: "Typography research recommends checking actual paragraph length and script.",
    correction: "Preview a narrower container with the same copy.",
    acceptance: "The narrower option is reversible and leaves semantic HTML intact.",
  },
] as const satisfies readonly Rule[];

export function evaluateTextContrast(ink: string, fill: string, large = false) {
  const ratio = contrast(ink, fill);
  const minimum = large ? 3 : 4.5;
  if (ratio === undefined) return { status: "review" as const, minimum };
  if (ratio >= minimum) return { status: "pass" as const, ratio, minimum };
  return { status: "below" as const, ratio, minimum, suggestion: foreground(fill) };
}
