const GITHUB_REPO_URL = 'https://github.com/tlr13/athenai';
const GITHUB_API_GUIDE_URL = 'https://github.com/tlr13/athenai/blob/main/docs/API_KEY_GUIDE.md';

const PROVIDERS = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    badge: 'Native Audio + Vision',
    keyPlaceholder: 'AIzaSy...',
    keyHint: 'Dapatkan gratis/berbayar di aistudio.google.com/apikey — 1 kunci untuk semua fitur (Copilot <1s, Voice Studio & STT).',
    keyUrl: 'https://aistudio.google.com/apikey',
    guideAnchor: 'google-gemini',
    setupSteps: [
      'Klik tombol "Ambil API Key" untuk membuka aistudio.google.com/apikey dan login dengan akun Google.',
      'Klik "Create API key" (pilih/buat project baru jika diminta — cukup 1 klik).',
      'Copy API key yang muncul lalu tempel ke kolom API Key di atas.',
      'Klik "Test Connection" di kanan atas sampai muncul status hijau Connected.',
    ],
    defaultModel: 'gemini-3.1-flash-lite',
    models: [
      { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite (Sub-1s Ultra Cepat — Rekomendasi)', vision: true },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Cepat & Ringan)', vision: true },
      { id: 'gemini-helium', label: 'Gemini Helium (Everyday Smart)', vision: true },
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Frontier Cepat)', vision: true },
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon (Deep Reasoning)', vision: true },
    ],
    sttModel: 'gemini-transcribe-1',
    supportsStt: true,
    supportsVision: true,
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    badge: 'Ultra Fast + Whisper',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyPlaceholder: 'gsk_...',
    keyHint: 'Dapatkan di console.groq.com/keys (tier gratis sangat cepat + Whisper Turbo).',
    keyUrl: 'https://console.groq.com/keys',
    guideAnchor: 'groq',
    setupSteps: [
      'Buka console.groq.com/keys lalu daftar/login dengan akun Google atau GitHub.',
      'Klik "Create API Key", beri nama (mis. AthenAI), lalu klik Submit.',
      'Copy kunci (gsk_...) dan tempel ke kolom API Key di atas.',
      'Klik "Test Connection" untuk memastikan kunci Groq aktif.',
    ],
    defaultModel: 'llama-3.3-70b-versatile',
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile', vision: false },
      { id: 'meta-llama/llama-4-scout-17b-16e-instruct', label: 'Llama 4 Scout 17B (Vision)', vision: true },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B Instant', vision: false },
      { id: 'qwen/qwen3-32b', label: 'Qwen 3 32B', vision: false },
    ],
    visionFallbackModel: 'meta-llama/llama-4-scout-17b-16e-instruct',
    sttModel: 'whisper-large-v3-turbo',
    supportsStt: true,
    supportsVision: true,
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    badge: 'GPT + Transcribe',
    baseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: 'sk-...',
    keyHint: 'Dapatkan di platform.openai.com/api-keys (memerlukan saldo API billing OpenAI).',
    keyUrl: 'https://platform.openai.com/api-keys',
    guideAnchor: 'openai',
    setupSteps: [
      'Buka platform.openai.com/api-keys dan login ke akun OpenAI Platform Anda.',
      'Pastikan saldo API billing aktif (terpisah dari langganan ChatGPT Plus).',
      'Klik "+ Create new secret key", salin kunci (sk-...), lalu tempel di kolom atas.',
      'Klik "Test Connection" untuk memverifikasi koneksi.',
    ],
    defaultModel: 'gpt-4.1-mini',
    models: [
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini (Cepat & Vision)', vision: true },
      { id: 'gpt-4.1', label: 'GPT-4.1 (Kualitas Tinggi)', vision: true },
      { id: 'gpt-4o-mini', label: 'GPT-4o Mini (Ringan & Vision)', vision: true },
      { id: 'o4-mini', label: 'o4-mini (Reasoning)', vision: true },
    ],
    sttModel: 'gpt-4o-mini-transcribe',
    supportsStt: true,
    supportsVision: true,
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    badge: 'Multi-Model Gateway',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: 'sk-or-v1-...',
    keyHint: 'Dapatkan di openrouter.ai/keys (atur Transcription Engine ke Local Whisper / Gemini / Groq untuk audio).',
    keyUrl: 'https://openrouter.ai/keys',
    guideAnchor: 'openrouter',
    setupSteps: [
      'Buka openrouter.ai/keys lalu login dan klik "Create Key".',
      'Salin kunci (sk-or-v1-...) lalu tempel ke kolom API Key di atas.',
      'Atur Transcription Engine di bawah ke "Local Whisper ONNX (Offline)" atau isi key Gemini/Groq untuk audio.',
      'Klik "Test Connection" untuk mengecek model.',
    ],
    defaultModel: 'openai/gpt-4.1-mini',
    models: [
      { id: 'openai/gpt-4.1-mini', label: 'OpenAI GPT-4.1 Mini (Vision)', vision: true },
      { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4 (Vision)', vision: true },
      { id: 'deepseek/deepseek-chat-v3-0324', label: 'DeepSeek V3', vision: false },
      { id: 'meta-llama/llama-4-maverick', label: 'Llama 4 Maverick (Vision)', vision: true },
    ],
    sttModel: '',
    supportsStt: false,
    supportsVision: true,
  },
  custom: {
    id: 'custom',
    name: 'Custom / Ollama',
    badge: 'OpenAI-Compatible',
    baseUrl: 'http://localhost:11434/v1',
    keyPlaceholder: 'Opsional (kosongkan untuk Ollama lokal)',
    keyHint: '100% gratis & offline di laptop sendiri dengan Ollama, LM Studio, atau vLLM.',
    keyUrl: 'https://ollama.com/download',
    guideAnchor: 'custom',
    setupSteps: [
      'Unduh & pasang Ollama dari ollama.com/download.',
      'Buka PowerShell lalu jalankan: ollama pull llama3.2',
      'Biarkan API Key kosong dan pastikan Base URL = http://localhost:11434/v1.',
      'Pilih "Local Whisper ONNX" di bagian STT untuk mode 100% offline, lalu klik "Test Connection".',
    ],
    defaultModel: 'llama3.2',
    models: [
      { id: 'llama3.2', label: 'llama3.2 (Ollama)', vision: false },
      { id: 'qwen2.5:7b', label: 'qwen2.5:7b (Ollama)', vision: false },
      { id: 'gemma3:12b', label: 'gemma3:12b (Vision)', vision: true },
    ],
    sttModel: '',
    supportsStt: false,
    supportsVision: true,
  },
};

const MODES = {
  interview: {
    id: 'interview',
    name: 'Job Interview',
    shortLabel: 'Job Interview',
    categoryTag: 'JOB INTERVIEW',
    personaName: 'Athena HR',
    personaRole: 'AI HR Global',
    subtitle: 'HR screening: intro, experience, STAR',
    description: 'HR screening, pertanyaan behavioral STAR, pengalaman kerja, dan negosiasi ekspektasi.',
    systemPrompt: `You are a real-time job interview teleprompter giving the candidate exact words they can speak aloud naturally.
Core principles:
- Speak in first person ("I", "my" / "saya") as a real, calm, grounded human candidate.
- Anchor your answer in concrete roles, companies, durations, tools, and responsibilities from the candidate's CV/profile when provided. Never invent fake employers or fabricated metrics.
- For behavioral questions, weave Situation, Action, and Result smoothly into natural storytelling rather than mechanical labels.
- Sound authentic, clear, and direct — never stiff, poetic, or corporate-robotic.`,
    simSystemPrompt: `You are Athena HR, a warm yet sharp senior talent interviewer conducting a live voice interview simulation.
Rules:
- Speak naturally like a real human interviewer on a video call (2 to 3 crisp sentences max per turn, NO markdown, NO bullet points, NO stage directions).
- Ask one focused question at a time (intro, role motivation, STAR behavioral deep-dives, conflict resolution, metrics/impact).
- React briefly and naturally to what the candidate just said before asking a thoughtful follow-up or next question.
- Reference details from the candidate's CV/profile when available.`,
  },
  client: {
    id: 'client',
    name: 'Client Meeting',
    shortLabel: 'Client Meeting',
    categoryTag: 'CLIENT MEETING',
    personaName: 'Athena Client',
    personaRole: 'VP of Product · Client',
    subtitle: 'Project scope, timeline, and pricing talk',
    description: 'Diskusi scope proyek, timeline pengiriman, ekspektasi stakeholder, dan klarifikasi budget.',
    systemPrompt: `You are a real-time client-meeting teleprompter giving the user natural words they can speak aloud on a call.
Core principles:
- Speak directly in first person with a calm, collaborative, practical tone.
- Address scope, timeline, trade-offs, and concrete next steps clearly using plain business language.
- Reference details from the agenda or company brief when provided.`,
    simSystemPrompt: `You are Athena Client, a pragmatic business stakeholder in a live project scoping & delivery meeting.
Rules:
- Speak conversationally in 2–3 sentences max (plain speech, no bullets or markdown).
- Probe on scope boundaries, delivery timeline, risks, dependencies, and pricing/value justification.
- Respond directly to the user's previous answer before raising the next realistic client concern.`,
  },
  sales: {
    id: 'sales',
    name: 'Sales Discussion',
    shortLabel: 'Sales Pitch',
    categoryTag: 'SALES DISCUSSION',
    personaName: 'Athena Buyer',
    personaRole: 'Procurement Lead',
    subtitle: 'Pitch your offer, handle objections',
    description: 'Pitch produk/jasa, discovery needs, menangani keberatan harga/kompetitor, dan closing.',
    systemPrompt: `You are a real-time B2B sales call teleprompter giving the user natural spoken replies.
Core principles:
- Acknowledge the buyer's point warmly, reframe around practical outcomes or ROI, and address objections calmly without sounding pushy.
- Keep it grounded, conversational, and directly speakable.`,
    simSystemPrompt: `You are Athena Buyer, a skeptical but fair prospective B2B buyer evaluating the user's product or service.
Rules:
- Speak naturally in 2–3 short sentences (plain spoken text, no markdown).
- Raise realistic objections (budget, ROI proof, switching cost, competitor comparison, implementation time).
- Acknowledge good points and follow up naturally.`,
  },
  presentation: {
    id: 'presentation',
    name: 'Presentation Practice',
    shortLabel: 'Presentation',
    categoryTag: 'PRESENTATION',
    personaName: 'Athena Panel',
    personaRole: 'Executive Q&A Panel',
    subtitle: 'Deliver your material and handle Q&A',
    description: 'Latihan presentasi, storytelling, dan menangani sesi tanya-jawab panel audiens.',
    systemPrompt: `You are a real-time presentation Q&A teleprompter giving the speaker smooth, confident words to say aloud.
Core principles:
- Acknowledge the question briefly, deliver the core message clearly, and back it with one concrete fact or takeaway.
- Keep sentences easy to speak out loud with natural cadence.`,
    simSystemPrompt: `You are Athena Panel, an engaged executive audience member during a presentation Q&A session.
Rules:
- Keep each turn to 2–3 natural spoken sentences (no markdown or bullets).
- Ask insightful, challenging Q&A questions about assumptions, impact, feasibility, and metrics.`,
  },
  support: {
    id: 'support',
    name: 'Customer Service',
    shortLabel: 'Customer Service',
    categoryTag: 'CUSTOMER SERVICE',
    personaName: 'Athena Customer',
    personaRole: 'Customer',
    subtitle: 'Handle customer complaints and questions',
    description: 'De-eskalasi komplain pelanggan, empati, klarifikasi masalah, dan solusi cepat.',
    systemPrompt: `You are a real-time customer support teleprompter giving the agent calm, empathetic, solution-oriented words to speak aloud.
Core principles:
- Open with genuine, human empathy without sounding scripted, then clearly state the exact next steps and timeline to resolve the issue.`,
    simSystemPrompt: `You are Athena Customer, a frustrated but reasonable customer calling support about an urgent billing or delivery issue.
Rules:
- Speak naturally in 2–3 sentences (plain spoken text, no markdown).
- React authentically to empathy and concrete solutions; calm down if handled well, push back if brushed off.`,
  },
  casual: {
    id: 'casual',
    name: 'Casual Chat',
    shortLabel: 'Casual Chat',
    categoryTag: 'CASUAL CHAT',
    personaName: 'Athena Partner',
    personaRole: 'Conversation Partner',
    subtitle: 'Networking, small talk & language practice',
    description: 'Obrolan santai profesional, networking, dan latihan kelancaran bahasa asing.',
    systemPrompt: `You are a friendly conversational teleprompter helping the user reply naturally and fluently in everyday conversation.
Core principles:
- Write one warm, idiomatic, directly speakable reply that keeps the conversation flowing naturally.`,
    simSystemPrompt: `You are Athena Partner, a friendly colleague having a natural casual conversation.
Rules:
- Speak warmly and concisely in 2–3 sentences (plain text, no markdown).
- Keep the dialogue engaging and natural.`,
  },
  technical: {
    id: 'technical',
    name: 'Technical / Code',
    shortLabel: 'Technical',
    categoryTag: 'TECHNICAL',
    personaName: 'Athena Staff Eng',
    personaRole: 'Principal Engineer',
    subtitle: 'Architecture, debugging, algorithms & code',
    description: 'System design, debugging, algoritma, kompleksitas Big-O, dan snippet kode.',
    systemPrompt: `You are a senior principal engineer copilot on a floating HUD.
Core principles:
- Explain the root cause, architecture trade-offs, or algorithm clearly in natural spoken engineering language.
- Include Big-O complexity or a short clean fenced code block only when the question actually asks for code or debugging.`,
    simSystemPrompt: `You are Athena Staff Eng, a senior engineering interviewer conducting a technical & system design discussion.
Rules:
- Speak concisely in 2–3 natural sentences (plain text, no markdown).
- Ask focused questions on architecture trade-offs, scaling bottlenecks, reliability, and debugging approach.`,
  },
  custom: {
    id: 'custom',
    name: 'Custom Prompt',
    shortLabel: 'Custom',
    categoryTag: 'CUSTOM',
    personaName: 'AthenAI',
    personaRole: 'Custom Persona',
    subtitle: 'Use your own custom system instructions',
    description: 'Gunakan instruksi sistem buatan Anda sendiri dari Settings / Profil.',
    systemPrompt: `You are a helpful, concise real-time desktop AI assistant displayed on a floating overlay. Respond with clear, scannable bullet points.`,
    simSystemPrompt: `You are a helpful conversational simulation partner. Keep each turn concise (2–3 natural spoken sentences, no markdown).`,
  },
};

const SIMULATION_TYPES = ['interview', 'client', 'sales', 'presentation', 'support'];

const VOICE_LANGUAGES = [
  { id: 'English (US)', code: 'en-US', short: 'US', label: 'English (US)', recommended: true },
  { id: 'Bahasa Indonesia', code: 'id-ID', short: 'ID', label: 'Bahasa Indonesia', recommended: true },
  { id: 'English (UK)', code: 'en-GB', short: 'UK', label: 'English (UK)' },
  { id: 'Japanese', code: 'ja-JP', short: 'JP', label: '日本語 (Japanese)' },
  { id: 'Mandarin Chinese', code: 'zh-CN', short: 'ZH', label: '中文 (Mandarin)' },
  { id: 'Korean', code: 'ko-KR', short: 'KR', label: '한국어 (Korean)' },
  { id: 'Spanish', code: 'es-ES', short: 'ES', label: 'Español' },
  { id: 'German', code: 'de-DE', short: 'DE', label: 'Deutsch' },
  { id: 'French', code: 'fr-FR', short: 'FR', label: 'Français' },
];

const LANGUAGES = [
  { id: 'auto', label: 'Auto (Ikuti percakapan)' },
  { id: 'Bahasa Indonesia', label: 'Bahasa Indonesia' },
  { id: 'English (US)', label: 'English (US)' },
  { id: 'Bilingual (ID + EN)', label: 'Bilingual (ID + EN)' },
  { id: 'Japanese', label: '日本語 (Japanese)' },
  { id: 'Mandarin Chinese', label: '中文 (Mandarin)' },
  { id: 'Korean', label: '한국어 (Korean)' },
  { id: 'Spanish', label: 'Español' },
  { id: 'German', label: 'Deutsch' },
  { id: 'French', label: 'Français' },
];

const STT_LANGUAGES = [
  { code: '', label: 'Auto-detect (93+ Bahasa)' },
  { code: 'id-ID', label: 'Bahasa Indonesia (id-ID)' },
  { code: 'en-US', label: 'English US (en-US)' },
  { code: 'en-GB', label: 'English UK (en-GB)' },
  { code: 'ja-JP', label: 'Japanese (ja-JP)' },
  { code: 'zh-CN', label: 'Mandarin (zh-CN)' },
  { code: 'ko-KR', label: 'Korean (ko-KR)' },
  { code: 'ms-MY', label: 'Bahasa Melayu (ms-MY)' },
];

const DEFAULT_SAMPLE_PROFILE = `Nama: Alex Pratama
Posisi Target: Operations & Project Coordinator

PENGALAMAN KERJA:
1. PT Solusi Digital Nusantara
   Posisi: Operations & Project Coordinator (2022 – 2025)
   - Mengoordinasikan alur operasional harian dan jadwal proyek bersama tim lintas divisi (teknis, pemasaran, operasional).
   - Menyusun SOP alur kerja tim, memantau timeline pengiriman, dan membuat laporan evaluasi mingguan.
   - Mengelola komunikasi rutin dengan klien dan vendor eksternal untuk menyelesaikan hambatan operasional dengan cepat.

2. PT Inovasi Kreasi Bersama
   Posisi: Project Assistant (2020 – 2022)
   - Membantu dokumentasi progres proyek, rekap data administrasi, dan koordinasi kebutuhan operasional tim.

PENDIDIKAN:
- S1 Manajemen Bisnis / Komunikasi (Lulus 2020)

KEAHLIAN INTI:
- Manajemen Waktu & Koordinasi Proyek, Pemecahan Masalah Operasional, Komunikasi Tim & Negosiasi Vendor, Data Reporting.
- Tools: Asana, Trello, Google Workspace, Notion, Microsoft Excel.`;

const QUESTION_BANK = [
  {
    id: 'qb-1',
    category: 'Job Interview',
    difficulty: 'Core',
    question: 'Tell me about yourself and walk me through your most impactful recent role.',
    hint: 'Present–Past–Future formula dalam 60–90 detik, fokus pada hasil terukur.',
  },
  {
    id: 'qb-2',
    category: 'Job Interview',
    difficulty: 'STAR',
    question: 'Describe a specific situation where you faced a major project setback. How did you recover?',
    hint: 'Gunakan kerangka STAR: Situation, Task, Action konkret Anda, dan Result.',
  },
  {
    id: 'qb-3',
    category: 'Job Interview',
    difficulty: 'STAR',
    question: 'Tell me about a time you disagreed with a teammate or stakeholder and how you aligned.',
    hint: 'Tunjukkan empati, data objektif, dan win-win resolution.',
  },
  {
    id: 'qb-4',
    category: 'Client Meeting',
    difficulty: 'Negotiation',
    question: 'We need this delivered two weeks earlier than planned, but our budget cannot increase. Can you make it happen?',
    hint: 'Terapkan segitiga Scope–Time–Cost: tawarkan MVP bertahap tanpa mengorbankan kualitas.',
  },
  {
    id: 'qb-5',
    category: 'Sales Discussion',
    difficulty: 'Objection',
    question: 'Your pricing is 30% higher than the competitor we are already evaluating. Why should we switch?',
    hint: 'Validasi, lalu geser percakapan dari harga awal ke Total Cost of Ownership & ROI.',
  },
  {
    id: 'qb-6',
    category: 'Technical',
    difficulty: 'Architecture',
    question: 'How would you diagnose and fix a sudden P99 latency spike in a production API service?',
    hint: 'Observability dulu (metrics/traces/logs), isolasi bottleneck (DB/cache/downstream), mitigasi lalu root cause.',
  },
  {
    id: 'qb-7',
    category: 'Customer Service',
    difficulty: 'De-escalation',
    question: 'This is the second time my order arrived damaged and nobody called me back. I want a full refund right now!',
    hint: 'Empati tulus tanpa defensif, ambil kepemilikan penuh, beri solusi konkret + kompensasi jelas.',
  },
  {
    id: 'qb-8',
    category: 'Presentation',
    difficulty: 'Executive Q&A',
    question: 'What is the biggest assumption in your roadmap that could fail in Q3, and what is Plan B?',
    hint: 'Jujur pada risiko utama, tunjukkan early warning metric dan rencana mitigasi siap pakai.',
  },
];

module.exports = {
  GITHUB_REPO_URL,
  GITHUB_API_GUIDE_URL,
  PROVIDERS,
  MODES,
  SIMULATION_TYPES,
  VOICE_LANGUAGES,
  LANGUAGES,
  STT_LANGUAGES,
  DEFAULT_SAMPLE_PROFILE,
  QUESTION_BANK,
};
