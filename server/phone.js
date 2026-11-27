/**
 * Phone number handling. Everything is stored as E.164; Indian numbers are the
 * default country when the caller only types 10 digits.
 */
const E164 = /^\+[1-9]\d{7,14}$/;

export function normalizePhone(raw, defaultCountryCode = '91') {
  if (raw === null || raw === undefined) return null;

  let value = String(raw).trim();
  if (!value) return null;

  // Drop everything that is not a digit or a leading plus.
  const hadPlus = value.startsWith('+') || value.startsWith('00');
  value = value.replace(/[^\d]/g, '');
  if (!value) return null;

  let e164;
  if (hadPlus) {
    e164 = `+${value}`;
  } else if (value.length === 10) {
    e164 = `+${defaultCountryCode}${value}`;
  } else if (value.length === 11 && value.startsWith('0')) {
    e164 = `+${defaultCountryCode}${value.slice(1)}`;
  } else if (value.length === 12 && value.startsWith(defaultCountryCode)) {
    e164 = `+${value}`;
  } else {
    e164 = `+${value}`;
  }

  return E164.test(e164) ? e164 : null;
}

export function displayPhone(value) {
  const phone = String(value || '');
  if (phone.startsWith('+91') && phone.length === 13) {
    return `+91 ${phone.slice(3, 8)} ${phone.slice(8)}`;
  }
  return phone;
}
