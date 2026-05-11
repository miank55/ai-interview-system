# AI Interview System 🤖

A production-grade AI Resume-Based Interview System powered by **GPT-4o**, **LangChain**, **ChromaDB**, **MongoDB**, and **Next.js**.

## Features
- 📄 Upload PDF resume or paste text
- 🤖 5 personalised technical questions generated from your resume
- 🎤 Voice input via Web Speech API
- 📊 Real-time scoring with feedback after each answer
- 🏆 Completion screen with grade and score breakdown
- 🌑 Cosmic dark UI with glassmorphism and orange neon theme

## Stack
| Layer | Tech |
|---|---|
| Frontend | Next.js 16, Tailwind CSS v4, TypeScript |
| Backend | FastAPI, Python 3.10+ |
| AI | OpenAI GPT-4o, LangChain, ChromaDB |
| Database | MongoDB (Motor async) |
| Voice | Web Speech API |

## Setup

### Backend
```bash
cd ai-backend
pip install -r requirements.txt
# Create .env with MONGO_URI and OPENAI_API_KEY
uvicorn main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`
