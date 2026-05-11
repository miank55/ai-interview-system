"""
RAG module — Resume processing and question generation.
"""

import logging
import os
from typing import List

from dotenv import load_dotenv
from langchain_community.document_loaders import PyPDFLoader
from langchain_community.vectorstores import Chroma
from langchain_core.documents import Document
from langchain_openai import OpenAIEmbeddings
from langchain_text_splitters import RecursiveCharacterTextSplitter
from openai import OpenAI

load_dotenv()

logger = logging.getLogger("ai_interviewer.rag")

_openai_client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))

# Fallback questions used when generation produces fewer than 5 results
_FALLBACK_QUESTIONS: List[str] = [
    "Can you walk me through a challenging technical problem you solved recently and how you approached it?",
    "How do you ensure code quality and maintainability in your projects?",
    "Describe your experience with version control and collaborative development workflows.",
    "How do you approach debugging a production issue under time pressure?",
    "What strategies do you use to stay current with evolving technologies in your field?",
]

# Retrieval queries that cover different resume sections
_RETRIEVAL_QUERIES = [
    "technical skills programming languages frameworks",
    "work experience job responsibilities achievements",
    "projects built developed implemented",
    "education degree certifications courses",
]


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def process_resume(input_data: str) -> Chroma:
    """
    Parse a resume from a PDF file path or raw text string,
    chunk it, embed it, and return a Chroma vector store.
    """
    if isinstance(input_data, str) and input_data.endswith(".pdf"):
        logger.info("Loading PDF: %s", input_data)
        loader = PyPDFLoader(input_data)
        docs = loader.load()
    else:
        logger.info("Loading plain-text resume (%d chars)", len(input_data))
        docs = [Document(page_content=input_data)]

    splitter = RecursiveCharacterTextSplitter(
        chunk_size=800,
        chunk_overlap=100,
        separators=["\n\n", "\n", " ", ""],
    )
    chunks = splitter.split_documents(docs)
    logger.info("Split into %d chunks", len(chunks))

    embeddings = OpenAIEmbeddings(
        model="text-embedding-3-large",
        api_key=os.getenv("OPENAI_API_KEY"),
    )

    db = Chroma.from_documents(chunks, embeddings)
    return db


def generate_questions(db: Chroma) -> List[str]:
    """
    Retrieve relevant context from the vector store using multiple queries,
    deduplicate, then ask GPT-4o to produce exactly 5 interview questions.
    Always returns a list of exactly 5 strings.
    """
    retriever = db.as_retriever(search_kwargs={"k": 4})

    seen_content: set[str] = set()
    all_docs: List[Document] = []

    for query in _RETRIEVAL_QUERIES:
        for doc in retriever.invoke(query):
            if doc.page_content not in seen_content:
                seen_content.add(doc.page_content)
                all_docs.append(doc)

    context = "\n\n".join(doc.page_content for doc in all_docs)
    logger.info("Retrieved %d unique context chunks for question generation", len(all_docs))

    prompt = (
        "You are a senior technical interviewer conducting a rigorous interview.\n\n"
        "Based on the resume context below, generate EXACTLY 5 technical interview questions.\n"
        "Requirements:\n"
        "- Number each question: 1. 2. 3. 4. 5.\n"
        "- One question per line — no blank lines between questions.\n"
        "- Cover different aspects: technical depth, problem-solving, past experience, "
        "system design, and a behavioural/situational question.\n"
        "- Make questions specific to the candidate's background, not generic.\n"
        "- Do NOT include any preamble, explanation, or text after the 5 questions.\n\n"
        f"Resume Context:\n{context}"
    )

    response = _openai_client.chat.completions.create(
        model="gpt-4o",
        messages=[
            {"role": "system", "content": "You are a senior technical interviewer. Output only the numbered questions."},
            {"role": "user", "content": prompt},
        ],
        temperature=0.7,
        max_tokens=600,
    )

    raw_text = response.choices[0].message.content or ""
    questions = _parse_questions(raw_text)

    # Pad with fallbacks if we got fewer than 5
    while len(questions) < 5:
        fallback = _FALLBACK_QUESTIONS[len(questions)]
        logger.warning("Padding question list with fallback #%d", len(questions) + 1)
        questions.append(fallback)

    # Trim to exactly 5
    questions = questions[:5]
    logger.info("Generated %d questions", len(questions))
    return questions


# ---------------------------------------------------------------------------
# Private helpers
# ---------------------------------------------------------------------------

def _parse_questions(text: str) -> List[str]:
    """
    Extract question lines from GPT output.
    Accepts lines that start with a digit, a dash, or a bullet (•).
    Strips leading numbering/punctuation.
    """
    questions: List[str] = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        # Accept lines starting with digit, dash, or bullet
        if stripped[0].isdigit() or stripped[0] in ("-", "•", "*"):
            # Remove leading "1. ", "1) ", "- ", "• " etc.
            clean = stripped.lstrip("0123456789").lstrip(".)-• *").strip()
            if len(clean) > 10:  # sanity: ignore very short fragments
                questions.append(clean)

    return questions
