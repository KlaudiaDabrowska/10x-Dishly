import { readFileSync, writeFileSync } from "node:fs";
import type { ReviewOutput } from "./review";

const criterionNames = {
  accessControl: "Kontrola dostępu i izolacja danych",
  contractCorrectness: "Poprawność zachowania i zgodność z kontraktem",
  testAdequacy: "Adekwatność testów do ryzyka",
  designSystem: "System UI i dostępność",
  migrationSafety: "Bezpieczeństwo migracji i wdrożenia",
  maintainability: "Architektura i łatwość utrzymania",
} satisfies Record<keyof ReviewOutput["criteria"], string>;

function markdownText(value: string) {
  return value
    .replace(/\s+/gu, " ")
    .slice(0, 1000)
    .replace(/[!-/:-@[-`{-~]/gu, (character) => `&#${character.charCodeAt(0)};`);
}

const [reviewPath, commentPath, head] = process.argv.slice(2);
const review = JSON.parse(readFileSync(reviewPath, "utf8")) as ReviewOutput & {
  model: string;
  costUsd: number | null;
};
const { model, costUsd, verdict, requiresHumanReview, criteria } = review;
const modelName = typeof model === "string" && /^[\w./:-]+$/.test(model) ? model : "nieznany";
const cost = Number.isFinite(costUsd) ? `${costUsd} USD` : "brak danych";
const hasBlocker = Object.values(criteria).some(({ blocking }) => blocking);
const result = verdict.toUpperCase();
const lines = [
  "## AI Code Review",
  "",
  `**Werdykt** \`${result}\` · **Model** \`${modelName}\` · **Koszt** ${cost}`,
  "",
  `**Potwierdzone blokery** ${hasBlocker ? "tak" : "brak"} · **Weryfikacja ręczna** ${requiresHumanReview ? "wymagana" : "niewymagana"}`,
  "",
  `Recenzja informacyjna dla commita \`${head.slice(0, 12)}\`.`,
  "",
];

for (const key of Object.keys(criterionNames) as (keyof typeof criterionNames)[]) {
  const { status, score, blocking, rationale } = criteria[key];
  const assessment = {
    assessed: `${score}/10`,
    not_applicable: "poza zakresem",
    insufficient_context: "brak kontekstu",
  }[status];
  lines.push(
    `- **${criterionNames[key]}** · ${assessment}${blocking ? " · **bloker**" : ""}`,
    `  ${markdownText(rationale)}`,
  );
}

writeFileSync(commentPath, lines.join("\n") + "\n");
process.stdout.write(
  `Review verdict=${result} model=${modelName} cost=${cost} requiresHumanReview=${requiresHumanReview}\n`,
);
