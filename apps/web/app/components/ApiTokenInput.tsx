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
    <label>
      API token{' '}
      <input
        type="password"
        value={token}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
