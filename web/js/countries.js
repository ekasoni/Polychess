const COUNTRY_CODES = `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(/\s+/);
const SPECIAL_NAMES = {
  CD: 'République démocratique du Congo',
  CG: 'République du Congo',
  CI: 'Côte d’Ivoire',
};
const displayNames = typeof Intl.DisplayNames === 'function'
  ? new Intl.DisplayNames(['fr'], { type: 'region' })
  : null;

function flagEmoji(code) {
  return [...code].map((letter) => String.fromCodePoint(127397 + letter.charCodeAt(0))).join('');
}

function countryName(code) {
  return SPECIAL_NAMES[code] ?? displayNames?.of(code) ?? code;
}

const PRIORITY = ['CD', 'CG'];
const entries = COUNTRY_CODES.map((code) => ({
  code,
  value: countryName(code),
  label: `${flagEmoji(code)} ${countryName(code)}`,
}));
const byCode = new Map(entries.map((entry) => [entry.code, entry]));
const ordered = [
  ...PRIORITY.map((code) => byCode.get(code)),
  ...entries.filter((entry) => !PRIORITY.includes(entry.code)).sort((a, b) => a.value.localeCompare(b.value, 'fr')),
].filter(Boolean);

/** Libellé lisible pour un code ISO alpha-2, avec solution de repli pour les anciens codes. */
export function countryLabel(code) {
  if (!code) return '';
  const normalized = String(code).toUpperCase();
  const entry = byCode.get(normalized);
  return entry ? entry.label : `🌐 ${normalized}`;
}

/** Options de select : les valeurs sauvegardées restent les codes ISO attendus par la base. */
export function countryOptions(current = '') {
  const normalized = String(current ?? '').toUpperCase();
  const options = [{ value: '', label: 'Choisir un pays…' }, ...ordered.map(({ code, label }) => ({ value: code, label }))];
  if (normalized && !byCode.has(normalized)) {
    options.splice(1, 0, { value: normalized, label: `${countryLabel(normalized)} — pays actuel` });
  }
  return options;
}

export const COUNTRY_COUNT = ordered.length;
