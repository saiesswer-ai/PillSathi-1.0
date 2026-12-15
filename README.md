# PillSathi 💊
### AI-Assisted Prescription Understanding & Multilingual Medication Guidance

PillSathi is a patient- and caregiver-oriented application that helps make prescription information easier to understand. It processes uploaded prescription images, presents extracted medicine details and verification results, organizes information into a daily medication plan, and offers multilingual audio guidance.

> **Healthcare disclaimer:** PillSathi is a prototype decision-support and medication-information tool. It does not prescribe medicines, replace a doctor or pharmacist, or guarantee that AI-extracted information is correct. Always confirm medicine names, dosage, frequency, and duration with a qualified healthcare professional—especially when a prescription is unclear.

---

## ✨ Features

- **Prescription upload** — Upload prescription images for processing.
- **AI-assisted extraction** — Extract medicine names and prescription details into structured information.
- **Prescription verification** — Review the available verification results and flagged details.
- **Patient medicine plan** — View medication instructions in a structured, easy-to-follow format.
- **Multilingual guidance** — Select a supported language, including English and Tamil where provider configuration permits.
- **Text-to-speech** — Request audio guidance for the full plan or individual medicines.
- **Caregiver support** — Access caregiver-oriented information and workflows available in the application.
- **Demo mode** — Demonstrate the application with configured synthetic/sample data.
- **Provider diagnostics** — Backend logs report provider errors and configuration status to help troubleshoot integrations.

*Feature availability depends on the current implementation and external provider credentials.*

## 🏗️ Architecture

```mermaid
flowchart LR
    User[Patient / Caregiver] --> UI[React + TypeScript Frontend]
    UI --> API[FastAPI Backend]
    API --> Orch[Application Services / Orchestration]
    Orch --> Extract[Prescription Extraction]
    Extract --> Vision[Gemini / Configured Vision Provider]
    Orch --> Verify[Verification Service]
    Orch --> Plan[Medication Plan Service]
    Plan --> Translate[Translation Service]
    Translate --> Sarvam[Configured Sarvam Provider]
    Orch --> Voice[Text-to-Speech Service]
    Voice --> TTS[ElevenLabs / Sarvam / Configured TTS]
    Orch --> Repo[Repository Layer]
    Repo --> DB[(Supabase Database)]
    API --> Store[(Supabase Storage / Local Storage)]
    Voice --> UI
    Verify --> UI
    Plan --> UI
```

### Main processing flow

1. The patient or caregiver uploads a prescription through the web interface.
2. The frontend sends the file to the FastAPI backend.
3. The backend validates the request and invokes the configured extraction provider.
4. Extracted prescription details are structured and passed through the verification workflow.
5. The application stores or retrieves prescription data through its repository/database layer.
6. The patient plan is displayed in the frontend and can be requested in a supported language.
7. For audio guidance, the backend sends the text to the configured TTS provider and returns audio for frontend playback.

## Technology Stack

| Component | Technology / Service |
|---|---|
| Frontend | React, TypeScript, Vite |
| Backend API | Python, FastAPI, Uvicorn |
| Prescription AI | Gemini API / configured vision provider |
| Translation | Sarvam AI / configured translation provider |
| Text-to-speech | ElevenLabs, Sarvam AI, or configured provider |
| Database | Supabase PostgreSQL |
| File storage | Supabase Storage or local development storage |
| Development | Anaconda/Conda, Python, Node.js, npm |

##  Repository Layout

```text
PillSathi/
├── frontend/              # React web application
│   ├── package.json
│   ├── public/
│   └── src/                # Pages, components, API client, UI logic
├── backend/               # FastAPI application
│   ├── main.py             # API application entry point
│   ├── requirements.txt
│   ├── .env                # Local secrets; do not commit
│   ├── api/                # API routes
│   ├── services/           # Extraction, verification, plan, translation, voice
│   ├── database/            # Repository and Supabase integration
│   ├── schemas/             # Request/response validation models
│   └── storage/              # Local development uploads; exclude patient files
├── docs/                    # Project and architecture documentation (optional)
└── README.md
```

> Adjust this tree to match the actual repository folders and filenames before publishing.

##  Getting Started

### Prerequisites

- Python version supported by the backend dependencies
- Anaconda or Miniconda (recommended)
- Node.js and npm
- Supabase project if cloud persistence/storage is enabled
- API keys for the AI providers enabled in your configuration

### 1. Clone the repository

```bash
git clone https://github.com/viswajit-maker/pillsithi1.git
cd PillSathi
```

### 2. Set up the backend

```bash
conda create -n pillsathi python=3.11 -y
conda activate pillsathi
cd backend
pip install -r requirements.txt
```

Create a local `.env` file in the backend directory using your project's environment configuration template. Add valid provider credentials and Supabase settings there. **Never commit `.env` files, private API keys, service-role keys, patient prescriptions, or generated patient audio to GitHub.**

Start the API:

```bash
uvicorn main:app --reload --port 8000
```

The API should be available at `http://127.0.0.1:8000`. Interactive API documentation is normally available at:

- Swagger UI: `http://127.0.0.1:8000/docs`
- OpenAPI schema: `http://127.0.0.1:8000/openapi.json`

### 3. Set up the frontend

Open a second terminal:

```bash
conda activate pillsathi
cd frontend
npm install
npm run
```

Check the scripts printed by `npm run` and start the frontend using the script defined in `frontend/package.json` (commonly `npm run dev` for Vite projects). If there is no `dev` script, inspect `package.json` and configure the correct start command rather than guessing.

Configure the frontend API base URL to point to the local backend, usually `http://127.0.0.1:8000`. Only public configuration belongs in frontend `VITE_*` variables; **AI provider keys and Supabase service-role credentials must remain backend-only**.

## Environment Configuration

The backend may use environment variables for:

- Application environment, logging, host, and port
- Allowed frontend CORS origins
- Upload size and local storage settings
- Supabase URL, public/anonymous key, privileged server key, storage bucket, and table names
- Vision/extraction provider and model
- Translation provider and API credentials
- Voice/TTS provider, API credentials, and voice ID
- Synthetic/demo data mode and AI request timeout

Create a safe `.env.example` containing **variable names and non-secret placeholders only**. Keep actual values in a local ignored `.env` file or deployment secret manager. Ensure `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), uploads, audio outputs, and local databases.

##  Testing and Troubleshooting

- Open `/docs` and confirm the API starts successfully.
- Test prescription upload and inspect backend logs for extraction/provider errors.
- Check verification results against the original prescription; do not assume an AI result is correct.
- Test each language separately. Confirm the returned translation text is correct before testing TTS.
- For audio, verify the provider response status, audio content type/format, non-empty response body, and frontend playback handling.
- If Supabase returns `401`, `403`, or row-level security errors, check the correct server-side credential, bucket policies, table schema, and access rules. Do not solve this by exposing a privileged key in the frontend or disabling security broadly.
- If an AI provider returns `401`/`403`, validate the API key, account access, and provider configuration. If it returns `429`, check quotas, rate limits, and billing.
- Check `frontend/package.json` for the actual npm scripts before running the UI.

##  Security & Privacy

- Keep all private provider credentials and privileged database keys on the backend.
- Do not upload real patient prescriptions, personally identifiable information, API keys, or secret configuration files to public repositories.
- Use synthetic or anonymized data for demos, testing, and screenshots.
- Configure Supabase Row Level Security and Storage policies deliberately for the application's access model.
- Apply file type and size validation, safe error handling, and appropriate retention/deletion policies.
- Do not log prescription contents, patient identifiers, access tokens, or provider secrets.

##  Team

Built by a four-member project team. Add team member names, roles, and profile links here before publishing.

##  Future Enhancements

- Improve reliability of Tamil and other language TTS output and audio playback.
- Add clearer confidence indicators and manual confirmation for extracted prescription fields.
- Improve provider fallback, retries, caching, and latency handling.
- Strengthen access control, audit logging, and patient-data privacy controls.
- Expand testing with de-identified or synthetic prescription examples.



**PillSathi — making prescription information easier to understand, one step at a time.**
