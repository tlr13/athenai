/**
 * Sharper Auto-Answer Intent Detector (English + Bahasa Indonesia).
 * Distinguishes real questions, prompts, and client objections from
 * casual backchannels ("okay great", "siap lanjut", "thank you").
 */

const BACKCHANNEL_RX =
  /^(ok|okay|oke|oke baik|baik|siap|sip|iya|ya|betul|benar|yup|yeah|yep|sure|got it|makes sense|sounds good|thank you|thanks|terima kasih|makasih|alright|great|awesome|cool|nice|lanjut|silakan|halo|hello|hi|tes|testing|one two three)[.!,\s]*$/i;

const QUESTION_STARTERS_RX =
  /\b(what|how|why|when|where|which|who|whose|whom|can you|could you|would you|will you|do you|did you|have you|are you|is there|tell me|walk me through|describe|explain|compare|design|give me an example|what if|how would you|apa|apakah|bagaimana|gimana|kenapa|mengapa|berapa|kapan|siapa|dimana|di mana|bisa jelaskan|tolong jelaskan|ceritakan|menurut anda|menurut kamu|kira-kira|contohnya|solusinya|langkahnya)\b/i;

const OBJECTION_OR_PROBE_RX =
  /\b(too expensive|over budget|pricing|competitor|why should we|concern|risk|bottleneck|trade-?off|scale|latency|deadline|delayed|refund|broken|complaint|mahal|anggaran|budget|kompetitor|risiko|kendala|terlambat|masalahnya|komplain|kenapa lama)\b/i;

export function analyzeTriggerIntent(text, { lastTriggerAt = 0, now = Date.now(), cooldownMs = 4500 } = {}) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return { shouldTrigger: false, reason: 'empty', confidence: 0 };

  if (now - lastTriggerAt < cooldownMs) {
    return { shouldTrigger: false, reason: 'cooldown', confidence: 0 };
  }

  if (BACKCHANNEL_RX.test(cleaned)) {
    return { shouldTrigger: false, reason: 'backchannel', confidence: 0.05 };
  }

  const words = cleaned.split(' ').filter(Boolean);
  if (words.length < 3) {
    return { shouldTrigger: false, reason: 'too-short', confidence: 0.1 };
  }

  if (cleaned.includes('?')) {
    return { shouldTrigger: true, reason: 'explicit-question', confidence: 0.96 };
  }

  if (QUESTION_STARTERS_RX.test(cleaned) && words.length >= 4) {
    return { shouldTrigger: true, reason: 'question-phrase', confidence: 0.86 };
  }

  if (OBJECTION_OR_PROBE_RX.test(cleaned) && words.length >= 5) {
    return { shouldTrigger: true, reason: 'objection-or-probe', confidence: 0.8 };
  }

  return { shouldTrigger: false, reason: 'statement-only', confidence: 0.25 };
}
