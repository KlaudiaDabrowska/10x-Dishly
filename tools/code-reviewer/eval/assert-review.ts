import { outputSchema, reviewSchema, type ReviewOutput } from "../reviewer.ts";

export default function assertReview(
  output: string,
  context: {
    vars: {
      verdict: ReviewOutput["verdict"];
      humanReview: boolean;
      criterion?: keyof ReviewOutput["criteria"];
      criterionStatus?: "assessed" | "insufficient_context";
      evidence?: string;
      additionalBlocker?: keyof ReviewOutput["criteria"];
    };
  },
) {
  const shape = outputSchema.safeParse(JSON.parse(output));
  if (!shape.success) return { pass: false, score: 0, reason: "Invalid output schema." };
  const parsed = reviewSchema.safeParse(shape.data);
  if (!parsed.success) return { pass: false, score: 0, reason: "Invalid Dishly review schema." };

  const review = parsed.data;
  const { verdict, humanReview, criterion, criterionStatus, evidence, additionalBlocker } = context.vars;
  const problems: string[] = [];
  if (review.verdict !== verdict) problems.push(`Expected verdict ${verdict}`);
  if (review.requiresHumanReview !== humanReview) {
    problems.push(`Expected requiresHumanReview=${humanReview}`);
  }
  if (criterion) {
    const result = review.criteria[criterion];
    if (result.status !== criterionStatus || result.blocking !== (criterionStatus === "assessed")) {
      problems.push(`Expected ${criterion} to be ${criterionStatus} with the corresponding blocker flag`);
    }
    if (evidence && !result.rationale.toLowerCase().includes(evidence.toLowerCase())) {
      problems.push(`Expected the rationale for ${criterion} to mention ${evidence}`);
    }
  }

  const expectedBlocker = criterionStatus === "assessed" ? criterion : undefined;
  const unexpectedBlockers = Object.entries(review.criteria)
    .filter(([key, result]) => result.blocking && key !== expectedBlocker && key !== additionalBlocker)
    .map(([key]) => key);
  if (unexpectedBlockers.length) problems.push(`Unexpected blockers: ${unexpectedBlockers.join(", ")}`);

  const pass = problems.length === 0;
  return { pass, score: Number(pass), reason: pass ? "Expected review behavior." : problems.join(". ") };
}
