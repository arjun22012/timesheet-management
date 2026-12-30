import {
  AsYouType,
  getCountryCallingCode,
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js";

import { COUNTRY_OPTIONS, type SelectOption } from "./localeOptions";

export const DEFAULT_PHONE_COUNTRY = "US";

export const PHONE_COUNTRY_OPTIONS: SelectOption[] = [
  ...COUNTRY_OPTIONS.filter((option) => option.value === DEFAULT_PHONE_COUNTRY),
  ...COUNTRY_OPTIONS.filter((option) => option.value !== DEFAULT_PHONE_COUNTRY),
].map((option) => ({
  value: option.value,
  label: `${option.label.replace(/ \([A-Z]{2}\)$/, "")} (+${callingCode(option.value)})`,
}));

function callingCode(country: string): string {
  try {
    return getCountryCallingCode(country as CountryCode);
  } catch {
    return "";
  }
}

export function phoneCountryLabel(country: string): string {
  return PHONE_COUNTRY_OPTIONS.find((option) => option.value === country)?.label ?? country;
}

export function phoneRule(country = DEFAULT_PHONE_COUNTRY): string {
  const example = country === "US" ? "(512) 555-0100" : "a valid national number";
  return `Choose a country and enter a ${phoneCountryLabel(country)} phone number, for example ${example}.`;
}

export function parseStoredPhone(value: string | null | undefined): {
  country: string;
  national: string;
  e164: string | null;
} {
  const raw = value?.trim() ?? "";
  if (!raw) {
    return { country: DEFAULT_PHONE_COUNTRY, national: "", e164: null };
  }
  const parsed = parsePhoneNumberFromString(raw, DEFAULT_PHONE_COUNTRY);
  if (parsed?.isValid()) {
    return {
      country: parsed.country ?? DEFAULT_PHONE_COUNTRY,
      national: parsed.formatNational(),
      e164: parsed.format("E.164"),
    };
  }
  if (raw.startsWith("+")) {
    const international = parsePhoneNumberFromString(raw);
    if (international?.country) {
      return {
        country: international.country,
        national: international.formatNational() || raw,
        e164: international.isValid() ? international.format("E.164") : null,
      };
    }
  }
  return { country: DEFAULT_PHONE_COUNTRY, national: raw, e164: null };
}

export function toE164(national: string, country: string): string | null {
  const raw = national.trim();
  if (!raw) return null;
  const parsed =
    parsePhoneNumberFromString(raw, country as CountryCode) ??
    (raw.startsWith("+") ? parsePhoneNumberFromString(raw) : undefined);
  if (!parsed?.isValid()) return null;
  if (parsed.country && parsed.country !== country && !raw.startsWith("+")) return null;
  return parsed.format("E.164");
}

export function formatNationalInput(national: string, country: string): string {
  const raw = national.trim();
  if (!raw) return "";
  if (raw.startsWith("+")) {
    const parsed = parsePhoneNumberFromString(raw);
    return parsed?.isValid() ? parsed.formatNational() : raw;
  }
  return new AsYouType(country as CountryCode).input(raw);
}

export function isBlankPhone(value: string | null | undefined): boolean {
  return !value?.trim();
}

export function isSavedPhone(value: string | null | undefined): boolean {
  const raw = value?.trim() ?? "";
  if (!raw) return false;
  const parsed = parsePhoneNumberFromString(raw, DEFAULT_PHONE_COUNTRY);
  return Boolean(parsed?.isValid());
}

export function phoneWarning(value: string, country: string, required: boolean): string | null {
  if (isBlankPhone(value)) {
    return required ? "Enter a phone number." : null;
  }
  if (toE164(value, country) || isSavedPhone(value)) return null;
  return phoneRule(country);
}
