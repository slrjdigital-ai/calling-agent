# Priya — SLRJ Digital AI Phone Assistant

Zero-dependency Node.js web calling console & Twilio webhook server for **SLRJ Digital** (founded by Shahid Kouluri, Ongole • Hyderabad, AP & Telangana).

## Features
- **Exact Priya Persona & Knowledge**: Pricing, milestone payments (30/35/35), full source code ownership, 30-day support, New Year offer rules, contact info, and transfer/callback handling.
- **Multilingual**: Supports **English**, **Telugu (`te-IN`)**, and **Hindi (`hi-IN`)** with automatic language detection.
- **Live Voice Call UI**: Microphone input (`SpeechRecognition`) and voice replies (`speechSynthesis`) plus text chat fallback.
- **Lead Capture & Export**: Extracts all 8 required lead fields live, saves them to `data/leads.json`, and exports to CSV (`/api/leads/export`).
- **Dual AI Engine**:
  - Works out of the box with the **built-in multilingual conversation engine** (no API key required).
  - Automatically upgrades to **Gemini** when `GEMINI_API_KEY` is added to `.env`.
- **Twilio Ready**: Includes `POST /twilio/voice` and `POST /twilio/gather` webhooks with `<Dial>` human transfer fallback.

## Run Locally
```bash
npm start
```
Open **http://localhost:3030**.

## Optional: Enable Gemini API
Copy `.env.example` to `.env` and set:
```env
PORT=3030
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash
TRANSFER_NUMBER=+91 84669 74408
```
Restart `npm start`.
