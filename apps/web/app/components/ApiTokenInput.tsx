'use client';

type ApiTokenInputProps = {
  token: string;
  onChange: (token: string) => void;
  disabled?: boolean;
};

export default function ApiTokenInput({
  token,
  onChange,
  disabled = false,
}: ApiTokenInputProps) {
  return (
    <label className="token-field">
      API token{' '}
      <input
        type="password"
        autoComplete="off"
        placeholder="Enter your API token"
        value={token}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
