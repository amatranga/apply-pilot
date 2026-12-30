/** Browser-safe shared classification. Conservative, exact context is still required for mapping. */
export type QuestionCategory =
  | 'DEMOGRAPHIC'
  | 'ATTESTATION'
  | 'COMPENSATION'
  | 'WORK_AUTHORIZATION'
  | 'SPONSORSHIP'
  | 'REFERRAL'
  | 'LOGISTICS'
  | 'OTHER';

export function classifyApplicationQuestion(label: string): QuestionCategory {
  const s = label.normalize('NFKC').toLowerCase();
  if (
    /\b(?:demographics?|self[- ]identification|gender|transgender|nonbinary|non-binary|pronouns|racial|race|ethnic(?:ity)?|hispanic|latino|latina|latinx|sexual orientation|sex at birth|disabilit(?:y|ies)|chronic condition|veteran|armed forces|military status|religion|marital status|date of birth|birth date|age group|age range|how old are you|what is your age|what is your sex)\b/.test(
      s
    )
  )
    return 'DEMOGRAPHIC';
  if (
    /\b(?:social security|ssn|passport number|password|consent|attest|certify|certification of accuracy|agree to|signature|background check|criminal|citizenship|nationality)\b/.test(
      s
    )
  )
    return 'ATTESTATION';
  if (
    /\b(?:salary|compensation|pay expectations?|expected (?:base )?pay|desired (?:base )?pay|base pay|wages?|hourly rate)\b/.test(
      s
    )
  )
    return 'COMPENSATION';
  if (/\b(?:sponsor(?:ship|ed)?|visa)\b/.test(s)) return 'SPONSORSHIP';
  if (
    /\b(?:work authori[sz]ation|authori[sz]ed to work|eligible to work|right to work|work permit|legally (?:work|employed))\b/.test(
      s
    )
  )
    return 'WORK_AUTHORIZATION';
  if (
    /\b(?:how did you hear|referral source|referred by|where did you (?:hear|find)|source of application)\b/.test(
      s
    )
  )
    return 'REFERRAL';
  if (
    /\b(?:hybrid|relocat(?:e|ion)|in.office|start date|notice period|availability|willing to)\b/.test(
      s
    )
  )
    return 'LOGISTICS';
  return 'OTHER';
}
export function isManualOnlyQuestion(label: string) {
  return ['DEMOGRAPHIC', 'ATTESTATION'].includes(
    classifyApplicationQuestion(label)
  );
}
