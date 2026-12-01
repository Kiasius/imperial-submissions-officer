export type PlatformDetection = {
  key: "scholarone" | "editorial-manager" | "elsevier" | "sage" | "snapp" | "springer-nature" | "wiley" | "taylor-francis" | "mdpi" | "ojs" | "custom";
  name: string;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  reason: string;
};

type DetectionRule = {
  key: PlatformDetection["key"];
  name: string;
  hostPatterns: RegExp[];
  contentPatterns?: RegExp[];
};

const rules: DetectionRule[] = [
  {
    key: "elsevier",
    name: "Elsevier submission entry",
    hostPatterns: [/^ees\.elsevier\.com$/i, /(?:^|\.)submit\.elsevier\.com$/i],
    contentPatterns: [/elsevier/i, /evise/i],
  },
  {
    key: "editorial-manager",
    name: "Editorial Manager",
    hostPatterns: [/\.editorialmanager\.com$/i, /^editorialmanager\.com$/i],
    contentPatterns: [/editorial\s+manager/i, /aries\s+systems/i],
  },
  {
    key: "sage",
    name: "SAGE submission system",
    hostPatterns: [/\.sagepub\.com$/i, /submission\.sagepub\.com$/i],
    contentPatterns: [/sage\s+(journals?|publishing)/i],
  },
  {
    key: "scholarone",
    name: "ScholarOne Manuscripts",
    hostPatterns: [/\.manuscriptcentral\.com$/i, /^manuscriptcentral\.com$/i, /(?:^|\.)scholarone\./i],
    contentPatterns: [/scholarone/i, /manuscript\s+central/i],
  },
  {
    key: "snapp",
    name: "Springer Nature Snapp",
    hostPatterns: [
      /^submission\.springernature\.com$/i,
      /\.submission\.springernature\.com$/i,
      /^submission\.nature\.com$/i,
      /\.submission\.nature\.com$/i,
      /^editorial\.springernature\.com$/i,
    ],
    contentPatterns: [/\bsnapp\b/i, /springer\s+nature(?:'s)?\s+(?:article\s+processing|submission)\s+platform/i],
  },
  {
    key: "springer-nature",
    name: "Springer Nature submission system",
    hostPatterns: [/\.springernature\.com$/i, /\.nature\.com$/i, /snapp/i, /mts-nature/i],
    contentPatterns: [/springer\s+nature/i, /nature\s+portfolio/i],
  },
  {
    key: "wiley",
    name: "Wiley submission system",
    hostPatterns: [/\.wiley\.com$/i, /\.wiley\.org$/i],
    contentPatterns: [/wiley/i],
  },
  {
    key: "taylor-francis",
    name: "Taylor & Francis submission system",
    hostPatterns: [/\.tandfonline\.com$/i, /\.taylorandfrancis\.com$/i],
    contentPatterns: [/taylor\s*(?:&|and)\s*francis/i],
  },
  {
    key: "mdpi",
    name: "MDPI SuSy",
    hostPatterns: [/(?:^|\.)mdpi\.com$/i],
    contentPatterns: [/submitted manuscripts/i, /manuscript status/i, /\bsusy\b/i],
  },
  {
    key: "ojs",
    name: "Open Journal Systems",
    hostPatterns: [/\.openjournalsystems\.com$/i],
    contentPatterns: [/open\s+journal\s+systems/i, /pkp\/ojs/i, /name=["']generator["'][^>]+open\s+journal\s+systems/i],
  },
];

export function detectPlatform(url: URL, html = ""): PlatformDetection {
  const hostname = url.hostname.toLowerCase();
  const domainMatches = rules.filter((rule) => rule.hostPatterns.some((pattern) => pattern.test(hostname)));
  for (const rule of domainMatches) {
    if (rule.contentPatterns?.some((pattern) => pattern.test(html))) {
      return { key: rule.key, name: rule.name, confidence: "HIGH", reason: "Domain and page fingerprint matched." };
    }
  }
  const domainMatch = domainMatches[0];
  if (domainMatch) {
    return { key: domainMatch.key, name: domainMatch.name, confidence: "MEDIUM", reason: "Domain pattern matched." };
  }
  for (const rule of rules) {
    if (rule.contentPatterns?.some((pattern) => pattern.test(html))) {
      return { key: rule.key, name: rule.name, confidence: "MEDIUM", reason: "Public page fingerprint matched." };
    }
  }
  return { key: "custom", name: "Custom or unknown system", confidence: "LOW", reason: "No known platform fingerprint matched." };
}
