"""
Evaluator module — scores and provides feedback on candidate answers.
"""

import logging
import os
from typing import TypedDict

from dotenv import load_dotenv
from openai import OpenAI

load_dotenv()

logger = logging.getLogger("ai_interviewer.evaluator")

_client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))


class EvaluationResult(TypedDict):
    score: float
    feedback: str
    strengths: str


def evaluate_answer(question: str, answer: str) -> EvaluationResult:
    """
    Evaluate a candidate's answer using GPT-4o with guaranteed JSON output.

    Returns a dict with:
      - score    : float clamped to [0, 10]
      - feedback : concise constructive feedback
      - strengths: what the candidate did well (empty string if nothing notable)
    """
    prompt = (
        "You are a senior technical interviewer evaluating a candidate's answer.\n\n"
        f"Question:\n{question}\n\n"
        f"Candidate's Answer:\n{answer}\n\n"
        "Evaluate the answer and respond with a JSON object containing exactly these keys:\n"
        '  "score"     : integer or float between 0 and 10 (0 = completely wrong, 10 = perfect)\n'
        '  "feedback"  : 1-3 sentences of constructive feedback highlighting what was missing or incorrect\n'
        '  "strengths" : 1-2 sentences on what the candidate did well (empty string if nothing notable)\n\n'
        "Be strict but fair. Partial credit is acceptable for partially correct answers."
    )

    try:
        response = _client.chat.completions.create(
            model="gpt-4o",
            messages=[
                {
                    "role": "system",
                    "content": (
                        "You are a strict but fair senior technical interviewer. "
                        "Always respond with valid JSON only."
                    ),
                },
                {"role": "user", "content": prompt},
            ],
            temperature=0.2,
            max_tokens=300,
            response_format={"type": "json_object"},
        )

        content = response.choices[0].message.content or "{}"
        import json
        raw = json.loads(content)

        # Clamp score to [0, 10]
        raw_score = raw.get("score", 0)
        try:
            score = float(raw_score)
        except (TypeError, ValueError):
            score = 0.0
        score = max(0.0, min(10.0, score))

        return EvaluationResult(
            score=round(score, 2),
            feedback=str(raw.get("feedback", "No feedback provided.")),
            strengths=str(raw.get("strengths", "")),
        )

    except Exception as exc:
        logger.exception("Error evaluating answer: %s", exc)
        return EvaluationResult(
            score=0.0,
            feedback="Evaluation failed due to an internal error. Please try again.",
            strengths="",
        )
