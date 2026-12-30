# Panduan Mendapatkan & Memasang API Key — AthenAI

**AthenAI** menggunakan konsep **BYOK (Bring Your Own Key)** — artinya Anda memakai API key pribadi sendiri yang disimpan **100% lokal** di komputer Anda (`%APPDATA%\athenai\athenai-config.json`) dan tidak pernah dikirim ke server pihak ketiga selain provider AI yang Anda pilih.

> **Rekomendasi Terbaik untuk Pemula:** Cukup buat **1 API Key Google Gemini** (tersedia tier gratis di Google AI Studio). Satu kunci Gemini sudah langsung mengaktifkan **semua fitur utama**: Jawaban Copilot `<1 detik`, Voice Studio real-time (`gemini-live-1`), Transkripsi kata demi kata (`gemini-transcribe-live-1`), dan OCR CV (PDF/Foto).

## Daftar Provider
- [1. Google Gemini (Rekomendasi Utama)](#google-gemini)
- [2. Groq (Alternatif Gratis & Sangat Cepat)](#groq)
- [3. OpenAI (GPT-4.1 Mini + Realtime Transcribe)](#openai)
- [4. OpenRouter (Multi-Model Gateway)](#openrouter)
- [5. Custom / Ollama (100% Offline Tanpa API Key)](#custom)
- [6. Deepgram Nova-3 (Opsional — STT Streaming Ultra-Cepat)](#deepgram)
- [Troubleshooting Error Umum](#troubleshooting)

---

<a id="google-gemini"></a>
## 1. Google Gemini (Rekomendasi Utama)

Cocok untuk: **Semua fitur sekaligus** (Copilot sub-detik `gemini-3.1-flash-lite`, Voice Studio Native Audio `gemini-live-1`, Transkrip real-time kata per kata, dan baca CV PDF/Gambar).

### Langkah-langkah:
1. Buka **[Google AI Studio — API Keys](https://aistudio.google.com/apikey)** di browser Anda.
2. Login menggunakan akun Google pribadi Anda.
3. Klik tombol **Create API key** (jika diminta, pilih atau buat Google Cloud Project baru — prosesnya 1 klik).
4. Salin (*Copy*) API key yang muncul (biasanya diawali `AIza...` atau `AQ....`).
5. Buka aplikasi **AthenAI** → masuk ke menu **AI Providers & Models (BYOK)** di sidebar kiri.
6. Pastikan:
   - **Primary AI Provider**: `Google Gemini`
   - **Model Preset**: `Gemini 3.1 Flash-Lite (Sub-1s Ultra Cepat — Rekomendasi)`
   - Tempel (*Paste*) kunci Anda ke kolom **API Key**.
   - **Transcription Engine**: biarkan `Auto` (otomatis memakai Gemini Live Transcribe real-time).
7. Klik tombol **Test Connection** di kanan atas. Jika muncul status hijau **`Connected to Google Gemini / gemini-3.1-flash-lite (... ms)`**, AthenAI siap dipakai!

> **Catatan Kuota:** Akun gratis Google AI Studio memiliki batas permintaan per menit/hari. Jika pemakaian intensif terkena error `429 (Rate limit / kuota tercapai)`, Anda bisa mengaktifkan Pay-as-you-go di Google AI Studio (sangat murah untuk `gemini-3.1-flash-lite`) atau sementara beralih ke Groq.

---

<a id="groq"></a>
## 2. Groq (Alternatif Gratis & Sangat Cepat)

Cocok untuk: **Chat super cepat (Llama 3.3 70B / Llama 4 Scout Vision) + Transkripsi Whisper Turbo**.

### Langkah-langkah:
1. Buka **[Groq Console — API Keys](https://console.groq.com/keys)**.
2. Daftar atau login (bisa pakai akun Google / GitHub).
3. Klik **Create API Key**, beri nama (mis. `AthenAI`), lalu klik **Submit**.
4. Salin API key yang muncul (diawali `gsk_...`) — *simpan karena hanya ditampilkan sekali*.
5. Di **AthenAI** → **AI Providers & Models (BYOK)**:
   - Pilih **Primary AI Provider**: `Groq`
   - Tempel kunci `gsk_...` ke kolom **API Key**.
   - Klik **Test Connection**.

> **Catatan:** Untuk *Voice Studio Native Audio* (`gemini-live-1`), tetap diperlukan kunci Gemini. Tanpa kunci Gemini, Voice Studio di Groq akan otomatis menggunakan mode *Turn-Based* dengan suara lokal Windows SAPI.

---

<a id="openai"></a>
## 3. OpenAI (GPT-4.1 Mini + Realtime Transcribe)

Cocok untuk: Pengguna yang sudah memiliki saldo API OpenAI dan ingin memakai **GPT-4.1 Mini / GPT-4.1** serta **OpenAI Realtime STT**.

### Langkah-langkah:
1. Buka **[OpenAI Platform — API Keys](https://platform.openai.com/api-keys)** dan login.
2. Pastikan akun API Anda memiliki saldo billing di **[Billing Overview](https://platform.openai.com/settings/organization/billing/overview)** *(API OpenAI terpisah dari langganan ChatGPT Plus)*.
3. Klik **+ Create new secret key**, beri nama `AthenAI`, lalu klik **Create secret key**.
4. Salin kunci (diawali `sk-...`).
5. Di **AthenAI** → **AI Providers & Models (BYOK)** → pilih `OpenAI` → tempel API key → klik **Test Connection**.

---

<a id="openrouter"></a>
## 4. OpenRouter (Multi-Model Gateway)

Cocok untuk: Akses banyak model sekaligus (**Claude Sonnet 4**, **DeepSeek V3**, **GPT-4.1 Mini**, **Llama 4**) dari satu API key.

### Langkah-langkah:
1. Buka **[OpenRouter — Keys](https://openrouter.ai/keys)** dan login.
2. Klik **Create Key**, beri nama `AthenAI`, lalu salin kunci (diawali `sk-or-v1-...`).
3. Di **AthenAI** → **AI Providers & Models (BYOK)**:
   - Pilih **Primary AI Provider**: `OpenRouter`
   - Tempel kunci ke kolom **API Key**.
   - Karena OpenRouter belum menyediakan endpoint transkripsi audio (*Speech-to-Text*), ubah **Transcription Engine** ke **`Local Whisper ONNX (100% Offline)`** — atau isi juga kunci Gemini/Groq/Deepgram khusus untuk STT.
4. Klik **Test Connection**.

---

<a id="custom"></a>
## 5. Custom / Ollama (100% Offline Gratis Tanpa API Key)

Cocok untuk: Privasi penuh 100% di laptop sendiri tanpa koneksi internet dan tanpa biaya API.

### Langkah-langkah:
1. Unduh dan pasang **[Ollama](https://ollama.com/download)**.
2. Buka PowerShell / Terminal lalu unduh model ringan (misalnya Llama 3.2):
   ```powershell
   ollama pull llama3.2
   ```
3. Pastikan Ollama berjalan di latar belakang (`http://localhost:11434`).
4. Di **AthenAI** → **AI Providers & Models (BYOK)**:
   - Pilih **Primary AI Provider**: `Custom / Ollama`
   - **Custom Base URL**: `http://localhost:11434/v1`
   - **API Key**: biarkan kosong.
   - **Transcription Engine**: pilih **`Local Whisper ONNX — 100% Offline`**, lalu klik **Download / Load Local Whisper** sekali agar model transkripsi tersimpan lokal.
5. Klik **Test Connection**.

---

<a id="deepgram"></a>
## 6. Deepgram Nova-3 (Opsional — STT Streaming Ultra-Cepat)

Cocok untuk: Transkripsi WebSocket sub-300 ms dengan akurasi sangat tinggi untuk rapat campuran bahasa Indonesia & Inggris (*code-switching*).

### Langkah-langkah:
1. Daftar/login di **[Deepgram Console](https://console.deepgram.com/)** (akun baru umumnya mendapat kredit gratis hingga \$200).
2. Masuk ke menu **API Keys** → klik **Create a New API Key** → salin kuncinya.
3. Di **AthenAI** → **AI Providers & Models (BYOK)** bagian **Speech-to-Text**:
   - Pilih **Transcription Engine**: `Deepgram Nova-3 — Real-Time WebSocket (<300ms)`
   - Tempel kunci ke kolom **Deepgram API Key**.

---

<a id="troubleshooting"></a>
## Troubleshooting Error Umum

| Pesan Error | Penyebab | Solusi |
|---|---|---|
| **Autentikasi gagal / 401 Unauthorized** | API key salah ketik, ada spasi berlebih, atau sudah dicabut. | Buat ulang API key di situs provider lalu tempel ulang tanpa spasi, klik **Test Connection**. |
| **Rate limit / kuota tercapai (429)** | Batas pemakaian gratis per menit/hari habis atau billing belum aktif. | Tunggu 1 menit, ganti ke model lebih ringan (`gemini-3.1-flash-lite`), aktifkan billing, atau pakai Groq/Ollama. |
| **Gagal terhubung ke server (`ECONNREFUSED`)** | Koneksi internet terputus, atau server Ollama lokal belum jalan. | Cek internet; untuk Ollama jalankan `ollama serve` dan pastikan URL `http://localhost:11434/v1`. |
| **Suara rapat tidak terdeteksi** | Tombol **Listen** belum menyala atau izin mikrofon diblokir Windows. | Klik **Listen (`Ctrl+Shift+L`)** di Overlay dan pastikan *Privacy → Microphone* Windows mengizinkan aplikasi desktop. |

### Tips Keamanan API Key
- **Jangan pernah** membagikan atau mengunggah API key pribadi Anda ke chat publik / GitHub.
- Setiap teman yang mencoba **AthenAI** cukup membuat API key Google AI Studio masing-masing (gratis, hanya butuh 1 menit).
