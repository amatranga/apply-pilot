import type { ResumeSnapshot, TailoringPlan } from './resume-tailoring';
const singleLine = (value: string) => value.replace(/\s+/g, ' ').trim();

export function renderTailoredResume(
  snapshot: ResumeSnapshot,
  plan: TailoringPlan,
  acceptedRewriteIds: string[] = [],
  contactLine = ''
): string {
  const selections = new Map(plan.selections.map((s) => [s.factId, s]));
  const facts = new Map(snapshot.facts.map((f) => [f.id, f]));
  if (
    new Set(acceptedRewriteIds).size !== acceptedRewriteIds.length ||
    acceptedRewriteIds.some(
      (id) => !selections.get(id)?.rewrite || !facts.has(id)
    )
  ) {
    throw new Error('Selected rewrite is not available in this draft');
  }
  const accepted = new Set(acceptedRewriteIds);
  const selected = plan.selections.map((s) => {
    const f = facts.get(s.factId);
    if (!f) throw new Error('Saved plan references missing evidence');
    return {
      ...f,
      displayed: accepted.has(f.id) && s.rewrite ? s.rewrite : f.text,
    };
  });
  const header = [
    snapshot.candidate.name,
    snapshot.candidate.location,
    contactLine,
  ]
    .filter(Boolean)
    .map((v) => singleLine(v!));
  const sections: string[] = [header.join('\n')];
  const summary = selected.filter((f) => f.kind === 'summary');
  if (summary.length)
    sections.push(
      ['SUMMARY', ...summary.map((f) => singleLine(f.displayed))].join('\n')
    );
  const skills = selected.filter((f) => f.kind === 'skill');
  if (skills.length)
    sections.push(
      `SKILLS\n${skills.map((f) => singleLine(f.displayed)).join(' · ')}`
    );
  if (snapshot.roleIds.length) {
    const lines = ['EXPERIENCE'];
    for (const id of snapshot.roleIds) {
      const role = facts.get(id);
      if (!role || role.kind !== 'employment')
        throw new Error('Saved role missing');
      lines.push(
        singleLine(role.text),
        ...selected
          .filter((f) => f.parentId === id)
          .map((f) => `• ${singleLine(f.displayed)}`),
        ''
      );
    }
    sections.push(lines.join('\n').trimEnd());
  }
  const projects = selected.filter((f) => f.kind === 'project');
  if (projects.length)
    sections.push(
      [
        'PROJECTS',
        ...projects.flatMap((f) => [
          singleLine(f.label),
          `• ${singleLine(f.displayed)}`,
          ...f.evidence
            .filter((e) => e.field === 'URL')
            .map((e) => singleLine(e.value)),
        ]),
      ].join('\n')
    );
  for (const [kind, label] of [
    ['education', 'EDUCATION'],
    ['certification', 'CERTIFICATIONS'],
  ] as const) {
    const all = snapshot.facts.filter((f) => f.kind === kind);
    if (all.length)
      sections.push([label, ...all.map((f) => singleLine(f.text))].join('\n'));
  }
  return sections.filter(Boolean).join('\n\n') + '\n';
}
