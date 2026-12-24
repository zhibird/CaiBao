"""Owner-scoped summaries for the local delivery notebook. Never start a run."""

from __future__ import annotations

import json

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models.agent_run import AgentRun
from app.models.conversation import Conversation
from app.models.project_space import ProjectSpace
from app.schemas.agent import AgentExecutionReceipt
from app.schemas.companion import CompanionHandoff
from app.schemas.task_plan import AgentTaskPlan


def _model_info(raw: str | None) -> tuple[str | None, str | None]:
    try:
        identity = json.loads(raw) if raw and len(raw) <= 64_000 else None
    except (ValueError, RecursionError):
        identity = None
    if not isinstance(identity, dict):
        return None, None
    backend, model = identity.get("backend"), identity.get("model")
    if backend not in ("api", "pi", "claude_code", "codex"):
        return None, None
    return backend, model if isinstance(model, str) and len(model) <= 128 else None


def list_handoffs_for_user(
    db: Session, *, team_id: str, user_id: str, run_id: str | None, limit: int,
) -> list[CompanionHandoff]:
    # Select only the fields the notebook can use. In particular never load
    # replies, steps, tool arguments, OAuth context or pending approvals.
    spaces = select(ProjectSpace.space_id).where(
        ProjectSpace.team_id == team_id, ProjectSpace.owner_user_id == user_id,
        ProjectSpace.status == "active",
    )
    conversations = select(Conversation.conversation_id).where(
        Conversation.team_id == team_id, Conversation.user_id == user_id,
        Conversation.status == "active",
        or_(Conversation.space_id.is_(None), Conversation.space_id.in_(spaces)),
    )
    query = select(
        AgentRun.run_id, AgentRun.task, AgentRun.status, AgentRun.created_at,
        AgentRun.execution_identity_json, AgentRun.execution_receipt_json, AgentRun.task_plan_json,
    ).where(
        AgentRun.team_id == team_id, AgentRun.user_id == user_id,
        AgentRun.trigger_channel.in_(("companion", "agent")),
        or_(AgentRun.conversation_id.is_(None), AgentRun.conversation_id.in_(conversations)),
        or_(AgentRun.space_id.is_(None), AgentRun.space_id.in_(spaces)),
    )
    if run_id:
        query = query.where(AgentRun.run_id == run_id)
    rows = db.execute(query.order_by(AgentRun.created_at.desc(), AgentRun.run_id.desc()).limit(limit))
    result = []
    for row in rows:
        backend, model = _model_info(row.execution_identity_json)
        result.append(CompanionHandoff(
            run_id=row.run_id, task=row.task, status=row.status, created_at=row.created_at,
            backend=backend, model=model,
            execution_receipt=AgentExecutionReceipt.from_snapshot(
                row.execution_receipt_json, run_status=row.status,
            ),
            task_plan=AgentTaskPlan.from_snapshot(row.task_plan_json),
        ))
    return result
