<p align="left">
  <img src="assets/icon.png" alt="AthenAI" width="72" height="72" />
</p>

# AthenAI — Personal AI Work & Meeting Assistant

Aplikasi desktop **Electron** bergaya *monochrome pitch-black studio* dengan arsitektur **2 jendela** (*Main Workspace* + *Dual-Mode Floating Overlay*) untuk latihan wawancara, rapat klien, presentasi, dan asisten real-time berbasis **BYOK (Bring Your Own Key)** atau **Local Offline**.

> **Privasi Lokal**: Semua konfigurasi, API key, CV, dan riwayat sesi disimpan **100% lokal** di perangkat masing-masing (`%APPDATA%\athenai\`). Tidak ada server pihak ketiga atau akun berbayar dari aplikasi ini.

---

## Cara Cepat Mencoba (Windows)

### Prasyarat
- **Windows 10 / 11** (64-bit)
- **[Node.js LTS](https://nodejs.org/)** (disarankan v20 atau lebih baru)
- API key pribadi dari salah satu provider: **Google Gemini** (direkomendasikan — gratis/berbayar di [Google AI Studio](https://aistudio.google.com/apikey)), **Groq**, **OpenAI**, **OpenRouter**, atau **Ollama** lokal.

### Instalasi & Jalankan

```powershell
git clone https://github.com/tlr13/athenai.git
cd athenai
npm install
npm start
```

### Setup Awal (1 Menit)
1. Buka tab **AI Providers & Models (BYOK)** di sidebar kiri.
2. Pilih provider (default: **Google Gemini** + model **`gemini-3.1-flash-lite`** untuk respons < 1 detik) lalu tempel API key Anda.
3. Klik **Test Connection** untuk memastikan kunci aktif.
4. *(Opsional)* Buka **My CV & Context** untuk mengunggah CV (`.pdf`, `.docx`, `.txt`, atau foto CV), Job Description, Company Brief, dan Custom Vocabulary.
5. Mulai **Voice Simulation** (latihan wawancara suara real-time) atau klik **Open Floating Overlay** untuk rapat langsung (Zoom / Google Meet / Teams).

---

## Fitur Utama

### 1. Sub-1-Second Natural Copilot & Instant `Ctrl+Q`
- **Gaya Bicara Manusia Natural**: Jawaban default berbentuk 1 paragraf bicara orang pertama yang langsung nyaman dibaca keras (tanpa *bullet*, tanpa klise AI), merujuk langsung isi CV/profil Anda, dan otomatis mengikuti bahasa lawan bicara.
- **Toggle `Natural | Bullets` & `Revision`**: Ganti format jawaban atau minta variasi baru dalam 1 klik.
- **Speculative Pre-Warm Cache**: Setelah lawan bicara berhenti bicara ~0,5 detik, draf jawaban disiapkan diam-diam di latar belakang sehingga menekan **`Ctrl+Q`** menampilkan jawaban secara **instan**.
- **Predicted Follow-Up Chips (`Q1`, `Q2`, `Q3`)**: Tiga pertanyaan lanjutan kontekstual muncul otomatis di bawah kartu jawaban dan bisa langsung diklik.

### 2. AthenAI Voice Studio (Gemini Live Native Audio `<1s`)
- Simulasi wawancara, rapat klien, sales pitch, presentasi, dan customer service menggunakan **Gemini Live Native Audio (`gemini-live-1`)** — streaming audio 24 kHz PCM *gapless* berlatensi <1 detik, mendukung *barge-in* (bisa menyela AI secara alami), visualizer spektrum audio 60 FPS, *Live Dialogue & Coach*, serta sinkronisasi langsung ke Floating Overlay.
- Dilengkapi fallback turn-based TTS (`gemini-3.8-flash-lite-tts` / OpenAI TTS / Windows SAPI offline).

### 3. Real-Time Word-by-Word Audio Capture & STT
- Menangkap **System Audio (Windows WASAPI loopback)** + **Mikrofon** secara bersamaan dengan **Mic Echo Guard** (mencegah suara speaker masuk ulang ke mikrofon).
- Kotak **`SPEAKER DETECTED`** menampilkan kata demi kata secara real-time, lalu 1 klik **Jawab (`Ctrl+Q`)** untuk menjawab akumulasi seluruh kalimat/pertanyaan.
- Pilihan mesin transkripsi: **Gemini Live Transcribe (`gemini-transcribe-live-1`)**, **Gemini Transcribe 1**, **Deepgram Nova-3**, **OpenAI Realtime**, **Groq Whisper**, atau **Local Whisper ONNX (100% Offline di CPU)**.

### 4. Dual-Mode Floating Overlay & Privacy Shield
- **Full Feature Mode** & **Simple (`Light`) Mode** yang bisa diubah instan.
- **Privacy Shield (`setContentProtection`)**: Menyembunyikan jendela Floating Overlay dari tangkapan layar, *screen share* (Zoom/Meet/Teams), dan OBS/rekaman layar (Windows 10/11).
- **Ghost / Click-Through Mode (`Ctrl+Shift+G`)**: Overlay tetap terlihat namun klik mouse menembus ke jendela di belakangnya.
- **Region Screen Cropper (`Ctrl+Shift+X`) + Multi-Screenshot Queue**: Potong area layar tertentu dan antrekan hingga 4 tangkapan layar untuk dianalisis bersamaan.
- **Visual Diagrams (Mermaid)**: Render diagram arsitektur & *flowchart* langsung di dalam Overlay dan Meeting Summary.
- **Meeting History, Notes & Interview Scorecard**: Simpan transkrip, rangkuman rapat (`.md`), dan penilaian skor wawancara 0–100 secara lokal.

---

## Global Hotkeys

| Shortcut | Fungsi |
|---|---|
| `Ctrl + Q` | Jawab akumulasi pertanyaan terbaru (saat Overlay tampil) |
| `Ctrl + Shift + H` | Tampilkan / Sembunyikan Floating Overlay |
| `Ctrl + Shift + Space` | Saran Jawaban Cepat (Global) |
| `Ctrl + Shift + S` | Full Screenshot Q&A |
| `Ctrl + Shift + X` | Region Screen Cropper (Pilih Area Layar) |
| `Ctrl + Shift + L` | Toggle Live Audio Capture |
| `Ctrl + Shift + G` | Toggle Ghost / Click-Through Mode |
| `Ctrl + Shift + P` | Toggle Privacy Shield (Screen-Share Hidden) |
| `Ctrl + Shift + Panah` | Geser posisi Overlay |

---

## Perintah Pengembangan & Build `.exe`

```powershell
npm start          # Jalankan aplikasi
npm run dev        # Jalankan dengan DevTools terpisah
npm run build:win  # Build Windows Installer (NSIS) + Portable .exe di folder dist\
```

## Lisensi

[MIT](LICENSE)
