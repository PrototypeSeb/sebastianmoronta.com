// The chip that sits above a piece's title, on the /work grid and on the
// piece itself.
//
// WHY THIS IS A FUNCTION AND NOT A TERNARY IN TWO FILES. It was a ternary in
// two files - `kind === 'retrospective' ? 'Retrospective' : 'Case study'`,
// duplicated in CaseCard.astro and work/[slug].astro - and the moment a third
// case arrived it would have been duplicated again, in two places that are
// easy to change independently and hard to notice have drifted.
//
// THE THIRD CASE, added 2026-09-03 (Phase 4). CS-05 is the first
// `category: personal` piece. Until it shipped, `category` was read by nothing
// (the schema said so explicitly: "Field exists now so the filter has
// something to key on later"), so a disc golf course carried the same
// "Case study" chip as a $4.6M channel and sat on the grid with identical
// weight. PRD §5 is explicit that CS-05 is "character, not credential" - the
// chip is where that distinction costs nothing and does the most work.
//
// Category is checked before kind on purpose: a personal piece is a personal
// piece whether or not it is structured as a case study.
export function kindLabel(kind: string, category: string): string {
  if (category === 'personal') return 'Personal';
  if (kind === 'retrospective') return 'Retrospective';
  return 'Case study';
}
