"""
AI Resume-Based Interview System — Backend
Production-grade FastAPI application
"""

import logging
import os
import uuid
import shutil
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from evaluator import evaluate_answer
from rag import generate_questions, process_resume

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(name)s — %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("ai_interviewer")

# ---------------------------------------------------------------------------
# Environment
# ---------------------------------------------------------------------------
load_dotenv()

MONGO_URI = os.getenv("MONGO_URI")
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")

MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024  # 5 MB

# ---------------------------------------------------------------------------
# MongoDB
# ---------------------------------------------------------------------------
mongo_client: AsyncIOMotorClient | None = None
sessions_collection = None


# ---------------------------------------------------------------------------
# Lifespan — startup / shutdown
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    global mongo_client, sessions_collection

    # Validate required env vars
    missing = [v for v in ("MONGO_URI", "OPENAI_API_KEY") if not os.getenv(v)]
    if missing:
        logger.error("Missing required environment variables: %s", missing)
        raise RuntimeError(f"Missing env vars: {missing}")

    # Connect to MongoDB
    try:
        mongo_client = AsyncIOMotorClient(MONGO_URI, serverSelectionTimeoutMS=5000)
        await mongo_client.admin.command("ping")
        db = mongo_client["ai_interviewer"]
        sessions_collection = db["sessions"]
        logger.info("MongoDB connected successfully.")
    except Exception as exc:
        logger.error("MongoDB connection failed: %s", exc)
        raise RuntimeError("Cannot connect to MongoDB") from exc

    yield

    # Shutdown
    if mongo_client:
        mongo_client.close()
        logger.info("MongoDB connection closed.")


# ---------------------------------------------------------------------------
# Rate limiter
# ---------------------------------------------------------------------------
limiter = Limiter(key_func=get_remote_address, default_limits=["60/minute"])

# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------
app = FastAPI(
    title="AI Interview System",
    description="Resume-based AI technical interviewer powered by GPT-4o",
    version="2.0.0",
    lifespan=lifespan,
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Pydantic models
# ---------------------------------------------------------------------------
class AnswerRequest(BaseModel):
    session_id: str = Field(..., description="UUID of the active interview session")
    answer: str = Field(..., min_length=1, description="Candidate's answer text")


class EvaluateRequest(BaseModel):
    question: str = Field(..., min_length=1)
    answer: str = Field(..., min_length=1)


class SessionResponse(BaseModel):
    session_id: str
    first_question: str


class AnswerResponse(BaseModel):
    completed: bool
    next_question: str | None = None
    score: float | None = None
    final_score: float | None = None
    feedback: str | None = None


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _validate_pdf(file: UploadFile) -> None:
    """Raise HTTPException if the upload is not a valid PDF under the size limit."""
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are accepted.")


async def _read_and_check_size(file: UploadFile) -> bytes:
    """Read file bytes and enforce the 5 MB limit."""
    data = await file.read()
    if len(data) > MAX_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"File too large. Maximum allowed size is {MAX_FILE_SIZE_BYTES // (1024*1024)} MB.",
        )
    return data


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@app.get("/", tags=["Meta"])
def home():
    return {"message": "AI Interview System backend is running.", "version": "2.0.0"}


@app.get("/health", tags=["Meta"])
async def health_check():
    """Liveness + readiness probe."""
    try:
        await mongo_client.admin.command("ping")
        mongo_status = "ok"
    except Exception as exc:
        logger.warning("Health check — MongoDB ping failed: %s", exc)
        mongo_status = "degraded"

    return {
        "status": "ok" if mongo_status == "ok" else "degraded",
        "mongo": mongo_status,
        "openai_key_set": bool(OPENAI_API_KEY),
    }


@app.post("/upload", response_model=SessionResponse, tags=["Interview"])
@limiter.limit("10/minute")
async def upload_resume(
    request: Request,
    file: UploadFile = File(None),
    resume: str = Form(None),
):
    """
    Accept either a PDF upload or pasted resume text.
    Returns a session_id and the first interview question.
    """
    tmp_path: str | None = None

    try:
        if file and file.filename:
            # --- PDF path ---
            _validate_pdf(file)
            file_bytes = await _read_and_check_size(file)

            # Unique temp filename to avoid collisions
            tmp_path = f"/tmp/resume_{uuid.uuid4().hex}.pdf"
            with open(tmp_path, "wb") as f:
                f.write(file_bytes)

            logger.info("Processing PDF resume: %s (%d bytes)", file.filename, len(file_bytes))
            vector_db = process_resume(tmp_path)

        elif resume and resume.strip():
            # --- Plain-text path ---
            logger.info("Processing text resume (%d chars)", len(resume))
            vector_db = process_resume(resume.strip())

        else:
            raise HTTPException(status_code=400, detail="No resume provided. Send a PDF file or paste resume text.")

        questions = generate_questions(vector_db)

        if not questions:
            raise HTTPException(status_code=500, detail="Failed to generate interview questions.")

        session_id = str(uuid.uuid4())
        session_data = {
            "session_id": session_id,
            "questions": questions,
            "current_question_index": 0,
            "score": 0.0,
            "completed": False,
        }
        await sessions_collection.insert_one(session_data)

        logger.info("Session created: %s  (%d questions)", session_id, len(questions))
        return SessionResponse(session_id=session_id, first_question=questions[0])

    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Unexpected error in /upload: %s", exc)
        raise HTTPException(status_code=500, detail="Internal server error while processing resume.")
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.remove(tmp_path)


@app.post("/answer", response_model=AnswerResponse, tags=["Interview"])
@limiter.limit("30/minute")
async def answer_question(request: Request, data: AnswerRequest):
    """Submit an answer for the current question and advance the session."""
    try:
        session = await sessions_collection.find_one({"session_id": data.session_id})
        if not session:
            raise HTTPException(status_code=404, detail="Session not found.")

        if session.get("completed"):
            raise HTTPException(status_code=400, detail="This interview session is already completed.")

        index: int = session["current_question_index"]
        questions: list[str] = session["questions"]

        if index >= len(questions):
            raise HTTPException(status_code=400, detail="No more questions in this session.")

        logger.info("Evaluating answer for session %s, question %d", data.session_id, index + 1)
        result = evaluate_answer(questions[index], data.answer)

        raw_score = result.get("score", 0)
        clamped_score = max(0.0, min(10.0, float(raw_score)))
        new_score = round(session["score"] + clamped_score, 2)
        next_index = index + 1
        completed = next_index >= len(questions)

        await sessions_collection.update_one(
            {"session_id": data.session_id},
            {
                "$set": {
                    "current_question_index": next_index,
                    "score": new_score,
                    "completed": completed,
                }
            },
        )

        feedback = result.get("feedback", "")

        if completed:
            logger.info("Session %s completed. Final score: %.1f", data.session_id, new_score)
            return AnswerResponse(completed=True, final_score=new_score, feedback=feedback)

        return AnswerResponse(
            completed=False,
            next_question=questions[next_index],
            score=new_score,
            feedback=feedback,
        )

    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Unexpected error in /answer: %s", exc)
        raise HTTPException(status_code=500, detail="Internal server error while evaluating answer.")


@app.post("/evaluate", tags=["Interview"])
@limiter.limit("20/minute")
async def evaluate(request: Request, data: EvaluateRequest):
    """Standalone endpoint to evaluate a single question/answer pair."""
    try:
        result = evaluate_answer(data.question, data.answer)
        return {"evaluation": result}
    except Exception as exc:
        logger.exception("Unexpected error in /evaluate: %s", exc)
        raise HTTPException(status_code=500, detail="Internal server error during evaluation.")
