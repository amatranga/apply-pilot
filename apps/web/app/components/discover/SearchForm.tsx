interface SearchFormProps {
  keywords: string;
  onKeywordsChange: (keywords: string) => void;
  hours: number;
  onHoursChange: (hours: number) => void;
  intervalMinutes: number;
  onIntervalMinutesChange: (interval: number) => void;
  onSearch: () => void;
  onRefresh: () => void;
  onAddJob: () => void;
  importDisabled?: boolean;
  message: string;
  disabled?: boolean;
}

export default function SearchForm({
  keywords,
  onKeywordsChange,
  hours,
  onHoursChange,
  intervalMinutes,
  onIntervalMinutesChange,
  onSearch,
  onRefresh,
  onAddJob,
  importDisabled,
  message,
  disabled,
}: SearchFormProps) {
  return (
    <>
      <div className="search-fields">
        <label>
          Keywords
          <input
            value={keywords}
            onChange={(e) => onKeywordsChange(e.target.value)}
          />
        </label>{' '}
        <label>
          Posted within
          <select
            value={hours}
            onChange={(e) => onHoursChange(Number(e.target.value))}
          >
            <option value={24}>24 hours</option>
            <option value={72}>3 days</option>
            <option value={168}>7 days</option>
          </select>
        </label>{' '}
        <label>
          Repeat
          <select
            value={intervalMinutes}
            onChange={(e) => onIntervalMinutesChange(Number(e.target.value))}
          >
            <option value={360}>Every 6 hours</option>
            <option value={720}>Every 12 hours</option>
            <option value={1440}>Daily</option>
            <option value={10080}>Weekly</option>
          </select>
        </label>{' '}
        <div className="actions search-actions">
          <button
            className="button-primary"
            disabled={disabled}
            onClick={onSearch}
          >
            Save and queue search
          </button>{' '}
          <button disabled={disabled} onClick={onRefresh}>
            Refresh jobs
          </button>
          <button disabled={importDisabled} onClick={onAddJob}>
            Add job
          </button>
        </div>
      </div>
      <p role="status">{message}</p>
    </>
  );
}
