import {
  formatCompensation,
  type CompensationInput,
} from '@applypilot/discovery/compensation-display';

export default function CompensationSummary({
  job,
}: {
  job: CompensationInput;
}) {
  const pay = formatCompensation(job);
  return (
    <div className="compensation-summary">
      <p className="job-salary">{pay.text}</p>
      {pay.note && <p className="muted small compensation-note">{pay.note}</p>}
    </div>
  );
}
