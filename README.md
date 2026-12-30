<p align="left">
  <img src="assets/icon.png" alt="AthenAI" width="72" height="72" />
</p>

# AthenAI — Personal AI Work & Meeting Assistant

Aplikasi desktop **Electron** bergaya *monochrome pitch-black studio* dengan arsitektur **2 jendela** (*Main Workspace* + *Dual-Mode Floating Overlay*) untuk latihan wawancara suara real-time, rapat klien, presentasi, dan asisten rapat langsung berbasis **BYOK (Bring Your Own Key)** atau **100% Local Offline**.

> **Privasi 100% Lokal:** Semua API key, CV, pengaturan, dan riwayat rapat disimpan hanya di perangkat Anda (`%APPDATA%\athenai\`). Tidak ada akun berbayar dan tidak ada server perantara.

---

## Daftar Isi
- [1. Instalasi Cepat (Windows 10/11)](#1-instalasi-cepat-windows-1011)
- [2. Cara Mendapatkan & Memasang API Key](#2-cara-mendapatkan--memasang-api-key)
- [3. Panduan Cara Penggunaan Lengkap](#3-panduan-cara-penggunaan-lengkap)
  - [A. Upload CV, Job Description & Konteks](#a-upload-cv-job-description--konteks)
  - [B. Latihan di Voice Studio (Simulasi Suara Real-Time)](#b-latihan-di-voice-studio-simulasi-suara-real-time)
  - [C. Menggunakan Floating Overlay di Zoom / Meet / Teams](#c-menggunakan-floating-overlay-di-zoom--meet--teams)
  - [D. Privacy Shield & Ghost Mode (Tersembunyi saat Share Screen)](#d-privacy-shield--ghost-mode-tersembunyi-saat-share-screen)
  - [E. Meeting History, Ringkasan Otomatis & Scorecard](#e-meeting-history-ringkasan-otomatis--scorecard)
  - [F. Mode 100% Offline (Tanpa Cloud API)](#f-mode-100-offline-tanpa-cloud-api)
- [4. Daftar Lengkap Shortcut Global](#4-daftar-lengkap-shortcut-global)
- [5. Build Installer `.exe` & Pengembangan](#5-build-installer-exe--pengembangan)

---

## 1. Instalasi Cepat (Windows 10/11)

### Prasyarat
- **Windows 10 / 11 (64-bit)**
- **[Node.js LTS](https://nodejs.org/)** (disarankan v20 atau lebih baru). Jika belum punya, unduh dari situs resminya lalu install seperti biasa (*Next → Next → Finish*).

### Langkah Instalasi
Buka **PowerShell** atau **Command Prompt**, lalu jalankan:

```powershell
git clone https://github.com/tlr13/athenai.git
cd athenai
npm install
npm start
```

> **Tidak punya Git?** Klik tombol hijau **Code → Download ZIP** di halaman GitHub ini, ekstrak ke folder pilihan Anda, buka folder tersebut di PowerShell, lalu jalankan `npm install` dan `npm start`.

---

## 2. Cara Mendapatkan & Memasang API Key

AthenAI membutuhkan **API Key pribadi** (tersedia gratis dari Google AI Studio). Panduan lengkap semua provider (Google Gemini, Groq, OpenAI, OpenRouter, Ollama lokal, & Deepgram) tersedia di:

👉 **[Panduan Lengkap Mendapatkan API Key (`docs/API_KEY_GUIDE.md`)](docs/API_KEY_GUIDE.md)**

### Ringkasan Cepat (Google Gemini — 1 Menit, Gratis):
1. Buka **[aistudio.google.com/apikey](https://aistudio.google.com/apikey)** lalu login dengan akun Google Anda.
2. Klik **Create API key**, lalu **Copy** kuncinya.
3. Di aplikasi **AthenAI**, klik menu **AI Providers & Models (BYOK)** di sidebar kiri (atau klik tombol **Panduan API Key** di kanan atas halaman tersebut).
4. Pastikan **Primary AI Provider** = `Google Gemini` dan **Model Preset** = `Gemini 3.1 Flash-Lite (Sub-1s Ultra Cepat — Rekomendasi)`.
5. Tempel (*Paste*) API key Anda di kolom **API Key**, lalu klik **Test Connection**.
6. Jika muncul status hijau **`Connected`**, semua fitur (Copilot `<1 detik`, Voice Studio, Transkrip real-time, dan OCR CV) langsung siap digunakan!

---

## 3. Panduan Cara Penggunaan Lengkap

### A. Upload CV, Job Description & Konteks
Agar setiap jawaban terdengar natural dan merujuk pengalaman nyata Anda (bukan karangan umum):
1. Buka tab **My CV & Context** di sidebar kiri (atau klik tombol **Upload CV** di halaman Home).
2. Seret & lepas (*drag & drop*) file CV Anda (`.pdf`, `.docx`, `.txt`, atau foto `.png`/`.jpg`), atau tempel teks CV secara langsung.
3. *(Opsional tapi sangat disarankan)* Isi juga:
   - **Job Description / Meeting Agenda**: detail lowongan atau agenda rapat agar jawaban tepat sasaran.
   - **Company / Client Brief**: profil singkat perusahaan/klien.
   - **Custom Vocabulary / Glossary**: daftar istilah teknis, nama produk, atau nama rekan (dipisah koma) agar transkripsi suara mengejanya dengan akurat.
   - Aktifkan **Long-Term Session Memory** agar AI mengingat konteks dari 3 sesi terakhir Anda.

---

### B. Latihan di Voice Studio (Simulasi Suara Real-Time)
Cocok untuk berlatih **Job Interview**, **Client Discussion**, **Sales Pitch**, **Presentation Q&A**, atau **Customer Service** sebelum hari-H:
1. Klik **Start Voice Simulation** di Home (atau sidebar **Voice Simulation**).
2. Pilih jenis skenario → atur **Bahasa Pewawancara**, **Bahasa Anda**, dan CV yang ingin dipakai.
3. Pilih mode Floating Overlay (*Full Feature*, *Simple Light*, atau tanpa overlay).
4. **AthenAI Voice Studio** akan langsung terhubung ke **Gemini Live Native Audio (`gemini-live-1`)**:
   - AI berbicara alami dengan latensi `<1 detik` (suara bisa diganti di dropdown atas: `Fola`, `Kore`, `Aoede`, `Puck`, dll.).
   - Mikrofon Anda aktif langsung — **cukup bicara natural** kapan saja (mendukung *barge-in*, Anda bisa memotong pembicaraan AI seperti telepon asli).
   - Di panel kanan **Live Dialogue & Coach**, klik tombol **`✨ Hint`** pada pertanyaan mana saja untuk mendapat saran jawaban instan, atau ketik jawaban manual di kolom bawah.
   - Klik **`✨ Copilot Overlay`** di bar atas untuk memunculkan/menyembunyikan Floating Overlay selama latihan.
5. Klik **■ End & Save** setelah selesai — transkrip otomatis tersimpan ke **Meeting History**.

---

### C. Menggunakan Floating Overlay di Zoom / Meet / Teams
1. Klik **Launch Overlay HUD** di Home (atau tekan **`Ctrl + Shift + H`** kapan saja).
2. Pilih mode tampilan:
   - **Full Feature Mode**: Kartu Q&A lengkap, *Steer AI*, *Screen Snap & Crop*, *Visual Mermaid Diagram*, *Transcript History*, dan *Summary*.
   - **Simple (`Light`) Mode**: Ringkas dan minim gangguan — hanya mendengarkan, tombol `Jawab (Ctrl+Q)`, Auto-Answer, & Translate.
3. Klik tombol **Listen** (`Ctrl + Shift + L`) saat rapat dimulai:
   - AthenAI menangkap **System Audio** (suara lawan bicara dari Zoom/Meet/Teams/Browser via Windows WASAPI) sekaligus **Mikrofon** Anda secara terpisah dengan **Mic Echo Guard** (mencegah suara speaker masuk dobel ke mikrofon).
   - Setiap kata yang diucapkan lawan bicara langsung tertulis real-time di kotak **`SPEAKER DETECTED`**.
4. **Mendapatkan Jawaban Instan (`<1 detik` / `⚡ Instant`)**:
   - Begitu lawan bicara selesai bertanya (~0,5 detik jeda), AthenAI diam-diam menyiapkan draf jawaban di latar belakang hingga muncul lencana **`⚡ Instant Ready`**.
   - Tekan **`Ctrl + Q`** (atau klik **`⚡ Jawab (Ctrl+Q)`**) untuk langsung menampilkan jawaban di kartu **`SUGGESTED ANSWER`**.
   - Bahasa jawaban otomatis mengikuti bahasa pertanyaan lawan bicara (walau CV Anda berbahasa Indonesia dan pewawancara bertanya dalam bahasa Inggris).
5. **Kontrol Cepat di Kartu Jawaban & Teleprompter**:
   - **`A-` / `A+` & `Scroll 1x / 1.5x / 2x`**: atur ukuran teks dan aktifkan *Teleprompter Auto-Scroll* langsung di bar Floating Overlay (otomatis jeda saat mouse diarahkan/di-scroll manual) agar mata tetap sejajar kamera.
   - **`Natural | Bullets`**: default **Natural** menghasilkan 1 paragraf bicara orang pertama yang langsung enak dibaca keras (tanpa *bullet* kaku); klik **Bullets** jika ingin poin ringkas untuk diskusi teknis.
   - **`Revision`**: buat ulang variasi jawaban yang lebih halus/segar.
   - **Chip `Q1`, `Q2`, `Q3`**: 3 pertanyaan lanjutan kontekstual tepat di bawah kartu jawaban — klik salah satu untuk langsung menyiapkan skrip responsnya.
   - **Custom Quick Steer Chips (`✎ Edit`)**: tombol cepat di bawah Overlay bisa ditambah, diubah, atau dihapus sendiri dari menu **Settings & Shortcuts**.
6. **Setup Wizard, Live Mic Test, Backup `.json`, & Cek Update**:
   - **Onboarding Wizard 3 Langkah** saat pertama kali buka (Pasang API Key → Live Tes Mikrofon + Privacy Shield → Upload CV) — dapat dibuka ulang kapan saja lewat **Settings → Setup Wizard**.
   - **Live Mic Test VU Meter** di *Settings* untuk menguji mikrofon sebelum rapat dimulai.
   - **Export / Import Backup (`.json`)** untuk memindahkan CV, Custom Chips, Pengaturan & Meeting History antar komputer *(API Key sengaja tidak ikut diekspor demi keamanan)*.
   - **Check for Updates** untuk memeriksa rilis terbaru AthenAI di GitHub.
7. **Analisis Layar (Coding / Slide / Dokumen)**:
   - Tekan **`Ctrl + Shift + S`** (*Snap*) untuk menangkap layar penuh dan langsung dianalisis AI.
   - Tekan **`Ctrl + Shift + X`** (*Crop*) untuk memotong area layar tertentu; Anda bisa mengantrekan hingga **4 potongan layar** lalu klik **Analyze All**.
   - Centang **Diagram** untuk meminta AI menggambar diagram arsitektur/alur interaktif (Mermaid) langsung di dalam Overlay.

---

### D. Privacy Shield & Ghost Mode (Tersembunyi saat Share Screen)
- **Privacy Shield (`Ctrl + Shift + P`) — Aktif secara default (ikon perisai hijau):**
  - Menggunakan *Windows Content Protection* (`WDA_EXCLUDEFROMCAPTURE`) sehingga jendela **Floating Overlay** otomatis **tidak muncul** di tangkapan layar (*Snipping Tool / PrintScreen*), *screen share* Zoom / Google Meet / Microsoft Teams, maupun rekaman OBS.
  - *Tips cek cepat:* tekan `Win + Shift + S` saat Overlay terbuka — Anda akan melihat Overlay menghilang dari tangkapan layar sementara tetap terlihat jelas di mata Anda.
  - *(Catatan: Privacy Shield berlaku untuk jendela **Floating Overlay**; jendela Dashboard utama sengaja tetap terlihat normal agar mudah dioperasikan.)*
- **Ghost / Click-Through Mode (`Ctrl + Shift + G`):**
  - Membuat Overlay tetap melayang dan bisa dibaca, tetapi klik & *scroll* mouse menembus langsung ke aplikasi di belakangnya. Tekan **`Ctrl + Shift + G`** lagi untuk kembali berinteraksi dengan Overlay.

---

### E. Meeting History, Ringkasan Otomatis & Scorecard
- Setiap sesi *Voice Studio* maupun *Floating Overlay* yang berakhir otomatis tersimpan di menu **Meeting History**.
- Buka salah satu kartu sesi untuk:
  - **Generate Meeting Notes**: membuat ringkasan eksekutif, poin diskusi, sinyal kesesuaian/risiko, keputusan, *action items* (`- [ ]`), dan draf email *follow-up*, lalu **Export `.md`**.
  - **Generate Scorecard**: menilai performa wawancara/rapat Anda (skor `0–100` lengkap dengan metrik kejelasan, struktur STAR, relevansi, kekuatan, dan saran perbaikan).

---

### F. Mode 100% Offline (Tanpa Cloud API)
Ingin menggunakan AthenAI tanpa mengirim data ke cloud sama sekali?
1. Install **[Ollama](https://ollama.com/download)** dan jalankan `ollama pull llama3.2`.
2. Di **AI Providers & Models (BYOK)**, pilih provider `Custom / Ollama` (`http://localhost:11434/v1`).
3. Pada bagian **Speech-to-Text**, pilih **`Local Whisper ONNX — 100% Offline`** dan klik **Download / Load Local Whisper** (diunduh sekali ke komputer Anda).

---

## 4. Daftar Lengkap Shortcut Global

| Shortcut | Fungsi |
|---|---|
| `Ctrl + Q` | Jawab seluruh akumulasi pertanyaan terbaru *(aktif saat Overlay terbuka)* |
| `Ctrl + Shift + H` | Tampilkan / Sembunyikan Floating Overlay |
| `Ctrl + Shift + Space` | Jawab Cepat (Global) |
| `Ctrl + Shift + S` | Full Screenshot Q&A |
| `Ctrl + Shift + X` | Region Screen Cropper (Pilih Area Layar) |
| `Ctrl + Shift + L` | Toggle Live Audio Capture (Listen) |
| `Ctrl + Shift + G` | Toggle Ghost / Click-Through Mode |
| `Ctrl + Shift + P` | Toggle Privacy Shield (Tersembunyi dari Share Screen) |
| `Ctrl + Shift + Panah` | Geser posisi Floating Overlay |

---

## 5. Build Installer `.exe` & Pengembangan

```powershell
npm start          # Jalankan AthenAI
npm run dev        # Jalankan dengan Chrome DevTools terpisah
npm run build:win  # Build Windows Installer (NSIS) + Portable .exe di folder dist\
```
