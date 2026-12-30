import { useEffect, useRef, useState } from "react";

import {
  DEFAULT_PHONE_COUNTRY,
  PHONE_COUNTRY_OPTIONS,
  formatNationalInput,
  parseStoredPhone,
  phoneRule,
  toE164,
} from "./phone";

type PhoneInputProps = {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  testId?: string;
  disabled?: boolean;
  label: string;
};

export function PhoneInput({
  value,
  onChange,
  onBlur,
  testId,
  disabled,
  label,
}: PhoneInputProps) {
  const parsed = parseStoredPhone(value);
  const [country, setCountry] = useState(parsed.country || DEFAULT_PHONE_COUNTRY);
  const [national, setNational] = useState(parsed.national);
  const lastValue = useRef(value);

  useEffect(() => {
    if (value === lastValue.current) return;
    lastValue.current = value;
    const next = parseStoredPhone(value);
    if (next.e164) {
      setCountry(next.country || DEFAULT_PHONE_COUNTRY);
      setNational(next.national);
      return;
    }
    if (!value.trim()) {
      setNational("");
      return;
    }
    // Incomplete or historical values keep the country the user chose.
    setNational(next.national);
  }, [value]);

  const emit = (nextCountry: string, nextNational: string) => {
    const trimmed = nextNational.trim();
    const emitted = !trimmed ? "" : (toE164(trimmed, nextCountry) ?? trimmed);
    lastValue.current = emitted;
    onChange(emitted);
  };

  return (
    <div className="phone-input">
      <select
        aria-label={`${label} country`}
        value={country}
        disabled={disabled}
        onChange={(event) => {
          const nextCountry = event.target.value;
          setCountry(nextCountry);
          emit(nextCountry, national);
        }}
        onBlur={onBlur}
      >
        {PHONE_COUNTRY_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <input
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        aria-label={label}
        data-testid={testId}
        disabled={disabled}
        value={national}
        placeholder={country === "US" ? "(512) 555-0100" : phoneRule(country)}
        onChange={(event) => {
          const typed = event.target.value;
          const formatted = formatNationalInput(typed, country);
          setNational(formatted);
          emit(country, formatted);
        }}
        onBlur={onBlur}
      />
    </div>
  );
}
