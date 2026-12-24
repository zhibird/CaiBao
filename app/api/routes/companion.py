from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.api.deps import get_agent_service, require_current_active_user
from app.core.exceptions import DomainValidationError, EntityNotFoundError
from app.db.session import get_db_session
from app.models.user import User
from app.schemas.agent import AgentRunStartResponse
from app.schemas.companion import (
    CompanionBackend,
    CompanionEventRequest,
    CompanionEventResponse,
    CompanionHandoff,
    CompanionProfile,
    CompanionRunRequest,
)
from app.services.agent_service import AgentService
from app.services.companion_service import CompanionService
from app.services.handoff_service import list_handoffs_for_user

router = APIRouter(prefix="/companion")


def get_companion_service(
    db: Session = Depends(get_db_session),
    agent_service: AgentService = Depends(get_agent_service),
) -> CompanionService:
    return CompanionService(db=db, agent_service=agent_service)


@router.get("/profile", response_model=CompanionProfile)
def get_profile(
    current_user: User = Depends(require_current_active_user),
    service: CompanionService = Depends(get_companion_service),
) -> CompanionProfile:
    return service.profile(team_id=current_user.team_id, user_id=current_user.user_id)


@router.get("/backends", response_model=list[CompanionBackend])
def list_backends(
    current_user: User = Depends(require_current_active_user),
    service: CompanionService = Depends(get_companion_service),
) -> list[CompanionBackend]:
    return service.backends(team_id=current_user.team_id, user_id=current_user.user_id)


@router.get("/handoffs", response_model=list[CompanionHandoff])
def list_handoffs(
    response: Response,
    run_id: str | None = Query(default=None, min_length=1, max_length=36),
    limit: int = Query(default=20, ge=1, le=50),
    current_user: User = Depends(require_current_active_user),
    db: Session = Depends(get_db_session),
) -> list[CompanionHandoff]:
    response.headers["Cache-Control"] = "private, no-store"
    return list_handoffs_for_user(
        db, team_id=current_user.team_id, user_id=current_user.user_id, run_id=run_id, limit=limit,
    )


@router.post("/runs", response_model=AgentRunStartResponse, status_code=status.HTTP_201_CREATED)
def create_run(
    payload: CompanionRunRequest,
    current_user: User = Depends(require_current_active_user),
    service: CompanionService = Depends(get_companion_service),
) -> AgentRunStartResponse:
    try:
        return service.start_run(payload, team_id=current_user.team_id, user_id=current_user.user_id)
    except EntityNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except DomainValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/events", response_model=CompanionEventResponse, status_code=status.HTTP_201_CREATED)
def create_event(
    payload: CompanionEventRequest,
    current_user: User = Depends(require_current_active_user),
    service: CompanionService = Depends(get_companion_service),
) -> CompanionEventResponse:
    return service.record_event(payload, team_id=current_user.team_id, user_id=current_user.user_id)
