// Synthetic fixture for the M5L3 pull request. Voting is allowed from age 18, inclusive.
export function canVote(age: number): boolean {
  return age > 18;
}
