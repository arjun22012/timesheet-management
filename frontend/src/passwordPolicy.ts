/** R3: company / credential password rules (USA register-company pop-out). */

export const PASSWORD_HINT =
  "At least 8 characters, one uppercase letter, three numbers, and one special character.";

export function passwordPolicyErrors(password: string): string[] {
  const errors: string[] = [];
  if (password.length < 8) {
    errors.push("Password must be at least 8 characters.");
  }
  if (!/[A-Z]/.test(password)) {
    errors.push("Password must include at least one uppercase letter.");
  }
  if ((password.match(/\d/g) ?? []).length < 3) {
    errors.push("Password must include at least three numbers.");
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    errors.push("Password must include at least one special character.");
  }
  return errors;
}

export function formatEin(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 9);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

export function isValidEin(value: string): boolean {
  return /^\d{2}-\d{7}$/.test(formatEin(value));
}
