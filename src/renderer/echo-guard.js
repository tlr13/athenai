/**
 * MicEchoGuard suppresses duplicate transcriptions when speaker (system loopback)
 * audio leaks into an open laptop microphone.
 */

function normalizeForEcho(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text) {
  const norm = normalizeForEcho(text);
  return norm ? norm.split(' ').filter((w) => w.length >= 2) : [];
}

export class MicEchoGuard {
  constructor({ windowMs = 5000, overlapThreshold = 0.62 } = {}) {
    this.windowMs = windowMs;
    this.overlapThreshold = overlapThreshold;
    this.recentSystem = []; // [{ norm, tokens, ts }]
  }

  prune(now) {
    const cutoff = now - this.windowMs;
    this.recentSystem = this.recentSystem.filter((item) => item.ts >= cutoff);
  }

  recordSystemUtterance(text, now = Date.now()) {
    const norm = normalizeForEcho(text);
    if (!norm) return;
    this.prune(now);
    this.recentSystem.push({
      norm,
      tokens: new Set(tokenize(norm)),
      ts: now,
    });
    if (this.recentSystem.length > 20) this.recentSystem.shift();
  }

  isMicEcho(micText, now = Date.now()) {
    this.prune(now);
    const micNorm = normalizeForEcho(micText);
    if (!micNorm || !this.recentSystem.length) {
      return { isEcho: false, score: 0 };
    }

    const micTokens = tokenize(micNorm);
    let bestScore = 0;
    let matchedText = '';

    for (const sys of this.recentSystem) {
      // Direct containment check (speaker leaked part of their sentence into mic)
      if (micNorm.length >= 6 && (sys.norm.includes(micNorm) || micNorm.includes(sys.norm))) {
        const lenRatio = Math.min(micNorm.length, sys.norm.length) / Math.max(micNorm.length, sys.norm.length);
        const containmentScore = Math.max(0.75, lenRatio);
        if (containmentScore > bestScore) {
          bestScore = containmentScore;
          matchedText = sys.norm;
        }
        continue;
      }

      if (micTokens.length === 0 || sys.tokens.size === 0) continue;
      let shared = 0;
      for (const tok of micTokens) {
        if (sys.tokens.has(tok)) shared++;
      }
      const overlap = shared / Math.min(micTokens.length, sys.tokens.size);
      const unionSize = new Set([...micTokens, ...sys.tokens]).size;
      const jaccard = unionSize > 0 ? shared / unionSize : 0;
      const score = Math.max(overlap * 0.85, jaccard);
      if (score > bestScore) {
        bestScore = score;
        matchedText = sys.norm;
      }
    }

    return {
      isEcho: bestScore >= this.overlapThreshold,
      score: Number(bestScore.toFixed(2)),
      matchedText,
    };
  }
}
